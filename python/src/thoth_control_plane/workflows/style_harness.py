"""One style harness run as a workflow (phase 2, task 7).

The activity writes the run's end state itself; the workflow only closes a run the activity
could not: a crash, a timeout, a lost worker, or a cancel that lands before the activity starts
or while it writes its end state. Each leaves the row `running` otherwise.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy
from temporalio.exceptions import ActivityError, CancelledError
from temporalio.workflow import ActivityCancellationType

with workflow.unsafe.imports_passed_through():
    from thoth_control_plane.domain.style_harness import (
        STYLE_HARNESS_TASK_QUEUE,
        StyleHarnessInput,
    )


async def _close(request: StyleHarnessInput, status: str, code: str | None) -> None:
    """Mark the row, if it is still `running`. Scheduled after the workflow caught its own
    cancel, so the cancel no longer reaches it."""
    await workflow.execute_activity(
        "close_style_harness_run",
        args=[request, status, code],
        start_to_close_timeout=timedelta(seconds=30),
        retry_policy=RetryPolicy(maximum_attempts=5),
        task_queue=STYLE_HARNESS_TASK_QUEUE,
    )


@workflow.defn
class StyleHarnessWorkflow:
    """No retry: a second attempt would pay for the same turns again."""

    @workflow.run
    async def run(self, request: StyleHarnessInput) -> None:
        try:
            await workflow.execute_activity(
                "run_style_harness",
                request,
                # A run waiting this long for a worker fails inside the 60-minute execution.
                schedule_to_start_timeout=timedelta(minutes=10),
                start_to_close_timeout=timedelta(minutes=45),
                heartbeat_timeout=timedelta(minutes=2),
                retry_policy=RetryPolicy(maximum_attempts=1),
                cancellation_type=ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
                task_queue=STYLE_HARNESS_TASK_QUEUE,
            )
        except ActivityError as error:
            if isinstance(error.cause, CancelledError):
                await _close(request, "cancelled", None)
                raise
            await _close(request, "failed", "harness_interrupted")
        except asyncio.CancelledError:
            await _close(request, "cancelled", None)
            raise
