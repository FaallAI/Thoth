"""Style harness runs on the migrated PostgreSQL schema (phase 2)."""

from __future__ import annotations

from datetime import timedelta

import pytest

from tests.domain.test_style_harness import NOW, make_run
from tests.postgres_support import DATABASE_URL, empty_tables, needs_postgres, reset_schema
from thoth_control_plane.domain.style_harness import MAX_EVENTS, HarnessEvent
from thoth_control_plane.infrastructure.style_harness_repository import StyleHarnessRunRepository

pytestmark = [needs_postgres, pytest.mark.asyncio]


@pytest.fixture(scope="module")
def migrated() -> None:
    reset_schema()


@pytest.fixture
def runs(migrated: None) -> StyleHarnessRunRepository:
    empty_tables()
    return StyleHarnessRunRepository(DATABASE_URL)


def event(n: int) -> HarnessEvent:
    return HarnessEvent(at=NOW, kind="tool", text=str(n), revision=n)


async def test_a_run_round_trips(runs: StyleHarnessRunRepository) -> None:
    run = make_run(events=(event(1),), preview={"caption": "export default 1"})
    await runs.create(run)
    got = await runs.get("ws_one", run.run_id)
    assert got is not None and got.events == run.events and got.preview == run.preview
    assert await runs.get("ws_two", run.run_id) is None


async def test_append_update_and_running_for(runs: StyleHarnessRunRepository) -> None:
    first = make_run(run_id="shr_" + "1" * 24)
    second = make_run(run_id="shr_" + "2" * 24, created_at=NOW + timedelta(seconds=1))
    await runs.create(first)
    await runs.create(second)
    await runs.append_events(first.run_id, [event(n) for n in range(MAX_EVENTS + 5)])
    await runs.update(first.run_id, status="finished", workspace_id="ws_two", spent_usd=0.5)
    got = await runs.get("ws_one", first.run_id)
    assert got is not None and got.status == "finished" and got.spent_usd == 0.5
    assert [e.text for e in got.events] == [str(n) for n in range(5, MAX_EVENTS + 5)]
    running = await runs.running_for("ws_one", first.template_id)
    assert running is not None and running.run_id == second.run_id
    listed = await runs.list_for_template("ws_one", first.template_id)
    assert [r.run_id for r in listed] == [second.run_id, first.run_id]
