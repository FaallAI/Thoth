"""The Stage 3 profile discoverers behind one call, with a source account when needed.

The platform's access mode decides, as it does for acquisition (operator, 2026-10-09):
`anonymous` never leases; `always` leases first and runs anonymously when no account is
free; `fallback` runs anonymously and leases once when the platform answered with a captcha
or a block. TikTok profile pages captcha an anonymous browser, so they need an account.
Threads has no profile discovery yet.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
import tempfile
from collections.abc import Callable, Mapping
from functools import partial
from pathlib import Path
from typing import Any, Protocol

from thoth_control_plane.acquisition.accounts.access import SessionAccess
from thoth_control_plane.acquisition.accounts.policy import Mode, Outcome
from thoth_control_plane.acquisition.accounts.profiles import AccountProfiles
from thoth_control_plane.acquisition.accounts.proxy_check import check_proxy
from thoth_control_plane.acquisition.accounts.runner import Check, proxy_verdict
from thoth_control_plane.acquisition.models import (
    DiscoveredPhoto,
    DiscoveredVideo,
    DiscoveryReason,
    DiscoveryResult,
    KeywordDiscovery,
    ProfileDiscovery,
)
from thoth_control_plane.attribution.adapters.frames import ToolMissing
from thoth_control_plane.attribution.models import Platform
from thoth_control_plane.infrastructure.source_account_store import (
    AccountLease,
    QuotaReached,
    SourceAccountStore,
)

logger = logging.getLogger(__name__)

PROFILE_LIMIT = 30
RETRY_REASONS = frozenset(
    {DiscoveryReason.CAPTCHA, DiscoveryReason.BLOCKED, DiscoveryReason.CHALLENGE}
)
# Spec 2026-10-13 (account safety): a warning or captcha to a signed-in session cools it down.
CHALLENGE_REASONS = frozenset({DiscoveryReason.CHALLENGE, DiscoveryReason.CAPTCHA})
# X shows about 5 posts signed out; a signed-in listing is fuller. Operator, 2026-10-13: where
# signed out is weaker, use the login with its proxy.
THIN_LISTING = 10
# Platforms whose listings never need an account: X goes through FxEmbed (spec 2026-10-23).
ACCOUNT_FREE = frozenset({"x"})
DiscoveryFactory = Callable[[SessionAccess | None, Path], Any]


class AccountLeases(Protocol):
    async def mode(self, platform: Platform) -> Mode: ...

    async def lease(self, platform: Platform) -> AccountLease | None: ...

    async def release(
        self, lease: AccountLease, outcome: Outcome | None, proxy_result: str | None = None
    ) -> None: ...


class StoreLeases:
    """Leases from the source-account store; a store failure means "no account".

    With profiles, a lease carries its engine's profile unpacked, and the release seals it.
    """

    def __init__(self, store: SourceAccountStore, profiles: AccountProfiles | None = None) -> None:
        self._store = store
        self._profiles = profiles
        self._open: dict[str, Path] = {}

    async def mode(self, platform: Platform) -> Mode:
        try:
            return (await asyncio.to_thread(self._store.policy, platform)).mode
        except Exception:
            logger.warning("source account policy unavailable; discovery runs anonymously")
            return "anonymous"

    async def lease(self, platform: Platform) -> AccountLease | None:
        try:
            lease = await asyncio.to_thread(self._store.lease, platform)
        except ToolMissing:
            raise  # a required tool is an explicit error, never "no account"
        except QuotaReached:
            logger.info("source account quota reached; discovery runs anonymously")
            return None
        except Exception:
            logger.warning("source account lease unavailable; discovery runs anonymously")
            return None
        if lease is None or self._profiles is None:
            return lease
        directory = await asyncio.to_thread(
            self._profiles.unseal, lease.account_id, lease.access.engine
        )
        self._open[lease.account_id] = directory
        access = dataclasses.replace(lease.access, profile_dir=directory)
        return dataclasses.replace(lease, access=access)

    async def release(
        self, lease: AccountLease, outcome: Outcome | None, proxy_result: str | None = None
    ) -> None:
        directory = self._open.pop(lease.account_id, None)
        try:
            if directory is not None and self._profiles is not None:
                await asyncio.to_thread(
                    self._profiles.seal, lease.account_id, directory, lease.access.engine
                )
        finally:  # the outcome is reported even when sealing fails
            await self._report(lease, outcome, proxy_result)

    async def _report(
        self, lease: AccountLease, outcome: Outcome | None, proxy_result: str | None
    ) -> None:
        try:
            extra = (
                {"proxy_result": proxy_result, "proxy_id": lease.proxy_id} if proxy_result else {}
            )
            await asyncio.to_thread(
                partial(self._store.report, **extra),  # type: ignore[arg-type]
                lease.account_id,
                outcome,
                lease.leased_until,
            )
        except Exception:
            logger.warning("source account release failed; its lease expires on its own")


def _tiktok(access: SessionAccess | None, scratch: Path) -> Any:
    from thoth_control_plane.acquisition.discovery import ScraplingDiscoveryBrowser
    from thoth_control_plane.acquisition.registry import _browser_factory

    return ScraplingDiscoveryBrowser(_browser_factory(access))


def _instagram(access: SessionAccess | None, scratch: Path) -> Any:
    from thoth_control_plane.acquisition.instagram_discovery import InstagramProfileDiscovery
    from thoth_control_plane.acquisition.instagram_service import InstagramRequestFetcher
    from thoth_control_plane.acquisition.registry import _request_get

    if access is not None:
        # Signed in, the reels tab lists far more than the anonymous 12-post grid (Task 16).
        from thoth_control_plane.acquisition.instagram_reels import InstagramReelsDiscovery

        return InstagramReelsDiscovery(access)
    return InstagramProfileDiscovery(InstagramRequestFetcher(_request_get(access)))


def _x(access: SessionAccess | None, scratch: Path) -> Any:
    # FxEmbed lists X profiles signed out; an account would add nothing (spec 2026-10-23).
    from thoth_control_plane.acquisition.x_discovery import XProfileDiscovery

    return XProfileDiscovery()


def _youtube(access: SessionAccess | None, scratch: Path) -> Any:
    from thoth_control_plane.acquisition.registry import _yt_dlp_factory
    from thoth_control_plane.acquisition.youtube_discovery import YouTubeChannelDiscovery
    from thoth_control_plane.acquisition.youtube_service import YtDlpClient

    factory = _yt_dlp_factory(access, scratch)
    return YouTubeChannelDiscovery(YtDlpClient(factory, signed_in=access is not None))


DEFAULT_FACTORIES: Mapping[str, DiscoveryFactory] = {
    "tiktok": _tiktok,
    "instagram": _instagram,
    "x": _x,
    "youtube": _youtube,
}


@dataclasses.dataclass(frozen=True)
class CreatorListing:
    """What a creator's profile offers style A (spec 5c-2): videos, photo posts, page card."""

    videos: list[DiscoveredVideo]
    photos: list[DiscoveredPhoto]
    page_png: bytes | None = None


class DiscoveryBlocked(RuntimeError):
    """A captcha or a block, not an empty profile: the attribution reports discovery_failed."""


def _videos(result: DiscoveryResult) -> list[DiscoveredVideo]:
    if not result.videos and result.reason in RETRY_REASONS:
        raise DiscoveryBlocked(str(result.reason))
    return list(result.videos)


class ProfileDiscoverer:
    def __init__(
        self,
        factories: Mapping[str, DiscoveryFactory] | None = None,
        *,
        leases: AccountLeases | None = None,
        check: Check = check_proxy,
    ) -> None:
        self._factories = factories if factories is not None else DEFAULT_FACTORIES
        self._leases = leases
        self._check = check

    def supports(self, platform: Platform) -> bool:
        return platform in self._factories

    async def discover(self, platform: Platform, handle: str) -> list[DiscoveredVideo]:
        return await self.list(platform, ProfileDiscovery(handle=handle, limit=PROFILE_LIMIT))

    async def list(
        self, platform: str, request: ProfileDiscovery | KeywordDiscovery
    ) -> list[DiscoveredVideo]:
        """One listing under the platform's access mode (profile or keyword)."""
        return _videos(await self._listing(platform, request))

    async def creator(self, platform: str, handle: str, limit: int) -> CreatorListing:
        """A creator's videos, photo posts and page card under the same access policy.

        Spec 5c-2: TikTok's grid needs a login, so a thin or blocked anonymous listing leases an
        account with its proxy (operator, 2026-10-22), and that visit crops the page card.
        """
        result = await self._listing(platform, ProfileDiscovery(handle=handle, limit=limit))
        return CreatorListing(_videos(result), list(result.photos), result.page_png)

    async def _listing(
        self, platform: str, request: ProfileDiscovery | KeywordDiscovery
    ) -> DiscoveryResult:
        mode: Mode = (
            await self._leases.mode(platform)
            if self._leases and platform not in ACCOUNT_FREE
            else "anonymous"
        )
        anonymous: DiscoveryResult | None = None
        if mode != "always":
            anonymous = await self._run(platform, request, None)
            # A thin listing only means something for a profile, which a login lengthens. A
            # keyword search is capped by its own limit, so it leases only on a block (ruling P5).
            thin = (
                isinstance(request, ProfileDiscovery) and 0 < len(anonymous.videos) < THIN_LISTING
            )
            blocked = not anonymous.videos and anonymous.reason in RETRY_REASONS
            if mode == "anonymous" or not (thin or blocked):
                return anonymous
        assert self._leases is not None  # a leasing mode implies a lease source
        lease = await self._leases.lease(platform)  # type: ignore[arg-type]
        if lease is None:
            logger.info("no source account for discovery platform=%s mode=%s", platform, mode)
            if anonymous is not None and anonymous.videos:
                return anonymous
            if mode == "always":
                return await self._run(platform, request, None)
            raise DiscoveryBlocked(f"{platform} discovery blocked and no source account to lease")
        outcome: Outcome | None = None
        proxy_result: str | None = None
        try:
            result = await self._run(platform, request, lease.access)
            if result.videos:
                outcome = "success"
            elif result.reason is DiscoveryReason.PROXY_FAILED:
                # Spec 2026-11-30: one proxy test; a failing proxy is marked, the account is not.
                proxy_result = await proxy_verdict(self._check, lease)
                outcome = "proxy_failed" if proxy_result else None
            elif result.reason in CHALLENGE_REASONS:
                outcome = "challenge"
            elif result.reason in RETRY_REASONS:
                outcome = "blocked"
        except ToolMissing:
            raise
        except Exception:
            if anonymous is None or not anonymous.videos:
                raise
            logger.warning("signed-in discovery failed; keeping the anonymous listing")
            return anonymous
        finally:
            if proxy_result:
                await self._leases.release(lease, outcome, proxy_result)
            else:
                await self._leases.release(lease, outcome)
        logger.info("discovery used a source account platform=%s outcome=%s", platform, outcome)
        if result.reason is DiscoveryReason.PROXY_FAILED:
            # The proxy never reached the site: the listing stands on its signed-out answer.
            result = (
                anonymous if anonymous is not None else await self._run(platform, request, None)
            )
        if anonymous is not None and len(anonymous.videos) > len(result.videos):
            return anonymous
        if result.page_png is None and anonymous is not None and anonymous.page_png is not None:
            # A leased crop that missed must not drop the one the anonymous pass already took.
            return result.model_copy(update={"page_png": anonymous.page_png})
        return result

    async def _run(
        self,
        platform: str,
        request: ProfileDiscovery | KeywordDiscovery,
        access: SessionAccess | None,
    ) -> DiscoveryResult:
        # A private directory for yt-dlp's cookie file, removed with everything in it.
        with tempfile.TemporaryDirectory(prefix="thoth-discovery-") as scratch:
            discovery = self._factories[platform](access, Path(scratch))
            return await discovery.discover(request)
