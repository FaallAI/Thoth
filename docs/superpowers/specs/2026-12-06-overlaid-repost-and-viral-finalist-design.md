# Overlaid repost ORB matching, viral finalist slot, and safe attributed trace

Status: approved by the operator on 2026-12-06. Branch: `feat/mixed-carousel-ocr-and-credit-attribution`
(PR #156 follow-up after live stage1 run `wf_3e39eeda558fe2f1a2c64697` on
`https://www.instagram.com/p/DgZcJZFgVBP/`).

## Intent

Live run `wf_3e39eeda558fe2f1a2c64697` confirmed that cross-slide credit resolution (`@dubbers17` on
`tiktok`), `credit platform tiktok` evidence, and attributed trace listing now execute end-to-end.
However, `Main` still did not switch to `@dubbers17`'s original purple-outfit video (`96.4M` plays,
shown inside Slide 1 `instagram-DgZcJZFgVBP-1.mp4` and visible at the center of Slide 3's profile
grid), because of three concrete mechanisms measured directly on the run's media and database rows:

1. **Generic social-metric words crowded out the account's #1 viral upload in Attribution `shortlist` (`attribution/candidates.py`):**
   - `@trendingbuzz.id`'s caption contained `"1,7 juta followers"`. Three milestone/clarification
     uploads on `@dubbers17` (`"thank you for 1m+ followers!!"`, `"let's go 1m followers!!"`,
     `"akun ig aku ke report..."`) matched `"followers"` / `"akun"` (`overlap > 0`) and filled
     finalists `c2..c4`.
   - Meanwhile, the `96.4M`-play purple-outfit original carried a casual fashion caption without
     `"followers"` or `"report"` (`"wearing vs.."` was burned into the video frame, not written in
     the caption), giving it `overlap = 0` and pushing it outside the 4 evaluated finalists despite
     having more than double the plays of any evaluated finalist.
2. **Heavy repost text overlays starved ORB keypoints on the video region (`attribution/adapters/visual.py`, `attribution/service.py`, `footage/service.py`, `assembly/service.py`):**
   - On Slide 1 (`480x600`), `@trendingbuzz.id` pasted a comment screenshot and a white news card
     across the lower 44% of the frame. Out of `2,945` ORB keypoints (`nfeatures = 3000`), `2,866`
     (`97.3%`) landed on high-contrast overlay text, leaving only `79` keypoints (`2.7%`) on the
     video region (Slide 2: `122 / 2,851`; Slide 4: `263 / 2,942`).
   - Masking detected RapidOCR text boxes restores `1,290` clean video keypoints on Slide 1 (`16x`),
     `889` on Slide 2 (`7.3x`), and `1,184` on Slide 4 (`4.5x`).
   - Empirical safety check on 11 pairs from `wf_37cd71b883baf10be668af88` and
     `wf_3e39eeda558fe2f1a2c64697`: because Dudut films on a tripod in front of a static graffiti
     wall, plain `compare()` (`>= 40` inliers on 2 frames) over text-masked frames reached `40–41`
     inliers on different outfits filmed in the same room. By contrast, `is_copy(matrix)` from
     `footage/recording.py` (`1.0 fps`, `>= 3` frames, `60%` aligned on one time offset `+-1 s`,
     median row peak `max(row) / median(row) >= 3.0`) rejected **9 of 9** different-outfit pairs in
     that same room (`peaks = 1.45–2.50`) and accepted **2 of 2** true same-recording pairs
     (`peaks = 7.38–63.0`, inliers `96–151`).
3. **Footage `_trace_attributed` dropped 19 of 24 `@dubbers17` uploads at `_off_story` and rejected 4 of 5 remaining uploads as `object_absent` (`footage/service.py`):**
   - `_trace_attributed` passed `visual = strip_names(card.event, card)` (`"a person curhat ... stres dan turun berat badan"`), causing Vision to reject 4 of `@dubbers17`'s fashion videos with `shows_object = "no"` (`object_absent`), whereas person queries use `PERSON_VISUAL` (`"a person on camera"`).
   - Post-repost uploads (`Dec 4`, `Dec 6`) sat ahead of pre-repost uploads in `OCR_TRACED` (which
     stops after `PER_QUERY = 2` admits), and pre-repost viral uploads without commentary keywords
     were dropped before stand-in copy matching could test them.

## Non-regression invariants

- **Zero overhead and zero behavior change on standard matches & replays:** Unmasked `OrbMatcher.prepare`
  + `compare` runs first in Attribution, Footage, and Assembly. `ReplayMatcher` and test doubles
  without `prepare_masked` / `matrix` take the exact existing path untouched.
- **Static-set / tripod-wall safety (`is_copy`):** Text-masked ORB never uses plain 2-frame
  `summarize_matches(..., min_inliers=40)`. Every text-masked match must pass `1.0 fps` `is_copy(matrix)`
  (`MIN_INLIERS = 25`, `MIN_FRAMES = 3`, `ALIGNED_SHARE = 0.6`, `MIN_PEAK = 3.0`) per individual
  repost video (`<= 15 s` per repost video, `<= 60 s` per candidate).
- **Zero off-topic B-roll leakage & `PER_QUERY = 2` protection:** Up to `2` pre-repost plausible
  uploads (`0 < gap <= 14 days`) from `_trace_attributed` that fail `_off_story` may enter
  `OCR_TRACED` strictly as stand-in probes: if `stands_in` is `False` after copy checking, `_check`
  rejects them with `reason = "story"` so they never enter B-roll and never consume a `PER_QUERY`
  admit slot (including on crash retries).
- **Existing `shortlist` contracts preserved:** When `topic == ""` or when no remaining candidate has
  strictly more plays than candidates ahead of it (`play <= max_play(ahead)`), `shortlist` returns
  the exact same ordering as before.
- **Schema rollback safety:** No new fields on `SourceAttribution`, `ContentSet`, OpenAPI, or
  Postgres tables.

## Goals

1. **Social-metric filler filtering & viral finalist guarantee in `shortlist` (`attribution/candidates.py`):**
   - Add generic social-metric/account nouns (`followers`, `follower`, `pengikut`, `likes`, `views`,
     `juta`, `ribu`, `akun`, `user`, `users`) to `GENERIC_TOPIC_WORDS`.
   - After building `kept[0]` (closest before repost) and `on_topic` (`overlap > 0` sorted by
     `(-overlap, -plays, gap)`), inspect `ahead = [kept[0], *on_topic[:2]]` (at most 3 items):
     if the highest-play candidate among the remaining `kept` items has `plays > max_plays(ahead)`,
     place that single `top_viral` candidate immediately after `ahead` (at index `<= 3`, guaranteed
     within `max_finalists = 4`), followed by the rest of `on_topic[2:]` and `overlap == 0` items.
2. **Text-masked `1.0 fps` `is_copy` fallback across Attribution, Footage, and Assembly (`attribution/adapters/visual.py`, `attribution/service.py`, `footage/service.py`, `assembly/service.py`):**
   - Add `OrbMatcher.prepare_masked(frames: Sequence[Frame], boxes: Sequence[Sequence[TextBox]] | None = None, *, step: int = 1) -> list[Any]`:
     when `boxes` is provided for a frame, zero out an `uint8` mask over each `TextBox` expanded by
     `MASK_PAD = 0.03` (`3%` of width/height) before `orb.detectAndCompute(image, mask)`.
   - Bound masked fallback sampling to `MASKED_REPOST_SECONDS = 15.0` per repost video (`1.0 fps`)
     and `MASKED_CANDIDATE_SECONDS = 60.0` per candidate video (`1.0 fps`).
   - **Attribution (`SourceAttributor`):** Keep each repost video's `1.0 fps` frames separate
     (`[frames, *each_slide_video_frames]`). Run standard unmasked `compare` first. Only when a
     finalist gets `matched_frames < min_matched_frames` and `matcher` provides `prepare_masked` and
     `matrix`, lazily OCR and `prepare_masked` each repost video's first `15 s` (cached across
     finalists, skipping videos whose frames carry no OCR boxes), `prepare_masked(cand_frames[:60], None, step=1)`,
     and test each masked repost video via `is_copy(await matcher.matrix(masked_video, cand_1fps))`.
     When `is_copy` passes, record `matched_frames` (rows `>= MIN_INLIERS`) and `inliers` (max row
     peak inliers) on the finalist so `verdict = "replaced"` succeeds with measured visual evidence.
   - **Footage (`FootageBuilder`):** On `state.repost_main` runs when `matcher` provides
     `prepare_masked` and `matrix`, reuse `frames, features = await self._recording(path)` in
     `_main_recording` and `_slide_recordings` to also build masked `1.0 fps` features (`<= 15 s`)
     for `videos[0]` (`state.main_masked`) and `videos[1 : MAX_FOOTAGE + 1]` (`state.slide_masked`)
     whenever their frames contain OCR boxes; in `_evidence`, fall back to
     `is_copy(await matcher.matrix(masked, features[:MASKED_CANDIDATE_SECONDS]))` (same
     `(repost_masked, cand_1fps)` matrix orientation as Attribution and Assembly) when unmasked
     `_copy_of` returns `False`.
   - **Assembly (`ContentAssembler._same_recording`):** Run standard 12-frame unmasked `compare`
     first on each repost video; if none matches and `matcher` provides `prepare_masked` and
     `matrix`, sample `1.0 fps` frames (`<= 60 s` on clip, `<= 15 s` on each repost video), read OCR
     boxes on the repost video, and accept when those boxes are non-empty and
     `is_copy(await matcher.matrix(repost_masked, cand_1fps))` is `True`, returning the same match
     string format (`"same recording..."` / `"same recording (slide N)..."`).
3. **Safe attributed trace ordering, `PERSON_VISUAL`, and stand-in-only probes (`footage/service.py`):**
   - In `_trace_attributed`, set `visual = PERSON_VISUAL` when `card.people` is non-empty (else
     `strip_names(card.event, card) or DEFAULT_VISUAL`).
   - Partition attributed listing videos into plausible pre-repost uploads
     (`plausible(video, parse_time(main.post.published_at))`, sorted by `-plays`) followed by other
     uploads, so pre-repost viral uploads screen ahead of post-repost uploads within `PER_QUERY = 2`.
   - Allow up to `MAX_STAND_IN_PROBES = 2` plausible pre-repost uploads from `_trace_attributed` that
     failed `_off_story` (with `reason is None` from `text_gate`) to join at the head of the
     attributed rows (`query = OCR_TRACED`, `source = "trace"`, `story_score = OWN_SCORE`).
   - In `_check`, when `state.repost_main and candidate.source == "trace" and candidate.query == OCR_TRACED and state.card is not None`,
     evaluate `probe_only = self._off_story_at(f"{candidate.caption} {candidate.owner_handle}", candidate.published_at, state.main_published, state.card, state.reposter)`:
     if `probe_only and not stands_in`, reject with `reason = "story"` so off-story probes never
     become B-roll and never consume a `PER_QUERY` admit slot, even across retries.

## Non-goals

- Lowering unmasked `min_inliers` (`40`) or disabling `_off_story` for B-roll admission.
- Changing `MAX_SOURCE_AGE` (`14` days) or `PER_QUERY` (`2`).
- Modifying any database schema, OpenAPI spec, or dashboard code.

## Testing

Offline test-first (`RED -> GREEN`) across `tests/attribution`, `tests/footage`, and
`tests/assembly`, followed by full `make lint`, `make test`, and `make test-postgres`. Push, CI,
stage1 deploy, and live rerun of `https://www.instagram.com/p/DgZcJZFgVBP/` remain separate
operator-authorized gates.
