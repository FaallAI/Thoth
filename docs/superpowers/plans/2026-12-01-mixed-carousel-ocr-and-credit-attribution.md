# Mixed Carousel OCR/Objects & Cross-Slide Credit Attribution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable cross-slide credit recognition and repost replacement for multi-slide posts, and extract verbatim OCR text plus Vision objects/summaries from mixed or image carousels into ContentSet, Studio Materials, and Narration scripts (with footage search fallback when carousel video slides are rejected).

**Architecture:** Share OCR-tolerant named-credit parsing between `attribution` and `footage`; expand `SourceAttributor` and its activity to scan OCR and match frames across all carousel slides while guarding `_reaction()` against explicit third-party credits or creatorless overlays; add an optional `SlideReading` list to `ContentSet` populated by RapidOCR + batched `AgnoSlideReader` (preserving input photo slides even when attribution replaces the main video); project slide readings cleanly into Studio Materials and `ScriptFacts` without colliding with `track_main_video`; and let `FootageBuilder` fall through to normal search when all carousel video slides are rejected.

**Tech Stack:** Python 3.12 (Pydantic v2, Pillow, RapidOCR, Agno/OpenRouter, pytest, ruff), OpenAPI JSON export, TypeScript (`bun`, `openapi-typescript`).

**Spec:** `docs/superpowers/specs/2026-12-01-mixed-carousel-ocr-and-credit-attribution-design.md`

## Global Constraints

- Work on branch `feat/mixed-carousel-ocr-and-credit-attribution` cut from `feat/instagram-gated-fallback` (`73996182`). Keep every schema change additive with defaults so older `ContentSet` and `StudioMaterial` records decode cleanly.
- No new third-party dependencies, no database migrations, and zero live/paid network calls in automated tests.
- All code, comments, docstrings, plans, specs, CHANGELOG entries, and commit messages are in English; every commit uses `git commit -m "<Conventional prefix>: <lowercase imperative>"` (<= 72 chars, no body, no trailer).
- Run Python checks (`make lint`, `make test`, `make test-postgres`) from WSL and dashboard checks (`bun test`, `bunx tsc -b`, `bun run build`) from `dashboard/`.
- Regenerate `python/openapi.json` and `dashboard/src/api/generated/control-plane.ts` whenever `StudioMaterial` changes.

## Review Focus

1. **False-positive reaction bypass vs real reactions:** An explicit third-party credit (e.g. `Sumber:TikTok/dubbers17` in any slide) or a `text`/`image` reaction with no `"creator"`/`"both"` in `cover.shows` must NOT short-circuit to `"original"`, while existing creator reactions (`shows=["creator"]`, no explicit third-party credit) MUST remain `"original"` — pinned in Task 2. Amended 2026-12-01 (operator): only a frame/slide `@handle` credit skips the shortcut; a caption-only credit with the creator on screen is still judged.
6. **Unmeasured replacement needs the same topic** (amended 2026-12-01, operator): with no repost frames to match, a finalist passes only when caption plus transcript cover the post's topic (embedding floor 0.2, then Jev `same_topic` >= 0.6); otherwise `off_topic`, and with none passing the verdict is `unresolved`.
7. **A repost's main given to footage** (amended 2026-12-02, operator): an `unresolved` repost (not `frames_failed`) takes an admitted `same_event` clip from a clean original (creator, traced credit or a person's own account, <= 15% text; a clean original copying the main is kept, any other copy stays a duplicate) that shows the object and has story score >= 0.36; never a clip from the post's own account (the reposter), in footage or assembly. A video repost needs >= 40 inliers on >= 2 of 12 repost frames; a photo repost needs the scene asked against its first photo and the topic check (similarity >= 0.2, Jev `same_topic` >= 0.6). `Main.source = "footage"` with `match`; the clip leaves the footage list.
2. **Existing 3-arg `Attributor` test doubles:** `activities/source_attribution.py` must never raise `TypeError` when invoked with a legacy 3-arg `identify(workflow_id, report, video)` test double — pinned in Task 2.
3. **Vision outage or malformed slide batch degradation:** If `SlideVisionReader` is `None`, raises an exception, or returns mismatched slide indices, `analyze_carousel_slides` still preserves every slide's local `ocr_text` with empty `objects` and `summary` — pinned in Task 3.
4. **Replaced video + preserved input slides (Operator Option A) & Studio timeline safety:** When attribution replaces `main` video (`verdict="replaced"`), photo slides from `inputs.report` still enter `ContentSet.slides` deduplicated; attaching a `slide` when `main.kind == "video"` places it onto `track_b_roll` (never `track_main_video`) — pinned in Tasks 4 & 5.
5. **Narration evidence validation & footage carousel fallthrough:** Numbers and `@handles` read solely from photo slides must pass `unsupported_tokens()` cleanly, and a carousel whose video slides are all rejected (`subtitle`) must still populate `objects` and execute normal search/creator discovery on the same `FootageRunRow` — pinned in Tasks 4 & 5.

---

### Task 1: Shared Named-Credit Extraction and OCR Platform Normalization

**Files:**
- Modify: `python/src/thoth_control_plane/attribution/credit.py`
- Modify: `python/src/thoth_control_plane/footage/reposts.py`
- Test: `python/tests/attribution/test_credit.py`
- Test: `python/tests/footage/test_reposts.py`

**Interfaces:**
- Produces in `attribution/credit.py`:
  - `OCR_PLATFORM_ALIASES: dict[str, Platform]` and `normalize_platform_word(word: str) -> Platform | None`
  - `NAMED_CREDIT_PATTERN` / `frame_explicit_credits(lines: Iterable[str]) -> list[tuple[str, Platform | None]]`
  - `has_third_party_credit(caption: str, lines: Iterable[str], owner: str) -> bool`
  - `frame_handles(lines)` also yields handles from `frame_explicit_credits(lines)` (e.g. `"dubbers17"` from `"Sumber:TikTok/dubbers17"` or `"Sumber:TaTok/dubbers17"`).
- Consumes in `footage/reposts.py`: shares `normalize_platform_word` and the platform/credit regex rules so `"Sumber:TakTok/dubibers17"` / `"Sumber:TaTok/dubbers17"` resolve `platform="tiktok"` cleanly without duplicating regex logic.

- [ ] **Step 1: Write the failing tests**

In `python/tests/attribution/test_credit.py` and `python/tests/footage/test_reposts.py`:

```python
# test_credit.py
def test_frame_handles_extracts_named_credits_and_ocr_typos() -> None:
    lines = ["TRENDINGBUZZ", "Sumber:TaTok/dubbers17", "Vd:tt)", "user16602878885-Pencipta"]
    assert "dubbers17" in frame_handles(lines)
    assert frame_explicit_credits(lines) == [("dubbers17", "tiktok")]

def test_has_third_party_credit_ignores_owner_and_placeholders() -> None:
    assert has_third_party_credit("", ["Sumber:TikTok/dubbers17"], "trendingbuzz.id") is True
    assert has_third_party_credit("", ["Sumber:TikTok/trendingbuzz.id"], "trendingbuzz.id") is False
    assert has_third_party_credit("", ["Sumber: Istimewa"], "trendingbuzz.id") is False
    assert has_third_party_credit("cr: @orig_creator", [], "reposter") is True

# test_reposts.py
def test_frame_credited_source_normalizes_ocr_platform_typos() -> None:
    ref = frame_credited_source([["TRENDINGBUZZ", "Sumber:TaTok/dubbers17"]])
    assert ref == CreditRef(account="dubbers17", display="dubbers17", platform="tiktok")
```

- [ ] **Step 2: Run tests to verify failure**

Run in WSL: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/attribution/test_credit.py tests/footage/test_reposts.py'"`
Expected: FAIL with ImportError / AssertionError for missing helpers and OCR typo normalization.

- [ ] **Step 3: Implement shared credit helpers and OCR platform typo mapping**

- Define `OCR_PLATFORM_ALIASES` in `attribution/credit.py` mapping clean and OCR-misread platform tokens (`tiktok`, `tt`, `tatok`, `taktok`, `titok`, `tikok`, `toktok` -> `"tiktok"`; `youtube`, `yt`, `yuotube` -> `"youtube"`; `instagram`, `ig`, `instagrm`, `instgram` -> `"instagram"`; `x`, `twitter` -> `"x"`; `threads` -> `"threads"`) and `normalize_platform_word(word: str) -> Platform | None`.
- Extract named credit lines (`sumber`, `source`, `kredit`, `credit`, `cr`, `sc`, `dok.`, `<platform> / <label>`, `<prefix>:<platform>/<label>` such as `Sumber:TikTok/dubbers17` and `Sumber:TaTok/dubbers17`, handling adjacent OCR box pairs via `pairwise` for prefixes like `"Sumber:"` + `"TikTok/dubbers17"`), filtering placeholders (`istimewa`, `internet`, `pribadi`, `dokumentasi`, `arsip`, `net`, `repro`, etc.) and overly long non-handle labels (>5 words or stop-words).
- Export `frame_explicit_credits(lines)` and `has_third_party_credit(caption, lines, owner)`; update `frame_handles(lines)` to include extracted explicit credit handles alongside `@handles` and bare handles.
- Update `footage/reposts.py` to reuse `normalize_platform_word` and the shared prefix/platform pattern cleanly so `CREDITED_SOURCE` / `frame_credited_source` handle `Sumber:TaTok/dubbers17` consistently.

- [ ] **Step 4: Run tests to verify pass**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/attribution/test_credit.py tests/footage/test_reposts.py'"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/attribution/credit.py python/src/thoth_control_plane/footage/reposts.py python/tests/attribution/test_credit.py python/tests/footage/test_reposts.py
git commit -m "feat(attribution): extract cross-format credits and normalize OCR typos"
```

---

### Task 2: Cross-Slide Attribution OCR, Reaction Guard, and Multi-Video Matching

**Files:**
- Modify: `python/src/thoth_control_plane/attribution/service.py`
- Modify: `python/src/thoth_control_plane/activities/source_attribution.py`
- Test: `python/tests/attribution/test_service.py`
- Test: `python/tests/activities/test_source_attribution.py`

**Interfaces:**
- Consumes: `credit.has_third_party_credit`, `credit.frame_explicit_credits`, `credit.frame_handles` from Task 1.
- Updates: `SourceAttributor.identify(self, workflow_id: str, report: SourceReport, video: Path | None, *, slides: Sequence[tuple[Literal["video", "image"], Path]] = ()) -> AttributionOutcome`.
- Activity `_run` pulls all `media_locations(report)`, builds `extra_slides` for remaining media items (and `media[0]` if image), and passes `slides=extra_slides` only when `attributor.identify` accepts `slides` (via `inspect.signature`).

- [ ] **Step 1: Write the failing tests**

Add tests in `python/tests/attribution/test_service.py` and `python/tests/activities/test_source_attribution.py`:

```python
# test_service.py
@pytest.mark.asyncio
async def test_explicit_credit_on_image_slide_prevents_false_original_reaction(tmp_path: Path) -> None:
    slide_img = tmp_path / "slide3.jpg"
    slide_img.write_bytes(b"fake-jpeg")
    case = _reaction_case(
        cover={**REACTION_COVER, "reaction_shape": "green_screen", "subject_media": "text", "shows": ["other", "other"]},
        turns=[[0.0, 12.0, 0]],
        decisions={"is_repost": 0.95, "handle": SOURCE, "handle_probability": 0.92, "platform": "tiktok", "platform_probability": 0.95},
    )
    # Extra slide carries explicit credit and repost video matches finalist
    ...
    outcome = await SourceAttributor(ports).identify("wf_ref", parse_report(_report(owner="trendingbuzz.id")), VIDEO, slides=[("image", slide_img)])
    assert outcome.attribution.verdict == "replaced"

@pytest.mark.asyncio
async def test_creatorless_text_reaction_without_explicit_credit_checks_credit_instead_of_original() -> None:
    cover = {**IMAGE_COVER, "reaction_shape": "green_screen", "subject_media": "text", "shows": ["subject", "other"]}
    case = _reaction_case(cover=cover, turns=[[0.0, 10.0, 0]])
    ...

@pytest.mark.asyncio
async def test_match_on_carousel_second_video_slide_replaces_main(tmp_path: Path) -> None:
    slide2 = tmp_path / "slide2.mp4"
    slide2.write_bytes(b"video2")
    ...
    outcome = await SourceAttributor(ports).identify("wf_ref", parse_report(_report()), VIDEO, slides=[("video", slide2)])
    assert outcome.attribution.verdict == "replaced"

# test_source_attribution.py
@pytest.mark.asyncio
async def test_activity_pulls_all_carousel_media_and_keeps_3arg_fakes_compatible(tmp_path: Path, report_store) -> None:
    ...
```

- [ ] **Step 2: Run tests to verify failure**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/attribution/test_service.py tests/activities/test_source_attribution.py'"`
Expected: FAIL (`TypeError: unexpected keyword argument 'slides'` or reaction returned `"original"`).

- [ ] **Step 3: Implement cross-slide OCR, reaction guard, and matching in `attribution/service.py` and `activities/source_attribution.py`**

- In `SourceAttributor`:
  - Accept optional `slides: Sequence[tuple[Literal["video", "image"], Path]] = ()`.
  - Read OCR lines from all extra image slides (`self._read(Frame(second=0.0, jpeg=raw))`, normalizing non-JPEG with Pillow when needed or reading raw bytes when mock/test bytes) and extra video slides (sampling up to `self._tuning.credit_seconds`), calling `progress.step("attribution.read_text")` once whenever any video or slide produces frames/images to read.
  - Guard `_reaction(...)` shortcut in `_identify()`: only treat a reaction as a potential `"original"` short-circuit when `not credit.has_third_party_credit("", all_lines, owner)` (frame and slide lines only; amended 2026-12-01, the caption does not count) AND (`cover.subject_media not in ("text", "image")` or any `label in ("creator", "both")` for `label` in `cover.shows`).
  - Include extra video slide frames when preparing `repost` features for `_evaluate()` so a credited original matching slide 2+ succeeds with `verdict = "replaced"`.
  - Pass explicit credit platform/handle hints alongside `options` and `all_lines` into `_credit()`.
- In `activities/source_attribution.py`:
  - Pull `media_locations(report)` instead of only the first video.
  - Collect `slides` for remaining media items (`report.media[1:]`, plus `media[0]` if `media[0].kind == "image"`) existing under `scratch.root`.
  - Pass `slides=slides` to `attributor.identify` only when `"slides" in inspect.signature(attributor.identify).parameters`.

- [ ] **Step 4: Run tests to verify pass**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/attribution/test_service.py tests/activities/test_source_attribution.py'"`
Expected: PASS (all new + all existing tests including `test_a_text_subject_without_a_subject_shot_says_motion_was_not_checked`).

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/attribution/service.py python/src/thoth_control_plane/activities/source_attribution.py python/tests/attribution/test_service.py python/tests/activities/test_source_attribution.py
git commit -m "feat(attribution): scan all carousel slides and guard reaction shortcut"
```

---

### Task 3: `SlideReading` Schema, Local Slide OCR, and Batched `AgnoSlideReader`

**Files:**
- Modify: `python/src/thoth_control_plane/assembly/models.py`
- Modify: `python/src/thoth_control_plane/assembly/ports.py`
- Create: `python/src/thoth_control_plane/assembly/slides.py`
- Create: `python/src/thoth_control_plane/assembly/adapters/slides.py`
- Modify: `python/tests/assembly/test_models.py` (or create if absent)
- Create: `python/tests/assembly/test_slides.py`

**Interfaces:**
- `assembly/models.py`:
  - `SlideReading(StrictModel)`: `index: Annotated[int, Field(ge=1, le=100)]`, `media: MediaRef`, `source: Literal["input", "original"] = "input"`, `ocr_text: Annotated[str, Field(max_length=2_000)] = ""`, `objects: Annotated[list[str], Field(max_length=20)] = Field(default_factory=list)`, `summary: Annotated[str, Field(max_length=500)] = ""` (with validator ensuring `media.media_type.startswith("image/")`).
  - `ContentSet.slides: list[SlideReading] = Field(default_factory=list, max_length=20)`.
- `assembly/ports.py`: `SlideDescription(BaseModel)` + `SlideVisionReader(Protocol)` (`async def describe(self, frames: Sequence[Frame]) -> Sequence[SlideDescription]`).
- `assembly/slides.py`: `async def analyze_carousel_slides(candidates: Sequence[tuple[int, Literal["input", "original"], MediaRef]], *, root: Path, text: TextReader, vision: SlideVisionReader | None = None) -> list[SlideReading]`.
- `assembly/adapters/slides.py`: `class AgnoSlideReader(AgnoVisionReader)` implementing `SlideVisionReader` using batched structured JSON prompts (max 6 images per request).

- [ ] **Step 1: Write the failing tests**

In `test_models.py` and `test_slides.py`:

```python
# test_models.py
def test_content_set_defaults_slides_empty_for_legacy_payloads() -> None: ...
def test_slide_reading_rejects_video_media_ref() -> None: ...

# test_slides.py
@pytest.mark.asyncio
async def test_analyze_carousel_slides_reads_ocr_and_vision_batches(tmp_path: Path) -> None: ...

@pytest.mark.asyncio
async def test_analyze_carousel_slides_degrades_to_ocr_only_when_vision_fails(tmp_path: Path) -> None: ...

@pytest.mark.asyncio
async def test_analyze_carousel_slides_skips_missing_image_without_failing(tmp_path: Path) -> None: ...
```

- [ ] **Step 2: Run tests to verify failure**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/assembly/test_slides.py tests/assembly/test_models.py'"`
Expected: FAIL.

- [ ] **Step 3: Implement `SlideReading`, `SlideVisionReader`, `analyze_carousel_slides`, and `AgnoSlideReader`**

- Validate every file path stays within `root.resolve()`, convert PNG/WebP to JPEG bytes via Pillow when needed for Vision/RapidOCR (keep mock/plain test bytes fallback only if not needed or convert real PNG/WebP cleanly and fall back cleanly with warning on corrupt non-image bytes).
- Deduplicate OCR lines preserving order; bound `ocr_text` to 2,000 chars.
- Batch `vision.describe(...)` calls at `BATCH_SIZE = 6`; match returned `SlideDescription` items by 1-based batch position cleanly; bound `objects` (`<= 20` non-empty strings, `<= 60` chars each) and `summary` (`<= 500` chars). On `AttributionError` or any exception from `vision`, log warning and keep OCR text intact.
- Implement `AgnoSlideReader(AgnoVisionReader)` in `assembly/adapters/slides.py` returning `SlideBatchAnswer(slides: list[SlideDescription])` and unit-test its normalization and fallback with mocked Agno agent.

- [ ] **Step 4: Run tests to verify pass**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/assembly/test_slides.py tests/assembly/test_models.py'"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/assembly/models.py python/src/thoth_control_plane/assembly/ports.py python/src/thoth_control_plane/assembly/slides.py python/src/thoth_control_plane/assembly/adapters/slides.py python/tests/assembly/test_models.py python/tests/assembly/test_slides.py
git commit -m "feat(assembly): add carousel slide OCR and vision object analysis"
```

---

### Task 4: Wire Slide Analysis in `ContentAssembler` & Add Footage Carousel Search Fallthrough

**Files:**
- Modify: `python/src/thoth_control_plane/assembly/service.py`
- Modify: `python/src/thoth_control_plane/activities/content_assembly.py`
- Modify: `python/src/thoth_control_plane/footage/service.py`
- Test: `python/tests/assembly/test_service.py` (or `tests/activities/test_content_assembly.py`)
- Test: `python/tests/footage/test_service.py`

**Interfaces:**
- `AssemblyPorts.slide_reader: SlideVisionReader | None = None` wired in `build_production_assembler(settings)`.
- `ContentAssembler.build(inputs)` builds `ContentSet.slides` from `main_report.media` (`kind == "image"`) plus `inputs.report.media` (`kind == "image"`) when `verdict == "replaced"`, deduplicated by `(checksum, location)`.
- `FootageBuilder._build()` lets `_carousel(main)` fall through to normal `_start_context`/`_objects` + `_search` + `_creator` + `_check_all` via `_store.add_objects()` when zero carousel video clips are admitted (instead of finishing `"none"`).

- [ ] **Step 1: Write the failing tests**

```python
# assembly tests
@pytest.mark.asyncio
async def test_mixed_carousel_video_main_keeps_and_analyzes_input_photo_slides_even_when_replaced(tmp_path: Path) -> None:
    ...
    content_set = await assembler.build(AssemblyInputs(...))
    assert content_set.main.kind == "video"
    assert len(content_set.slides) == 2
    assert content_set.slides[0].ocr_text and content_set.slides[0].objects

# footage tests
@pytest.mark.asyncio
async def test_carousel_with_all_subtitle_videos_falls_through_to_normal_search() -> None:
    # Two carousel video slides rejected for subtitle; normal search objects run and admit clean b-roll
    ...
```

- [ ] **Step 2: Run tests to verify failure**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/activities/test_content_assembly.py tests/footage/test_service.py'"`
Expected: FAIL.

- [ ] **Step 3: Implement assembly wiring and footage carousel fallthrough**

- In `assembly/service.py`:
  - Collect unique `kind == "image"` items from `main_report` (`source`) and, if `verdict == "replaced"`, also from `inputs.report` (`"input"`), deduplicated by `checksum` then `location`, capped at 20.
  - Run `analyze_carousel_slides(..., root=inputs.artifact_root, text=self._ports.text, vision=self._ports.slide_reader)` and attach to `ContentSet(..., slides=slides)`.
- In `activities/content_assembly.py`:
  - Wire `slide_reader=AgnoSlideReader(openrouter, settings.THOTH_SOURCE_VISION_MODEL) if openrouter else None`.
  - Keep `scratch.pull([*media_locations(report), *media_locations(original)])` unchanged (already pulls all images).
- In `footage/service.py`:
  - Parameterize `_check_all(..., finalize: bool = True)`. When `slides` exist, run `_check_all(..., finalize=False)`. If `admitted` (total videos or creator photos) > 0, publish/finish and return `"ok"`. Otherwise (`total == 0`), fall through to the normal path (`_start_context` / `_objects`), calling `self._store.add_objects(workflow, ...)` on the existing `FootageRunRow` when objects are planned, and proceed with `_search` / `_creator` / `_check_all(..., finalize=True)`. Guard `run is not None` context check so a carousel-seeded row (`run.objects == [] and run.context is None`) still runs context generation once!

- [ ] **Step 4: Run tests to verify pass**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/activities/test_content_assembly.py tests/footage/test_service.py'"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/assembly/service.py python/src/thoth_control_plane/activities/content_assembly.py python/src/thoth_control_plane/footage/service.py python/tests/activities/test_content_assembly.py python/tests/footage/test_service.py
git commit -m "feat(assembly): populate slide readings and fall through rejected footage carousels"
```

---

### Task 5: Studio Materials Projection, B-Roll Attachment, Narration `ScriptFacts`, and OpenAPI Sync

**Files:**
- Modify: `python/src/thoth_control_plane/domain/studio_imports.py`
- Modify: `python/src/thoth_control_plane/assembly/studio.py`
- Modify: `python/src/thoth_control_plane/infrastructure/studio_import_repository.py`
- Modify: `python/src/thoth_control_plane/application/narration_script.py`
- Modify: `python/openapi.json`
- Modify: `dashboard/src/api/generated/control-plane.ts`
- Test: `python/tests/domain/test_studio_imports.py` (or `tests/infrastructure/test_studio_import_repository.py`)
- Test: `python/tests/application/test_narration_script.py`
- Test: `python/tests/application/test_workflow_studio_imports.py`

**Interfaces:**
- `domain/studio_imports.py`: `StudioMaterial.ocr_text: str | None = None`, `StudioMaterial.objects: list[str] = Field(default_factory=list)`; `inventory()` treats `slide` when `main.media_kind == "video"` as `disposition = "excluded"` (still keeping `scene_id = "scene_001"` so Materials exposes it and on-demand attachment works).
- `infrastructure/studio_import_repository.py`: `_overlay()` places `entry.role == "slide"` onto `track_b_roll` when `main.media_kind == "video"` (never colliding on `track_main_video`), keeping pure-image carousels on `track_main_video`.
- `assembly/studio.py`: projects `content_set.slides` into `slide` provenance/items (and `main` provenance for `main.kind == "images"` image 1) with `ocr_text`, `objects`, and `description`.
- `application/narration_script.py`: adds `SlideFact(StrictModel)` (`label`, `ocr_text`, `objects`, `summary`), `ScriptFacts.slides: list[SlideFact] = Field(default_factory=list)`, updates `facts_from_materials`, `build_script_request`, and `_evidence()`.

- [ ] **Step 1: Write the failing tests**

```python
# test_narration_script.py
def test_facts_from_materials_and_evidence_include_slide_ocr_and_objects() -> None:
    ...
    facts = facts_from_materials(materials, ("Title", "Desc"))
    assert len(facts.slides) == 1
    assert facts.slides[0].objects == ["TikTok profile screenshot", "phone"]
    assert unsupported_tokens(script, facts, []) == {}  # numbers/handles from slide OCR pass!

# test_workflow_studio_imports.py / test_studio_import_repository.py
@pytest.mark.asyncio
async def test_video_main_projects_carousel_slides_to_materials_and_attaches_on_b_roll(...) -> None:
    ...
```

- [ ] **Step 2: Run tests to verify failure**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/application/test_narration_script.py tests/application/test_workflow_studio_imports.py tests/infrastructure/test_studio_import_repository.py'"`
Expected: FAIL.

- [ ] **Step 3: Implement Studio projection, safe B-roll attachment, Narration ScriptFacts, and regenerate OpenAPI + TS types**

- Update `StudioMaterial` (`ocr_text: str | None = None`, `objects: list[str] = Field(default_factory=list)`).
- Update `assembly/studio.py` so `content_set.slides` populate `main` (index 1 of `images` main) and `slide` items (indices 2+ of `images` main, and ALL `content_set.slides` for `video` main), carrying `ocr_text`, `objects`, and `description` in `provenance` and bounded text.
- Update `domain/studio_imports.py` `inventory()` so when `main` has `media_kind == "video"`, `role == "slide"` items start `disposition = "excluded"` (in Materials, unblocking timeline auto-import) with `scene_id = "scene_001"`.
- Update `studio_import_repository.py` `_overlay()` so attaching a `slide` when `main.media_kind == "video"` adds to `track_b_roll` (`position=None`, `fit="contain"`, `_fill(asset)`), within `scene.duration_in_frames`, instead of colliding on `track_main_video`.
- Update `application/narration_script.py` (`SlideFact`, `ScriptFacts.slides`, `facts_from_materials`, `build_script_request`, `_evidence`).
- Run OpenAPI export & TS type generation:
  - `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && uv --project python run python python/scripts/export_openapi.py"` (check Makefile target / exact command used in repo)
  - `cd dashboard && bun run generate:control-plane-types`

- [ ] **Step 4: Run tests to verify pass**

Run: `wsl -e bash -lc "cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test T='tests/application/test_narration_script.py tests/application/test_workflow_studio_imports.py tests/infrastructure/test_studio_import_repository.py tests/api/test_openapi_contract.py'"`
and in `dashboard/`: `bun test src/features/studio/`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/domain/studio_imports.py python/src/thoth_control_plane/assembly/studio.py python/src/thoth_control_plane/infrastructure/studio_import_repository.py python/src/thoth_control_plane/application/narration_script.py python/openapi.json dashboard/src/api/generated/control-plane.ts python/tests/
git commit -m "feat(studio): expose slide OCR and objects to Materials and narration"
```

---

### Task 6: Full Verification Suite, SDD Checkpoint & CHANGELOG Record

**Files:**
- Modify: `.superpowers/sdd/2026-12-01-mixed-carousel-ocr-and-credit-attribution/progress.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Run full Python & Dashboard verification**

Run in WSL:
- `cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make lint` (verify exit 0)
- `cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test` (full suite)
- `cd /mnt/c/Users/mfr/Documents/MyTools/CLIPPER && make test-postgres` (if postgres test target applies cleanly)
Run in `dashboard/`:
- `bun test`
- `bunx tsc -b`
- `bun run build`

- [ ] **Step 2: Record results in `CHANGELOG.md` and SDD `progress.md`**

Append an entry under `Unreleased` in `CHANGELOG.md` and mark all tasks complete in `.superpowers/sdd/2026-12-01-mixed-carousel-ocr-and-credit-attribution/progress.md`, including exact command outputs and **Next steps** (push, PR, deploy branch CI image, live rerun of `DgZcJZFgVBP` on stage1).

- [ ] **Step 3: Commit**

```bash
git add CHANGELOG.md
git commit -m "docs: record mixed carousel OCR and cross-slide credit attribution"
```
