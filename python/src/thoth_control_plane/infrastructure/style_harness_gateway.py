"""Starts and cancels style harness runs on Temporal (phase 2, task 7)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
from thoth_control_plane.application.style_harness import StyleHarnessUnavailable
from thoth_control_plane.domain.style_harness import StyleHarnessInput, StyleHarnessRun


def _workflow_id(run_id: str) -> str:
    return f"style-harness/{run_id}"


class TemporalStyleHarnessGateway:
    def __init__(self, client: Any) -> None:
        self._client = client

    async def start(self, run: StyleHarnessRun) -> None:
        try:
            await self._client.start_workflow(
                "StyleHarnessWorkflow",
                StyleHarnessInput(run_id=run.run_id, workspace_id=run.workspace_id),
                id=_workflow_id(run.run_id),
                task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
                execution_timeout=timedelta(minutes=50),
                # The meter scope reads the workspace from here (activities/meter_scope.py).
                memo={"workspace_id": run.workspace_id},
            )
        except Exception as error:
            raise StyleHarnessUnavailable() from error

    async def cancel(self, run_id: str) -> None:
        try:
            await self._client.get_workflow_handle(_workflow_id(run_id)).cancel()
        except Exception as error:
            raise StyleHarnessUnavailable() from error
