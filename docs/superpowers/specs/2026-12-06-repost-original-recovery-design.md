# Repost original video recovery across attribution, footage, and assembly

Status: approved by the operator on 2026-12-06. Branch: `feat/mixed-carousel-ocr-and-credit-attribution`
(PR #156 follow-up after live stage1 verification run `wf_37cd71b883baf10be668af88` and Studio draft
`edoc_1e2b2976d2d44aa8bfd7d59c271d5e1d` on `https://www.instagram.com/p/DgZcJZFgVBP/`).

## Intent

Live run `wf_37cd71b883baf10be668af88` proved that mixed-carousel slide OCR/Vision and cross-slide
credit extraction now work (`Sumber:TikTok/dubbers17` read across slides, corrected to `@dubbers17`,
30 TikTok posts discovered, 6 photo slides preserved in `ContentSet.slides`, 7 B-roll clips admitted).
However, `Main` stayed on `@trendingbuzz.id`'s framed repost video (`media-1.mp4`) instead of
recovering a clean original upload from `@dubbers17` or her secondary account `@dudutt911`, because
of five narrow gaps:

1. **Attribution finalist ordering, cap, and platform evidence (`attribution/candidates.py`, `attribution/service.py`):**
   - `@dubbers17` had 30 discovered videos, 14 inside the 14-day plausibility window. `shortlist()`
     ordered all 14 purely by `(gap, -plays)` without considering caption/hashtag overlap against
     the repost's text, Vision headline (`wearing vs..`), or slide OCR (`akun ig aku ke report`,
     `one base three styles`), and `max_finalists = 3` stopped after the 3 newest posts.
   - When `decided.by_model` resolved `@dubbers17` on `tiktok` for an `instagram` repost, the
     resolved platform `tiktok` was not recorded in `SourceAttribution.evidence`, leaving downstream
     stages unable to tell that the credited handle belonged to TikTok rather than Instagram.
2. **Subject own-account story gate & unresolved credit tracing (`footage/context.py`, `footage/reposts.py`, `footage/service.py`):**
   - TikTok search (`dudut akun kena report`) found `@dubbers17`'s own video
     (`.../video/7710932425785871636`, caption discussing her reported account), and `ContextCard`
     listed `@dubbers17` in `people[0].accounts`. Yet `_off_story()` rejected it as `story` because
     `names_subject()` checked only `person.name` and `person.aliases`, ignoring `people[0].accounts`.
   - When `attribution` ended `unresolved` (`no_match`), `footage` listed only the reposter's
     profile (`@trendingbuzz.id`, 24 posts all rejected) and never ran `_trace_listing` on the
     credited source account (`@dubbers17` on `tiktok`).
3. **Commentary stand-in & talking-head original blind spots (`footage/service.py`):**
   - On `main_kind == "commentary"`, `state.reference` is intentionally `None` (`wf_0c1e0f15`) and
     `relation` is forced to `"related"` (`wf_3bde7dc3`). Because `stands_in` required
     `relation == "same_event"`, even a proven `clean_original` clip copying the main video's
     recording on a `commentary` repost was rejected as `duplicate`.
   - Furthermore, when the reposted clip itself is a creator talking to camera (`answer.kind == "commentary"`),
     `_check()` rejected the creator's own clean original as `"commentary"` at line 1666 before
     dHash/ORB could prove `stands_in`.
4. **Carousel later-video recording match (`footage/service.py`, `assembly/service.py`):**
   - Attribution matches finalists against all carousel videos (`[*frames, *slide_frames]`), but
     Footage (`_main_hashes`, `_main_recording`) and Assembly (`_stand_in` / `_same_recording`)
     checked only `videos[0]` (`media-1.mp4`) and ignored `videos[1:]` (`media-2.mp4`, `media-4.mp4`).
5. **Assembly scratch media pull for footage stand-ins (`activities/content_assembly.py`):**
   - In production, `build_footage` uploads admitted clips (`reports/<id>/footage/*.mp4`) to
     `MediaStore` and deletes its temporary `MediaScratch` directory. `assemble_content` opened a
     fresh `MediaScratch` pulling only `report` and `original` media — never `reports/<id>/footage/*.mp4`
     — so `(root / item.video.location).is_file()` in `_same_recording` was always `False` in stage1.

## Non-regression invariants

Every fix must preserve existing production invariants and regression tests:

- **`wf_0c1e0f15` (`test_only_an_incident_card_shows_vision_the_main_reference`):** `state.reference`
  remains `None` whenever `card.main_kind == "commentary"`. Never send a commentary video frame as a
  Vision scene reference, never send person names in Vision visual prompts (`strip_names`), and keep
  `_has_context_word` required for `people[0]` on `commentary` cards.
- **`wf_3bde7dc3` (`test_a_scene_answer_never_rejects_a_commentary_clip`):** Non-copy B-roll clips on
  `commentary` cards keep `relation = "related"`, are never rejected by the `same_event` gate, and
  remain eligible for Footage Library reuse. Talking-head clips that do NOT pass `stands_in` are still
  rejected as `"commentary"`.
- **Anti-repost stand-in guard (`74013268`, `4121faba`) & face check (`10.12`):** Third-party search
  reposts and `report.post.owner_handle` (the reposter) never count as `clean_original` and never
  stand in as `Main`; a clip failing the subject face check (`not shown`) never becomes `same_event`.
- **Non-main carousel B-roll preservation:** Non-original clips matching only `videos[1:]` (which are
  not on `Main.video`) are NOT rejected as `Main` duplicates; if a `clean_original` of that same
  recording is admitted, `_settle()` displaces the non-original copy.
- **Schema rollback safety:** No new fields on `SourceAttribution` or `ContentSet` (`StrictModel`
  `extra="forbid"`). Resolved credit platform rides as an existing `AttributionEvidence` entry
  (`kind = "decision"`, `detail = "credit platform <platform>"`).

## Goals

1. **Topic-aware finalist ordering, `max_finalists = 4`, and resolved credit platform evidence (`attribution`):**
   - Raise `Tuning.max_finalists` from `3` to `4` (at `finalist_concurrency = 2`, 4 finalists = 2
     parallel batches, matching 3's batch count).
   - Extend `shortlist()` with optional `topic: str = ""` and `credited_handle: str = ""`:
     - Extract distinctive topic words via `content_words(topic)` (`len >= 3`), excluding generic
       platform/credit filler (`tiktok`, `instagram`, `youtube`, `threads`, `reels`, `reel`, `video`,
       `viral`, `fyp`, `foryou`, `foryoupage`, `trend`, `trending`, `sumber`, `source`, `credit`,
       `via`, `dok`) and normalized/tokenised `repost_owner` and `credited_handle`.
     - When `topic` yields no distinctive words (or `<= 1` plausible video exists), keep exact
       existing `(gap, -plays)` order.
     - Otherwise keep `by_time[0]` (the single video published closest before `repost_time`) at
       index `0` so captionless breaking reposts and single-finalist early exits stay unchanged;
       place remaining plausible videos with `overlap > 0` next, ordered by
       `(-overlap, -plays, gap)`; follow with `overlap == 0` videos in `(gap, -plays)` order.
   - In `SourceAttributor._identify`, pass `topic` (caption + `cover.headline` + OCR `lines`, bounded
     to `topic_chars`) and the discovered `credited_handle` into `shortlist()`, and when
     `decided.by_model` resolved a handle, append
     `AttributionEvidence(kind="decision", detail=f"credit platform {platform}")`.
2. **Subject own-account recognition & unresolved attribution credit tracing (`footage`):**
   - Add `credited_in_attribution(attribution: SourceAttribution | None) -> CreditRef | None` in
     `footage/reposts.py` to read the credited `(account, platform)` from `text_rule` or `decision`
     evidence (preferring `credit corrected to @...` over an uncorrected typo handle, preserving dots,
     and falling back to `attribution.input.platform` when older artifacts carry no platform line),
     returning `None` if absent or equal to `attribution.input.owner_handle`.
   - Extend `names_subject()`, `names_subject_with_context()`, and `context_reason()` in
     `footage/context.py` with `exclude_account: str = ""` so `card.people[0].accounts` (stripping
     `"?"`, gating on `len(normalize(clean)) >= MIN_NAME`, matching both `norm(clean)` and
     `normalize(clean)`, and excluding `exclude_account`) count as naming `people[0]` without mutating
     `subject_names()` or `card_names()`. On `commentary` cards, `_has_context_word()` remains
     mandatory.
   - On `unresolved_repost(inputs.attribution)` runs in `footage/service.py`:
     - Sanitize loaded, freshly created, and refined `ContextCard` instances via `_repost_card()`:
       strip `reposter` (ignoring `"?"` suffixes) from every `person.accounts`, and ensure
       `credited_in_attribution(inputs.attribution)` is present once on `card.people[0].accounts`
       when `card.people` is non-empty. Thread `reposter` / `exclude_account` into `_off_story()`,
       `_trace_ocr_credits()`, and `_may_discuss()`.
     - In `_trace()`, list `credited_in_attribution(inputs.attribution)` via `_trace_listing` (falling
       back to `_trace_search` on YouTube when listing yields no pending rows) into `source = "trace"`,
       `query = OCR_TRACED`, `visual = strip_names(card.event, card) or DEFAULT_VISUAL`,
       `story_score = OWN_SCORE`, ignoring `full` (`kept >= MAX_FOOTAGE * 2`) and leaving
       `profile-page.png` untouched.
3. **Deterministic ORB/dHash stand-in on `commentary` reposts, talking-head originals, and multi-video reposts (`footage`):**
   - Keep `state.reference = None` and default `relation = "related"` on `main_kind == "commentary"`.
   - Pass `person = True` to `judge.judge(...)` when `c.query == OCR_TRACED` and `state.card` marks
     `c.owner_handle` as `is_own_account`.
   - Track unresolved repost extra carousel videos (`videos[1 : MAX_FOOTAGE + 1]`) on `_Build`
     (`slide_hashes` and `slide_recordings`, loaded lazily when `state.repost_main and not carousel and state.slide_recordings is None`)
     for non-carousel candidates (`candidate.source != "carousel"`).
   - Keep `copies_main` strictly for `videos[0]`. Compute `copies_repost` across `videos[0]` and
     `videos[1:]`.
   - Defer `"commentary"` kind rejection when `state.repost_main and self._original(candidate, state)`
     (with `answer.shows_object != "no"`) until after `stands_in` is evaluated: when
     `stands_in = shown and state.repost_main and evidence is not None and clean_original(evidence.facts) and (relation == "same_event" or copies_repost)`
     is `True`, keep the clip with `relation = "same_event"`; otherwise if
     `answer.kind == "commentary" and candidate.source != "section"`, reject as `"commentary"` as
     before.
4. **Multi-video carousel stand-in verification & scratch footage pull (`assembly`, `activities`):**
   - In `activities/content_assembly.py:_run`, when `unresolved_repost(attribution)` is `True` and
     `report.media` contains at least one `"video"`, list `f"reports/{input_.workflow_id}/footage/"`
     from `MediaStore` (guarded so a listing error logs a warning and continues) and include `.mp4`
     locators in `scratch.pull(...)`.
   - In `ContentAssembler._stand_in`, sample and prepare each eligible candidate clip once and test
     `_same_recording` against `videos[: MAX_FOOTAGE + 1]` in order (`videos[0]` first, then
     `videos[1:]`, isolating per-slide read errors with a warning so remaining slides/candidates still
     run). Preserve `"same recording: {frames} repost frames hold it, up to {inliers} inliers"` on
     `videos[0]` and record
     `"same recording (slide {video.index}): {frames} repost frames hold it, up to {inliers} inliers"`
     on `videos[1:]`.

## Non-goals

- Allowing arbitrary non-original `search` clips from third-party reposters/news accounts to replace
  `Main`.
- Changing `MAX_SOURCE_AGE` (14 days) in `attribution/candidates.py` or changing `_has_context_word()`
  in `footage/context.py`.
- Altering `SourceAttribution`, `ContentSet`, OpenAPI, or dashboard schemas.

## Testing

Offline test-first (`RED -> GREEN`) across `tests/attribution`, `tests/footage`, `tests/assembly`,
and `tests/activities`, followed by full `make lint`, `make test`, and `make test-postgres`. Push, PR
update, stage1 deploy, and live rerun of `https://www.instagram.com/p/DgZcJZFgVBP/` remain separate
operator-authorized gates.

## Amendment (2026-12-06, after live run `wf_3e39eeda558fe2f1a2c64697`)

The credit, its platform and the attributed trace ran end to end, but the main stayed the repost:
social-metric caption words crowded the account's most played upload out of the finalists, the
repost's pasted text held nearly every ORB corner, and the attributed trace judged person clips
against the event's words. See
`docs/superpowers/specs/2026-12-06-overlaid-repost-and-viral-finalist-design.md`: a viral finalist
slot, a text-masked `is_copy` fallback in attribution, footage and assembly, and attributed trace
probes that only stand in for the main.
