"""One prompt-to-template call as a short workflow the API waits on (spec 2026-11-29, 4.2)."""

from __future__ import annotations

from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy

with workflow.unsafe.imports_passed_through():
    from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
    from thoth_control_plane.domain.style_generate import (
        StyleGenerateInput,
        StyleGenerateOutput,
    )


@workflow.defn
class StyleGenerateWorkflow:
    """No retry: a person is waiting, and the activity reports failures as codes."""

    @workflow.run
    async def run(self, request: StyleGenerateInput) -> StyleGenerateOutput:
        result: StyleGenerateOutput = await workflow.execute_activity(
            "run_style_generate",
            request,
            result_type=StyleGenerateOutput,
            start_to_close_timeout=timedelta(seconds=60),
            retry_policy=RetryPolicy(maximum_attempts=1),
            task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
        )
        return StyleGenerateOutput.model_validate(result.model_dump(mode="json"))
