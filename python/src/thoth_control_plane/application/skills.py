"""Workspace skills for the AI stages (spec 2026-11-29, 4.3).

An AI stage reads its workspace's enabled skills as one prompt block within its budget. A skill
store that cannot answer leaves the stage as it was, never failed.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Annotated, Any

from pydantic import Field

from thoth_control_plane.domain.models import OpaqueId, StrictModel
from thoth_control_plane.domain.skills import (
    MAX_SKILL_INSTRUCTIONS,
    MAX_SKILL_PROMPT_CHARS,
    Instructions,
    SkillDescription,
    SkillDraft,
    SkillName,
    SkillTarget,
    Slug,
    Targets,
    WorkspaceSkill,
    format_active_skills,
    parse_skill_markdown,
    render_skill_markdown,
    slugify,
)

logger = logging.getLogger(__name__)


async def active_skills_prompt(
    skills: Any | None,
    workspace_id: str | None,
    target: SkillTarget,
    max_chars: int = MAX_SKILL_PROMPT_CHARS,
) -> str:
    """The workspace's enabled skills for `target`, formatted; "" when there are none."""
    if skills is None or workspace_id is None or max_chars <= 0:
        return ""
    try:
        active = await asyncio.to_thread(skills.list_active_for_target, workspace_id, target)
    except Exception as error:
        logger.warning(
            "workspace skills unavailable target=%s error=%s", target, type(error).__name__
        )
        return ""
    return format_active_skills(active, target, max_chars)


# The workspace's skills over HTTP (spec 2026-11-29, 5.2).


class SkillsUnavailable(RuntimeError):
    """No editor database."""


class SkillNotFound(LookupError):
    """No such skill in the caller's workspace."""


class SkillRefused(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


class SkillCreate(StrictModel):
    name: SkillName
    description: SkillDescription = ""
    #: Made from the name when none is given.
    slug: Slug | None = None
    targets: Targets = Field(default_factory=lambda: ["narration_script"])
    instructions: Instructions
    template_id: OpaqueId | None = None


class SkillImport(StrictModel):
    markdown: Annotated[str, Field(min_length=1, max_length=MAX_SKILL_INSTRUCTIONS + 2_000)]


class SkillPatch(StrictModel):
    name: SkillName | None = None
    description: SkillDescription | None = None
    targets: Targets | None = None
    instructions: Instructions | None = None
    template_id: OpaqueId | None = None
    enabled: bool | None = None


class SkillView(WorkspaceSkill):
    #: The skill as a `SKILL.md`, for copy or export.
    markdown: str


def _view(skill: WorkspaceSkill) -> SkillView:
    return SkillView(**dict(skill), markdown=render_skill_markdown(skill))


class SkillService:
    def __init__(self, store: Any | None) -> None:
        self._store = store

    def _ready(self) -> Any:
        if self._store is None:
            raise SkillsUnavailable()
        return self._store

    async def list(self, workspace_id: str, target: SkillTarget | None) -> list[WorkspaceSkill]:
        return await asyncio.to_thread(self._ready().list, workspace_id, target)

    async def get(self, workspace_id: str, skill_id: str) -> SkillView:
        skill = await asyncio.to_thread(self._ready().get, workspace_id, skill_id)
        if skill is None:
            raise SkillNotFound()
        return _view(skill)

    async def create(self, workspace_id: str, draft: SkillDraft, **source: Any) -> WorkspaceSkill:
        from thoth_control_plane.infrastructure.skills_store import (
            SkillDuplicateError,
            SkillLimitError,
        )

        store = self._ready()
        try:
            skill = await asyncio.to_thread(store.create, workspace_id, draft, **source)
        except SkillDuplicateError as error:
            raise SkillRefused("skill_duplicate", 409) from error
        except SkillLimitError as error:
            raise SkillRefused("skill_limit") from error
        except ValueError as error:
            raise SkillRefused("invalid_skill") from error
        logger.info("workspace skill created skill=%s origin=%s", skill.skill_id, skill.origin)
        return skill

    async def create_from(self, workspace_id: str, body: SkillCreate) -> WorkspaceSkill:
        fields = body.model_dump(exclude_none=True)
        try:
            draft = SkillDraft.model_validate(fields | {"slug": body.slug or slugify(body.name)})
        except ValueError as error:  # a name with no letter or digit makes no slug
            raise SkillRefused("invalid_skill") from error
        return await self.create(workspace_id, draft)

    async def import_markdown(self, workspace_id: str, body: SkillImport) -> WorkspaceSkill:
        try:
            draft = parse_skill_markdown(body.markdown)
        except ValueError as error:
            raise SkillRefused("invalid_skill") from error
        return await self.create(workspace_id, draft)

    async def patch(self, workspace_id: str, skill_id: str, body: SkillPatch) -> WorkspaceSkill:
        changes = body.model_dump(exclude_unset=True)
        try:
            skill = await asyncio.to_thread(self._ready().patch, workspace_id, skill_id, changes)
        except ValueError as error:
            raise SkillRefused("invalid_skill") from error
        if skill is None:
            raise SkillNotFound()
        return skill

    async def delete(self, workspace_id: str, skill_id: str) -> None:
        if not await asyncio.to_thread(self._ready().delete, workspace_id, skill_id):
            raise SkillNotFound()
