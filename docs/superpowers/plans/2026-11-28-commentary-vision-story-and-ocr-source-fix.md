# Commentary Vision Reference, Commentator Story Gate & OCR Trace Source Fix — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` (or `superpowers:subagent-driven-development`), `ponytail` (`full` intensity), `karpathy-guidelines`, and `tdd` (test-first) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all three root causes proven by live run `wf_0c1e0f158117e1b1e7fecf60` (Ernest Prakasa FFI 2026 commentary post) where footage admitted only two clips of an unrelated Ernest Prakasa stand-up podcast (`beginu`):
1. Stop Postgres `IntegrityError` (`gkpj`) on `footage_candidates_source_check` when OCR credit tracing saves traced originals (`source="ocr_trace"` is not in `0033_footage_library.sql`'s `CHECK` constraint), and enforce `CANDIDATE_SOURCES` inside `FootageStore.add_candidates()` so SQLite tests match Postgres.
2. Stop sending the commentator's room frame (`state.reference`) to Vision on `commentary` cards, which caused Vision to prepend `"A man speaks to the camera in a room with bookshelves, followed by..."` and reject 20 real FFI stage clips as `"commentary"`.
3. Require story context when a `commentary` candidate names the commentator (`people[0]`) in both `context_reason()` and `_off_story()` (blocking unrelated Ernest Prakasa stand-up podcasts and film promos like `beginu` / `Pulang Kampung`), and interleave `SECTIONS` / `OCR_TRACED` queues round-robin by parent video URL so one long video cannot fill `PER_QUERY = 2` and starve other cut videos.

**Branch & Baseline:** Work directly on active branch `feat/footage-sourcing-v2` (PR #147, currently at `db7aa309`). Do NOT cut a new branch or open a new PR.

**Preservation:** Zero DB migrations, zero changes to `MainOcr` / `EditDocumentV2` / OpenAPI / `dashboard/` / `renderer/` / `packages/` / golden frames. All `incident` card behavior stays identical. Never weaken existing test assertions.

**Tech Stack:** Python 3.12+ control plane (`uv`, `pytest`, `ruff` via WSL `make test T=<path>`, `make lint`).

---

## Task 1: Store OCR Traces With Valid `source="trace"` & Validate `CANDIDATE_SOURCES`

**Files:**
- Modify: `python/src/thoth_control_plane/footage/models.py`
- Modify: `python/src/thoth_control_plane/infrastructure/footage_store.py`
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/footage/test_store.py`
- Test: `python/tests/footage/test_service.py`

- [ ] **Step 1: Write failing tests in `test_store.py` and update `test_service.py` assertions (RED)**

1. In `python/tests/footage/test_store.py`, add a test verifying:
   - `store.add_candidates("wf_a", [_candidate(source="ocr_trace")])` raises `ValueError("unknown footage source ocr_trace")`.
   - Every source in `("search", "carousel", "creator", "section", "trace", "library")` is accepted.
2. In `python/tests/footage/test_service.py`:
   - In `test_ocr_traced_clips_and_their_sections_have_their_own_queue`: assert `quota_key(_view(source="trace", query=OCR_TRACED)) == OCR_TRACED` (and `quota_key(_view(source="trace", query="FFI 2026 3 jari")) == "FFI 2026 3 jari"` for caption traces).
   - In `test_a_subtitled_repost_credit_brings_its_clean_original_in_the_same_run`: assert `rows[CEREMONY_URL].source == "trace" and rows[CEREMONY_URL].query == OCR_TRACED and rows[CEREMONY_URL].reason == "duration"`.

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/footage/test_store.py tests/footage/test_service.py"
```

- [ ] **Step 3: Implement `CANDIDATE_SOURCES` and `source="trace"`**

1. In `python/src/thoth_control_plane/footage/models.py`:
   ```python
   CandidateSource = Literal["search", "carousel", "creator", "section", "trace", "library"]
   CANDIDATE_SOURCES: frozenset[str] = frozenset(get_args(CandidateSource))
   ```
   (Matches `python/migrations/editor/0033_footage_library.sql:30` exactly.)
2. In `python/src/thoth_control_plane/infrastructure/footage_store.py:add_candidates()`:
   Validate right alongside `REJECT_REASONS`:
   ```python
   if item.source not in CANDIDATE_SOURCES:
       raise ValueError(f"unknown footage source {item.source}")
   ```
3. In `python/src/thoth_control_plane/footage/service.py`:
   - Keep `ORIGINAL_SOURCES = ("creator", "trace")` (no `"ocr_trace"` needed).
   - Update `quota_key(candidate: CandidateView) -> str`:
     ```python
     if candidate.query == OCR_TRACED:
         return OCR_TRACED
     if candidate.source == "section":
         return SECTIONS
     return candidate.query
     ```
   - In `_trace_ocr_credits()`: pass `source="trace", query=OCR_TRACED` to both `self._trace_rows(...)` calls.

- [ ] **Step 4: Run tests and lint**

```bash
make test T="tests/footage/test_store.py tests/footage/test_service.py"
make lint
```

- [ ] **Step 5: Commit Task 1**

```bash
git add python/src/thoth_control_plane/footage/models.py python/src/thoth_control_plane/infrastructure/footage_store.py python/src/thoth_control_plane/footage/service.py python/tests/footage/test_store.py python/tests/footage/test_service.py
git commit -m "fix(footage): use trace source for ocr credits and validate sources"
```

---

## Task 2: Omit Commentator Main Frame Reference From Vision Checks (`footage/service.py`)

**Files:**
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/footage/test_service.py`

- [ ] **Step 1: Write failing test in `python/tests/footage/test_service.py` (RED)**

Add a test proving:
1. On a `commentary` card (`_ffi()`) with a video main post (`_video_main(tmp_path)`), the footage Vision judge (`judge.judge(...)`) is called with `reference=None` (so the commentator's room/bookshelf frame is never prepended to candidate frames and never poisons `kind="commentary"`).
2. On an `incident` card (`_ffi(main_kind="incident")`) with a video main post, `judge.judge(...)` STILL receives a non-`None` `Frame` as `reference`.

- [ ] **Step 2: Run targeted test to verify RED**

```bash
make test T="tests/footage/test_service.py -k reference"
```

- [ ] **Step 3: Guard `state.reference` on `commentary` cards in `footage/service.py`**

In `FootageBuilder._check_all()` (around line 1376):
```python
if state.card is not None and state.card.main_kind != "commentary":
    state.reference = await self._reference(main, root)
```

- [ ] **Step 4: Run tests and lint**

```bash
make test T="tests/footage/test_service.py"
make lint
```

- [ ] **Step 5: Commit Task 2**

```bash
git add python/src/thoth_control_plane/footage/service.py python/tests/footage/test_service.py
git commit -m "fix(footage): omit commentator main frame reference from vision checks"
```

---

## Task 3: Require Story Context for Commentator Mentions & Interleave Section Queues

**Files:**
- Modify: `python/src/thoth_control_plane/footage/context.py`
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/footage/test_context.py`
- Test: `python/tests/footage/test_service.py`

- [ ] **Step 1: Write failing tests in `test_context.py` and `test_service.py` (RED)**

1. In `python/tests/footage/test_context.py`:
   - On `ffi_card` (`main_kind="commentary"`):
     - `context_reason("Ernest Prakasa, Anak-anak Stand Up Prospeknya Mau Ke Mana? | Beginu", ffi) == "story"`
     - `context_reason("Film Pulang Kampung bisa ditonton oleh SEMUA UMUR! @ernestprakasa", ffi) == "story"`
     - `context_reason("Ernest Prakasa Respons Pernyataan Kemenbud soal Sineas Bersuara", ffi) is None`
     - `context_reason("Ernest Prakasa kritik panggung FFI 2026", ffi) is None`
   - On `mutant_card` (`main_kind="incident"`): bare subject mention (`"Saiful datang ke podcast"`) STILL returns `None`.
2. In `python/tests/footage/test_service.py`:
   - Add a test proving `_off_story()` rejects `"Ernest Prakasa, Anak-anak Stand Up Prospeknya Mau Ke Mana? | Beginu"` on `_ffi()` (both recent and 120 days old), while admitting `"Ernest Prakasa kritik Kemenbud soal FFI 2026"` (even 120 days old, within `PERSON_WINDOW`), and leaving `incident` cards unchanged.
   - Add a test proving `_interleave_parents()` (and `_check_all()`'s `SECTIONS` queue) screens section #1 of a second long video before section #2 of the first long video at equal score so one video cannot fill `PER_QUERY = 2` and starve another cut video.
   - Update synthetic test constant `ERNEST` (line 2735) from `"Ernest Prakasa stand up lucu"` to `"Ernest Prakasa bicara soal kritik"` so `test_commentary_event_clips_skip_the_commentators_face` keeps testing `_needs_subject_face` on the commentator-only query (`"Ernest Prakasa standup"`) without weakening any assertion.

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/footage/test_context.py tests/footage/test_replay.py tests/footage/test_service.py"
```

- [ ] **Step 3: Implement commentator context check & parent-video round-robin interleaving**

1. In `python/src/thoth_control_plane/footage/context.py`:
   - Extract helper `_has_context_word(said: str, card: ContextCard) -> bool`:
     ```python
     def _has_context_word(said: str, card: ContextCard) -> bool:
         queries = {term for query in card.queries for term in _terms(query)}
         terms = (set(event_terms(card)) | related_terms(card) | queries) - _named_words(card)
         return any(_says(said, term) for term in terms | set(card.spoken))
     ```
   - Simplify `names_discussed_with_context()` to use `_has_context_word(said, card)`.
   - Add `names_subject_with_context(said: str, card: ContextCard) -> bool`:
     ```python
     def names_subject_with_context(said: str, card: ContextCard) -> bool:
         """On a commentary card: normalised `said` names the commentator (people[0]) and one
         context word, so unrelated stand-up or promo clips stay off the story."""
         return (
             card.main_kind == "commentary"
             and names_subject(said, card)
             and _has_context_word(said, card)
         )
     ```
   - In `context_reason(text, card)`:
     ```python
     said = norm(text)
     commentary = card.main_kind == "commentary"
     if not commentary and names_subject(said, card):
         return None
     if commentary and (
         names_subject_with_context(said, card) or names_discussed_with_context(said, card)
     ):
         return None
     ```
2. In `python/src/thoth_control_plane/footage/service.py`:
   - Import `names_subject_with_context` from `thoth_control_plane.footage.context`.
   - In `_off_story()`:
     ```python
     said = norm(text)
     on_person = (
         names_subject_with_context(said, card) or names_discussed_with_context(said, card)
         if card.main_kind == "commentary"
         else names_subject(said, card)
     )
     if on_person:
         return not in_window(
             published_at, main.post.published_at, self._clock(), before=PERSON_WINDOW
         )
     return not in_window(published_at, main.post.published_at, self._clock()) or (
         context_reason(text, card) is not None
     )
     ```
   - Add pure helper `_interleave_parents(items: Sequence[CandidateView]) -> list[CandidateView]` grouping by `c.url.partition(SECTION_MARK)[0]` (preserving score order within each parent and parent order by highest score) and taking one candidate per parent per round.
   - Apply `_interleave_parents()` to the `SECTIONS` and `OCR_TRACED` queues in `_check_all()` (and after `_trace_ocr_credits()` prepends newly cut sections into `OCR_TRACED`).

- [ ] **Step 4: Run tests and lint**

```bash
make test T="tests/footage/"
make lint
```

- [ ] **Step 5: Commit Task 3**

```bash
git add python/src/thoth_control_plane/footage/context.py python/src/thoth_control_plane/footage/service.py python/tests/footage/test_context.py python/tests/footage/test_service.py
git commit -m "fix(footage): gate commentator clips by context and interleave sections"
```

---

## Task 4: Full Verification, Graphify Update, Checkpoint & `CHANGELOG.md`

**Files:**
- Track plan (force-add since `docs/superpowers/` is gitignored):
  - `docs/superpowers/plans/2026-11-28-commentary-vision-story-and-ocr-source-fix.md`
- Update: `CHANGELOG.md`
- Update: `.superpowers/sdd/2026-11-27-footage-sourcing-v2/progress.md` (gitignored; do not commit)

- [ ] **Step 1: Run full verification suite in WSL**

```bash
make lint
make test
make dashboard-test
make dashboard-build
```
Verify every exit code is `0`.

- [ ] **Step 2: Refresh local code index**

Run `graphify update .` (never stage `graphify-out/`, `.codegraph/`, or `.superpowers/`).

- [ ] **Step 3: Record results in `CHANGELOG.md` and `.superpowers/sdd/2026-11-27-footage-sourcing-v2/progress.md`**

Include exact verification counts, commit list (`db7aa309..HEAD`), and **Next steps** (Codex review of `db7aa309..HEAD` -> push PR #147 & wait CI -> deploy branch image to stage1 -> live FFI re-run with cost shown first -> merge PR #147).

- [ ] **Step 4: Commit docs & plan**

```bash
git add -f docs/superpowers/plans/2026-11-28-commentary-vision-story-and-ocr-source-fix.md
git add CHANGELOG.md
git commit -m "docs: record commentary vision, story gate and ocr source fixes"
```

- [ ] **Step 5: Hard stop & report back for Codex review**

Do NOT push, merge, deploy, or run live/paid calls.
