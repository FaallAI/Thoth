"""One style harness run as a workflow (phase 2, task 7).

The activity writes the run's end state itself; the workflow only closes a run the activity
could not: a crash, a timeout or a lost worker leaves it `running` otherwise.
"""

from __future__ import annotations

from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy
from temporalio.exceptions import ActivityError, CancelledError
from temporalio.workflow import ActivityCancellationType

with workflow.unsafe.imports_passed_through():
    from thoth_control_plane.activities.prompt_proposal import PROMPT_PROPOSAL_TASK_QUEUE
    from thoth_control_plane.domain.style_harness import StyleHarnessInput


@workflow.defn
class StyleHarnessWorkflow:
    """No retry: a second attempt would pay for the same turns again."""

    @workflow.run
    async def run(self, request: StyleHarnessInput) -> None:
        try:
            await workflow.execute_activity(
                "run_style_harness",
                request,
                start_to_close_timeout=timedelta(minutes=45),
                heartbeat_timeout=timedelta(minutes=2),
                retry_policy=RetryPolicy(maximum_attempts=1),
                cancellation_type=ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
                task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
            )
        except ActivityError as error:
            if isinstance(error.cause, CancelledError):
                raise
            await workflow.execute_activity(
                "fail_style_harness_run",
                args=[request, "harness_interrupted"],
                start_to_close_timeout=timedelta(seconds=30),
                retry_policy=RetryPolicy(maximum_attempts=5),
                task_queue=PROMPT_PROPOSAL_TASK_QUEUE,
            )
