"""Runs one prompt-to-template workflow and waits for it (spec 2026-11-29, 4.2)."""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

from temporalio.client import Client

from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
from thoth_control_plane.application.style_generator import StyleGenerateUnavailable
from thoth_control_plane.domain.style_generate import StyleGenerateInput, StyleGenerateOutput


class TemporalStyleGenerateGateway:
    def __init__(self, client: Client) -> None:
        self._client = client

    async def generate(self, request: StyleGenerateInput) -> StyleGenerateOutput:
        try:
            result = await self._client.execute_workflow(
                "StyleGenerateWorkflow",
                request,
                id=f"style-generate/{uuid4().hex}",
                task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
                execution_timeout=timedelta(seconds=75),
                result_type=StyleGenerateOutput,
            )
        except Exception as error:
            raise StyleGenerateUnavailable() from error
        return StyleGenerateOutput.model_validate(result)
