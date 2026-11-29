# Commentary `same_event` Guard & `select_batch()` Round-Robin Fairness — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`, `ponytail` (`full` intensity), `karpathy-guidelines`, and `tdd` (test-first) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix both root causes proven by live run `wf_3bde7dc370b0d118b2f38bd4` (Ernest Prakasa FFI 2026 commentary post):
1. Stop `same_event` from rejecting clean FFI stage clips on `commentary` cards: when `reference is None`, `AgnoFootageJudge.judge()` must use a 3-field schema (no `same_event` field) and always return `same_event=None`, and `FootageBuilder._check()` must set `relation = "related"` directly on `commentary` cards without consulting `answer.same_event`.
2. Stop `select_batch()` from starving later queries (`Para Perasuk FFI 2026`, holding `@jawaposofficial/7710453760140643585`) and mid-run `ocr_trace` (`@MediaCakra`) when earlier queries keep getting rejected (`admitted == 0`): track `attempted: Counter[str]` across batches and pick `min(open_queries, key=lambda q: (admitted[q] + taken[q], attempted[q] + taken[q]))`.

**Branch & Baseline:** Work directly on active branch `feat/footage-sourcing-v2` (PR #147, currently at `006b879c`). Do NOT create a new branch or open a new PR.

**Preservation:** Zero DB migrations, zero changes to `MainOcr` / `EditDocumentV2` / OpenAPI / `dashboard/` / `renderer/` / `packages/` / golden frames. All `incident` card behavior stays identical (`reference` still sent, `same_event` still asked and enforced). Never weaken existing test assertions.

**Tech Stack:** Python 3.12+ control plane (`uv`, `pytest`, `ruff` via WSL `make test T=<path>`, `make lint`).

---

## Task 1: Omit `same_event` From Unreferenced Vision Schema & Set `commentary` Relation Directly (`vision.py`, `service.py`)

**Files:**
- Modify: `python/src/thoth_control_plane/footage/adapters/vision.py`
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/footage/test_clip_adapters.py`
- Test: `python/tests/footage/test_service.py`

- [ ] **Step 1: Write failing tests in `test_clip_adapters.py` and `test_service.py` (RED)**

1. In `python/tests/footage/test_clip_adapters.py` (`test_the_scene_question_is_asked_only_with_a_reference` or a dedicated new test):
   - Verify that when `judge.judge(frames, "a street")` is called with `reference=None`, the Pydantic `schema` passed to `self._run(schema, ...)` does **NOT** contain `"same_event"` in `schema.model_fields`, and the returned `FootageAnswer` has `same_event is None` (even if a fake `_run` returns `same_event="yes"`).
   - Verify that when `reference=main` IS passed, `schema` IS `FootageAnswer` (with `"same_event"` in `model_fields`) and `answer.same_event == "yes"` is preserved.
2. In `python/tests/footage/test_service.py`:
   - Add a test proving that on a `commentary` card (`_ffi()`), even if the Vision judge returns `FootageAnswer(kind="footage", shows_object="yes", same_event="yes")` on a non-original search clip (like `@cillacillo_` / `@pikiranrakyat` in `wf_3bde7dc3`), the clip is **ADMITTED** with `relation == "related"` (NEVER rejected `"same_event"`!).
   - Confirm an `incident` card (`_ffi(main_kind="incident")`) with `same_event="yes"` on a non-original search clip is STILL rejected `"same_event"`.

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/footage/test_clip_adapters.py tests/footage/test_service.py"
```

- [ ] **Step 3: Implement the 3-field unreferenced schema and direct commentary relation**

1. In `python/src/thoth_control_plane/footage/adapters/vision.py`:
   - Define `_PlainFootageAnswer(BaseModel)` with only `kind`, `shows_object`, `description` (sharing the same `description` truncation validator, or make `FootageAnswer` inherit from `_PlainFootageAnswer` and add `same_event: Literal["yes", "no"] | None = None`).
   - In `AgnoFootageJudge.judge()`, when `reference is None`:
     ```python
     raw = await self._run(_PlainFootageAnswer, prompt, frames[:MAX_FRAMES])
     return FootageAnswer(
         kind=raw.kind,
         shows_object=raw.shows_object,
         description=raw.description,
         same_event=None,
     )
     ```
2. In `python/src/thoth_control_plane/footage/service.py` (around line 1615):
   ```python
   commentary = state.card is not None and state.card.main_kind == "commentary"
   relation: Relation = (
       "related" if commentary else relation_of(answer, state.reference is not None)
   )
   ```

- [ ] **Step 4: Run tests and lint**

```bash
make test T="tests/footage/test_clip_adapters.py tests/footage/test_service.py"
make lint
```

- [ ] **Step 5: Commit Task 1**

```bash
git add python/src/thoth_control_plane/footage/adapters/vision.py python/src/thoth_control_plane/footage/service.py python/tests/footage/test_clip_adapters.py python/tests/footage/test_service.py
git commit -m "fix(footage): ignore same_event on unreferenced and commentary checks"
```

---

## Task 2: Track `attempted` Across Batches in `select_batch()` & `_check_all()` (`service.py`)

**Files:**
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/footage/test_service.py`

- [ ] **Step 1: Write failing tests in `python/tests/footage/test_service.py` (RED)**

Add tests covering `wf_3bde7dc3` starvation:
1. Unit test on `select_batch(..., attempted=attempted)`:
   - Given 4 queries `a`, `b`, `c`, `d` (2 clips each), `admitted = Counter()` (all rejected in batch 1), `attempted = Counter({"a": 1, "b": 1, "c": 1})`, `size = 3`:
   - Batch 2 MUST pick `d` FIRST (never re-picking `a`, `b`, `c` before `d` gets turn 1!).
   - When `OCR_TRACED` arrives mid-run with `attempted[OCR_TRACED] == 0` while all search queries have `attempted >= 1` and `admitted == 0`, `select_batch` MUST pick `OCR_TRACED` first in the very next batch!
   - Backward compatibility: `attempted: Counter[str] | None = None` defaults to empty `Counter()`, so all existing `select_batch` callers keep working identically.
2. Integration test in `_check_all()`:
   - With 4 queries (each having 2 clips) and `concurrency = 3`, where query #1–#3's first clips fail OCR (`"subtitle"`), verify query #4 (`"Para Perasuk FFI 2026"`) is screened in batch 2 before query #1–#3's second clips!

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/footage/test_service.py -k select_batch"
```

- [ ] **Step 3: Implement `attempted` fairness in `select_batch()` and `_check_all()`**

1. In `python/src/thoth_control_plane/footage/service.py:select_batch()`:
   - Add optional parameter `attempted: Counter[str] | None = None`.
   - Use `tried = attempted if attempted is not None else Counter()`.
   - Change selection key to:
     ```python
     query = min(
         open_queries,
         key=lambda q: (admitted[q] + taken[q], tried[q] + taken[q]),
     )
     ```
2. In `FootageBuilder._check_all()`:
   - Initialize `attempted: Counter[str] = Counter()`.
   - Pass `attempted=attempted` to `select_batch(...)`.
   - After popping/running each batch, increment `attempted[quota_key(candidate)] += 1` for every screened `candidate` (admitted OR rejected!).

- [ ] **Step 4: Run tests and lint**

```bash
make test T="tests/footage/"
make lint
```

- [ ] **Step 5: Commit Task 2**

```bash
git add python/src/thoth_control_plane/footage/service.py python/tests/footage/test_service.py
git commit -m "fix(footage): rotate screening batches by attempted count"
```

---

## Task 3: Full Verification, Graphify Update, Checkpoint & `CHANGELOG.md`

**Files:**
- Track plan (force-add since `docs/superpowers/` is gitignored):
  - `docs/superpowers/plans/2026-11-29-commentary-same-event-and-batch-fairness.md`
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

Include exact verification counts, commit list (`006b879c..HEAD`), note that the 4 poisoned stage1 `footage_library` rows (`beginu` ×2, `wulanguritno81`, `theidnpageant`) were deleted with operator approval, and list **Next steps** (Codex review -> push PR #147 & CI green -> deploy stage1 -> live FFI re-run with cost estimate first -> merge PR #147).

- [ ] **Step 4: Commit docs & plan**

```bash
git add -f docs/superpowers/plans/2026-11-29-commentary-same-event-and-batch-fairness.md
git add CHANGELOG.md
git commit -m "docs: record commentary same_event and batch fairness fixes"
```

- [ ] **Step 5: Hard stop & report back for Codex review**

Do NOT push, merge, deploy, or run live/paid calls.
