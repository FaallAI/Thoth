"""Style harness runs: PostgreSQL on the shared editor pool, and an in-memory twin (phase 2).

Async methods reach the synchronous session through `asyncio.to_thread`, like the style template
repository. A run is always read through its workspace, so one workspace never sees another's.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from thoth_control_plane.domain.style_harness import MAX_EVENTS, HarnessEvent, StyleHarnessRun
from thoth_control_plane.infrastructure.editor_database import editor_sessions
from thoth_control_plane.infrastructure.editor_models import StyleHarnessRunRow


class StyleHarnessBusy(Exception):
    """The template already has a running run."""


#: A caller may not move a run to another workspace or give it another id.
_FIXED = frozenset({"run_id", "workspace_id"})


def _run(row: StyleHarnessRunRow) -> StyleHarnessRun:
    return StyleHarnessRun.model_validate(
        {column.name: getattr(row, column.name) for column in StyleHarnessRunRow.__table__.columns},
        strict=False,  # JSONB hands the log back as lists
    )


def _changes(fields: dict[str, Any]) -> dict[str, Any]:
    """The fields a caller may change, with the log as plain JSON."""
    changes = {key: value for key, value in fields.items() if key not in _FIXED}
    if "events" in changes:
        changes["events"] = [_event_json(event) for event in changes["events"]]
    return changes


def _event_json(event: HarnessEvent | dict[str, Any]) -> dict[str, Any]:
    return (
        event.model_dump(mode="json")
        if isinstance(event, HarnessEvent)
        else HarnessEvent.model_validate(event).model_dump(mode="json")
    )


class StyleHarnessRunRepository:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _create(self, run: StyleHarnessRun) -> None:
        values = {**run.model_dump(), "events": [_event_json(event) for event in run.events]}
        try:
            with editor_sessions(self._database_url).begin() as session:
                session.add(StyleHarnessRunRow(**values))
        except IntegrityError as error:  # the partial unique index: one running run per template
            raise StyleHarnessBusy() from error

    async def create(self, run: StyleHarnessRun) -> None:
        await asyncio.to_thread(self._create, run)

    def _one(self, workspace_id: str, run_id: str) -> StyleHarnessRun | None:
        query = select(StyleHarnessRunRow).where(
            StyleHarnessRunRow.workspace_id == workspace_id, StyleHarnessRunRow.run_id == run_id
        )
        with editor_sessions(self._database_url).begin() as session:
            row = session.scalars(query).one_or_none()
            return None if row is None else _run(row)

    async def get(self, workspace_id: str, run_id: str) -> StyleHarnessRun | None:
        return await asyncio.to_thread(self._one, workspace_id, run_id)

    def _list(
        self, workspace_id: str, template_id: str, running_only: bool, limit: int
    ) -> list[StyleHarnessRun]:
        query = select(StyleHarnessRunRow).where(
            StyleHarnessRunRow.workspace_id == workspace_id,
            StyleHarnessRunRow.template_id == template_id,
        )
        if running_only:
            query = query.where(StyleHarnessRunRow.status == "running")
        query = query.order_by(StyleHarnessRunRow.created_at.desc()).limit(limit)
        with editor_sessions(self._database_url).begin() as session:
            return [_run(row) for row in session.scalars(query)]

    async def running_for(self, workspace_id: str, template_id: str) -> StyleHarnessRun | None:
        found = await asyncio.to_thread(self._list, workspace_id, template_id, True, 1)
        return found[0] if found else None

    async def list_for_template(
        self, workspace_id: str, template_id: str, limit: int = 20
    ) -> list[StyleHarnessRun]:
        """Newest first."""
        return await asyncio.to_thread(self._list, workspace_id, template_id, False, limit)

    def _write(self, run_id: str, change: Any) -> None:
        with editor_sessions(self._database_url).begin() as session:
            row = session.get(StyleHarnessRunRow, run_id, with_for_update=True)
            if row is None:
                return
            for key, value in change(_run(row)).items():
                setattr(row, key, value)
            row.updated_at = datetime.now(UTC)

    async def append_events(self, run_id: str, events: Iterable[HarnessEvent]) -> None:
        """Add to the log, keeping the last `MAX_EVENTS`."""
        added = [_event_json(event) for event in events]

        def change(run: StyleHarnessRun) -> dict[str, Any]:
            kept = [_event_json(event) for event in run.events] + added
            return {"events": kept[-MAX_EVENTS:]}

        await asyncio.to_thread(self._write, run_id, change)

    async def update(self, run_id: str, /, **fields: Any) -> None:
        changes = _changes(fields)
        await asyncio.to_thread(self._write, run_id, lambda _run: changes)


class InMemoryStyleHarnessRunRepository:
    """The same behaviour over in-memory runs, for tests and installs without a database."""

    def __init__(self) -> None:
        self._runs: dict[str, StyleHarnessRun] = {}

    async def create(self, run: StyleHarnessRun) -> None:
        if run.status == "running" and any(
            r.status == "running" for r in self._of(run.workspace_id, run.template_id)
        ):
            raise StyleHarnessBusy()
        self._runs[run.run_id] = run

    async def get(self, workspace_id: str, run_id: str) -> StyleHarnessRun | None:
        run = self._runs.get(run_id)
        return run if run is not None and run.workspace_id == workspace_id else None

    def _of(self, workspace_id: str, template_id: str) -> list[StyleHarnessRun]:
        found = [
            run
            for run in self._runs.values()
            if run.workspace_id == workspace_id and run.template_id == template_id
        ]
        return sorted(found, key=lambda run: run.created_at, reverse=True)

    async def running_for(self, workspace_id: str, template_id: str) -> StyleHarnessRun | None:
        return next(
            (run for run in self._of(workspace_id, template_id) if run.status == "running"), None
        )

    async def list_for_template(
        self, workspace_id: str, template_id: str, limit: int = 20
    ) -> list[StyleHarnessRun]:
        return self._of(workspace_id, template_id)[:limit]

    async def append_events(self, run_id: str, events: Iterable[HarnessEvent]) -> None:
        run = self._runs.get(run_id)
        if run is not None:
            kept = (*run.events, *events)[-MAX_EVENTS:]
            await self.update(run_id, events=kept)

    async def update(self, run_id: str, /, **fields: Any) -> None:
        run = self._runs.get(run_id)
        if run is not None:
            changed = {k: v for k, v in fields.items() if k not in _FIXED}
            self._runs[run_id] = StyleHarnessRun.model_validate(
                {**dict(run), **changed, "updated_at": datetime.now(UTC)}
            )
