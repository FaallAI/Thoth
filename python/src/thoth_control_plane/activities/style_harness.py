"""The style harness run inside the worker that holds the provider credentials (phase 2, task 7).

Cancellation arrives through the heartbeat: a background beat keeps it flowing while a probe or a
model call runs for minutes.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from temporalio import activity

from thoth_control_plane import metering
from thoth_control_plane.activities.media_scratch import heartbeating
from thoth_control_plane.application.style_harness import ModelCritic, Spend, run_harness
from thoth_control_plane.application.style_harness_tools import HarnessSession
from thoth_control_plane.domain.style_harness import HarnessEvent, StyleHarnessInput, prices_for

logger = logging.getLogger(__name__)

HEARTBEAT_SECONDS = 20.0


async def _beat() -> None:
    while True:
        activity.heartbeat()
        await asyncio.sleep(HEARTBEAT_SECONDS)


class StyleHarnessActivities:
    def __init__(
        self,
        *,
        templates: Any,
        runs: Any,
        provider: Any,
        usage: Any | None,
        wait: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._templates = templates
        self._wait = wait  # a busy sandbox's backoff; the background beat runs through it
        self._runs = runs
        self._provider = provider
        self._usage = usage

    async def _prices(self) -> dict[tuple[str, str, str], float]:
        if self._usage is None:
            return {}
        rows = await asyncio.to_thread(self._usage.prices)
        return {(row.kind, row.key, row.unit): row.usd_per_unit for row in rows}

    @activity.defn(name="run_style_harness")
    async def run(self, request: StyleHarnessInput) -> None:
        run = await self._runs.get(request.workspace_id, request.run_id)
        if run is None or run.status != "running":
            logger.warning("style harness run=%s is not running; nothing to do", request.run_id)
            return
        prices = prices_for(run.model_id, await self._prices())
        if prices is None:
            logger.warning("style harness run=%s has no token price", run.run_id)
            await self._runs.update(
                run.run_id, status="failed", failure_code="style_harness_unpriced"
            )
            return
        # The memo's workspace, as the meter scope interceptor would read it.
        scope = metering.workflow_scope(activity.info().workflow_id, request.workspace_id)
        events: list[HarnessEvent] = []
        spend = Spend(run.spent_usd)
        chat = self._provider.chat
        critic = ModelCritic(chat, run.provider_id, run.model_id, prices, spend)
        logger.info("style harness run=%s started", run.run_id)
        with metering.scoped(scope):
            async with heartbeating(_beat):
                try:
                    session = await HarnessSession.open(
                        request.workspace_id,
                        run,
                        self._templates,
                        critic,
                        events.append,
                        wait=self._wait,
                    )
                except asyncio.CancelledError:
                    await self._runs.update(run.run_id, status="cancelled")
                    raise
                await run_harness(
                    run,
                    session,
                    chat,
                    prices,
                    self._runs,
                    activity.heartbeat,
                    events=events,
                    spend=spend,
                )

    @activity.defn(name="close_style_harness_run")
    async def close(self, request: StyleHarnessInput, status: str, code: str | None) -> None:
        """Close a run its activity left `running`: a crash, a timeout, a lost worker, or a
        cancel before it started or while it wrote its end state."""
        run = await self._runs.get(request.workspace_id, request.run_id)
        if run is not None and run.status == "running":
            logger.warning("style harness run=%s closed %s", run.run_id, status)
            await self._runs.update(run.run_id, status=status, failure_code=code)
