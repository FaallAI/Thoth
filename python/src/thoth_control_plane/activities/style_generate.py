"""Prompt to template's provider call, inside the worker that holds the credentials (spec
2026-11-29, 4.2)."""

from __future__ import annotations

import asyncio

from temporalio import activity

from thoth_control_plane import metering
from thoth_control_plane.activities.prompt_proposal import _safe_failure_code
from thoth_control_plane.domain.style_generate import StyleGenerateInput, StyleGenerateOutput


class StyleGenerateActivity:
    """One provider call; the answer's JSON object, or a safe failure code."""

    def __init__(self, *, provider: object) -> None:
        self._provider = provider

    @activity.defn(name="run_style_generate")
    async def run(self, request: StyleGenerateInput) -> StyleGenerateOutput:
        # The call is the project's workspace's model use.
        scope = await asyncio.to_thread(metering.project_scope, request.project_id)
        with metering.scoped(scope):
            try:
                answer = await self._provider.complete_json(  # type: ignore[attr-defined]
                    provider_id=request.provider_id,
                    model_id=request.model_id,
                    system=request.system,
                    user=request.user,
                )
            except Exception as error:
                return StyleGenerateOutput(code=_safe_failure_code(error))  # type: ignore[arg-type]
        if not isinstance(answer, dict):
            return StyleGenerateOutput(code="invalid_provider_output")
        return StyleGenerateOutput(data=answer)
