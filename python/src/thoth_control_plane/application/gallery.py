"""The template and skill gallery (spec 2026-11-29, 2.3 and 5.3).

A platform admin asks; the creator's workspace decides; an approval freezes the item as it is
then. An admin's own workspace item is published at once, with the same approved record.
Installing copies a frozen snapshot into the caller's workspace as its own editable item.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Annotated, Any

from pydantic import Field, field_validator

from thoth_control_plane.application.skills import SkillNotFound, SkillService
from thoth_control_plane.application.styles import StyleTemplateService, StyleTemplateView
from thoth_control_plane.auth.models import Principal, is_platform_admin
from thoth_control_plane.domain.gallery import (
    Credit,
    GalleryItem,
    GalleryKind,
    GalleryPublishRequest,
    GallerySnapshot,
    PublishDecision,
)
from thoth_control_plane.domain.models import StrictModel
from thoth_control_plane.domain.skills import SkillDraft, WorkspaceSkill, slugify
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES, StyleTemplate

logger = logging.getLogger(__name__)

#: Who may decide a request in its source workspace.
DECIDING_ROLES = frozenset({"owner", "admin"})


class GalleryUnavailable(RuntimeError):
    """No editor database."""


class GalleryNotFound(LookupError):
    """No such gallery item, request or source item, as far as the caller may see."""


class GalleryRefused(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


class PublishRequestCreate(StrictModel):
    kind: GalleryKind
    source_workspace_id: Annotated[str, Field(min_length=1, max_length=128)]
    source_item_id: Annotated[str, Field(min_length=1, max_length=128)]
    proposed_credit: Credit
    note: Annotated[str, Field(max_length=1_000)] = ""


class PublishDecisionRequest(StrictModel):
    decision: PublishDecision
    #: How the creator wants to be credited; the proposed credit when none or blank.
    creator_credit: Credit | None = None

    @field_validator("creator_credit", mode="before")
    @classmethod
    def _blank_is_none(cls, value: object) -> object:
        return None if isinstance(value, str) and not value.strip() else value


class GalleryInstallResult(StrictModel):
    kind: GalleryKind
    template: StyleTemplateView | None = None
    skill: WorkspaceSkill | None = None


class GalleryCandidate(StrictModel):
    """A workspace's private item, as the platform admin's review sees it."""

    kind: GalleryKind
    source_workspace_id: str
    item_id: str
    revision: int
    name: str
    description: str = ""


class GalleryService:
    def __init__(
        self,
        gallery: Any | None,
        skill_store: Any | None,
        templates: Any,
    ) -> None:
        self._gallery = gallery
        self._skill_store = skill_store
        self._templates = templates
        self._skills = SkillService(skill_store)
        self._styles = StyleTemplateService(templates)

    def _ready(self) -> Any:
        if self._gallery is None:
            raise GalleryUnavailable()
        return self._gallery

    async def list_published(self, kind: GalleryKind | None) -> list[GalleryItem]:
        return await asyncio.to_thread(self._ready().list_published, kind)

    async def _source(
        self, kind: str, workspace_id: str, item_id: str
    ) -> tuple[int, GallerySnapshot]:
        """The item's revision and its snapshot as it is now; a built-in is nobody's to give."""
        if kind == "style_template":
            template = (
                None
                if item_id in BUILT_IN_STYLES
                else await self._templates.get(item_id, workspace_id)
            )
            if template is None:
                raise GalleryNotFound()
            if template.slots:
                # A style with code is never published (style harness, phase 1).
                raise GalleryRefused("style_has_code")
            return template.revision, GallerySnapshot(
                slug=slugify(template.name) or "template",
                name=template.name,
                description=template.description,
                payload=template.model_dump(mode="json"),
            )
        if self._skill_store is None:
            raise GalleryNotFound()
        try:
            skill = await self._skills.get(workspace_id, item_id)
        except SkillNotFound as error:
            raise GalleryNotFound() from error
        draft = SkillDraft(**{name: getattr(skill, name) for name in SkillDraft.model_fields})
        if draft.template_id not in BUILT_IN_STYLES:
            # A workspace's own template id means nothing in the installing workspace.
            draft = draft.model_copy(update={"template_id": None})
        return skill.revision, GallerySnapshot(
            slug=skill.slug,
            name=skill.name,
            description=skill.description,
            payload=draft.model_dump(mode="json"),
        )

    async def request_publish(
        self, principal: Principal, body: PublishRequestCreate
    ) -> GalleryPublishRequest:
        """The platform admin's ask; their own workspace's item is published at once."""
        gallery = self._ready()
        revision, snapshot = await self._source(
            body.kind, body.source_workspace_id, body.source_item_id
        )
        own = body.source_workspace_id == principal.workspace_id
        actor = principal.user_id or principal.via
        request = await asyncio.to_thread(
            lambda: gallery.create_request(
                kind=body.kind,
                source_workspace_id=body.source_workspace_id,
                source_item_id=body.source_item_id,
                source_revision=revision,
                proposed_credit=body.proposed_credit,
                note=body.note,
                requested_by=actor,
                publish_now=(actor, snapshot) if own else None,
            )
        )
        logger.info(
            "gallery publish requested request=%s kind=%s status=%s",
            request.request_id,
            request.kind,
            request.status,
        )
        return request

    async def list_requests(self, principal: Principal) -> list[GalleryPublishRequest]:
        # Every workspace's requests only for an admin-scoped caller; a bootstrap owner's
        # read token sees its own workspace's, like anyone else's (Codex review, 2026-11-29).
        admin = is_platform_admin(principal) and "admin" in principal.scopes
        workspace = None if admin else principal.workspace_id
        return await asyncio.to_thread(self._ready().list_requests, workspace)

    async def decide(
        self, principal: Principal, request_id: str, body: PublishDecisionRequest
    ) -> GalleryPublishRequest:
        """The creator's answer: only its source workspace sees it, only its owner decides."""
        from thoth_control_plane.infrastructure.skills_store import PublishRequestDecided

        gallery = self._ready()
        request = await asyncio.to_thread(gallery.get_request, request_id)
        if request is None or request.source_workspace_id != principal.workspace_id:
            raise GalleryNotFound()
        if principal.role not in DECIDING_ROLES and principal.via != "service":
            raise GalleryRefused("creator_only", 403)
        if request.status != "pending":
            raise GalleryRefused("publish_request_decided", 409)
        actor = principal.user_id or principal.via
        try:
            if body.decision == "decline":
                decided = await asyncio.to_thread(gallery.decline, request_id, actor)
            else:
                try:
                    revision, snapshot = await self._source(
                        request.kind, request.source_workspace_id, request.source_item_id
                    )
                except GalleryNotFound as error:
                    raise GalleryRefused("publish_source_gone", 409) from error
                if revision != request.source_revision:
                    # The admin reviewed another revision than the one there is now.
                    raise GalleryRefused("publish_request_stale", 409)
                credit = body.creator_credit or request.proposed_credit
                decided, _ = await asyncio.to_thread(
                    gallery.approve, request_id, actor, credit, snapshot
                )
        except PublishRequestDecided as error:  # decided by another click meanwhile
            raise GalleryRefused("publish_request_decided", 409) from error
        logger.info("gallery request decided request=%s status=%s", request_id, decided.status)
        return decided

    async def install(self, workspace_id: str, gallery_id: str) -> GalleryInstallResult:
        item = await asyncio.to_thread(self._ready().get_published, gallery_id)
        if item is None:
            raise GalleryNotFound()
        source = {
            "source_gallery_id": item.gallery_id,
            "source_gallery_version": item.version,
            "creator_credit": item.creator_credit,
        }
        if item.kind == "style_template":
            template = StyleTemplate.model_validate_json(json.dumps(item.payload))
            installed = await self._styles.install(workspace_id, template, **source)
            return GalleryInstallResult(kind=item.kind, template=installed)
        draft = SkillDraft.model_validate_json(json.dumps(item.payload))
        skill = await self._skills.create(workspace_id, draft, origin="gallery", **source)
        return GalleryInstallResult(kind=item.kind, skill=skill)

    async def candidates(self) -> list[GalleryCandidate]:
        templates = await self._templates.list_all_for_admin()
        skills = (
            await asyncio.to_thread(self._skill_store.list_all_for_admin)
            if self._skill_store is not None
            else []
        )
        return [
            *(
                GalleryCandidate(
                    kind="style_template",
                    source_workspace_id=workspace,
                    item_id=t.template_id,
                    revision=t.revision,
                    name=t.name,
                    description=t.description,
                )
                for workspace, t in templates
            ),
            *(
                GalleryCandidate(
                    kind="skill",
                    source_workspace_id=workspace,
                    item_id=s.skill_id,
                    revision=s.revision,
                    name=s.name,
                    description=s.description,
                )
                for workspace, s in skills
            ),
        ]
