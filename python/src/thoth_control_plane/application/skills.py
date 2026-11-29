"""Workspace skills for the AI stages (spec 2026-11-29, 4.3).

An AI stage reads its workspace's enabled skills as one prompt block within its budget. A skill
store that cannot answer leaves the stage as it was, never failed.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from thoth_control_plane.domain.skills import (
    MAX_SKILL_PROMPT_CHARS,
    SkillTarget,
    format_active_skills,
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
