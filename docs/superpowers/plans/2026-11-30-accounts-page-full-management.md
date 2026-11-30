# Accounts Page Full Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the operator manage source accounts and proxies fully from one Accounts page, and stop blaming accounts for proxy failures.

**Architecture:** The server learns to recognise a proxy failure (a new `AcquisitionReason.PROXY_FAILED` and account outcome `proxy_failed`), records proxy health on `source_proxies` (migration 0038), keeps accounts behind a failing proxy out of rotation, and exposes proxy test, credential replace and cooldown release. The dashboard's `/accounts` becomes one card per platform with inline proxy assignment and a Proxies section; `/accounts/proxies` redirects into it.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy ORM + Alembic over SQL files, Scrapling/curl_cffi; React 19 + TypeScript, Bun, openapi-typescript.

**Spec:** `docs/superpowers/specs/2026-11-30-accounts-page-full-management-design.md`

## Global Constraints

- Platform-admin only, as `/accounts` is today (`me.platform_admin`).
- New schema and payload fields get a default (null/false); stored rows and older clients still decode.
- One editor migration: `0038`. The parked `feat/stage8-discovery` renumbers its own to `0039` later; do not touch that branch.
- New `AcquisitionReason` / failure codes are additive; `SourceInvestigationWorkflowInput` does not change.
- No secret (proxy URL, credentials, cookies, account label in logs) in a response, log line, fixture or the page. Logs carry enums only.
- A proxy test never uses an account and never touches a source platform.
- Indonesian and English for every new string in `dashboard/src/lib/i18n.ts`.
- Repository text in English; commits: one `-m` subject, Conventional prefix, ≤72 chars, no body or trailer.
- Python tests via WSL: `make test T=<path>`; lint `make lint`; dashboard `make dashboard-test`, `make dashboard-build`.

## Review Focus

1. A proxy line pasted into Replace credentials that equals another proxy → refused `proxy_duplicate`, the old credentials kept (Task 4 test `test_replace_proxy_refuses_a_duplicate`).
2. Release cooldown on a `disabled` account → refused `account_disabled`, nothing changes (Task 4 test `test_release_cooldown_refuses_a_disabled_account`).
3. An account with **no** proxy is never skipped as "proxy failing", even when other proxies fail (Task 2 test `test_lease_ignores_proxy_health_without_a_proxy`).
4. Changing the proxy dropdown fails on the server (proxy taken meanwhile) → toast with the reason and the dropdown shows the old proxy again (Task 7 test `restores the old proxy when assignment fails`).
5. A proxy error string that also says "timeout" (curl 28 through the proxy) → `request_timeout` stays a timeout, not `proxy_failed`, so a slow platform does not mark the proxy failing (Task 1 test `test_a_timeout_through_the_proxy_stays_a_timeout`).

---

### Task 1: Recognise proxy failures

**Files:**
- Create: `python/src/thoth_control_plane/acquisition/accounts/proxy_errors.py`
- Create: `python/src/thoth_control_plane/acquisition/accounts/proxy_check.py`
- Modify: `python/src/thoth_control_plane/acquisition/models.py` (`AcquisitionReason`, `DiscoveryReason`)
- Modify: `python/src/thoth_control_plane/acquisition/service.py` (`RETRYABLE_FAILURES`)
- Modify: `python/src/thoth_control_plane/domain/models.py` (the failure-code set and `SOURCE_EVENT_REASONS`, around lines 270-300 and 475-495)
- Modify: `python/src/thoth_control_plane/acquisition/browser.py` (`_classify_launch_error`, `_classify_fetch_error`)
- Modify: the request fetchers' `except Exception` blocks: `instagram_service.py:149-156`, `threads_service.py:131-138`, `x_service.py:260-264`, `x_fxembed.py:79-88`, `youtube_service.py:170-185, 259`
- Modify: `python/src/thoth_control_plane/acquisition/discovery.py:576-579` (signed-in discovery fetch error)
- Test: `python/tests/acquisition/accounts/test_proxy_errors.py`, `python/tests/acquisition/accounts/test_proxy_check.py`

**Interfaces:**
- Produces: `is_proxy_failure(error: BaseException) -> bool`; `proxy_check_result(error: BaseException) -> Literal["auth_failed", "unreachable"]` (407 → `auth_failed`); `AcquisitionReason.PROXY_FAILED = "proxy_failed"`; `DiscoveryReason.PROXY_FAILED = "proxy_failed"`; failure code `"proxy_failed"` retryable.
- Produces: `ProxyResult = Literal["ok", "auth_failed", "unreachable", "timeout"]` and `async def check_proxy(proxy_url: str, *, get: Callable[..., Awaitable[Any]] | None = None) -> ProxyResult` in `proxy_check.py` — one GET through the proxy to `CHECK_URL = "https://www.gstatic.com/generate_204"`, `timeout=10`, `retries=0`, via `threads_service._scrapling_get` with `proxy=proxy_url`; status 204 or 200 → `ok`; a timeout → `timeout`; a proxy error → `proxy_check_result`; anything else → `unreachable`. Never raises.

- [ ] **Step 1: Write the failing tests**

```python
STAGE1_407 = "Failed to perform, curl: (7) CONNECT tunnel failed, response 407. See https://curl.se/libcurl/c/libcurl-errors.html first for more details."

def test_the_stage1_407_is_a_proxy_failure():
    assert is_proxy_failure(Exception(STAGE1_407))
    assert proxy_check_result(Exception(STAGE1_407)) == "auth_failed"

@pytest.mark.parametrize("text", [
    "Page.goto: net::ERR_PROXY_AUTH_UNSUPPORTED at https://x.com/search",
    "Page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://www.tiktok.com/",
    "net::ERR_TUNNEL_CONNECTION_FAILED",
    "net::ERR_PROXY_CERTIFICATE_INVALID",
    "curl: (5) Could not resolve proxy: gw.example.invalid",
    "curl: (97) proxy handshake error",
])
def test_browser_and_curl_proxy_errors(text):
    assert is_proxy_failure(Exception(text))
    assert proxy_check_result(Exception(text)) == "unreachable"

@pytest.mark.parametrize("text", [
    "curl: (28) Operation timed out after 15001 milliseconds",
    "Page.goto: net::ERR_CONNECTION_RESET",
    "HTTP 403",
])
def test_other_errors_are_not_proxy_failures(text):
    assert not is_proxy_failure(Exception(text))

def test_a_timeout_through_the_proxy_stays_a_timeout():
    class TimeoutError_(Exception): ...
    assert not is_proxy_failure(TimeoutError_("CONNECT tunnel failed, operation timed out"))
```

In `test_proxy_check.py`, with a fake `get`: status 204 → `"ok"`; raises `Exception(STAGE1_407)` → `"auth_failed"`; raises an error whose type name contains "Timeout" → `"timeout"`; raises `Exception("boom")` → `"unreachable"`.

Plus one test per fetcher family that a fake `get` raising `Exception(STAGE1_407)` yields `RequestFetchError(AcquisitionReason.PROXY_FAILED)` (Instagram's `InstagramRequestFetcher._response` is enough as the representative; add Threads and X in their existing test files), and that `browser._classify_fetch_error(Exception("net::ERR_PROXY_CONNECTION_FAILED"))` returns `PROXY_FAILED`.

- [ ] **Step 2: Run** `make test T=tests/acquisition/accounts/test_proxy_errors.py` → FAIL (module missing).
- [ ] **Step 3: Implement** `proxy_errors.py`: match on `str(error)` against the curl `CONNECT tunnel failed`, `response 407`, curl codes `(5)` with "proxy", `(97)`, and the four `net::ERR_PROXY_*` / `ERR_TUNNEL_CONNECTION_FAILED` markers; `_is_timeout`-style type names containing "timeout" are never proxy failures. Add the enum values and the `"proxy_failed"` code to `RETRYABLE_FAILURES`, the domain failure-code set and `SOURCE_EVENT_REASONS`. At each classification site check `is_proxy_failure(error)` first (after the timeout check) and use `PROXY_FAILED`; in `discovery.py` return `_empty(kind, DiscoveryReason.PROXY_FAILED)`.
- [ ] **Step 4: Run** the new test file and `make test T=tests/acquisition` → PASS.
- [ ] **Step 5: Commit** `feat(accounts): recognise proxy failures apart from blocks`

### Task 2: Proxy health in the store and migration 0038

**Files:**
- Create: `python/migrations/editor/0038_source_proxy_health.sql`, `python/migrations/editor/alembic/versions/0038_source_proxy_health.py` (same shape as 0037: `revision = "0038"`, `down_revision = "0037"`, `execute_sql_file(__file__)`)
- Modify: `python/src/thoth_control_plane/infrastructure/source_account_models.py` (`SourceProxyRow`, `SourceAccountRow`)
- Modify: `python/src/thoth_control_plane/acquisition/accounts/policy.py` (`Outcome`, `after`, `Health`)
- Modify: `python/src/thoth_control_plane/infrastructure/source_account_store.py` (`report`, `lease`, `AccountView`, `ProxyView`, `_account_view`, `proxies`)
- Test: `python/tests/acquisition/accounts/test_policy.py`, `python/tests/infrastructure/test_source_account_store.py`, `python/tests/infrastructure/test_source_account_store_postgres.py`

**Interfaces:**
- Produces: columns `source_proxies.last_check_at TIMESTAMPTZ NULL`, `last_check_result TEXT NULL` (`ok|auth_failed|unreachable|timeout`), `last_check_source TEXT NULL` (`test|acquisition`); `source_accounts.cooldown_started_at TIMESTAMPTZ NULL`.
- Produces: `Outcome` gains `"proxy_failed"`; `Health` gains `cooldown_started_at: datetime | None = None`.
- Produces: `SourceAccountStore.report(account_id, outcome, leased_until=None, *, proxy_result: Literal["auth_failed", "unreachable"] | None = None)`.
- Produces: `AccountView.cooldown_started_at: datetime | None`, `AccountView.proxy_failing: bool`; `ProxyView.last_check_at`, `last_check_result`, `last_check_source`, `account_id: str | None`.

- [ ] **Step 1: Write the failing tests**

```python
# test_policy.py
def test_a_proxy_failure_leaves_health_alone():
    health = Health(status="healthy", cooldown_level=1, success_count=3, failure_count=1)
    assert after(health, "proxy_failed", NOW) == health

def test_a_cooldown_records_when_it_started():
    assert after(Health(status="healthy"), "blocked", NOW).cooldown_started_at == NOW
    assert after(Health(status="cooldown", cooldown_started_at=NOW), "success", NOW).cooldown_started_at is None

# test_source_account_store.py
def test_report_proxy_failed_marks_the_proxy_not_the_account(store):
    # account with proxy, leased; report(..., "proxy_failed", proxy_result="auth_failed")
    # → account status unchanged, last_outcome == "proxy_failed",
    #   proxy view last_check_result == "auth_failed", last_check_source == "acquisition"
def test_lease_skips_an_account_behind_a_failing_proxy(store): ...   # lease() is None
def test_lease_ignores_proxy_health_without_a_proxy(store): ...      # other proxy failing; proxy-less account leases
def test_overview_says_the_proxy_is_failing(store): ...              # AccountView.proxy_failing is True
```

The Postgres variant applies migrations through 0038 and repeats the report/lease pair (`make test-postgres`).

- [ ] **Step 2: Run** `make test T=tests/acquisition/accounts/test_policy.py` and `T=tests/infrastructure/test_source_account_store.py` → FAIL.
- [ ] **Step 3: Implement.** SQL: two `ALTER TABLE ... ADD COLUMN` on `source_proxies`, one on `source_accounts`, with a rollback note like 0037's (older images never read them). `after`: `proxy_failed` returns `health` unchanged; a cooling outcome sets `cooldown_started_at=now`; `success` clears it. `report`: store `cooldown_started_at`; on `proxy_failed` with `proxy_result` and a proxy, write the three check fields (`source="acquisition"`). `lease`: add a condition that the account has no proxy, or its proxy's `last_check_result` is null or `"ok"` (outer join or `NOT IN` subquery). Views carry the new fields.
- [ ] **Step 4: Run** the three test files and `make test-postgres` → PASS.
- [ ] **Step 5: Commit** `feat(accounts): keep accounts behind a failing proxy out of rotation`

### Task 3: Runners report proxy failures and retry signed out

**Files:**
- Modify: `python/src/thoth_control_plane/acquisition/accounts/runner.py` (`account_outcome`, `run`, `_release`)
- Modify: `python/src/thoth_control_plane/attribution/adapters/discovery.py:242-251` (outcome mapping, `release`/`_report` pass `proxy_result`)
- Modify: the `AccountLeases` protocol `release` there (line 60)
- Test: `python/tests/acquisition/accounts/test_runner.py`, the existing discovery adapter test file under `python/tests/attribution/`

**Interfaces:**
- Consumes: `AcquisitionReason.PROXY_FAILED`, `DiscoveryReason.PROXY_FAILED`, `check_proxy` (Task 1); `store.report(..., proxy_result=...)` (Task 2).
- Produces: `account_outcome(result) -> Outcome | None` returns `"proxy_failed"` when `result.failure.code == "proxy_failed"`. On that outcome the runner (and the discovery adapter) calls `check_proxy(lease.access.proxy)` once and reports `proxy_result` = its result, so the stored result is exact (407 → `auth_failed`). When the check says `ok` (a passing blip), report the outcome as `None` instead: neither the account nor the proxy is marked.
- `check_proxy` is injectable on `account_runner(..., check=check_proxy)` and on the discovery adapter, so tests pass a fake.

- [ ] **Step 1: Write the failing tests**

```python
async def test_a_proxy_failure_with_an_account_runs_once_more_signed_out():
    # mode "always"; acquire(access) → failure code "proxy_failed"; acquire(None) → success;
    # fake check returns "auth_failed"
    # → returned result is the success, account == AccountUse(used=True, outcome="proxy_failed"),
    #   store.report called with outcome "proxy_failed" and proxy_result "auth_failed"

async def test_a_proxy_blip_marks_nothing():
    # same, fake check returns "ok" → store.report called with outcome None

async def test_fallback_does_not_lease_on_an_anonymous_proxy_failure():
    # mode "fallback"; anonymous result failure "proxy_failed" → returned as is, no lease

async def test_signed_in_discovery_reports_proxy_failed():
    # _run with access returns reason PROXY_FAILED → release(lease, "proxy_failed")
```

- [ ] **Step 2: Run** `make test T=tests/acquisition/accounts/test_runner.py` → FAIL.
- [ ] **Step 3: Implement** as the Interfaces block says; the signed-out retry happens after the lease is released.
- [ ] **Step 4: Run** `make test T=tests/acquisition` and `T=tests/attribution` → PASS.
- [ ] **Step 5: Commit** `fix(accounts): stop cooling accounts down for proxy failures`

### Task 4: Credential replace, check records and cooldown release in the store

**Files:**
- Modify: `python/src/thoth_control_plane/infrastructure/source_account_store.py`
- Test: `python/tests/infrastructure/test_source_account_store.py`

**Interfaces:**
- Consumes: `ProxyResult` (Task 1); proxy check columns (Task 2).
- Produces on the store: `proxy_url(proxy_id: str) -> str` (vault open; raises `SourceAccountError("not_found")`), `record_proxy_check(proxy_id: str, result: str, source: Literal["test","acquisition"]) -> ProxyView`, `replace_proxy(proxy_id: str, entry: ProxyEntry) -> ProxyView`, `release_cooldown(account_id: str) -> AccountView`.

- [ ] **Step 1: Write the failing tests**

```python
def test_replace_proxy_keeps_id_and_holder_and_clears_the_check(store): ...
def test_replace_proxy_refuses_a_duplicate(store): ...  # SourceAccountError("proxy_duplicate"), old fingerprint kept
def test_a_passing_check_returns_the_account_to_rotation(store): ...  # failing → record "ok" → lease() works
def test_release_cooldown_keeps_the_level(store): ...    # status healthy, cooldown_until None, cooldown_level unchanged
def test_release_cooldown_refuses_a_disabled_account(store): ...     # SourceAccountError("account_disabled")
```

- [ ] **Step 2: Run** `make test T=tests/infrastructure/test_source_account_store.py` → FAIL.
- [ ] **Step 3: Implement.** `replace_proxy` reuses the import fingerprint check against other rows; `proxy_invalid` is raised by the route when `parse_proxy` returns None.
- [ ] **Step 4: Run** the store tests and `make test-postgres` → PASS.
- [ ] **Step 5: Commit** `feat(accounts): replace proxy credentials and release cooldowns`

### Task 5: API routes and the dashboard contract

**Files:**
- Modify: `python/src/thoth_control_plane/domain/source_accounts.py` (`SourceAccount`, `SourceProxy`, new `ProxyCheck`, `ProxyReplaceRequest`)
- Modify: `python/src/thoth_control_plane/api/routes/source_accounts.py`
- Modify: `python/openapi.json` (via `python/scripts/export_openapi.py`), `dashboard/src/api/generated/control-plane.ts` (via `bun run generate:control-plane-types`)
- Test: `python/tests/api/test_source_accounts.py`

**Interfaces:**
- Consumes: Task 4 store methods and `check_proxy` (Task 1).
- Produces routes: `POST /api/v1/source-proxies/{proxy_id}/test` → `ProxyCheck {result, checked_at}`; `POST /api/v1/source-proxies/test` → `list[SourceProxy]`; `PUT /api/v1/source-proxies/{proxy_id}` body `ProxyReplaceRequest {line: str}` → `SourceProxy`; `POST /api/v1/source-accounts/{account_id}/release-cooldown` → `SourceAccount`.
- Produces fields (defaults null/false): `SourceAccount.cooldown_started_at`, `SourceAccount.proxy_failing`; `SourceProxy.last_check_at`, `last_check_result`, `last_check_source`, `account_id`.
- Error codes the dashboard maps: `proxy_duplicate`, `proxy_invalid`, `account_disabled`, plus the existing ones.

- [ ] **Step 1: Write the failing API tests**: each route's success and refusal; `test_all` runs sequentially in proxy creation order; a non-admin gets 403; no response body contains the proxy's userinfo (reuse the pattern of `tests/acquisition/accounts/test_secret_leaks.py`).
- [ ] **Step 2: Run** `make test T=tests/api/test_source_accounts.py` → FAIL.
- [ ] **Step 3: Implement** the routes through the existing `_call` helper; the test routes run `check_proxy` (taken through a FastAPI dependency, so the API tests override it with a fake and never open a network connection) then `record_proxy_check(..., "test")`. Export `openapi.json` and regenerate the TS types.
- [ ] **Step 4: Run** the API tests, `make lint`, `make test` (full) → PASS.
- [ ] **Step 5: Commit** `feat(api): source proxy test, replace and cooldown release routes`

### Task 6: Dashboard client and the platform cards

**Files:**
- Modify: `dashboard/src/api/source-accounts.ts` (client: `testProxy`, `testAllProxies`, `replaceProxy`, `releaseCooldown`; error keys)
- Create: `dashboard/src/components/accounts/PlatformCard.tsx`, `dashboard/src/components/accounts/AccountRow.tsx`
- Modify: `dashboard/src/components/SourceAccounts.tsx` (page shell: banner, five cards in `PLATFORMS` order, Proxies section slot), `dashboard/src/components/SourceAccountDialogs.tsx` (Edit dialog becomes "Location & fingerprint"; add `ConfirmDialog` use for delete and release)
- Modify: `dashboard/src/lib/i18n.ts`, `dashboard/src/pen-source-accounts.css`
- Test: `dashboard/src/components/SourceAccounts.test.tsx`

**Interfaces:**
- Consumes: Task 5 routes and generated types.
- Produces: `PlatformCard({ group, proxies, available, client, onChanged, onImportProxies })`; `AccountRow({ account, proxies, budget, now, client, onChanged, onImportProxies })`.

- [ ] **Step 1: Write the failing component tests** (fake client, as the existing file does):
  - renders one card per platform with its accounts and "+ Add Instagram account" opening the add dialog for Instagram;
  - the mode control reads "When signed out fails" for `fallback`, engine and budget appear only after "More";
  - choosing a free proxy in a row calls `update(id, { proxy_id })`; "No proxy" sends `proxy_id: null`;
  - `restores the old proxy when assignment fails` (client rejects with `proxy_in_use` → toast text from `errorKey`, select value back to the old id);
  - a row whose `proxy_failing` is true shows "proxy failing" beside its status;
  - a cooldown row shows the countdown and "because: blocked by TikTok"; Release on `blocked` opens a confirmation naming TikTok and the date, on `rate_limited` calls `releaseCooldown` at once;
  - ⋯ → Disable sends `{ disabled: true }`; ⋯ → Delete asks to confirm with the label, then calls `remove`.
- [ ] **Step 2: Run** `make dashboard-test` → FAIL.
- [ ] **Step 3: Implement**; copy for both languages with the `sa.*` prefix.
- [ ] **Step 4: Run** `make dashboard-test` and `make dashboard-build` → PASS.
- [ ] **Step 5: Commit** `feat(dashboard): manage source accounts per platform card`

### Task 7: Proxies section, banner and redirect

**Files:**
- Create: `dashboard/src/components/accounts/ProxySection.tsx`, `dashboard/src/components/accounts/ProxyDialogs.tsx` (Import, moved from `SourceProxies.tsx`; Replace credentials)
- Delete: `dashboard/src/components/SourceProxies.tsx`; move its still-relevant cases from `SourceProxies.test.tsx` into `SourceAccounts.test.tsx`, then delete it
- Modify: `dashboard/src/App.tsx:44, 140-141` (`/accounts/proxies` → `<Navigate to="/accounts#proxies" replace />`), `dashboard/src/components/SourceAccounts.tsx`, `i18n.ts`, `pen-source-accounts.css`
- Test: `dashboard/src/components/SourceAccounts.test.tsx`

**Interfaces:**
- Consumes: client methods from Task 6.
- Produces: `ProxySection({ proxies, client, onChanged })`, element id `proxies`.

- [ ] **Step 1: Write the failing tests:**
  - the section lists address, "Instagram · ig-1" or "free", and the last check ("refused (407) · 09:04", "not tested");
  - Test calls `testProxy` and shows the new result; Test all calls `testAllProxies`;
  - Delete shows only for a free proxy; Replace credentials posts the pasted line and shows `proxy_duplicate` as text on refusal;
  - the banner appears when any proxy has a failing result and links to `#proxies`;
  - `/accounts/proxies` lands on `/accounts`.
- [ ] **Step 2: Run** `make dashboard-test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `make dashboard-test`, `make dashboard-build` → PASS.
- [ ] **Step 5: Commit** `feat(dashboard): proxies section with test and credential replace`

### Task 8: Records and audit

**Files:**
- Modify: `CHANGELOG.md` (CRLF; new top entry with Why, What, Verification, Next steps)
- Modify: `docs/ROADMAP.md` (additions only: this feature, and the Instagram signed-in fallback as the next item)
- Create: `.superpowers/sdd/2026-11-30-accounts-page/progress.md` (gitignored checkpoint; keep it current from Task 1)

- [ ] **Step 1:** Full verification: `make lint`, `make test`, `make test-postgres`, `make dashboard-test`, `make dashboard-build`. All must pass.
- [ ] **Step 2:** Read-only e2e audit of `/accounts` through the `e2e` MCP server at 390, 768 and 1280 px, English and Indonesian (`*id` targets); record findings with screenshots. Fix findings test-first.
- [ ] **Step 3:** Write the CHANGELOG entry and roadmap additions; commit `docs: record the accounts page full management`.
- [ ] **Step 4:** Report with **Next steps**: push and PR, branch-image deploy to stage1 (migration 0038; this branch merges before any other migration branch), the operator's live check (Test all on stage1 against the 2026-11-30 407), the DataImpulse fix on the operator's side, then the Instagram signed-in fallback.
