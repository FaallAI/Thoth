"""The style harness workflow (phase 2, task 7): interrupted runs and cancellation."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import timedelta
from types import SimpleNamespace

import pytest
import pytest_asyncio
from temporalio import activity
from temporalio.client import WorkflowFailureError
from temporalio.contrib.pydantic import pydantic_data_converter
from temporalio.testing import WorkflowEnvironment
from temporalio.worker import Worker

from tests.application.test_style_harness_tools import RUN
from tests.application.test_style_slot_service import WS, body
from thoth_control_plane.activities.style_harness import StyleHarnessActivities
from thoth_control_plane.application.style_harness import StyleHarnessUnavailable
from thoth_control_plane.application.styles import StyleTemplateService
from thoth_control_plane.domain.style_harness import STYLE_HARNESS_TASK_QUEUE, StyleHarnessInput
from thoth_control_plane.infrastructure.style_harness_gateway import TemporalStyleHarnessGateway
from thoth_control_plane.infrastructure.style_harness_repository import (
    InMemoryStyleHarnessRunRepository,
)
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)
from thoth_control_plane.workflows.style_harness import StyleHarnessWorkflow


class Usage:
    def prices(self) -> list:
        return [
            SimpleNamespace(kind="provider_call", key="*", unit=unit, usd_per_unit=1e-6)
            for unit in ("token_in", "token_out")
        ]


class StuckProvider:
    """A model call that never answers; it heartbeats so the cancel can reach the activity."""

    def __init__(self) -> None:
        self.started = asyncio.Event()

    async def chat(self, **kwargs):
        self.started.set()
        while True:
            activity.heartbeat()
            await asyncio.sleep(0.05)


@pytest_asyncio.fixture
async def env() -> AsyncIterator[WorkflowEnvironment]:
    environment = await WorkflowEnvironment.start_time_skipping(
        data_converter=pydantic_data_converter
    )
    try:
        yield environment
    finally:
        await environment.shutdown()


async def stored_run(runs, template_id: str):
    run = RUN.model_copy(update={"workspace_id": WS, "template_id": template_id})
    await runs.create(run)
    return run


def worker(env, activities: list, workflows: list | None = None) -> Worker:
    return Worker(
        env.client,
        task_queue=STYLE_HARNESS_TASK_QUEUE,
        workflows=[StyleHarnessWorkflow] if workflows is None else workflows,
        activities=activities,
        max_heartbeat_throttle_interval=timedelta(milliseconds=50),
        default_heartbeat_throttle_interval=timedelta(milliseconds=50),
    )


async def test_an_activity_that_raises_marks_the_run_interrupted(env) -> None:
    runs = InMemoryStyleHarnessRunRepository()
    run = await stored_run(runs, "tpl_x")
    harness = StyleHarnessActivities(templates=None, runs=runs, provider=None, usage=Usage())

    @activity.defn(name="run_style_harness")
    async def broken(request: StyleHarnessInput) -> None:
        raise RuntimeError("worker lost its database")

    async with worker(env, [broken, harness.close]):
        await env.client.execute_workflow(
            StyleHarnessWorkflow.run,
            StyleHarnessInput(run_id=run.run_id, workspace_id=WS),
            id=f"style-harness/{run.run_id}",
            task_queue=STYLE_HARNESS_TASK_QUEUE,
        )

    done = await runs.get(WS, run.run_id)
    assert (done.status, done.failure_code) == ("failed", "harness_interrupted")


async def test_a_cancel_reaches_the_activity_and_the_run_ends_cancelled(env) -> None:
    templates = StyleTemplateService(MemoryStyleTemplateRepository())
    made = await templates.create(WS, body())
    runs = InMemoryStyleHarnessRunRepository()
    run = await stored_run(runs, made.template_id)
    provider = StuckProvider()
    harness = StyleHarnessActivities(
        templates=templates, runs=runs, provider=provider, usage=Usage()
    )

    async with worker(env, [harness.run, harness.close]):
        handle = await env.client.start_workflow(
            StyleHarnessWorkflow.run,
            StyleHarnessInput(run_id=run.run_id, workspace_id=WS),
            id=f"style-harness/{run.run_id}",
            task_queue=STYLE_HARNESS_TASK_QUEUE,
            memo={"workspace_id": WS},
        )
        await asyncio.wait_for(provider.started.wait(), 10)
        await handle.cancel()
        with pytest.raises(WorkflowFailureError):
            await handle.result()

    done = await runs.get(WS, run.run_id)
    assert done.status == "cancelled" and done.failure_code is None


async def test_a_cancel_before_the_activity_starts_ends_the_run_cancelled(env) -> None:
    runs = InMemoryStyleHarnessRunRepository()
    run = await stored_run(runs, "tpl_x")
    harness = StyleHarnessActivities(templates=None, runs=runs, provider=None, usage=Usage())

    # No activity worker yet: the run activity is scheduled and never starts.
    async with worker(env, []):
        handle = await env.client.start_workflow(
            StyleHarnessWorkflow.run,
            StyleHarnessInput(run_id=run.run_id, workspace_id=WS),
            id=f"style-harness/{run.run_id}",
            task_queue=STYLE_HARNESS_TASK_QUEUE,
        )

        async def pending() -> list[str]:
            described = (await handle.describe()).raw_description
            return [a.activity_type.name for a in described.pending_activities]

        async def wait_pending(name: str) -> None:
            for _ in range(200):
                if await pending() == [name]:
                    return
                await asyncio.sleep(0.05)
            raise AssertionError(await pending())

        await wait_pending("run_style_harness")
        await handle.cancel()
        # The run activity never started; only the cleanup is left for a worker to pick up.
        await wait_pending("close_style_harness_run")
        async with worker(env, [harness.run, harness.close], workflows=[]):
            with pytest.raises(WorkflowFailureError):
                await handle.result()

    done = await runs.get(WS, run.run_id)
    assert done.status == "cancelled" and done.failure_code is None


class EndBlocks(InMemoryStyleHarnessRunRepository):
    """The first end-state write hangs, heartbeating, so a cancel lands inside `end()`."""

    def __init__(self) -> None:
        super().__init__()
        self.ending = asyncio.Event()

    async def update(self, run_id: str, /, **fields) -> None:
        if "status" in fields and not self.ending.is_set():
            self.ending.set()
            while True:
                activity.heartbeat()
                await asyncio.sleep(0.05)
        await super().update(run_id, **fields)


class FinishingProvider:
    async def chat(self, **kwargs):
        from thoth_control_plane.domain.style_harness import ChatTurn, ToolCall

        call = ToolCall(call_id="c0", name="finish", arguments='{"summary": "done"}')
        return ChatTurn(tool_calls=(call,), tokens_in=1, tokens_out=1)


async def test_a_cancel_during_the_end_write_ends_the_run_cancelled(env) -> None:
    templates = StyleTemplateService(MemoryStyleTemplateRepository())
    made = await templates.create(WS, body())
    runs = EndBlocks()
    run = await stored_run(runs, made.template_id)
    harness = StyleHarnessActivities(
        templates=templates, runs=runs, provider=FinishingProvider(), usage=Usage()
    )

    async with worker(env, [harness.run, harness.close]):
        handle = await env.client.start_workflow(
            StyleHarnessWorkflow.run,
            StyleHarnessInput(run_id=run.run_id, workspace_id=WS),
            id=f"style-harness/{run.run_id}",
            task_queue=STYLE_HARNESS_TASK_QUEUE,
        )
        await asyncio.wait_for(runs.ending.wait(), 10)
        assert (await runs.get(WS, run.run_id)).status == "running"
        await handle.cancel()
        with pytest.raises(WorkflowFailureError):
            await handle.result()

    done = await runs.get(WS, run.run_id)
    assert done.status == "cancelled" and done.failure_code is None


async def test_an_unpriced_model_fails_the_run(env) -> None:
    class NoPrices:
        def prices(self) -> list:
            return []

    runs = InMemoryStyleHarnessRunRepository()
    run = await stored_run(runs, "tpl_x")
    harness = StyleHarnessActivities(templates=None, runs=runs, provider=None, usage=NoPrices())

    async with worker(env, [harness.run, harness.close]):
        await env.client.execute_workflow(
            StyleHarnessWorkflow.run,
            StyleHarnessInput(run_id=run.run_id, workspace_id=WS),
            id=f"style-harness/{run.run_id}",
            task_queue=STYLE_HARNESS_TASK_QUEUE,
        )

    done = await runs.get(WS, run.run_id)
    assert (done.status, done.failure_code) == ("failed", "style_harness_unpriced")


# The gateway.


class Client:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.started: list = []
        self.cancelled: list = []

    async def start_workflow(self, workflow, request, **options):
        if self.fail:
            raise RuntimeError("temporal down")
        self.started.append((workflow, request, options))

    def get_workflow_handle(self, workflow_id):
        if self.fail:
            raise RuntimeError("temporal down")
        client = self

        class Handle:
            async def cancel(self) -> None:
                client.cancelled.append(workflow_id)

        return Handle()


async def test_the_gateway_starts_and_cancels_the_workflow() -> None:
    client = Client()
    gateway = TemporalStyleHarnessGateway(client)

    await gateway.start(RUN)
    await gateway.cancel(RUN.run_id)

    workflow, request, options = client.started[0]
    assert workflow == "StyleHarnessWorkflow"
    assert request == StyleHarnessInput(run_id=RUN.run_id, workspace_id="ws_a")
    assert options["id"] == f"style-harness/{RUN.run_id}"
    assert options["memo"] == {"workspace_id": "ws_a"}
    assert options["task_queue"] == STYLE_HARNESS_TASK_QUEUE
    assert options["execution_timeout"] == timedelta(minutes=60)
    assert client.cancelled == [f"style-harness/{RUN.run_id}"]


async def test_the_gateway_maps_a_temporal_error_to_unavailable() -> None:
    gateway = TemporalStyleHarnessGateway(Client(fail=True))
    with pytest.raises(StyleHarnessUnavailable):
        await gateway.start(RUN)
    with pytest.raises(StyleHarnessUnavailable):
        await gateway.cancel(RUN.run_id)


def test_the_workflow_runs_the_activity_once_with_a_heartbeat() -> None:
    import inspect

    source = inspect.getsource(StyleHarnessWorkflow)
    assert "start_to_close_timeout=timedelta(minutes=45)" in source
    assert "schedule_to_start_timeout=timedelta(minutes=10)" in source
    assert "heartbeat_timeout=timedelta(minutes=2)" in source
    assert "RetryPolicy(maximum_attempts=1)" in source
    assert "WAIT_CANCELLATION_COMPLETED" in source


def test_the_harness_has_its_own_worker_and_queue(monkeypatch) -> None:
    import thoth_control_plane.worker as worker_module
    from thoth_control_plane.config import Settings

    built: dict = {}
    monkeypatch.setattr(worker_module, "Worker", lambda client, **options: built.update(options))

    worker_module.build_style_harness_worker(
        client=None, settings=Settings(THOTH_CONTROL_PLANE_API_KEY="k")
    )

    assert STYLE_HARNESS_TASK_QUEUE == "thoth-style-harness"
    assert built["task_queue"] == STYLE_HARNESS_TASK_QUEUE
    assert built["workflows"] == [StyleHarnessWorkflow]
    assert built["max_concurrent_activities"] == 2
    assert {a.__temporal_activity_definition.name for a in built["activities"]} == {
        "run_style_harness",
        "close_style_harness_run",
    }
    # A non-streamed 6-8k-token turn can outlast the default 120 s request timeout.
    assert built["activities"][0].__self__._provider.request_timeout_seconds == 300

    built.clear()
    worker_module.build_prompt_proposal_worker(
        client=None, settings=Settings(THOTH_CONTROL_PLANE_API_KEY="k")
    )
    assert StyleHarnessWorkflow not in built["workflows"]
    assert built["max_concurrent_activities"] == 1


async def test_the_heartbeat_runs_while_a_busy_sandbox_is_waited_on(monkeypatch) -> None:
    from temporalio.testing import ActivityEnvironment

    import thoth_control_plane.activities.style_harness as module
    from thoth_control_plane.domain.style_harness import ChatTurn, ToolCall
    from thoth_control_plane.infrastructure.style_sandbox_gateway import StyleProbeBusy

    monkeypatch.setattr(module, "HEARTBEAT_SECONDS", 0.01)

    class BusySandbox:
        def __init__(self) -> None:
            self.calls = 0

        async def check(self, modules):
            self.calls += 1
            if self.calls <= 2:
                raise StyleProbeBusy()
            return {n: {"ok": True, "errors": [], "previewJs": "js"} for n in modules}

    class Scripted:
        def __init__(self) -> None:
            self.turns = [("check", "{}"), ("finish", '{"summary": "ok"}')]

        async def chat(self, **kwargs):
            name, arguments = self.turns.pop(0)
            call = ToolCall(call_id="c", name=name, arguments=arguments)
            return ChatTurn(tool_calls=(call,), tokens_in=1, tokens_out=1)

    beats: list = []
    during: list[int] = []

    async def wait(seconds: float) -> None:
        before = len(beats)
        await asyncio.sleep(0.1)
        during.append(len(beats) - before)

    templates = StyleTemplateService(MemoryStyleTemplateRepository(), BusySandbox())
    made = await templates.create(WS, body())
    runs = InMemoryStyleHarnessRunRepository()
    run = await stored_run(runs, made.template_id)
    harness = StyleHarnessActivities(
        templates=templates, runs=runs, provider=Scripted(), usage=Usage(), wait=wait
    )
    environment = ActivityEnvironment()
    environment.on_heartbeat = lambda *details: beats.append(details)

    await environment.run(harness.run, StyleHarnessInput(run_id=run.run_id, workspace_id=WS))

    done = await runs.get(WS, run.run_id)
    assert done.status == "finished" and done.preview == {"caption": "js"}
    assert len(during) == 2 and all(count > 0 for count in during)
