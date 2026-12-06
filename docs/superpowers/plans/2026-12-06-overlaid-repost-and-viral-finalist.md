# Overlaid Repost ORB Matching and Viral Finalist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover clean original videos (such as `@dubbers17`'s `96.4M`-view purple-outfit video on `DgZcJZFgVBP`) when reposts carry heavy text overlays and generic social-metric captions, without false-matching static backgrounds or leaking off-topic B-roll.

**Architecture:** `shortlist()` filters social-metric filler words (`followers`, `akun`, `juta`, etc.) and guarantees a finalist slot within `c1..c4` for a plausible upload whose play count exceeds all candidates ahead of it. `OrbMatcher.prepare_masked()` zeroes out RapidOCR text boxes (`3%` padding) at `1.0 fps`, and Attribution, Footage, and Assembly invoke it only as a fallback when standard unmasked ORB fails, gating every masked match through `is_copy(matrix)` (`MIN_PEAK = 3.0`, aligned time-offset) so static walls/sets never false-match. In Footage, `_trace_attributed` uses `PERSON_VISUAL`, orders pre-repost plausible uploads by plays ahead of post-repost uploads, and allows up to 2 high-play off-story pre-repost probes that either pass `stands_in` or reject as `"story"` without consuming `PER_QUERY = 2`.

**Tech Stack:** Python 3.10+, OpenCV (`cv2.ORB_create`), RapidOCR, Pydantic v2, pytest, Ruff.

**Spec:** `docs/superpowers/specs/2026-12-06-overlaid-repost-and-viral-finalist-design.md`

## Global Constraints

- Chat responses to the operator: Indonesian only; all repository code, comments, docstrings, commits, specs, plans, and ledger notes: English only.
- Commit format: single-line Conventional Commit `git commit -m "<type>(<scope>): <lowercase imperative>"`, <= 72 chars, no body, no trailer, no `Co-Authored-By`.
- New files under `docs/superpowers/` require `git add -f` because `docs/superpowers/` is gitignored; never stage `.superpowers/`, `graphify-out/`, `.codegraph/`, `.serena/`, `reports/`, or `research_notes/`.
- Standard unmasked `OrbMatcher.prepare` + `compare` must always run first; test doubles without `prepare_masked` / `matrix` (`ReplayMatcher`, `Matcher`, `SequenceMatcher`) keep exact existing behavior.
- Every text-masked match must pass `footage.recording.is_copy(matrix)` (`MIN_INLIERS = 25`, `MIN_FRAMES = 3`, `ALIGNED_SHARE = 0.6`, `MIN_PEAK = 3.0`) over `1.0 fps` frames (`<= 15 s` per repost video, `<= 60 s` per candidate); never accept a masked match on 2-frame `summarize_matches` alone.
- Off-story probes from `_trace_attributed` that do not pass `stands_in` must reject with `reason = "story"` so they never enter B-roll and never consume `PER_QUERY = 2`.
- No schema changes on `SourceAttribution`, `ContentSet`, OpenAPI, or Postgres tables.

## Review Focus

- Uniform or lower play counts on `overlap == 0` candidates (`play <= max_play(ahead)`): `shortlist()` must leave `on_topic` ordering untouched and promote a viral upload into `c1..c4` only when its plays strictly exceed `max_play(ahead)`.
- Text boxes touching frame borders (`0.0` / `1.0`) or covering the entire frame in `OrbMatcher.prepare_masked()`: coordinate padding (`MASK_PAD = 0.03`) must clamp to `[0, width]` and `[0, height]` and skip fully masked frames (`< MIN_MATCHES` keypoints) without raising.
- Static bedroom/podcast wall under a text mask (`35–41` uniform inliers across all frames, `peaks < 3.0`): `is_copy(matrix)` must reject the pair (`no_match` / keep input `Main`).
- Repost video frames containing zero OCR text boxes: the masked fallback must skip re-running ORB on videos whose sampled frames had no text boxes.
- Off-story high-play upload on a multi-topic credited channel (e.g. `@kompastv` volcano report) entering `_trace_attributed`: when `stands_in` is `False`, `_check` must reject it as `"story"` (even if `shows_object == "yes"`) without consuming `PER_QUERY = 2`, including on crash retries.

---

### Task 1: Viral Finalist Slot in `shortlist` and `OrbMatcher.prepare_masked`

**Files:**
- Modify: `python/src/thoth_control_plane/attribution/candidates.py:16-116`
- Modify: `python/src/thoth_control_plane/attribution/adapters/visual.py:14-70`
- Modify: `python/tests/attribution/test_candidates.py`
- Modify: `python/tests/attribution/test_local_adapters.py`

**Interfaces:**
- Consumes: `TextBox` from `thoth_control_plane.attribution.matching`, `Frame` from `thoth_control_plane.attribution.ports`, `is_copy` from `thoth_control_plane.footage.recording`
- Produces:
  - Updated `GENERIC_TOPIC_WORDS` and `top_viral` promotion in `shortlist(...)` (`attribution/candidates.py`)
  - `MASK_PAD = 0.03` and `OrbMatcher.prepare_masked(self, frames: Sequence[Frame], boxes: Sequence[Sequence[TextBox]] | None = None, *, step: int = 1) -> list[Any]` (`attribution/adapters/visual.py`)

- [ ] **Step 1: Write the failing unit tests in `test_candidates.py` and `test_local_adapters.py`**

Add to `python/tests/attribution/test_candidates.py`:

```python
def test_a_top_played_upload_joins_the_first_four_when_social_metrics_fill_the_caption() -> None:
    videos = [
        _video(1, "2026-08-23T22:00:00Z", plays=500, caption="schedule super packed"),
        _video(2, "2026-08-22T08:00:00Z", plays=12_000_000, caption="thank you for 1m followers"),
        _video(3, "2026-08-20T08:00:00Z", plays=45_800_000, caption="lets go 1m followers"),
        _video(4, "2026-08-18T08:00:00Z", plays=96_400_000, caption="which one is your fav #ootd"),
        _video(5, "2026-08-16T08:00:00Z", plays=46_100_000, caption="akun ig aku ke report"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="trendingbuzz.id",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic="Baru 3 minggu ngumpulin 1,7 juta followers tapi curhat videonya kena report",
        credited_handle=SOURCE,
    )

    first_four = [int(v.post_id) - 7677137235434687000 for v in kept[:4]]
    assert first_four[:3] == [1, 5, 4]  # closest, real topic ("report"), then 96.4M top viral
```

*(Note: verify existing `test_topic_matching_candidates_rank_after_the_closest_upload_by_overlap_and_plays` in `test_candidates.py`: since `"akun"` joins `GENERIC_TOPIC_WORDS`, video `4` (`"akun ig ke report wearing vs styling"`) still has `overlap = 2` (`"report"`, `"wearing"`) > video `3` (`overlap = 1`, `"wearing"`), so `[1, 4, 3, 2, 5]` stays unchanged!)*

Add to `python/tests/attribution/test_local_adapters.py`:

```python
def test_prepare_masked_recovers_panel_features_and_clamps_edge_boxes() -> None:
    _require_module("cv2")
    from PIL import Image, ImageDraw, ImageEnhance

    from thoth_control_plane.attribution.adapters.visual import OrbMatcher
    from thoth_control_plane.attribution.matching import TextBox
    from thoth_control_plane.footage.recording import is_copy

    def dense_overlay(panel: object) -> object:
        canvas = Image.new("RGB", (360, 640), "white")
        resized = panel.resize((360, 310))  # type: ignore[attr-defined]
        soft = ImageEnhance.Contrast(resized).enhance(0.65)
        canvas.paste(soft, (0, 0))
        draw = ImageDraw.Draw(canvas)
        rng = random.Random(999)
        for y in range(332, 636, 4):
            for x in range(4, 356, 4):
                if rng.random() < 0.7:
                    draw.rectangle((x, y, x + 2, y + 2), fill="black")
        return canvas

    originals = [_scene(seed) for seed in (10, 20, 30, 40)]
    repost = [
        Frame(float(i), _jpeg(dense_overlay(img), quality=80))
        for i, img in enumerate(originals)
    ]
    candidate = [Frame(float(i), _jpeg(img)) for i, img in enumerate(originals)]
    box = [TextBox(text="TRENDINGBUZZ", top=0.50, bottom=1.02, left=-0.01, right=1.01)]
    full_box = [TextBox(text="FULL", top=0.0, bottom=1.0, left=0.0, right=1.0)]
    matcher = OrbMatcher(step=2)

    async def run() -> tuple[list[int], bool, list[object]]:
        cand_1fps = await matcher.prepare_masked(candidate, None, step=1)
        unmasked = await matcher.compare(await matcher.prepare(repost), cand_1fps)
        masked = await matcher.prepare_masked(repost, [box] * len(repost), step=1)
        copied = is_copy(await matcher.matrix(masked, cand_1fps))
        empty = await matcher.prepare_masked([repost[0]], [full_box], step=1)
        return unmasked, copied, empty

    unmasked, copied, empty = asyncio.run(run())
    assert max(unmasked) < 25
    assert copied is True
    assert empty == []
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run (from WSL): `make test T='tests/attribution/test_candidates.py tests/attribution/test_local_adapters.py -k "top_played_upload or prepare_masked"'`
Expected: FAIL (`first_four` missing `4`, and `OrbMatcher` has no `prepare_masked`)

- [ ] **Step 3: Implement `GENERIC_TOPIC_WORDS` + `top_viral` in `candidates.py` and `prepare_masked` in `visual.py`**

In `python/src/thoth_control_plane/attribution/candidates.py`:
- Add `"followers"`, `"follower"`, `"pengikut"`, `"likes"`, `"views"`, `"juta"`, `"ribu"`, `"akun"`, `"user"`, `"users"` to `GENERIC_TOPIC_WORDS`.
- After sorting `on_topic` (and building `off_topic = [video for video in rest if overlap(video) == 0]`):
  - Set `ahead = [kept[0], *on_topic[:2]]`.
  - Set `pool = [*on_topic[2:], *off_topic]`.
  - If `pool`: find `viral = max(pool, key=lambda v: (v.engagement.get("play", 0), -_order(v, repost_time)[0]))`. When `viral.engagement.get("play", 0) > max(v.engagement.get("play", 0) for v in ahead)`, return `[*ahead, viral, *(v for v in pool if v is not viral)], dict(counts)`; otherwise return `[*ahead, *pool], dict(counts)`.

In `python/src/thoth_control_plane/attribution/adapters/visual.py`:
- Import `TextBox` from `thoth_control_plane.attribution.matching` and define `MASK_PAD = 0.03`.
- Add `async def prepare_masked(self, frames: Sequence[Frame], boxes: Sequence[Sequence[TextBox]] | None = None, *, step: int = 1) -> list[Any]:` slicing `chosen = list(frames[::step])` and `chosen_boxes = list(boxes[::step]) if boxes is not None else None`, delegating to `asyncio.to_thread(self._prepare, chosen, chosen_boxes)`.
- Update `_prepare(self, frames: list[Frame], boxes: list[Sequence[TextBox]] | None = None) -> list[Any]`: when `boxes is not None` and `boxes[i]` is non-empty for frame `i`, create `mask = np.full(image.shape, 255, dtype=np.uint8)` and zero `mask[y1:y2, x1:x2] = 0` for each box with `x1 = max(0, int((b.left - MASK_PAD) * width))`, `x2 = min(width, int((b.right + MASK_PAD) * width))`, `y1 = max(0, int((b.top - MASK_PAD) * height))`, `y2 = min(height, int((b.bottom + MASK_PAD) * height))`, passing `mask` to `orb.detectAndCompute(image, mask)`.

- [ ] **Step 4: Run attribution unit, adapter, and golden tests plus linter**

Run (from WSL): `make test T='tests/attribution' && make lint`
Expected: PASS, exit 0

- [ ] **Step 5: Commit**

```bash
git add -f docs/superpowers/specs/2026-12-06-overlaid-repost-and-viral-finalist-design.md docs/superpowers/plans/2026-12-06-overlaid-repost-and-viral-finalist.md
git commit -m "docs: add overlaid repost matching and viral finalist spec and plan"
git add python/src/thoth_control_plane/attribution/candidates.py python/src/thoth_control_plane/attribution/adapters/visual.py python/tests/attribution/test_candidates.py python/tests/attribution/test_local_adapters.py
git commit -m "feat(attribution): reserve viral finalist slot and mask text in ORB"
```

---

### Task 2: Text-Masked `1.0 fps` `is_copy` Fallback in Attribution and Assembly

**Files:**
- Modify: `python/src/thoth_control_plane/attribution/service.py:76-116,195-333,523-585`
- Modify: `python/src/thoth_control_plane/assembly/service.py:483-530`
- Modify: `python/tests/attribution/test_service.py`
- Modify: `python/tests/assembly/test_service.py`

**Interfaces:**
- Consumes: `OrbMatcher.prepare_masked` and `OrbMatcher.matrix` from Task 1, `MIN_INLIERS` and `is_copy` from `thoth_control_plane.footage.recording`
- Produces:
  - `MASKED_REPOST_SECONDS = 15.0` and `MASKED_CANDIDATE_SECONDS = 60.0`
  - Lazy per-video text-masked `is_copy(matrix)` fallback in `SourceAttributor` (`attribution/service.py`) and `ContentAssembler._same_recording` (`assembly/service.py`)

- [ ] **Step 1: Write the failing tests in `tests/attribution/test_service.py` and `tests/assembly/test_service.py`**

Add to `python/tests/attribution/test_service.py`:

```python
class MaskedCopyMatcher:
    """Unmasked compare misses (overlay took the keypoints); masked 1 fps matrix exposes rows."""

    def __init__(self, matrix_rows: list[list[int]]) -> None:
        self.matrix_rows = matrix_rows
        self.masked_calls = 0

    async def prepare(self, frames: Any) -> str:
        return "unmasked"

    async def compare(self, repost: Any, candidate: Any) -> list[int]:
        return [12, 15, 9]

    async def prepare_masked(self, frames: Any, boxes: Any = None, *, step: int = 1) -> list[str]:
        if boxes is not None:
            self.masked_calls += 1
        return [f"f{i}" for i in range(len(frames))]

    async def matrix(self, a: Any, b: Any) -> list[list[int]]:
        return self.matrix_rows


@pytest.mark.asyncio
async def test_masked_repost_matching_accepts_aligned_peaks_and_rejects_a_static_wall() -> None:
    boxes = {i: [["TRENDINGBUZZ", 0.6, 0.95]] for i in range(5)}
    case = _case()
    case["frames"]["repost"] = _frames(5, boxes)
    aligned = [
        [95, 5, 4, 6, 3],
        [4, 88, 6, 5, 4],
        [5, 6, 92, 4, 5],
        [6, 4, 5, 79, 6],
    ]
    static_wall = [
        [41, 36, 38, 35, 39],
        [37, 40, 35, 38, 36],
        [39, 35, 41, 37, 38],
        [36, 38, 37, 40, 35],
    ]

    ports_ok = replay_ports(case)
    object.__setattr__(ports_ok, "matcher", MaskedCopyMatcher(aligned))
    ok = await SourceAttributor(ports_ok, Tuning(finalist_concurrency=1)).identify(
        "wf_ref", parse_report(_report()), VIDEO
    )
    assert ok.attribution.verdict == "replaced"

    ports_wall = replay_ports(case)
    object.__setattr__(ports_wall, "matcher", MaskedCopyMatcher(static_wall))
    wall = await SourceAttributor(ports_wall, Tuning(finalist_concurrency=1)).identify(
        "wf_ref", parse_report(_report()), VIDEO
    )
    assert (wall.attribution.verdict, wall.attribution.reason) == ("unresolved", "no_match")


@pytest.mark.asyncio
async def test_repost_frames_without_text_boxes_skip_masked_preparation() -> None:
    case = _case()
    case["frames"]["repost"] = _frames(4)  # zero OCR boxes on every frame
    case["decisions"] = {
        "is_repost": 0.95,
        "handle": SOURCE,
        "handle_probability": 0.9,
        "platform": "tiktok",
        "platform_probability": 0.9,
    }
    ports = replay_ports(case)
    matcher = MaskedCopyMatcher([[95, 5, 4], [4, 90, 5], [5, 4, 88]])
    object.__setattr__(ports, "matcher", matcher)
    report = _report(text=f"cr: @{SOURCE}")

    outcome = await SourceAttributor(ports, Tuning(finalist_concurrency=1)).identify(
        "wf_ref", parse_report(report), VIDEO
    )
    assert outcome.attribution.verdict == "unresolved"
    assert matcher.masked_calls == 0
```

Add to `python/tests/assembly/test_service.py`:

```python
class OverlayText:
    async def read(self, frame: Frame) -> list[TextBox]:
        return [TextBox("TRENDINGBUZZ", 0.6, 0.95)]


class MaskedAssemblyMatcher:
    def __init__(self, matrix_rows: list[list[int]]) -> None:
        self.matrix_rows = matrix_rows

    async def prepare(self, frames: Any) -> list[bytes]:
        return [frame.jpeg for frame in frames]

    async def compare(self, repost: Any, candidate: Any) -> list[int]:
        return [12, 14, 9]

    async def prepare_masked(
        self, frames: Any, boxes: Any = None, *, step: int = 1
    ) -> list[bytes]:
        return [frame.jpeg for frame in frames]

    async def matrix(self, a: Any, b: Any) -> list[list[int]]:
        return self.matrix_rows


def test_assembly_stand_in_falls_back_to_masked_is_copy_and_rejects_static_wall(
    tmp_path: Path,
) -> None:
    aligned = [[90, 4, 5, 4], [5, 85, 4, 5], [4, 5, 92, 4]]
    wall = [[41, 37, 38, 36], [38, 40, 36, 39], [37, 38, 41, 35]]

    ok = _swap_build(
        tmp_path,
        _scene_view(),
        matcher=MaskedAssemblyMatcher(aligned),  # type: ignore[arg-type]
        text=OverlayText(),
    )
    assert ok.main.source == "footage"
    assert ok.main.match == "same recording: 3 repost frames hold it, up to 92 inliers"

    rejected = _swap_build(
        tmp_path,
        _scene_view(),
        matcher=MaskedAssemblyMatcher(wall),  # type: ignore[arg-type]
        text=OverlayText(),
    )
    assert rejected.main.source == "input"
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run (from WSL): `make test T='tests/attribution/test_service.py tests/assembly/test_service.py -k "masked_repost_matching or without_text_boxes_skip or masked_is_copy"'`
Expected: FAIL (`ok.attribution.verdict == "unresolved"`, `ok.main.source == "input"`)

- [ ] **Step 3: Implement lazy text-masked `1.0 fps` `is_copy` fallback in `attribution/service.py` and `assembly/service.py`**

In `python/src/thoth_control_plane/attribution/service.py`:
- Import `MIN_INLIERS, is_copy` from `thoth_control_plane.footage.recording`; define `MASKED_REPOST_SECONDS = 15.0` and `MASKED_CANDIDATE_SECONDS = 60.0`.
- Keep per-video repost frame lists `repost_videos: list[list[Frame]] = [v for v in [frames, *each_slide_video_frames] if v]` alongside `slide_frames`. Cache any OCR boxes already read during `to_read` by frame identity/object so `0..3 s` frames are never OCR-read twice.
- Pass a lazy async loader `masked_repost` into `_evaluate` / `_check` (guarded by `asyncio.Lock` so concurrent finalists compute masked repost features at most once):
  - When `_supports_masked(self._ports.matcher)` (`hasattr(matcher, "prepare_masked") and hasattr(matcher, "matrix")`) is `False`, return `[]`.
  - For each `video_frames` in `repost_videos`: take `window = [f for f in video_frames if f.second < MASKED_REPOST_SECONDS]`; read OCR `boxes = [cached_or_read(f) for f in window]`. If `not any(boxes)`, skip that video! Otherwise append `await matcher.prepare_masked(window, boxes, step=1)` (if non-empty).
- In `_check`: run the existing unmasked `compare` first (preserving `finalist.rejected = "no_video"` whenever `frames` is empty / `summary is None` without candidate video frames). When `frames` is non-empty, `finalist.matched_frames < self._tuning.min_matched_frames`, and `_supports_masked(self._ports.matcher)`:
  - Load `masked_videos = await get_masked_repost()`. If non-empty:
    - Prepare `cand_1fps = await matcher.prepare_masked([f for f in frames if f.second < MASKED_CANDIDATE_SECONDS], None, step=1)`.
    - If `cand_1fps`: for each `masked_vid` in `masked_videos`, compute `mat = await self._guard(matcher.matrix(masked_vid, cand_1fps), "match")`. If `mat and is_copy(mat)`:
      - Set `finalist.matched_frames = sum(1 for row in mat if row and max(row) >= MIN_INLIERS)`, `finalist.inliers = max(max(row) for row in mat if row)`, `finalist.rejected = None`, and `return`.

In `python/src/thoth_control_plane/assembly/service.py`:
- Import `MIN_INLIERS, is_copy` from `thoth_control_plane.footage.recording`; define `MASKED_REPOST_SECONDS = 15` and `MASKED_CANDIDATE_SECONDS = 60`.
- In `_same_recording`: keep the existing 12-frame unmasked loop over `videos` first! Only if that loop finishes with no match and `hasattr(matcher, "prepare_masked") and hasattr(matcher, "matrix")`:
  - Sample `1.0 fps` frames on `clip` (`seconds = item.video.duration_seconds or await self._ports.probe.duration(clip)`, `count = max(1, min(int(seconds) or 1, MASKED_CANDIDATE_SECONDS))`, `[frame_at(clip, i + 0.5, width=MATCH_WIDTH) for i in range(count)]`) and `cand_1fps = await matcher.prepare_masked(cand_frames, None, step=1)`. If `not cand_1fps`, return `None`.
  - Iterate `position, video in enumerate(videos)` (with the same `try ... except Exception:` warning isolation): sample `1.0 fps` frames up to `MASKED_REPOST_SECONDS`, read `boxes = [await self._ports.text.read(f) for f in rep_frames]`; if `not any(boxes)`, `continue`. Prepare `rep_masked = await matcher.prepare_masked(rep_frames, boxes, step=1)`; if `rep_masked`: run `mat = await matcher.matrix(rep_masked, cand_1fps)`. If `is_copy(mat)`:
    - Compute `held = sum(1 for row in mat if row and max(row) >= MIN_INLIERS)` and `best = max(max(row) for row in mat if row)`.
    - Return `f"same recording{where}: {held} repost frames hold it, up to {best} inliers"` (`where = "" if position == 0 else f" (slide {video.index})"`).

- [ ] **Step 4: Run attribution and assembly test suites plus linter**

Run (from WSL): `make test T='tests/attribution tests/assembly' && make lint`
Expected: PASS, exit 0

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/attribution/service.py python/src/thoth_control_plane/assembly/service.py python/tests/attribution/test_service.py python/tests/assembly/test_service.py
git commit -m "feat(attribution): fall back to text-masked ORB copy alignment"
```

---

### Task 3: Safe Attributed Trace (`PERSON_VISUAL`, Pre-Repost Viral Order, Stand-In Probes) and Masked Footage Copy Check

**Files:**
- Modify: `python/src/thoth_control_plane/footage/service.py:180-260,1015-1110,1825-1865,1940-2065`
- Modify: `python/tests/footage/test_service.py`
- Modify: `docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md`
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: `parse_time, plausible` from `thoth_control_plane.attribution.candidates`, `OrbMatcher.prepare_masked` from Task 1, `PERSON_VISUAL` from `thoth_control_plane.footage.context`
- Produces:
  - `MAX_STAND_IN_PROBES = 2` and `MASKED_MAIN_SECONDS = 15` in `footage/service.py`
  - `_Build.main_masked: list[Any] | None = None` and `_Build.slide_masked: list[list[Any]] = field(default_factory=list)`
  - `PERSON_VISUAL` on `_trace_attributed` when `card.people` is non-empty, pre-repost play-ordered attributed rows, stand-in-only rejection (`reason = "story"`) for off-story `OCR_TRACED` probes when `not stands_in`

- [ ] **Step 1: Write the failing tests in `python/tests/footage/test_service.py`**

Add to `python/tests/footage/test_service.py`:

```python
class MaskedFootageMatcher(Matcher):
    """Unmasked prepare keeps `:clutter` so unmasked copy fails; masked strips it."""

    async def prepare(self, frames: Sequence[Frame]) -> list[bytes]:
        return [
            frame.jpeg if frame.jpeg.endswith(b"clutter") else frame.jpeg.rsplit(b":", 1)[0]
            for frame in frames
        ]

    async def prepare_masked(
        self, frames: Sequence[Frame], boxes: Any = None, *, step: int = 1
    ) -> list[bytes]:
        if boxes is not None and any(boxes):
            return [frame.jpeg.rsplit(b":", 1)[0] for frame in frames[::step]]
        return await self.prepare(frames[::step])


async def test_an_off_story_attributed_probe_stands_in_or_rejects_as_story_without_taking_quota(
    store: FootageStore, tmp_path: Path
) -> None:
    from dataclasses import replace

    from thoth_control_plane.attribution.models import AttributionEvidence
    from thoth_control_plane.footage.context import CardPerson, ContextCard

    card = ContextCard(
        main_kind="commentary",
        event="Dudut curhat akun kena report massal hingga stres",
        spoken=["report", "curhat"],
        queries=["Dudut kena report"],
        people=[CardPerson(name="Dudut", aliases=["Desi Daliyanti"], accounts=["@dubbers17"])],
    )
    post_repost_new = DiscoveredVideo(
        post_id="7716082442699918612",
        owner_handle="dubbers17",
        canonical_url="https://www.tiktok.com/@dubbers17/video/7716082442699918612",
        published_at="2026-10-12T07:00:00Z",  # after support_report()'s 2026-10-10
        duration_seconds=12.0,
        engagement={"play": 3_600_000},
        caption="curhat soal report hari ini",
    )
    off_story_volcano = DiscoveredVideo(
        post_id="7712999999999999999",
        owner_handle="dubbers17",
        canonical_url="https://www.tiktok.com/@dubbers17/video/7712999999999999999",
        published_at="2026-10-08T08:00:00Z",
        duration_seconds=13.0,
        engagement={"play": 50_000_000},
        caption="resep seblak pedas #kuliner",
    )
    viral_purple_original = DiscoveredVideo(
        post_id="7712000000000000001",
        owner_handle="dubbers17",
        canonical_url="https://www.tiktok.com/@dubbers17/video/7712000000000000001",
        published_at="2026-10-05T08:00:00Z",
        duration_seconds=12.0,
        engagement={"play": 96_400_000},
        caption="which one is your fav #outfitideas #styling",
    )
    on_story_pre = DiscoveredVideo(
        post_id="7711000000000000002",
        owner_handle="dubbers17",
        canonical_url="https://www.tiktok.com/@dubbers17/video/7711000000000000002",
        published_at="2026-10-03T08:00:00Z",
        duration_seconds=14.0,
        engagement={"play": 46_100_000},
        caption="akun aku ke report terus",
    )
    inputs = _repost_inputs(tmp_path, _video_main(tmp_path))
    assert inputs.attribution is not None
    verdict = inputs.attribution.model_copy(
        update={
            "evidence": [
                AttributionEvidence(kind="decision", detail="credit @dubbers17", confidence=0.93),
                AttributionEvidence(kind="decision", detail="credit platform tiktok"),
            ]
        }
    )
    inputs = replace(inputs, attribution=verdict)
    judge = Judge()
    ports = _copies(
        frozenset({"MAINREC"}),
        MAINREC="purple",
        **{
            str(viral_purple_original.canonical_url): "purple",
            str(off_story_volcano.canonical_url): "volcano",
            str(on_story_pre.canonical_url): "dress2",
            str(post_repost_new.canonical_url): "car",
        },
    )
    ports["matcher"] = MaskedFootageMatcher()
    await _builder(
        store,
        judge=judge,
        card=Cards(card),
        context_enabled=True,
        creator=AnyCreator(
            [post_repost_new, off_story_volcano, viral_purple_original, on_story_pre]
        ),
        photos=Photos(),
        **ports,
    ).build(inputs)

    rows = {c.url: c for c in store.candidates("wf_a")}
    assert rows[str(viral_purple_original.canonical_url)].relation == "same_event"
    assert rows[str(viral_purple_original.canonical_url)].status == "admitted"
    assert rows[str(off_story_volcano.canonical_url)].status == "rejected"
    assert rows[str(off_story_volcano.canonical_url)].reason == "story"
    assert rows[str(on_story_pre.canonical_url)].status == "admitted"
    assert all(v == "a person on camera" for v in judge.calls)
```

- [ ] **Step 2: Run targeted test to verify it fails**

Run (from WSL): `make test T='tests/footage/test_service.py -k "off_story_attributed_probe"'`
Expected: FAIL (`KeyError` on `viral_purple_original` because `_trace_rows` dropped it at `_off_story`, and `judge.calls` received stripped `card.event` instead of `"a person on camera"`)

- [ ] **Step 3: Implement safe `_trace_attributed` probes, `PERSON_VISUAL`, and masked recording fallback in `footage/service.py`**

In `python/src/thoth_control_plane/footage/service.py`:
- Import `parse_time, plausible` from `thoth_control_plane.attribution.candidates`; define `MAX_STAND_IN_PROBES = 2`, `MASKED_MAIN_SECONDS = 15`, and `MASKED_CANDIDATE_SECONDS = 60`.
- Add `main_masked: list[Any] | None = None` and `slide_masked: list[list[Any]] = field(default_factory=list)` to `_Build`.
- Extract `_off_story_at(self, text: str, published_at: str | None, main_published: str | None, card: ContextCard, reposter: str = "") -> bool` from `_off_story` (with `_off_story` delegating `self._off_story_at(text, published_at, main.post.published_at, card, reposter)`), because `_check` has `state.main_published` rather than `main: SourceReport`.
- In `_trace_attributed`:
  - Set `visual = PERSON_VISUAL if card.people else (strip_names(card.event, card) or DEFAULT_VISUAL)[:300]`.
  - Compute `repost_time = parse_time(main.post.published_at)`.
  - Partition `videos` into `pre = sorted((v for v in videos if plausible(v, repost_time)), key=lambda v: -v.engagement.get("play", 0))` and `later = [v for v in videos if not plausible(v, repost_time)]`.
  - Select up to `MAX_STAND_IN_PROBES` videos from `pre` whose `str(v.canonical_url) not in known`, `text_gate(...) is None`, and `self._off_story(f"{v.caption} {v.owner_handle}", v.published_at, main, card, reposter)` is `True` as `probes` (`NewCandidate(..., source="trace", query=OCR_TRACED, visual=visual, status="pending")`, adding their URLs to `known`), placed **ahead** of `_trace_rows(..., [*pre, *later], ...)` so `queues[OCR_TRACED]` screens highest-play pre-repost probes and on-story pre-repost clips before post-repost uploads!
- In `_check`:
  - Compute `probe_only = state.repost_main and candidate.source == "trace" and candidate.query == OCR_TRACED and state.card is not None and self._off_story_at(f"{candidate.caption} {candidate.owner_handle}", candidate.published_at, state.main_published, state.card, state.reposter)`.
  - Immediately after `stands_in` is decided (and after `talking` rejection): if `probe_only and not stands_in`, `return await self._reject(workflow, root, candidate, location, owned, "story", state, **seen)`!
- In `_main_recording`, `_slide_recordings`, and `_evidence`:
  - Add helper `async def _masked_recording(self, frames: list[Frame], state: _Build) -> list[Any]`: when `not state.repost_main` or `not hasattr(self._ports.matcher, "prepare_masked")` or `not frames`, return `[]`; take `window = frames[:MASKED_MAIN_SECONDS]`, read `boxes = [await self._ports.text.read(f) for f in window]`; return `list(await self._ports.matcher.prepare_masked(window, boxes, step=1) or [])` if `any(boxes)` else `[]`.
  - Add helper `async def _masked_copy_of(self, masked_repost: list[Any], cand_features: list[Any]) -> bool`: when `not masked_repost` or `not cand_features` or `not hasattr(self._ports.matcher, "matrix")`, return `False`; return `is_copy(await self._ports.matcher.matrix(masked_repost, cand_features[:MASKED_CANDIDATE_SECONDS]))`.
  - In `_main_recording`, unpack `frames, state.main_recording = await self._recording(path)` once and set `state.main_masked = await self._masked_recording(frames, state)`. In `_slide_recordings`, unpack `frames, rec = await self._recording(path)` once, append `rec` to `state.slide_recordings`, and if `masked := await self._masked_recording(frames, state)`, append `masked` to `state.slide_masked`.
  - In `_evidence`, compute `copies_main = await self._copy_of(features, state.main_recording or []) or (state.repost_main and await self._masked_copy_of(state.main_masked or [], features))`, and in the slide loop when `not copies_slide`, also check `any([await self._masked_copy_of(m, features) for m in state.slide_masked])` (stopping at the first match).

- [ ] **Step 4: Run full verification suite (`make lint`, `make test`, `make test-postgres`) and update docs/CHANGELOG**

Run (from WSL):
- `make lint` -> exit 0
- `make test` -> all pass, exit 0
- `make test-postgres` -> all pass, exit 0

Update `.superpowers/sdd/2026-12-06-overlaid-repost-and-viral-finalist/progress.md` (and cross-link in `.superpowers/sdd/2026-12-06-repost-original-recovery/progress.md`), append an amendment pointer to `docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md`, and add a concise update under the `2026-12-06` section of `CHANGELOG.md` with actual test counts and **Next steps**.

- [ ] **Step 5: Commit implementation and docs**

```bash
git add python/src/thoth_control_plane/footage/service.py python/tests/footage/test_service.py
git commit -m "feat(footage): probe pre-repost viral uploads and mask copy checks"
git add -f docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md
git add CHANGELOG.md
git commit -m "docs: record overlaid repost matching and viral finalist updates"
```
