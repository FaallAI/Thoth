# Mixed carousel OCR/object reading and cross-slide credit attribution

Status: approved by the operator on 2026-12-01. Branch: `feat/mixed-carousel-ocr-and-credit-attribution`,
cut from `feat/instagram-gated-fallback` (`73996182`; rebase onto `master` after that PR merges).

## Intent

Run `wf_96d9bee933b81ad156390452` on `https://www.instagram.com/p/DgZcJZFgVBP/` (a 9-slide mixed
carousel of 3 videos and 6 photos from news aggregator `@trendingbuzz.id`) exposed two gaps:

1. **Original source credit replacement did not trigger (`attribution`):**
   - `activities/source_attribution.py` pulls only the first video (`media[0]`) and reads OCR from
     its first 3 seconds (`credit_seconds`). On `DgZcJZFgVBP`, the explicit credit
     `Sumber:TikTok/dubbers17` is printed across slides 2–9 (most cleanly on photo slides 3 and
     5–9), while slide 1 only shows `user16602878885-Pencipta` and a clipped corner label
     `Vd:tt)`.
   - `attribution/credit.py` only extracts `@handles` and lowercase bare watermarks from frames;
     it never extracts named credits like `Sumber:TikTok/dubbers17`, and OCR misreads `TikTok` on
     video slides as `TaTok` / `TakTok` / `TiTok`.
   - Vision classified slide 1 (an embedded TikTok green-screen video inside a `TRENDINGBUZZ` news
     border) as `reaction_shape = "green_screen"`, `subject_media = "text"`. `attribution/service.py`
     short-circuited in `_reaction()` to `verdict = "original"` before `_credit()` or candidate
     matching ever ran.
2. **Mixed carousel photo slides were dropped and never read for text/objects (`assembly`, `footage`, `studio`, `narration`):**
   - In `assembly/service.py`, `_main_fields()` selects `if videos: kind = "video"` and drops all
     `kind == "image"` carousel slides (`images: []`).
   - RapidOCR ran only on `video` media; photo slides were never read by OCR or Vision, so neither
     Studio Materials nor `ScriptFacts` saw the text, statistics, clarification claims, handles, or
     objects inside those photos.
   - In `footage/service.py`, when `_carousel(main)` finds 2+ videos in an Instagram `/p/` or X
     post and rejects every slide video (e.g. `rejected={'subtitle': 2}`), it returns `"none"`
     immediately instead of falling through to normal footage search and creator material.

## Goals

1. **Cross-slide attribution OCR & explicit credit replacement:**
   - Read OCR across all media items of the input post (remaining video slides' opening seconds + all
     photo slides), not only `media[0]`.
   - Extract explicit third-party named credits (`Sumber:TikTok/dubbers17`, `cr:`, `sc:`, `yt:`,
     `tt:`, `via`, `dok.`) across captions and OCR lines, normalizing common OCR typos of platform
     names (`TaTok`/`TakTok`/`TiTok` -> `tiktok`, etc.) through one shared rule set used by both
     `attribution/credit.py` and `footage/reposts.py`.
   - Never short-circuit `_reaction()` to `"original"` when an explicit third-party `@handle`
     credit is burned into a frame or slide (`Sumber:TikTok/dubbers17`), or when
     `subject_media in ("text", "image")` has no creator visible in `cover.shows` (`"creator"` /
     `"both"` absent). A plain channel name (`Sumber: Kompas TV`) is not such a credit.
   - Amended by the operator on 2026-12-01: a credit only in the caption (`cr: @akun`) does not
     skip the reaction judge when the creator is on screen, because creators credit the clip they
     react to. The caption credit still feeds the credit decision when the judge calls it a repost.
   - Amended by the operator on 2026-12-01: when the repost has no frames to match (a photo-only
     carousel, a post without video, flat frames), a candidate replaces it only when it covers the
     same topic. Each finalist's caption plus a local Whisper transcript of its first 180 s is
     compared with the post's caption and slide OCR: a local embedding below 0.2 rejects it as
     `off_topic` without a paid call; otherwise Jev's `same_topic` probability must reach 0.6. The
     first finalist that passes ends the search; none passing leaves the verdict `unresolved`
     (`no_match`). A failing Whisper or Jev stops attribution with a typed error; a missing
     embedder skips only the prefilter.
   - Compare finalists against the repost's extra carousel video frames as well as `video[0]` so a
     match on slide 2+ can still replace the main video (`verdict = "replaced"`).
   - Amended by the operator on 2026-12-02: a repost whose original was not found (verdict
     `unresolved` for `no_credit`, `no_plausible_candidate`, `no_match` or `discovery_*`; never
     `frames_failed`, never `original`) gives its main to an admitted footage clip of its own
     scene, under these gates, all required:
     - Provenance: only a clean original may stand in, so another repost of the same recording
       never becomes the main. The footage run already keeps one `same_event` clip, and only from
       the creator, a traced credit or a story person's own account with at most 15% on-screen
       text (footage spec 9.4 and 10.6). In such a run, a clean original that copies the main's
       recording is kept instead of rejected as a duplicate; a copy from any other account stays
       a duplicate.
     - Never the reposter: in such a run the post's own account is the one that reposted, so its
       uploads (the `creator` listing included) count as no original in footage, and assembly
       never lets a clip from that account stand in.
     - The clip shows the object (`shows_object = yes`) and fits the story
       (`story_score >= THOTH_FOOTAGE_STORY_MIN`, 0.36).
     - A video repost: attribution's recording match over 12 frames of each video at 360 px, at
       least 40 inliers on at least 2 repost frames.
     - A photo repost (operator option A): the footage run asks the scene question against the
       first photo, and attribution's topic check passes: text similarity of at least 0.2, then
       Jev `same_topic` of at least 0.6, over the post's caption and slide OCR against the clip's
       caption and speech.
     Up to 3 clips are checked, a traced one first, then by story score. The chosen clip leaves the
     footage list, the main records `source = "footage"` and `match` (what proved it), and the
     attribution verdict stays `unresolved`. Only the video and its credit move: the main keeps the
     post's title and caption, which drive the script, figures and comments, and the repost's
     photos stay in `ContentSet.slides`. Without a matcher or topic judge, or when a
     check fails, the repost stays the main.
   - Amended again on 2026-12-06 after live run `wf_37cd71b883baf10be668af88`: finalists ranked
     by topic overlap (4 of them), the credited account traced by footage, clean originals that
     talk to camera or copy a later carousel video standing in, and assembly pulling the footage
     clips it checks. See `docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md`.
2. **Carousel photo OCR + object reading (even when `main` is replaced, Operator Option A):**
   - Preserve photo slides in an additive, backward-compatible `ContentSet.slides` list
     (`list[SlideReading]`, default `[]`), keeping `Main` validation untouched.
   - Collect photo slides from `main_report` and, when `verdict == "replaced"`, also from
     `inputs.report` (deduplicated, capped at 20), so context photos in a repost carousel remain
     available even after the main video becomes the clean original upload.
   - Analyze every photo slide using local `RapidOcrReader` (`ocr_text`) plus batched structured
     Vision calls (`THOTH_SOURCE_VISION_MODEL`, up to 6 images per call) to extract concrete
     `objects` and a concise factual `summary` (degrading cleanly to OCR-only on Vision outage).
3. **Studio Materials, Narration Facts & Footage fallback:**
   - Expose photo slide `ocr_text`, `objects`, and `summary` on `StudioMaterial` (optional defaulted
     fields) and project photo slides for video-main workflows into `role = "slide"` without
     overlapping `track_main_video` (`disposition = "excluded"` on video-main inventories, attachable
     on demand onto `track_b_roll`). Pure-image carousels (`main.kind == "images"`) keep exact
     existing slideshow placement on `track_main_video`.
   - Feed slide `ocr_text`, `objects`, and `summary` into `ScriptFacts` and `_evidence()` in
     `application/narration_script.py` so scripts can accurately state facts and objects seen in
     the photos without `unsupported_tokens()` flagging them.
   - In `footage/service.py`, if `_carousel(main)` finds zero admitted clips after screening, continue
     into the normal search + creator pipeline on the same run instead of returning `"none"`.

## Non-goals

- Changing `MAX_SOURCE_AGE` (14 days) in `attribution/candidates.py`.
- Auto-attaching all carousel photo slides over a playing `main` video timeline (keeps the video
  unblocked unless an operator adds a slide from Materials).
- Modifying Studio Planner (`assembly/planner_service.py`) shot selection for stills beyond what
  Studio Materials already exposes.

## Design Summary

- **`attribution/credit.py` & `footage/reposts.py`:** Shared explicit-credit regex and OCR platform
  alias normalization (`normalize_platform_token` / `_OCR_PLATFORMS`). `frame_explicit_credits` extracts `(handle, platform)` pairs for `credit_options()` and the reaction guard.
- **`attribution/service.py` & `activities/source_attribution.py`:** Activity pulls `media_locations(report)` and passes extra `(kind, Path)` slides via keyword-only `slides` (guarded cleanly for existing 3-arg test doubles). `SourceAttributor._identify` aggregates OCR across all slides, passes `explicit_credit` check before allowing `_reaction()`'s early `"original"` return, and appends extra carousel video frames to `repost` frames during matching.
- **`assembly/models.py`, `assembly/slides.py`, `assembly/adapters/slides.py`:** `SlideReading` model + `ContentSet.slides` (default `[]`). `analyze_carousel_slides()` handles JPEG normalization (Pillow), local `RapidOcrReader`, and batched `SlideVisionReader` (`AgnoSlideReader`), degrading cleanly if Vision is unavailable or mismatched.
- **`assembly/service.py` & `activities/content_assembly.py`:** `AssemblyPorts.slides` wired to `AgnoSlideReader`; `ContentAssembler.build` runs slide analysis alongside video OCR / figures and populates `ContentSet.slides`.
- **`footage/service.py`:** `_build()` checks `_carousel(main)` without finalizing `"none"` when 0 clips pass, seamlessly continuing through `_start_context`/`_objects`, `_search`, `_creator`, and `_check_all` via `add_objects()`.
- **`assembly/studio.py`, `domain/studio_imports.py`, `infrastructure/studio_import_repository.py`, `application/narration_script.py`:** Additive `StudioMaterial` fields (`ocr_text`, `objects`), video-main `slide` projection & safe `track_b_roll` placement, OpenAPI + TypeScript schema regeneration, and `ScriptFacts.slides` + `_evidence()` integration.

## Testing

Offline only, test-first (RED -> GREEN) across unit, activity, repository, OpenAPI contract, and
dashboard TypeScript checks (`make test`, `make test-postgres`, `make lint`, `bun test`, `tsc -b`,
`bun run build`). Live rerun verification of `DgZcJZFgVBP` on stage1 stays operator-gated after deploy.
