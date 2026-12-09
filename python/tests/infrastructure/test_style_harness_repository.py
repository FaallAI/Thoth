"""The in-memory style harness run repository (the Postgres one has its own test file)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from tests.domain.test_style_harness import NOW, make_run
from thoth_control_plane.domain.style_harness import MAX_EVENTS, HarnessEvent
from thoth_control_plane.infrastructure.style_harness_repository import (
    InMemoryStyleHarnessRunRepository,
)

pytestmark = pytest.mark.asyncio


def event(n: int) -> HarnessEvent:
    return HarnessEvent(at=NOW, kind="message", text=str(n))


async def test_a_run_round_trips_with_events_and_a_preview() -> None:
    runs = InMemoryStyleHarnessRunRepository()
    run = make_run(events=(event(1),), preview={"caption": "export default 1"})
    await runs.create(run)
    assert await runs.get("ws_one", run.run_id) == run


async def test_append_keeps_the_last_events_and_update_cannot_move_a_run() -> None:
    runs = InMemoryStyleHarnessRunRepository()
    run = make_run()
    await runs.create(run)
    await runs.append_events(run.run_id, [event(n) for n in range(MAX_EVENTS + 5)])
    await runs.update(run.run_id, status="finished", workspace_id="ws_two", run_id="x")
    got = await runs.get("ws_one", run.run_id)
    assert got is not None and got.status == "finished"
    assert [e.text for e in got.events] == [str(n) for n in range(5, MAX_EVENTS + 5)]
    assert got.updated_at > NOW


async def test_running_for_and_listing_are_scoped_and_newest_first() -> None:
    runs = InMemoryStyleHarnessRunRepository()
    old = make_run(run_id="shr_" + "1" * 24, status="finished")
    new = make_run(run_id="shr_" + "2" * 24, created_at=NOW + timedelta(seconds=1))
    other = make_run(run_id="shr_" + "3" * 24, workspace_id="ws_two")
    for run in (old, new, other):
        await runs.create(run)
    template = old.template_id
    running = await runs.running_for("ws_one", template)
    assert running is not None and running.run_id == new.run_id
    assert [r.run_id for r in await runs.list_for_template("ws_one", template)] == [
        new.run_id,
        old.run_id,
    ]
    assert await runs.get("ws_one", other.run_id) is None
    assert await runs.running_for("ws_three", template) is None
    assert datetime.now(UTC) > NOW


async def test_a_second_running_run_for_a_template_is_refused() -> None:
    from thoth_control_plane.infrastructure.style_harness_repository import StyleHarnessBusy

    runs = InMemoryStyleHarnessRunRepository()
    await runs.create(make_run())
    with pytest.raises(StyleHarnessBusy):
        await runs.create(make_run(run_id="shr_" + "b" * 24))
    await runs.update("shr_" + "a" * 24, status="finished")
    await runs.create(make_run(run_id="shr_" + "b" * 24))
