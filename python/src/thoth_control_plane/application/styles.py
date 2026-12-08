"""Applying a style to a draft (spec 2026-11-10, 6): one revision, then a new narration.

The look and cuts go in as one patch of typed operations, so one undo restores the draft. The
narration that follows writes a script in the style and waits for approval before any voice is
paid for; a refusal to start it leaves the look applied and says why.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Annotated, Any, Literal, Protocol
from uuid import uuid4

from pydantic import Field

from thoth_control_plane.application.edit_documents import (
    EditDocumentRefused,
    EditDocumentService,
    RestoreRevisionRequest,
)
from thoth_control_plane.application.narrations import (
    NarrationNotFound,
    NarrationRefused,
    NarrationService,
    NarrationUnavailable,
)
from thoth_control_plane.domain import EditDocument
from thoth_control_plane.domain.edit_document_operations import EditDocumentPatch
from thoth_control_plane.domain.edit_document_v2 import EditDocumentV2
from thoth_control_plane.domain.models import OpaqueId, StrictModel
from thoth_control_plane.domain.narration import BeatId, NarrationState
from thoth_control_plane.domain.style_apply import style_operations
from thoth_control_plane.domain.style_templates import (
    BUILT_IN_STYLES,
    BeatLook,
    CaptionRules,
    CutRules,
    NarrationRules,
    SlotModule,
    SlotName,
    StyleOrigin,
    StyleTemplate,
    module_sha256,
)

logger = logging.getLogger(__name__)

#: A style's narration its undo may stop: only while its script waits, when no step runs that
#: could write over the narration the undo brings back (final review, 2026-11-10).
UNDOABLE = frozenset({"awaiting_approval"})
#: A narration whose steps are running: the undo waits for it.
RUNNING = frozenset({"transcribing", "scripting", "voicing", "writing"})


class StyleTemplates(Protocol):
    async def list_for(self, workspace_id: str) -> list[StyleTemplate]: ...
    async def get(self, template_id: str, workspace_id: str) -> StyleTemplate | None: ...


class StyleNotFound(LookupError):
    """No such style template for this workspace."""


class StyleRefused(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class StyleSummary(StrictModel):
    template_id: OpaqueId
    name: Annotated[str, Field(min_length=1, max_length=120)]
    revision: Annotated[int, Field(gt=0)]
    origin: StyleOrigin = "built_in"
    description: str = ""
    #: A workspace's own template can be edited; a built-in one only duplicated.
    editable: bool = False


class ApplyStyleRequest(StrictModel):
    template_id: OpaqueId
    base_revision: Annotated[int, Field(gt=0)]


class AppliedStyleResult(StrictModel):
    document: EditDocument
    previous_revision: Annotated[int, Field(gt=0)]
    narration: NarrationState | None = None
    #: Why the narration did not start; the look is applied all the same.
    narration_refused: str | None = None


class StyleService:
    def __init__(
        self,
        templates: StyleTemplates,
        documents: EditDocumentService,
        narrations: NarrationService | None,
        roles: Callable[[str, str], Awaitable[dict[str, str]]],
    ) -> None:
        self._templates = templates
        self._documents = documents
        self._narrations = narrations
        self._roles = roles

    async def list(self, workspace_id: str) -> list[StyleSummary]:
        return [
            StyleSummary(
                template_id=t.template_id,
                name=t.name,
                revision=t.revision,
                origin=t.origin,
                description=t.description,
                editable=t.origin != "built_in",
            )
            for t in await self._templates.list_for(workspace_id)
        ]

    async def _narration(self, project_id: str, document_id: str) -> NarrationState | None:
        if self._narrations is None:
            return None
        try:
            return await self._narrations.get(project_id, document_id)
        except (NarrationNotFound, NarrationUnavailable):
            return None

    async def apply(
        self, workspace_id: str, project_id: str, document_id: str, request: ApplyStyleRequest
    ) -> AppliedStyleResult:
        if self._narrations is not None and await self._narrations.is_locked(
            project_id, document_id
        ):
            raise StyleRefused("narration_in_progress")
        template = await self._templates.get(request.template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        document = await self._documents.get_latest(project_id, document_id)
        if not isinstance(document, EditDocumentV2):
            raise EditDocumentRefused()
        operations = style_operations(
            document, template, await self._roles(project_id, document_id)
        )
        updated = await self._documents.apply_patch(
            project_id,
            document_id,
            EditDocumentPatch(base_revision=request.base_revision, operations=operations),
        )
        logger.info(
            "style applied document=%s style=%s operations=%d",
            document_id,
            template.template_id,
            len(operations),
        )
        narration, refused = None, None
        if self._narrations is None:
            refused = "narration_unavailable"
        else:
            previous = await self._narration(project_id, document_id)
            try:
                narration = await self._narrations.start(
                    project_id,
                    document_id,
                    restart=previous is not None and previous.status == "completed",
                )
            except NarrationRefused as error:
                refused = error.code
            except Exception:  # the look is saved whatever stops the narration (final review)
                refused = "narration_unavailable"
        if refused:
            logger.warning("style narration not started document=%s code=%s", document_id, refused)
        return AppliedStyleResult(
            document=updated,
            previous_revision=document.revision,
            narration=narration,
            narration_refused=refused,
        )

    async def undo(
        self, project_id: str, document_id: str, request: RestoreRevisionRequest
    ) -> EditDocument:
        """Undo a style: stop its waiting narration, restore the draft, then bring back the
        narration the style replaced. While a narration step runs, the undo waits."""
        state = await self._narration(project_id, document_id)
        if state is not None and self._narrations is not None:
            if state.status in RUNNING:
                raise StyleRefused("narration_in_progress")
            if state.status in UNDOABLE:
                try:
                    await self._narrations.cancel(project_id, document_id)
                except (NarrationRefused, NarrationUnavailable) as error:
                    logger.warning("style undo could not stop the narration: %s", error)
        document = await self._documents.restore_revision(project_id, document_id, request)
        if self._narrations is not None:
            try:
                await self._narrations.restore_previous(project_id, document_id)
            except Exception as error:  # the draft is back; its old narration may not be
                logger.warning("style undo kept the narration as it was: %s", error)
        return document


# Workspace templates (spec 2026-11-29, 2.1 and 5.1): built-in ones are read and duplicated, a
# workspace's own ones are edited revision by revision and archived.

#: The fields a person edits; the id, revision, origin and gallery source are the server's.
TEMPLATE_FIELDS = ("name", "description", "beats", "cuts", "captions", "narration", "rules")


class StyleTemplateView(StyleTemplate):
    #: A workspace's own template can be edited; a built-in one only duplicated.
    editable: bool = False


class SlotSource(StrictModel):
    """A slot in a request: the source only. Status and probe belong to the service."""

    source: str


class StyleTemplateBody(StrictModel):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    description: Annotated[str, Field(max_length=400)] = ""
    rules: Annotated[str, Field(max_length=12_000)] = ""
    slots: dict[SlotName, SlotSource] = Field(default_factory=dict)
    beats: dict[BeatId, BeatLook]
    cuts: CutRules
    captions: CaptionRules
    narration: NarrationRules


class CreateStyleTemplateRequest(StyleTemplateBody):
    #: "prompt" when the person saves a generated template.
    origin: Literal["custom", "prompt"] = "custom"


class UpdateStyleTemplateRequest(StyleTemplateBody):
    base_revision: Annotated[int, Field(gt=0)]


class StyleTemplateRefused(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def new_template_id() -> str:
    return f"tpl_{uuid4().hex[:24]}"


def view(template: StyleTemplate) -> StyleTemplateView:
    return StyleTemplateView(**dict(template), editable=template.origin != "built_in")


def build_template(
    template_id: str,
    revision: int,
    origin: str,
    body: Any,
    base_slots: dict[SlotName, SlotModule] | None = None,
    **extra: Any,
) -> Any:
    """A template from a person's fields; ValidationError when it is not a whole template.

    A slot whose source is the base revision's keeps that approval; any other is a draft.
    """
    fields = {name: getattr(body, name) for name in TEMPLATE_FIELDS}
    base_slots = base_slots or {}
    slots: dict[SlotName, SlotModule] = {}
    for name, slot in body.slots.items():
        sha = module_sha256(slot.source)
        kept = base_slots.get(name)
        if kept is None or kept.sha256 != sha:
            kept = SlotModule(source=slot.source, sha256=sha)
        slots[name] = kept
    return StyleTemplate(
        template_id=template_id, revision=revision, origin=origin, slots=slots, **fields, **extra
    )


class StyleTemplateService:
    def __init__(self, templates: Any) -> None:
        self._templates = templates

    async def list(self, workspace_id: str) -> list[StyleTemplateView]:
        return [view(t) for t in await self._templates.list_for(workspace_id)]

    async def get(self, workspace_id: str, template_id: str) -> StyleTemplateView:
        template = await self._templates.get(template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        return view(template)

    async def _save(
        self, workspace_id: str, template: StyleTemplate, base: int | None
    ) -> StyleTemplateView:
        from thoth_control_plane.infrastructure.style_template_repository import (
            StyleRevisionConflict,
        )

        try:
            saved = await self._templates.save(workspace_id, template, base_revision=base)
        except StyleRevisionConflict as error:
            raise StyleTemplateRefused("style_revision_conflict", 409) from error
        logger.info(
            "style template saved template=%s revision=%d", saved.template_id, saved.revision
        )
        return view(saved)

    async def create(
        self, workspace_id: str, body: CreateStyleTemplateRequest, **extra: Any
    ) -> StyleTemplateView:
        template = build_template(new_template_id(), 1, body.origin, body, **extra)
        return await self._save(workspace_id, template, None)

    async def install(self, workspace_id: str, template: StyleTemplate, **extra: Any) -> Any:
        """A gallery snapshot as the workspace's own new template."""
        copy = build_template(new_template_id(), 1, "gallery", template, **extra)
        return await self._save(workspace_id, copy, None)

    async def duplicate(self, workspace_id: str, template_id: str) -> StyleTemplateView:
        source = await self.get(workspace_id, template_id)
        copy = source.model_copy(update={"name": f"{source.name[:115]} copy"})
        return await self._save(
            workspace_id, build_template(new_template_id(), 1, "custom", copy), None
        )

    async def _own(self, workspace_id: str, template_id: str) -> StyleTemplate:
        if template_id in BUILT_IN_STYLES:
            raise StyleTemplateRefused("built_in_style")
        template = await self._templates.get(template_id, workspace_id)
        if template is None:
            raise StyleNotFound()
        return template

    async def update(
        self, workspace_id: str, template_id: str, body: UpdateStyleTemplateRequest
    ) -> StyleTemplateView:
        current = await self._own(workspace_id, template_id)
        template = build_template(
            template_id,
            body.base_revision + 1,
            current.origin,
            body,
            source_gallery_id=current.source_gallery_id,
            source_gallery_version=current.source_gallery_version,
            creator_credit=current.creator_credit,
            authored_by=current.authored_by,
            base_slots=current.slots,
        )
        return await self._save(workspace_id, template, body.base_revision)

    async def archive(self, workspace_id: str, template_id: str) -> None:
        await self._own(workspace_id, template_id)
        await self._templates.archive(workspace_id, template_id)
        logger.info("style template archived template=%s", template_id)
