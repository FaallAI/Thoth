# Instagram Gated Post Fallback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fetch Instagram posts withheld from signed-out visitors with a source account, without spending accounts on other posts or punishing an account for a gate it cannot pass.

**Architecture:** A new acquisition reason `content_gated`, detected from the signed-out `xig_polaris_media` node, makes the `fallback` runner lease an account; the parser also reads the signed-in `xdt_api__v1__media__shortcode__web_info.items[]` node; an Instagram redirect loop reads as `login_wall` (dead session).

**Tech Stack:** Python 3.12 control plane (pytest, ruff), dashboard i18n (TypeScript, bun).

**Spec:** `docs/superpowers/specs/2026-11-30-instagram-gated-post-fallback-design.md`

## Global Constraints

- Branch `feat/instagram-gated-fallback`, rebased onto `master` after PR #150 merges; no new dependency; no migration.
- Offline tests only; no live Instagram request. Fixtures use synthetic values (`code_001`, `example.test` URLs) in the real JSON shape from the 2026-11-30 probes.
- `content_gated` is not retryable (not in `RETRYABLE_FAILURES`).
- A signed-in `content_gated` leaves the account's health alone; `account_outcome` returns None for it.
- Progress step copy: en "The post is hidden from signed-out visitors"; id "Postingan disembunyikan dari pengunjung yang belum masuk".
- Commits: one `-m` subject with a Conventional prefix, no body or trailer. Run `make` from WSL.

## Review Focus

1. A page holding both `require_login` and a gated node: the login wall wins (it is the older, stronger signal) — pinned in Task 2.
2. A gated signed-out node for another post's `code` never marks this post gated — pinned in Task 1.
3. A signed-in run that still sees the gate: failure `content_gated`, `AccountUse(used=True, outcome=None)`, account still `healthy` with no cooldown — pinned in Task 3.
4. Gated signed out with no account to lease: the signed-out `content_gated` failure with `no_account_available` — pinned in Task 3.
5. A redirect loop on a signed-out request (no session) still reads as `login_wall`, so `fallback` leases — pinned in Task 2 (fetcher) and covered by the runner's existing `login_wall` path.

---

### Task 1: The gate signal and the signed-in node in the adapter

**Files:**
- Modify: `python/src/thoth_control_plane/acquisition/models.py` (`AcquisitionReason`, `AcquisitionFailure.code` literal)
- Modify: `python/src/thoth_control_plane/domain/models.py` (`SOURCE_EVENT_REASONS`)
- Modify: `python/src/thoth_control_plane/acquisition/adapters/instagram.py`
- Create: `python/tests/fixtures/instagram/gated_signed_out.json`, `python/tests/fixtures/instagram/gated_signed_in.json`
- Test: `python/tests/acquisition/test_instagram_adapter.py`

**Interfaces:**
- Produces: `AcquisitionReason.CONTENT_GATED = "content_gated"`; `failure_code(CONTENT_GATED) == "content_gated"`; `content_gated(roots: Iterable[object], code: str) -> bool` in `adapters/instagram.py`; `find_instagram_media` / `parse_post` accept the signed-in node.

- [ ] **Step 1: Write the fixtures.** `gated_signed_out.json`: one page root `{"require": [[..., [{"__bbox": {"result": {"data": {"xig_polaris_media": {"__typename": "XIGPolarisCarouselMedia", "code": "code_001", "id": "...", "pk": "...", "if_not_gated_logged_out": null, "gating_ruling": {"gating_type": 3, "title": "Age-restricted content", "description": "..."}, "comments_connection": {"edges": [], "page_info": null}}}}}}]]]}` (nesting as in the probe: `require[0][3][0].__bbox.require[0][3][1].__bbox.result.data`). `gated_signed_in.json`: the same nesting with `data.xdt_api__v1__media__shortcode__web_info.items[0]` an `XDTMediaDict` for `code_001`: `pk`, `user {username: "user_001"}`, `caption {text}`, `taken_at`, `like_count`, `comment_count`, `media_type: 8`, `product_type: "carousel_container"`, `preview_comments: []`, and `carousel_media` with one image (`image_versions2.candidates`) and one video (`video_versions`) on `example.test`.

- [ ] **Step 2: Write the failing tests** in `test_instagram_adapter.py`:

```python
def test_a_gated_signed_out_page_is_content_gated() -> None:
    roots = [_fixture("gated_signed_out.json")]
    assert content_gated(roots, "code_001") is True
    assert parse_post(roots, IDENTITY) is None

def test_another_posts_gate_does_not_gate_this_post() -> None:
    assert content_gated([_fixture("gated_signed_out.json")], "code_002") is False

def test_a_post_with_data_is_not_gated() -> None:
    assert content_gated([_doc(_post())], "code_001") is False

def test_the_signed_in_node_parses() -> None:
    parsed = parse_post([_fixture("gated_signed_in.json")], IDENTITY)
    assert parsed is not None
    assert parsed.post.owner_handle == "user_001" and parsed.post.text
    assert [m.kind for m in parsed.media] == ["image", "video"]
    assert parsed.comments == []

def test_the_signed_in_node_of_another_post_is_ignored() -> None:
    other = json.loads(json.dumps(_fixture("gated_signed_in.json")).replace("code_001", "code_002"))
    assert parse_post([other], IDENTITY) is None

def test_the_signed_out_node_wins_over_the_signed_in_one() -> None:
    parsed = parse_post([_fixture("gated_signed_in.json"), _doc(_post(caption={"text": "signed out"}))], IDENTITY)
    assert parsed is not None and parsed.post.text == "signed out"

def test_content_gated_failure_code_passes_through() -> None:
    assert failure_code(AcquisitionReason.CONTENT_GATED) == "content_gated"
    AcquisitionFailure(code="content_gated", retryable=False)
```

`_fixture(name)` loads `tests/fixtures/instagram/<name>`. Match the media `kind` names the existing carousel tests use.

- [ ] **Step 3: Run them to verify they fail.** Run (WSL): `make test T=tests/acquisition/test_instagram_adapter.py` — Expected: FAIL (`content_gated` / `CONTENT_GATED` undefined).

- [ ] **Step 4: Implement.** Add `CONTENT_GATED` (comment: the page withholds the post from signed-out visitors; the fallback retries with an account, and a signed-in gate cools no account), the literal entry, and `"content_gated"` in `SOURCE_EVENT_REASONS`. In `instagram.py`: a `SIGNED_IN_KEY = "xdt_api__v1__media__shortcode__web_info"`; `content_gated` walks for `MEDIA_KEY` holders whose node has the `code`, `if_not_gated_logged_out` None and a dict `gating_ruling`; `find_instagram_media` keeps its signed-out search first and, only when it finds nothing, takes the first `items[]` entry under `SIGNED_IN_KEY` with the matching `code` and a dict `user` (connection None).

- [ ] **Step 5: Run to verify they pass**, then the whole Instagram suite: `make test T=tests/acquisition` — Expected: PASS.

- [ ] **Step 6: Commit** `feat(instagram): read gated posts and the signed-in post node`.

### Task 2: The acquirer reports the gate; a redirect loop is a dead session

**Files:**
- Modify: `python/src/thoth_control_plane/acquisition/instagram_service.py` (`InstagramAcquirer._content`, `InstagramRequestFetcher._response`)
- Modify: `dashboard/src/lib/i18n.ts` (`step.source.content_gated`, en and id)
- Test: `python/tests/acquisition/test_instagram_acquirer.py`, `python/tests/acquisition/test_instagram_service.py`

**Interfaces:**
- Consumes: Task 1's `content_gated`, `CONTENT_GATED`.
- Produces: an Instagram `AcquisitionResult` failure `code="content_gated", retryable=False` with one attempt whose reason is `CONTENT_GATED`; `RequestFetchError(LOGIN_WALL)` on a redirect loop.

- [ ] **Step 1: Write the failing tests.**

```python
# test_instagram_acquirer.py
async def test_a_gated_post_is_content_gated_and_not_retryable(tmp_path):
    texts = [json.dumps(_fixture("gated_signed_out.json"))]
    result = await _inspect(tmp_path, FakeRequest(texts), FakeHeadless())
    assert (result.failure.code, result.failure.retryable) == ("content_gated", False)
    assert [a.reason for a in result.failure.attempts] == [AcquisitionReason.CONTENT_GATED]

async def test_require_login_wins_over_a_gate(tmp_path):
    texts = [json.dumps({"require_login": True}), json.dumps(_fixture("gated_signed_out.json"))]
    result = await _inspect(tmp_path, FakeRequest(texts), FakeHeadless())
    assert [a.reason for a in result.failure.attempts] == [AcquisitionReason.LOGIN_WALL]

async def test_the_signed_in_page_gives_a_report(tmp_path):
    texts = [json.dumps(_fixture("gated_signed_in.json"))]
    result = await _inspect(tmp_path, FakeRequest(texts), FakeHeadless())
    assert result.report is not None and len(result.report.media) == 2

# test_instagram_service.py: two more rows in test_request_fetcher_classifies_failures
(RuntimeError("Failed to perform, curl: (47) Maximum (30) redirects followed."), AcquisitionReason.LOGIN_WALL),
(type("TooManyRedirects", (Exception,), {})("loop"), AcquisitionReason.LOGIN_WALL),
```

Reuse the acquirer test's existing helpers (`_inspect`, `FakeMaterializer` with two media) and the Task 1 fixture loader.

- [ ] **Step 2: Run to verify they fail.** `make test T="tests/acquisition/test_instagram_acquirer.py tests/acquisition/test_instagram_service.py"` — Expected: FAIL (`request_incomplete`, `REQUEST_BLOCKED`).

- [ ] **Step 3: Implement.** `_content`: after the `login_required` check, when `parse_post` returns None and `content_gated(roots, identity.post_id)`, emit `await progress.step("source.content_gated")` and return `(None, CONTENT_GATED)`. `_response`: in the `except`, a redirect loop (`"TooManyRedirects"` in the error's class name or `"curl: (47)"` in its text) emits `source.login_wall` and raises `RequestFetchError(LOGIN_WALL)` before `_classify_request_error`. Add `"step.source.content_gated"` to both languages with the Global Constraints copy.

- [ ] **Step 4: Run to verify they pass.** Same command — Expected: PASS. Then `cd dashboard && bunx tsc -b` — Expected: clean.

- [ ] **Step 5: Commit** `feat(instagram): report gated posts and read redirect loops as sign-outs`.

### Task 3: The fallback leases on a gate and never blames the account for it

**Files:**
- Modify: `python/src/thoth_control_plane/acquisition/accounts/runner.py`
- Test: `python/tests/acquisition/accounts/test_runner.py`

**Interfaces:**
- Consumes: failure code `"content_gated"` (Task 2).
- Produces: `fallback` leases when the signed-out failure code is `content_gated`.

- [ ] **Step 1: Write the failing tests.**

```python
GATED = _failure("content_gated", AcquisitionReason.CONTENT_GATED)

async def test_fallback_retries_a_gated_post_with_an_account(store):
    store.add_account("instagram", "a", COOKIES)
    script = Script(GATED, SUCCESS)
    result = await _run(store, script)
    assert script.sessions[0] is None and script.sessions[1] is not None
    assert result.account == AccountUse(used=True, outcome="success")

async def test_a_gate_the_account_cannot_pass_leaves_it_healthy(store):
    account = store.add_account("instagram", "a", COOKIES)
    result = await _run(store, Script(GATED, GATED))
    assert result.failure.code == "content_gated"
    assert result.account == AccountUse(used=True, outcome=None)
    view = store.account(account.id)
    assert (view.status, view.cooldown_until, view.failure_count) == ("healthy", None, 0)

async def test_a_gated_post_without_an_account_keeps_the_signed_out_failure(store):
    script = Script(GATED)
    result = await _run(store, script)
    assert script.sessions == [None] and result.failure == GATED.failure
    assert result.account == AccountUse(used=False, no_account_available=True)
```

`_failure` must build `AcquisitionFailure(code="content_gated", retryable=False, ...)`; extend it if it hard-codes `retryable`.

- [ ] **Step 2: Run to verify they fail.** `make test T=tests/acquisition/accounts/test_runner.py` — Expected: the first test FAILS (no lease on `content_gated`).

- [ ] **Step 3: Implement.** In `account_runner`'s `fallback` branch, lease when `account_outcome(anonymous) in ("blocked", "login_wall")` or `anonymous.failure.code == "content_gated"` (guard `failure` None). `account_outcome` stays unchanged.

- [ ] **Step 4: Run to verify they pass.** Same command — Expected: PASS.

- [ ] **Step 5: Commit** `feat(accounts): lease an account for gated instagram posts`.

### Task 4: Verification and records

**Files:**
- Modify: `CHANGELOG.md` (new top entry, CRLF), `.superpowers/sdd/2026-11-30-instagram-gated-post-fallback/progress.md`

- [ ] **Step 1: Full verification.** WSL: `make lint`, full `make test`, and in `dashboard/`: `bun test`, `bunx tsc -b`, `bun run build` — Expected: all green; record the counts.
- [ ] **Step 2: CHANGELOG entry** "2026-11-30 - Instagram gated posts: signed-in fallback": why (the trigger run and the probes), what changed, verification, rollback (none needed: no migration; older images read `content_gated` as an unknown event reason only if they replay a stored report — check `SOURCE_EVENT_REASONS` consumers and say so), next steps (push, open its PR and deploy its branch image, rerun the trigger URL on stage1 as the live acceptance, then the remote-browser login spec).
- [ ] **Step 3: Commit** `docs: record the instagram gated post fallback`.
