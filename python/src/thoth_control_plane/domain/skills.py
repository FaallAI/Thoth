"""Declarative workspace skills (spec 2026-11-29, 2.2): Markdown instructions an AI stage reads.

A skill is data, never code: a name, the stages it targets and its instructions. It travels as a
`SKILL.md` file, frontmatter between `---` lines and a Markdown body, read with the standard
library alone.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Literal, get_args

from pydantic import Field, field_validator

from thoth_control_plane.domain.models import OpaqueId, StrictModel

SkillTarget = Literal["narration_script", "planner", "story_assist", "prompt_edit"]
SKILL_TARGETS: frozenset[str] = frozenset(get_args(SkillTarget))
SkillOrigin = Literal["built_in", "custom", "gallery"]
SKILL_ORIGINS: frozenset[str] = frozenset(get_args(SkillOrigin))
MAX_SKILL_INSTRUCTIONS = 8_000
MAX_SKILLS_PER_WORKSPACE = 50
#: The most skill text one AI stage's prompt takes, whatever the workspace has turned on.
MAX_SKILL_PROMPT_CHARS = 6_000
SLUG_PATTERN = r"^[a-z0-9][a-z0-9-]{1,62}$"
#: How a stage's prompt introduces the skill block.
SKILLS_HEADING = "## Installed Workspace Skills"

Slug = Annotated[str, Field(pattern=SLUG_PATTERN)]
SkillName = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")]
SkillDescription = Annotated[str, Field(max_length=300, pattern=r"^[^\r\n]*$")]
Instructions = Annotated[str, Field(min_length=1, max_length=MAX_SKILL_INSTRUCTIONS)]
Targets = Annotated[list[SkillTarget], Field(min_length=1)]


class SkillDraft(StrictModel):
    """A skill before it belongs to a workspace: a parsed `SKILL.md` or a gallery snapshot."""

    name: SkillName
    description: SkillDescription = ""
    slug: Slug
    targets: Targets = Field(default_factory=lambda: ["narration_script"])
    instructions: Instructions
    template_id: OpaqueId | None = None

    @field_validator("targets", mode="after")
    @classmethod
    def _once_each(cls, targets: list[SkillTarget]) -> list[SkillTarget]:
        return list(dict.fromkeys(targets))

    @field_validator("instructions", mode="before")
    @classmethod
    def _no_nul(cls, text: object) -> object:
        return text.replace("\x00", "") if isinstance(text, str) else text


class WorkspaceSkill(SkillDraft):
    skill_id: OpaqueId
    enabled: bool = True
    origin: SkillOrigin = "custom"
    revision: Annotated[int, Field(ge=1)]
    source_gallery_id: str | None = None
    source_gallery_version: int | None = None
    creator_credit: str | None = None
    created_at: datetime
    updated_at: datetime


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:63].rstrip("-")


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def _list(value: str) -> list[str]:
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):
        value = value[1:-1]
    return [_unquote(item) for item in value.split(",") if item.strip()]


def parse_skill_markdown(text: str) -> SkillDraft:
    """Read a `SKILL.md`; ValueError (pydantic's included) says what is wrong with it."""
    lines = text.replace("\r\n", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        raise ValueError("a SKILL.md starts with --- frontmatter")
    try:
        end = next(n for n in range(1, len(lines)) if lines[n].strip() == "---")
    except StopIteration:
        raise ValueError("the SKILL.md frontmatter is never closed with ---") from None
    fields: dict[str, str | list[str]] = {}
    key = None
    for line in lines[1:end]:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if line.lstrip().startswith("- ") and isinstance(fields.get(key), list):
            fields[key].append(_unquote(line.lstrip()[2:]))  # type: ignore[union-attr]
            continue
        key, sep, value = line.partition(":")
        if not sep:
            raise ValueError(f"a frontmatter line is not key: value: {line!r}")
        key = key.strip()
        fields[key] = _unquote(value) if value.strip() else []
    name = fields.get("name")
    if not isinstance(name, str) or not name:
        raise ValueError("a SKILL.md needs a name")
    targets = fields.get("targets", [])
    targets = _list(targets) if isinstance(targets, str) else targets
    draft: dict[str, object] = {
        "name": name,
        "slug": fields.get("slug") or slugify(name),
        "instructions": "\n".join(lines[end + 1 :]).strip(),
    }
    if targets:
        draft["targets"] = targets
    for optional in ("description", "template_id"):
        if isinstance(fields.get(optional), str) and fields[optional]:
            draft[optional] = fields[optional]
    return SkillDraft.model_validate(draft)


def render_skill_markdown(skill: SkillDraft) -> str:
    """The skill as a `SKILL.md`, for copy or export; parsing it gives the same skill back."""
    head = [f"name: {skill.name}"]
    if skill.description:
        head.append(f"description: {skill.description}")
    head += [f"slug: {skill.slug}", f"targets: [{', '.join(skill.targets)}]"]
    if skill.template_id:
        head.append(f"template_id: {skill.template_id}")
    return "---\n" + "\n".join(head) + "\n---\n\n" + skill.instructions + "\n"


def format_active_skills(
    skills: list[WorkspaceSkill], target: SkillTarget, max_chars: int = MAX_SKILL_PROMPT_CHARS
) -> str:
    """The enabled skills for one stage, newest first, as one prompt block within its budget.

    A skill that does not fit whole is left out; only a first one alone over budget is cut.
    """
    active = sorted(
        (s for s in skills if s.enabled and target in s.targets),
        key=lambda s: (-s.updated_at.timestamp(), s.slug),
    )
    text = ""
    for skill in active:
        block = f"### Skill: {skill.name}\n{skill.instructions}"
        joined = f"{text}\n\n{block}" if text else block
        if len(joined) > max_chars:
            return text or block[:max_chars]
        text = joined
    return text


def with_skills(prompt: str, skills_prompt: str) -> str:
    """The prompt followed by the skill block, or the prompt untouched when there is none."""
    return f"{prompt}\n\n{SKILLS_HEADING}\n{skills_prompt}" if skills_prompt else prompt
