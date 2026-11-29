"""Prompt to template (spec 2026-11-29, 4.2): what crosses the activity boundary, no credential.

The model answers with a template's JSON; the control plane validates it as a `StyleTemplate`
and returns it unsaved.
"""

from __future__ import annotations

from typing import Annotated, Any

from pydantic import Field

from thoth_control_plane.domain.models import OpaqueId, ProjectId, StrictModel
from thoth_control_plane.domain.story_assist import AssistFailure


class StyleGenerateRequest(StrictModel):
    project_id: ProjectId
    prompt: Annotated[str, Field(min_length=1, max_length=2_000)]
    #: The template the new one starts from; Style A when none is named.
    base_template_id: OpaqueId | None = None


class StyleGenerateInput(StrictModel):
    project_id: ProjectId
    provider_id: str
    model_id: str
    #: Room for the field guide and the base template's JSON, a 12,000-character starter too.
    system: Annotated[str, Field(min_length=1, max_length=24_000)]
    user: Annotated[str, Field(min_length=1, max_length=12_000)]


class StyleGenerateOutput(StrictModel):
    data: dict[str, Any] | None = None
    code: AssistFailure | None = None
