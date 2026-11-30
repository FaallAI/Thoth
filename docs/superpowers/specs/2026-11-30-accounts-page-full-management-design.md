# Accounts page: full management from the dashboard

Date: 2026-11-30. Status: design, awaiting operator approval.

## Intent

The operator finds the Accounts page hard to understand and hard to manage. In their words
(2026-11-30): they are confused about "how to manage accounts per platform, how to assign or
unassign a proxy, and how to delete or add". They want to manage source accounts and proxies
fully from the dashboard, with no one reaching into the database or a container.

The same day showed why it matters. Every stage1 proxy is a DataImpulse gateway port, and the
Instagram account's proxy answered `407 Proxy Authentication Required`. Nothing on the dashboard
could show that: it surfaced only through a hand-run probe. Worse, acquisition classifies a
proxy that refuses the connection as `request_blocked` / `headless_blocked`, so the **account**
is reported `blocked` and sent to cooldown for a fault that is the proxy's. The TikTok and
YouTube accounts sit in a `blocked` cooldown since 2026-11-28; whether that was the proxy is not
known.

## Goals

1. One page, one card per platform (layout B, operator's pick). Each card holds that platform's
   access settings, its accounts, and "+ Add [platform] account".
2. Assign or unassign a proxy from the account's own row: a dropdown with the free proxies,
   "No proxy", and "+ Import proxies".
3. Proxies live on the same page, in a section below the cards: address, which account uses it,
   the last test result, and Test, Replace credentials, Delete (only when free). Import stays,
   as a dialog. The separate `/accounts/proxies` page goes away.
4. An account's state is explained: a cooldown shows its countdown **and its reason**, with a
   **Release cooldown** action. When the reason is a block by the platform, releasing asks for
   confirmation first, naming the platform and date ("Blocked by TikTok on 28/11. Releasing now
   risks a permanent block."). Any other reason releases at once. (Operator agreed 2026-11-30.)
5. A proxy that refuses the connection is the proxy's fault, not the account's: the account's
   health is untouched, the proxy is marked failing, and a banner at the top of the page says so.
6. Settings speak plain language: the mode reads "Use an account: never / when signed out fails
   / always" (`anonymous` / `fallback` / `always`). Engine and the daily budget move behind
   "⚙ More".

## Non-goals

- Automatic or scheduled proxy tests. A proxy is tested only when the operator presses Test or
  Test all, and when acquisition hits a proxy failure on its own.
- Showing proxy credentials or cookies after import. Credentials stay sealed in the vault; the
  page shows `host:port` only (`display`), as today.
- Several accounts sharing one proxy. The rule "a proxy serves one account at a time" stays.
- Managing the DataImpulse account itself (balance, plan). That stays on DataImpulse's site.
- The Instagram signed-in fallback for withheld posts (`request_incomplete`). It is the next
  feature and depends on this one: proxies must be testable first.
- A history of past leases or outcomes beyond the last one.

## Anti-goals

- A page that shows a wrong reason. If the proxy fix (goal 5) did not ship with the page, the
  page would tell the operator an account is blocked when its proxy is. They ship together.
- A Test button that spends account health or leases: a proxy test never uses an account and
  never touches a platform.
- Any secret in a response, a log line, a test fixture or the page.

## Constraints

- Platform-admin only, as the page is today (`me.platform_admin`).
- New schema fields get defaults; stored rows and older clients still decode.
- The editor database gains one migration: `0038`. The parked Stage 8 Discovery branch renumbers
  its migration to `0039`.
- New `AcquisitionReason` values are additive. `SourceInvestigationWorkflowInput` does not change.
- Indonesian and English strings for every new label (`dashboard/src/lib/i18n.ts`).
- Must degrade: with no vault key the page shows today's "not configured" banner; a failed proxy
  test shows its reason and changes nothing else.
- UI audits use tester-army/e2e (AGENTS.md). The write e2e test that opens `/accounts` keeps
  working.

## Approaches

1. **One feature, one branch, one PR** (picked by the operator, 2026-11-30, on the
   recommendation). Server changes first (migration, proxy test, credential replace, release
   cooldown, the proxy-failure classification), then the page on top. One deploy and one try on
   stage1. The page arrives complete, with no half-working buttons, and it never shows the wrong
   reason.
2. Two PRs, page first on today's API, server after. Faster relief for the layout, but two
   deploys, and until the second lands the page would show proxy faults as account blocks.
3. Page only, no server change (rejected early): it cannot test a proxy, replace credentials or
   release a cooldown, which is most of what "full management" needs.

## Design

### Data (migration 0038, editor database)

On `source_proxies`, nullable, defaulting to null:

- `last_check_at` (timestamp)
- `last_check_result`: `ok` | `auth_failed` (407) | `unreachable` (connect refused, DNS, tunnel
  failure) | `timeout`
- `last_check_source`: `test` (the operator pressed Test) | `acquisition` (a run hit it)

A proxy is **failing** when `last_check_result` is set and not `ok`.

On `source_accounts`: `cooldown_started_at` (timestamp, nullable), set whenever a cooling
outcome starts a cooldown, so the page can say "since 28/11". The reason is the existing
`last_outcome` (`blocked`, `challenge`, `rate_limited`).

### Proxy failures are not account failures

- One shared classifier recognises a proxy failure from the error text of both transports:
  curl (`CONNECT tunnel failed, response 407`, curl codes 5/7/97 against the proxy) and the
  browser (`net::ERR_PROXY_CONNECTION_FAILED`, `ERR_TUNNEL_CONNECTION_FAILED`,
  `ERR_PROXY_AUTH_UNSUPPORTED`, `ERR_PROXY_CERTIFICATE_INVALID`). It maps them to a new
  `AcquisitionReason.PROXY_FAILED`, placed in the existing classification points (the request
  fetchers' `_response`, `browser._classify_fetch_error` and `_classify_launch_error`, and the
  discovery adapters), ahead of the blocked fallback.
- `account_outcome` maps `PROXY_FAILED` to a new outcome `proxy_failed`.
- `policy.after` leaves health untouched for `proxy_failed` (no cooldown, no failure count).
- On `proxy_failed` the runner (and the discovery adapter) runs the proxy test once and
  `store.report(..., "proxy_failed")` records its result on the account's proxy
  (`last_check_source=acquisition`), so a 407 is stored as `auth_failed`. When that test passes
  (a passing blip), nothing is marked: the outcome is reported as none. (Plan-time call,
  2026-11-30.)
- `store.lease` skips an account whose proxy is failing. A passing Test, or Replace credentials,
  clears it. An account with no proxy is never skipped for this.
- `fallback` mode does **not** retry with an account on `proxy_failed` from an anonymous run:
  anonymous runs use no account proxy, so this only arises with an account.
- When a run **with** an account ends `proxy_failed` (modes `fallback` and `always`), the runner
  runs once more anonymously and returns that result, with `AccountUse(used=True,
  outcome="proxy_failed")`. A broken proxy must not fail a run that works signed out; this
  follows the runner's rule that account trouble never fails acquisition.
- The failure code for `PROXY_FAILED` is `proxy_failed`, retryable (the operator can fix the
  proxy and rerun).

### Server API (all platform-admin, existing router `api/routes/source_accounts.py`)

- `POST /source-proxies/{id}/test`: one request through the proxy to a neutral endpoint that is
  not a source platform (builder's choice, for example a 204 endpoint), short timeout, no retry.
  Stores and returns `{result, checked_at}`. Never uses an account.
- `POST /source-proxies/test`: tests every proxy, sequentially, and returns the list. (Six
  proxies today; sequential keeps the gateway calm.)
- `PUT /source-proxies/{id}`: body is one proxy line in the import format. Replaces the sealed
  URL, `scheme`, `display` and `fingerprint`, keeps the id and the account assignment, and clears
  the check fields. Refuses a line that duplicates another proxy (`proxy_duplicate`) or does not
  parse (`proxy_invalid`).
- `POST /source-accounts/{id}/release-cooldown`: sets `status=healthy`, clears `cooldown_until`
  and `cooldown_started_at`, keeps `cooldown_level` (a new failure still escalates). Refuses a
  disabled account. The confirmation for a platform block is the dashboard's job; the server
  does not gate it.
- `GET /source-accounts` and `GET /source-proxies` add the new fields: on accounts
  `cooldown_started_at` and `proxy_failing` (bool); on proxies `last_check_at`,
  `last_check_result`, `last_check_source`, and the holder's account id besides its platform
  and label.

Existing endpoints already cover: assign or unassign a proxy (`PATCH` with `proxy_id`, `null`
unassigns), disable/enable (`disabled`), delete an account, import and delete proxies, test a
session, re-import cookies, policy edits.

### The page (`/accounts`)

```
[banner, only when a proxy is failing: "1 proxy refused by its provider (407) at its last test.
 Accounts using it will not be leased. See proxies"]

┌ Instagram ─────────── Use an account: [when signed out fails ▾] · spacing 10 min · ⚙ More ┐
│ Account     Status                    Proxy                  Cookies         ⋯           │
│ ig-1        ● ready                   [gw…:10000 ▾]          41 days left    Test · ⋯    │
│ [+ Add Instagram account]                                                                │
└──────────────────────────────────────────────────────────────────────────────────────────┘
┌ TikTok ─── … ──────────────────────────────────────────────────────────────────────────┐
│ tt-1        ● cooling down, ready in 01:42:10   [gw…:10001 ▾]  …   Release cooldown · ⋯  │
│             because: blocked by TikTok (28/11)                                           │
└──────────────────────────────────────────────────────────────────────────────────────────┘
… X · YouTube · Threads …
┌ Proxies · 6 ─────────────────────────────────────────── [Test all] [+ Import proxies] ┐
│ gw.dataimpulse.com:10000   Instagram · ig-1   ● refused (407) · 09:04   Test · Replace · ⋯│
│ gw.dataimpulse.com:823     free               — not tested              Test · Replace · Delete│
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

- Card order: TikTok, Instagram, X, YouTube, Threads (today's `PLATFORMS` order).
- Account row: label and status chip; the cooldown countdown and its reason under the chip; the
  proxy dropdown; cookie expiry; Test (session check, as today); the ⋯ menu with Re-import
  cookies, Disable/Enable, Location & fingerprint (locale, timezone, reset fingerprint), Delete
  (with a confirm naming the account).
- A row whose proxy is failing shows "proxy failing" beside the status.
- Release asks for confirmation when `last_outcome` is `blocked` or `challenge` (the platform
  blocked or wants to verify the account); `rate_limited` releases at once. A cooldown from
  before migration 0038 has no `cooldown_started_at`, so its reason shows without a date.
- The proxy dropdown lists free proxies, marks a failing one, and offers "No proxy" and
  "+ Import proxies". A change saves at once and shows a toast; a failure shows the server's
  reason and restores the old value.
- Add account keeps today's dialog flow (cookie paste or file, validation, proxy pick), opened
  for the card's platform.
- Mode labels are plain language; the existing hints stay under "⚙ More" with engine and
  budget.
- `/accounts/proxies` redirects to `/accounts` and scrolls to the Proxies section.
- Narrow screens stack each row; the e2e audit checks 390 px, 768 px and 1280 px.

## Testing and verification

- Classifier: unit tests over real error strings from both transports, including the exact
  stage1 text (`CONNECT tunnel failed, response 407`) and `ERR_PROXY_AUTH_UNSUPPORTED`.
- `policy.after` with `proxy_failed`: health unchanged. `store.report`: proxy marked, account
  untouched. `store.lease`: skips an account behind a failing proxy, leases it again after a
  passing test.
- API tests for each new endpoint, including refusals, and that no response carries a secret.
- Migration 0038 up and down against Postgres (`make test-postgres`).
- Dashboard component tests for the cards, the inline proxy dropdown, release with and without
  the confirmation, and the Proxies section; `tsc -b` and the build.
- A read-only e2e audit of `/accounts` at the three widths, Indonesian included.
- Live (operator gate): on stage1, press Test all and compare with the 407 seen on 2026-11-30.

## Left to the builder

- The neutral test endpoint and its timeout.
- Component split inside `dashboard/src/components/` and CSS reuse of the `sa-*` styles.
- Exact copy for the new strings, in both languages, consistent with the existing `sa.*` keys.
- Whether "Test all" streams results or returns once (six proxies today).

## Calls made without the operator (check these)

- Release keeps `cooldown_level`, so a repeat failure still escalates.
- A failing proxy keeps its account out of rotation until a passing Test or a credential
  replace.
- The proxy test hits a neutral endpoint, never a source platform.
- Delete on a proxy in use stays refused (unassign first), as the server does today.
- Existing TikTok and YouTube cooldowns are left as they are; the operator can release them from
  the page once it ships.
- A run whose account proxy fails runs once more signed out instead of failing.
- `PROXY_FAILED` is retryable.
- Release confirms for `blocked` and `challenge`, not for `rate_limited`.
