"""Acquisition with source accounts: the platform's mode decides when a session is used.

- `anonymous`: never.
- `always`: lease an account; run anonymously and say so when none is available.
- `fallback`: run anonymously; when that is blocked or meets a login wall, lease one account
  and run once more with it.

When the account's proxy refuses (spec 2026-11-30), the proxy is tested once: a failing proxy is
marked and the account left alone, and the run falls back to its signed-out result.

The leased account is always released, with the outcome its acquisition earned. An account
store that fails never fails acquisition: it runs anonymously and a `warn` says why. Logs and
results carry enums only, never an account, a label, or a proxy.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from functools import partial
from pathlib import Path

from thoth_control_plane.acquisition.accounts.access import SessionAccess
from thoth_control_plane.acquisition.accounts.policy import Outcome
from thoth_control_plane.acquisition.accounts.profiles import AccountProfiles, leased_access
from thoth_control_plane.acquisition.accounts.proxy_check import check_proxy
from thoth_control_plane.acquisition.models import AccountUse, AcquisitionReason, AcquisitionResult
from thoth_control_plane.acquisition.platforms import platform_of
from thoth_control_plane.infrastructure.source_account_store import (
    AccountLease,
    QuotaReached,
    SourceAccountStore,
)

logger = logging.getLogger(__name__)

Acquire = Callable[[str, str, Path, SessionAccess | None], Awaitable[AcquisitionResult]]
Runner = Callable[[str, str, Path], Awaitable[AcquisitionResult]]
Check = Callable[[str], Awaitable[str]]
BLOCKED_CODES = frozenset({"request_blocked", "headless_blocked"})


def account_outcome(result: AcquisitionResult) -> Outcome | None:
    """What `result` says about the session; None leaves the account's health alone."""
    if result.failure is None:
        return "success"
    if AcquisitionReason.LOGIN_WALL in {attempt.reason for attempt in result.failure.attempts}:
        return "login_wall"
    if result.failure.code == "proxy_failed":
        return "proxy_failed"
    if result.failure.code == "cdn_rate_limited":
        return "rate_limited"
    if result.failure.code in BLOCKED_CODES:
        return "blocked"
    return None


async def _lease(store: SourceAccountStore, platform: str) -> AccountLease | None:
    try:
        # Card crops stay on Scrapling and Patchright whatever the platform's engine (3.4).
        return await asyncio.to_thread(store.lease, platform, "patchright")  # type: ignore[arg-type]
    except QuotaReached:
        raise
    except Exception:
        logger.warning("source account lease unavailable; acquisition runs anonymously")
        return None


async def proxy_verdict(check: Check, lease: AccountLease) -> str | None:
    """The failing proxy's test result, or None when it passes (a blip) or there is none."""
    if not lease.access.proxy:
        return None
    verdict = await check(lease.access.proxy)
    return None if verdict == "ok" else verdict


async def _release(
    store: SourceAccountStore,
    lease: AccountLease,
    outcome: Outcome | None,
    proxy_result: str | None = None,
) -> None:
    try:
        extra = {"proxy_result": proxy_result, "proxy_id": lease.proxy_id} if proxy_result else {}
        await asyncio.to_thread(
            partial(store.report, **extra),  # type: ignore[arg-type]
            lease.account_id,
            outcome,
            lease.leased_until,
        )
    except Exception:
        logger.warning("source account release failed; its lease expires on its own")


def account_runner(
    store: SourceAccountStore | None,
    acquire: Acquire,
    profiles: AccountProfiles | None = None,
    *,
    check: Check = check_proxy,
) -> Runner:
    async def run(workflow_id: str, source_url: str, artifact_root: Path) -> AcquisitionResult:
        async def attempt(access: SessionAccess | None) -> AcquisitionResult:
            return await acquire(workflow_id, source_url, artifact_root, access)

        platform = platform_of(source_url)
        if store is None or platform is None:
            return await attempt(None)
        try:
            mode = (await asyncio.to_thread(store.policy, platform)).mode  # type: ignore[arg-type]
        except Exception:
            logger.warning("source account policy unavailable; acquisition runs anonymously")
            return await attempt(None)
        if mode == "anonymous":
            return await attempt(None)
        anonymous: AcquisitionResult | None = None
        if mode == "fallback":
            anonymous = await attempt(None)
            # A post withheld from signed-out visitors is worth an account too (spec 2026-11-30).
            gated = anonymous.failure is not None and anonymous.failure.code == "content_gated"
            if not gated and account_outcome(anonymous) not in ("blocked", "login_wall"):
                return anonymous
        quota_exhausted = False
        try:
            lease = await _lease(store, platform)
        except QuotaReached:
            lease, quota_exhausted = None, True
            logger.info("source account quota reached platform=%s", platform)
        if lease is None:
            result = anonymous if anonymous is not None else await attempt(None)
            logger.info("no source account available platform=%s mode=%s", platform, mode)
            return result.model_copy(
                update={
                    "account": AccountUse(
                        used=False, no_account_available=True, quota_exhausted=quota_exhausted
                    )
                }
            )
        outcome: Outcome | None = None
        proxy_result: str | None = None
        try:
            async with leased_access(profiles, lease) as access:
                result = await attempt(access)
            outcome = account_outcome(result)
            if outcome == "proxy_failed":
                proxy_result = await proxy_verdict(check, lease)
                outcome = "proxy_failed" if proxy_result else None
        finally:
            await _release(store, lease, outcome, proxy_result)
        logger.info("source account used platform=%s outcome=%s", platform, outcome or "none")
        if account_outcome(result) == "proxy_failed":
            # The proxy never reached the site: the run stands on its signed-out result.
            result = anonymous if anonymous is not None else await attempt(None)
        return result.model_copy(update={"account": AccountUse(used=True, outcome=outcome)})

    return run
