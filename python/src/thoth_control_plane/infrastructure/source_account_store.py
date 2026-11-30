"""Source accounts, their per-platform policy, and the proxy pool, on SQLAlchemy ORM.

Synchronous: async callers run it in a worker thread. Cookie sets and proxy URLs are sealed
by the vault before they reach a row and opened only to build a `SessionAccess`. Errors are
`SourceAccountError` codes; none carries a secret.
"""

from __future__ import annotations

import json
import math
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal

from sqlalchemy import and_, create_engine, delete, func, or_, select, true
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from thoth_control_plane import metering
from thoth_control_plane.acquisition.accounts import fingerprints
from thoth_control_plane.acquisition.accounts.access import SessionAccess
from thoth_control_plane.acquisition.accounts.cookies import PLATFORMS, CookieSet, Platform
from thoth_control_plane.acquisition.accounts.policy import (
    CAMOUFOX_PLATFORMS,
    DEFAULT_DAILY_BUDGETS,
    DEFAULT_MODE,
    DEFAULT_OPERATOR_RESERVE_PERCENT,
    DEFAULT_SPACING_SECONDS,
    DEFAULT_SPACING_SECONDS_BY_PLATFORM,
    DEFAULT_WORKSPACE_DAILY_LEASES,
    ENGINES,
    LEASE,
    Health,
    Mode,
    Outcome,
    after,
)
from thoth_control_plane.acquisition.accounts.proxies import ProxyEntry, ProxyImport
from thoth_control_plane.acquisition.accounts.vault import Vault, VaultError
from thoth_control_plane.auth.models import BOOTSTRAP_WORKSPACE_ID
from thoth_control_plane.infrastructure.account_models import WorkspaceRow
from thoth_control_plane.infrastructure.source_account_models import (
    SourceAccountPolicyRow,
    SourceAccountRow,
    SourceAccountUsageRow,
    SourceProxyRow,
)
from thoth_control_plane.infrastructure.usage_models import UsageEventRow, WorkspaceQuotaRow

UNSET: Final = object()
# Daily usage only gates today's budget; a month stays for the operator to read.
USAGE_KEPT = timedelta(days=30)
# A lease skips at most this many undecryptable accounts before giving up for this call.
MAX_LEASE_ATTEMPTS = 5


def _engine(platform: str, policy: PolicyView) -> str:
    """The policy's engine where a session runs it; Patchright everywhere else."""
    return policy.engine if platform in CAMOUFOX_PLATFORMS else "patchright"


class SourceAccountError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class QuotaReached(Exception):
    """The workspace's daily quota, or the operator reserve, refuses this lease (spec 2026-10-20).
    Callers treat it like "no account available" and say so in the run report."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class PolicyView:
    platform: Platform
    mode: Mode
    min_spacing_seconds: int
    daily_budget: int = 0  # effective: the platform default when the row leaves it unset
    engine: str = "patchright"
    operator_reserve_percent: int = DEFAULT_OPERATOR_RESERVE_PERCENT


ProxyFailure = Literal["auth_failed", "unreachable", "timeout"]


@dataclass(frozen=True)
class AccountView:
    id: str
    platform: Platform
    label: str
    status: str
    cooldown_until: datetime | None
    last_used_at: datetime | None
    last_outcome: str | None
    success_count: int
    failure_count: int
    cookie_names: tuple[str, ...]
    cookies_earliest_expiry: datetime | None
    proxy_id: str | None
    proxy_display: str | None
    created_at: datetime
    updated_at: datetime
    locale: str = "id-ID"
    timezone: str = "Asia/Jakarta"
    fingerprint_set: bool = False
    uses_today: int = 0
    cooldown_started_at: datetime | None = None
    proxy_failing: bool = False


@dataclass(frozen=True)
class ProxyView:
    id: str
    scheme: str
    display: str
    account_platform: str | None
    account_label: str | None
    account_id: str | None = None
    last_check_at: datetime | None = None
    last_check_result: str | None = None
    last_check_source: str | None = None


@dataclass(frozen=True)
class ProxyImportResult:
    added: int
    duplicates: int
    invalid_lines: tuple[int, ...]


@dataclass(frozen=True)
class AccountLease:
    account_id: str
    platform: Platform
    access: SessionAccess
    # Identifies this lease: a report carrying another one is stale.
    leased_until: datetime
    # The proxy this lease runs behind, so a failure marks it even if the account's changes.
    proxy_id: str | None = None


def _uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except (TypeError, ValueError):
        raise SourceAccountError("not_found") from None


class SourceAccountStore:
    def __init__(
        self,
        engine: Engine,
        vault: Vault,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._sessions = sessionmaker(engine, expire_on_commit=False)
        self._vault = vault
        self._clock = clock

    @classmethod
    def connect(cls, database_url: str, vault: Vault) -> SourceAccountStore:
        url = make_url(database_url).set(drivername="postgresql+psycopg")
        return cls(create_engine(url, pool_pre_ping=True, pool_size=2, max_overflow=2), vault)

    # Policies

    def policies(self) -> list[PolicyView]:
        with self._sessions() as session:
            rows = {row.platform: row for row in session.scalars(select(SourceAccountPolicyRow))}
        return [self._policy_view(platform, rows.get(platform)) for platform in PLATFORMS]

    def policy(self, platform: Platform) -> PolicyView:
        with self._sessions() as session:
            return self._policy_view(platform, session.get(SourceAccountPolicyRow, platform))

    def set_policy(
        self,
        platform: Platform,
        mode: Mode,
        min_spacing_seconds: int,
        daily_budget: Any = UNSET,
        engine: Any = UNSET,
        operator_reserve_percent: Any = UNSET,
    ) -> PolicyView:
        """Omit `daily_budget` or `engine` to keep it; `daily_budget=None` is the default."""
        with self._sessions.begin() as session:
            row = session.get(SourceAccountPolicyRow, platform)
            if row is None:
                row = SourceAccountPolicyRow(platform=platform, engine="patchright")
                session.add(row)
            if engine is not UNSET:
                if engine not in ENGINES:
                    raise ValueError(f"unknown engine {engine!r}")
                if engine == "camoufox" and platform not in CAMOUFOX_PLATFORMS:
                    raise SourceAccountError("engine_unsupported")
                row.engine = engine
            if daily_budget is not UNSET:
                row.daily_budget = daily_budget
            if operator_reserve_percent is not UNSET:
                if (
                    operator_reserve_percent is not None
                    and not 0 <= operator_reserve_percent <= 100
                ):
                    raise ValueError("operator_reserve_percent must be 0-100")
                row.operator_reserve_percent = operator_reserve_percent
            row.mode, row.min_spacing_seconds = mode, min_spacing_seconds
            row.updated_at = self._clock()
        return self._policy_view(platform, row)

    @staticmethod
    def _policy_view(platform: Platform, row: SourceAccountPolicyRow | None) -> PolicyView:
        budget = DEFAULT_DAILY_BUDGETS.get(platform, 0)
        if row is None:
            spacing = DEFAULT_SPACING_SECONDS_BY_PLATFORM.get(platform, DEFAULT_SPACING_SECONDS)
            return PolicyView(platform, DEFAULT_MODE, spacing, budget)
        return PolicyView(
            platform,
            row.mode,  # type: ignore[arg-type]
            row.min_spacing_seconds,
            budget if row.daily_budget is None else row.daily_budget,
            row.engine or "patchright",
            DEFAULT_OPERATOR_RESERVE_PERCENT
            if row.operator_reserve_percent is None
            else row.operator_reserve_percent,
        )

    # Accounts

    def accounts(self) -> list[AccountView]:
        with self._sessions() as session:
            rows = session.scalars(
                select(SourceAccountRow).order_by(SourceAccountRow.platform, SourceAccountRow.label)
            ).all()
            return [self._account_view(session, row) for row in rows]

    def account(self, account_id: str) -> AccountView:
        with self._sessions() as session:
            return self._account_view(session, self._row(session, account_id))

    def add_account(
        self, platform: Platform, label: str, cookies: CookieSet, proxy_id: str | None = None
    ) -> AccountView:
        now = self._clock()
        with self._sessions.begin() as session:
            self._require_free_label(session, platform, label)
            row = SourceAccountRow(
                id=uuid.uuid4(),
                platform=platform,
                label=label,
                status="healthy",
                cooldown_level=0,
                success_count=0,
                failure_count=0,
                created_at=now,
                updated_at=now,
            )
            self._set_cookies(row, cookies)
            row.proxy_id = self._free_proxy(session, proxy_id, None)
            session.add(row)
            session.flush()
            return self._account_view(session, row)

    def replace_cookies(self, account_id: str, cookies: CookieSet) -> AccountView:
        with self._sessions.begin() as session:
            row = self._row(session, account_id)
            if cookies.platform != row.platform:
                raise SourceAccountError("platform_mismatch")
            self._set_cookies(row, cookies)
            if row.status != "disabled":
                row.status = "healthy"
            row.cooldown_level, row.cooldown_until = 0, None
            # A lease taken on the old cookies ends here; its report must not judge the new ones.
            row.leased_until = None
            row.updated_at = self._clock()
            return self._account_view(session, row)

    def update_account(
        self,
        account_id: str,
        *,
        label: Any = UNSET,
        proxy_id: Any = UNSET,
        disabled: bool | None = None,
        locale: str | None = None,
        timezone: str | None = None,
        reset_fingerprint: bool = False,
    ) -> AccountView:
        with self._sessions.begin() as session:
            row = self._row(session, account_id)
            if label is not UNSET and label != row.label:
                self._require_free_label(session, row.platform, label)
                row.label = label
            if proxy_id is not UNSET:
                row.proxy_id = self._free_proxy(session, proxy_id, row.id)
            if disabled is True:
                row.status = "disabled"
            elif disabled is False and row.status == "disabled":
                row.status, row.cooldown_level, row.cooldown_until = "healthy", 0, None
            if locale is not None:
                row.locale = locale
            if timezone is not None:
                row.timezone = timezone
            if reset_fingerprint:  # the route also deletes the profiles: a new device
                row.fingerprint_ciphertext = None
            row.updated_at = self._clock()
            session.flush()
            return self._account_view(session, row)

    def delete_account(self, account_id: str) -> None:
        with self._sessions.begin() as session:
            session.delete(self._row(session, account_id))

    def record_check(self, account_id: str, valid: bool) -> AccountView:
        """A manual session check: valid makes the account healthy, invalid expires it."""
        with self._sessions.begin() as session:
            row = self._row(session, account_id)
            if row.status != "disabled":
                row.status = "healthy" if valid else "expired"
                if valid:
                    row.cooldown_level, row.cooldown_until = 0, None
            row.last_outcome = "success" if valid else "login_wall"
            row.updated_at = self._clock()
            return self._account_view(session, row)

    def access(self, account_id: str) -> SessionAccess:
        """The account's session, for a manual check; an unreadable one is expired."""
        with self._sessions.begin() as session:
            row = self._row(session, account_id)
            try:
                return self._open(session, row)
            except VaultError:
                row.status, row.last_outcome = "expired", "undecryptable"
        raise SourceAccountError("undecryptable")

    # Rotation

    def lease(self, platform: Platform, engine: str | None = None) -> AccountLease | None:
        """The least recently used eligible account, held for `LEASE`; None when none is.

        `engine` defaults to the platform's; acquisition asks for Patchright (spec 3.4). A
        workspace other than the bootstrap is held to its quota and the operator reserve
        (spec 2026-10-20 metering); `QuotaReached` says which refused.
        """
        scope = metering.current_scope()
        workspace_id = scope.workspace_id if scope is not None else BOOTSTRAP_WORKSPACE_ID
        for _ in range(MAX_LEASE_ATTEMPTS):
            now = self._clock()
            policy = self.policy(platform)
            spacing = timedelta(seconds=policy.min_spacing_seconds)
            today = now.date()
            # Spec 2026-10-13, 3.3: an account that used its daily budget waits for tomorrow.
            within_budget = (
                ~SourceAccountRow.id.in_(
                    select(SourceAccountUsageRow.account_id).where(
                        SourceAccountUsageRow.day == today,
                        SourceAccountUsageRow.uses >= policy.daily_budget,
                    )
                )
                if policy.daily_budget > 0
                else true()
            )
            with self._sessions.begin() as session:
                if workspace_id != BOOTSTRAP_WORKSPACE_ID:
                    self._check_quota(session, workspace_id, platform, policy, now)
                row = session.scalars(
                    select(SourceAccountRow)
                    .where(
                        SourceAccountRow.platform == platform,
                        within_budget,
                        or_(
                            SourceAccountRow.status == "healthy",
                            and_(
                                SourceAccountRow.status == "cooldown",
                                SourceAccountRow.cooldown_until <= now,
                            ),
                        ),
                        or_(
                            SourceAccountRow.leased_until.is_(None),
                            SourceAccountRow.leased_until <= now,
                        ),
                        or_(
                            SourceAccountRow.last_used_at.is_(None),
                            SourceAccountRow.last_used_at <= now - spacing,
                        ),
                        # Spec 2026-11-30: behind a failing proxy an account would only fail.
                        or_(
                            SourceAccountRow.proxy_id.is_(None),
                            ~SourceAccountRow.proxy_id.in_(
                                select(SourceProxyRow.id).where(
                                    SourceProxyRow.last_check_result.is_not(None),
                                    SourceProxyRow.last_check_result != "ok",
                                )
                            ),
                        ),
                    )
                    .order_by(SourceAccountRow.last_used_at.asc().nulls_first())
                    .limit(1)
                    .with_for_update(skip_locked=True)
                ).first()
                if row is None:
                    return None
                try:
                    access = self._open(session, row, engine or _engine(platform, policy))
                except VaultError:
                    row.status, row.last_outcome, row.updated_at = "expired", "undecryptable", now
                    continue
                row.leased_until, row.last_used_at = now + LEASE, now
                session.execute(
                    delete(SourceAccountUsageRow).where(
                        SourceAccountUsageRow.day < today - USAGE_KEPT
                    )
                )
                usage = session.get(SourceAccountUsageRow, (row.id, today))
                if usage is None:
                    session.add(SourceAccountUsageRow(account_id=row.id, day=today, uses=1))
                else:
                    usage.uses += 1
                session.add(
                    UsageEventRow(
                        event_id=f"use_{uuid.uuid4().hex}",
                        workspace_id=workspace_id,
                        workflow_id=scope.workflow_id if scope is not None else None,
                        project_id=scope.project_id if scope is not None else None,
                        kind="account_lease",
                        key=platform,
                        quantity=1.0,
                        unit="session",
                        occurred_at=now,
                    )
                )
                proxy = str(row.proxy_id) if row.proxy_id is not None else None
                return AccountLease(str(row.id), platform, access, row.leased_until, proxy)
        return None

    def _check_quota(
        self,
        session: Session,
        workspace_id: str,
        platform: Platform,
        policy: PolicyView,
        now: datetime,
    ) -> None:
        """Spec 2026-10-20, 1.2 and 1.4: the workspace quota, then the operator reserve."""
        # One lock for every non-bootstrap lease: the reserve spans workspaces. NO KEY UPDATE
        # leaves the KEY SHARE lock of foreign-key inserts free, so it blocks nothing else.
        session.get(WorkspaceRow, BOOTSTRAP_WORKSPACE_ID, with_for_update={"key_share": True})
        today = now.date()
        start = datetime.combine(today, datetime.min.time(), tzinfo=UTC)
        override = session.get(WorkspaceQuotaRow, (workspace_id, platform))
        limit = (
            override.daily_leases
            if override is not None
            else DEFAULT_WORKSPACE_DAILY_LEASES.get(platform, 0)
        )
        used = session.scalar(
            select(func.count())
            .select_from(UsageEventRow)
            .where(
                UsageEventRow.workspace_id == workspace_id,
                UsageEventRow.kind == "account_lease",
                UsageEventRow.key == platform,
                UsageEventRow.occurred_at >= start,
            )
        )
        if (used or 0) >= limit:
            raise QuotaReached("workspace_quota")
        if policy.daily_budget <= 0:
            return  # an unlimited budget has no reserve
        tomorrow = start + timedelta(days=1)
        ids = list(
            session.scalars(
                select(SourceAccountRow.id).where(
                    SourceAccountRow.platform == platform,
                    or_(
                        SourceAccountRow.status == "healthy",
                        and_(
                            SourceAccountRow.status == "cooldown",
                            SourceAccountRow.cooldown_until < tomorrow,
                        ),
                    ),
                )
            )
        )
        uses = dict(
            session.execute(
                select(SourceAccountUsageRow.account_id, SourceAccountUsageRow.uses).where(
                    SourceAccountUsageRow.account_id.in_(ids),
                    SourceAccountUsageRow.day == today,
                )
            ).all()
        )
        remaining = sum(max(0, policy.daily_budget - uses.get(i, 0)) for i in ids)
        if remaining <= 0:
            return  # no account is free at all: "no account available", not the workspace's limit
        reserve = math.ceil(len(ids) * policy.daily_budget * policy.operator_reserve_percent / 100)
        if remaining - 1 < reserve:
            raise QuotaReached("operator_reserve")

    def report(
        self,
        account_id: str,
        outcome: Outcome | None,
        leased_until: datetime | None = None,
        *,
        proxy_result: ProxyFailure | None = None,
        proxy_id: str | None = None,
    ) -> None:
        """Release a lease; `outcome` None releases it without touching the account's health.

        With `leased_until`, a lease that is no longer the account's (expired and re-leased,
        or ended by a re-import) is ignored. `proxy_failed` with `proxy_result` marks the
        leased proxy (`proxy_id`, else the account's) as failing and leaves the account's
        health alone (spec 2026-11-30).
        """
        now = self._clock()
        with self._sessions.begin() as session:
            row = session.get(SourceAccountRow, _uuid(account_id))
            if row is None:
                return
            if leased_until is not None and row.leased_until != leased_until:
                return
            row.leased_until = None
            if outcome is not None:
                health = after(
                    Health(
                        status=row.status,  # type: ignore[arg-type]
                        cooldown_level=row.cooldown_level,
                        cooldown_until=row.cooldown_until,
                        success_count=row.success_count,
                        failure_count=row.failure_count,
                        cooldown_started_at=row.cooldown_started_at,
                    ),
                    outcome,
                    now,
                )
                row.status, row.cooldown_level = health.status, health.cooldown_level
                row.cooldown_until = health.cooldown_until
                row.cooldown_started_at = health.cooldown_started_at
                row.success_count, row.failure_count = health.success_count, health.failure_count
                row.last_outcome = outcome
                marked = _uuid(proxy_id) if proxy_id else row.proxy_id
                if outcome == "proxy_failed" and proxy_result and marked is not None:
                    proxy = session.get(SourceProxyRow, marked)
                    if proxy is not None:
                        proxy.last_check_at, proxy.last_check_result = now, proxy_result
                        proxy.last_check_source = "acquisition"
            row.updated_at = now

    # Proxies

    def proxies(self) -> list[ProxyView]:
        with self._sessions() as session:
            holders = {
                row.proxy_id: row
                for row in session.scalars(
                    select(SourceAccountRow).where(SourceAccountRow.proxy_id.is_not(None))
                )
            }
            rows = session.scalars(select(SourceProxyRow).order_by(SourceProxyRow.created_at))
            return [
                ProxyView(
                    id=str(row.id),
                    scheme=row.scheme,
                    display=row.display,
                    account_platform=holders[row.id].platform if row.id in holders else None,
                    account_label=holders[row.id].label if row.id in holders else None,
                    account_id=str(holders[row.id].id) if row.id in holders else None,
                    last_check_at=row.last_check_at,
                    last_check_result=row.last_check_result,
                    last_check_source=row.last_check_source,
                )
                for row in rows
            ]

    def import_proxies(self, parsed: ProxyImport) -> ProxyImportResult:
        added = duplicates = 0
        now = self._clock()
        with self._sessions.begin() as session:
            for entry in parsed.entries:
                fingerprint = self._vault.fingerprint(entry.url)
                exists = session.scalars(
                    select(SourceProxyRow.id).where(SourceProxyRow.fingerprint == fingerprint)
                ).first()
                if exists is not None:
                    duplicates += 1
                    continue
                session.add(
                    SourceProxyRow(
                        id=uuid.uuid4(),
                        scheme=entry.scheme,
                        display=entry.display,
                        fingerprint=fingerprint,
                        proxy_ciphertext=self._vault.seal(entry.url),
                        created_at=now,
                    )
                )
                added += 1
        return ProxyImportResult(added, duplicates, parsed.invalid_lines)

    def proxy_url(self, proxy_id: str) -> str:
        """The sealed proxy URL, for the proxy test only; never logged or returned by the API."""
        with self._sessions() as session:
            return self._vault.open(self._proxy_row(session, proxy_id).proxy_ciphertext)

    def record_proxy_check(
        self, proxy_id: str, result: str, source: Literal["test", "acquisition"]
    ) -> ProxyView:
        with self._sessions.begin() as session:
            row = self._proxy_row(session, proxy_id)
            row.last_check_at, row.last_check_result = self._clock(), result
            row.last_check_source = source
        return self._proxy_view(proxy_id)

    def replace_proxy(self, proxy_id: str, entry: ProxyEntry) -> ProxyView:
        """New credentials or address for a proxy; its id and its account stay, its test clears."""
        with self._sessions.begin() as session:
            row = self._proxy_row(session, proxy_id)
            fingerprint = self._vault.fingerprint(entry.url)
            clash = session.scalars(
                select(SourceProxyRow.id).where(
                    SourceProxyRow.fingerprint == fingerprint, SourceProxyRow.id != row.id
                )
            ).first()
            if clash is not None:
                raise SourceAccountError("proxy_duplicate")
            row.scheme, row.display, row.fingerprint = entry.scheme, entry.display, fingerprint
            row.proxy_ciphertext = self._vault.seal(entry.url)
            row.last_check_at = row.last_check_result = row.last_check_source = None
        return self._proxy_view(proxy_id)

    def release_cooldown(self, account_id: str) -> AccountView:
        """Back into rotation now; the cooldown level stays, so a new failure still escalates."""
        with self._sessions.begin() as session:
            row = self._row(session, account_id)
            if row.status == "disabled":
                raise SourceAccountError("account_disabled")
            if row.status == "expired":
                raise SourceAccountError("not_cooling")
            row.status, row.cooldown_until, row.cooldown_started_at = "healthy", None, None
            row.updated_at = self._clock()
            return self._account_view(session, row)

    def delete_proxy(self, proxy_id: str) -> None:
        with self._sessions.begin() as session:
            row = session.get(SourceProxyRow, _uuid(proxy_id))
            if row is None:
                raise SourceAccountError("not_found")
            if self._holder(session, row.id) is not None:
                raise SourceAccountError("proxy_in_use")
            session.delete(row)

    # Helpers

    @staticmethod
    def _proxy_row(session: Session, proxy_id: str) -> SourceProxyRow:
        row = session.get(SourceProxyRow, _uuid(proxy_id))
        if row is None:
            raise SourceAccountError("not_found")
        return row

    def _proxy_view(self, proxy_id: str) -> ProxyView:
        key = str(_uuid(proxy_id))
        view = next((view for view in self.proxies() if view.id == key), None)
        if view is None:  # deleted meanwhile
            raise SourceAccountError("not_found")
        return view

    def _row(self, session: Session, account_id: str) -> SourceAccountRow:
        row = session.get(SourceAccountRow, _uuid(account_id))
        if row is None:
            raise SourceAccountError("not_found")
        return row

    @staticmethod
    def _holder(session: Session, proxy_id: uuid.UUID) -> SourceAccountRow | None:
        return session.scalars(
            select(SourceAccountRow).where(SourceAccountRow.proxy_id == proxy_id)
        ).first()

    def _require_free_label(self, session: Session, platform: str, label: str) -> None:
        taken = session.scalars(
            select(SourceAccountRow.id).where(
                SourceAccountRow.platform == platform, SourceAccountRow.label == label
            )
        ).first()
        if taken is not None:
            raise SourceAccountError("label_taken")

    def _free_proxy(
        self, session: Session, proxy_id: str | None, owner: uuid.UUID | None
    ) -> uuid.UUID | None:
        if proxy_id is None:
            return None
        key = _uuid(proxy_id)
        if session.get(SourceProxyRow, key) is None:
            raise SourceAccountError("proxy_not_found")
        holder = self._holder(session, key)
        if holder is not None and holder.id != owner:
            raise SourceAccountError("proxy_in_use")
        return key

    def _set_cookies(self, row: SourceAccountRow, cookies: CookieSet) -> None:
        row.cookies_ciphertext = self._vault.seal(cookies.to_json())
        row.cookie_names = cookies.names()
        row.cookies_earliest_expiry = cookies.earliest_expiry()

    def _open(
        self, session: Session, row: SourceAccountRow, engine: str = "patchright"
    ) -> SessionAccess:
        cookies = CookieSet.from_json(
            row.platform,  # type: ignore[arg-type]
            self._vault.open(row.cookies_ciphertext),
        )
        proxy = None
        if row.proxy_id is not None:
            proxy_row = session.get(SourceProxyRow, row.proxy_id)
            proxy = self._vault.open(proxy_row.proxy_ciphertext) if proxy_row else None
        # Spec 3.4 (amended 2026-10-14): only Camoufox gets a fingerprint, made on first use.
        fingerprint = None
        if engine == "camoufox":
            if row.fingerprint_ciphertext is None:
                fingerprint = fingerprints.new_fingerprint()
                row.fingerprint_ciphertext = self._vault.seal(json.dumps(fingerprint))
            else:
                fingerprint = json.loads(self._vault.open(row.fingerprint_ciphertext))
        return SessionAccess(
            cookies,
            proxy,
            locale=row.locale or "id-ID",
            timezone=row.timezone or "Asia/Jakarta",
            fingerprint=fingerprint,
            engine=engine,
        )

    def _account_view(self, session: Session, row: SourceAccountRow) -> AccountView:
        proxy = session.get(SourceProxyRow, row.proxy_id) if row.proxy_id else None
        usage = session.get(SourceAccountUsageRow, (row.id, self._clock().date()))
        return AccountView(
            id=str(row.id),
            platform=row.platform,  # type: ignore[arg-type]
            label=row.label,
            status=row.status,
            cooldown_until=row.cooldown_until,
            last_used_at=row.last_used_at,
            last_outcome=row.last_outcome,
            success_count=row.success_count,
            failure_count=row.failure_count,
            cookie_names=tuple(row.cookie_names),
            cookies_earliest_expiry=row.cookies_earliest_expiry,
            proxy_id=str(row.proxy_id) if row.proxy_id else None,
            proxy_display=proxy.display if proxy else None,
            created_at=row.created_at,
            updated_at=row.updated_at,
            locale=row.locale or "id-ID",
            timezone=row.timezone or "Asia/Jakarta",
            fingerprint_set=row.fingerprint_ciphertext is not None,
            uses_today=usage.uses if usage is not None else 0,
            cooldown_started_at=row.cooldown_started_at,
            proxy_failing=_failing(proxy),
        )


def _failing(proxy: SourceProxyRow | None) -> bool:
    """Whether the proxy's last test failed; an untested proxy is not failing."""
    return proxy is not None and proxy.last_check_result not in (None, "ok")
