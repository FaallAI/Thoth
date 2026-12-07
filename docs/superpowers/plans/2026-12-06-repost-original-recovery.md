# Repost Original Video Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover clean original videos for credited reposts and mixed-carousel reposts across attribution, footage, and assembly without regressing commentary B-roll or anti-repost guards.

**Architecture:** Attribution keeps the closest-in-time candidate at `c1`, ranks remaining 14-day candidates by distinctive topic-word overlap and play count with `max_finalists = 4` (still 2 parallel batches at concurrency 2), and records resolved credit platforms in `AttributionEvidence`. When attribution still ends `unresolved`, Footage recognizes `card.people[0].accounts` in `names_subject`, traces the credited account into `OCR_TRACED`, promotes `clean_original` clips (including talking-head originals) that visually copy any repost video (`videos[0..]`) to `relation = "same_event"` without turning on Vision scene references for `commentary`, and Assembly pulls `reports/<id>/footage/*.mp4` into `MediaScratch` and verifies `_same_recording` across all videos of the repost carousel.

**Tech Stack:** Python 3.10+, Pydantic v2 (`StrictModel`), pytest, Ruff, RapidOCR, ORB visual matching.

**Spec:** `docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md`

## Global Constraints

- Chat responses to the operator: Indonesian only; all repository code, comments, docstrings, commits, specs, plans, and ledger notes: English only.
- Commit format: single-line Conventional Commit `git commit -m "<type>(<scope>): <lowercase imperative>"`, <= 72 chars, no body, no trailer, no `Co-Authored-By`.
- New files under `docs/superpowers/` require `git add -f` because `docs/superpowers/` is gitignored; never stage `.superpowers/`, `graphify-out/`, `.codegraph/`, or `.serena/`.
- Preserve `wf_0c1e0f15`: `state.reference` stays `None` when `card.main_kind == "commentary"`, person names never enter Vision visual prompts (`strip_names`), and `_has_context_word()` stays required on `commentary` cards.
- Preserve `wf_3bde7dc3`: non-copy B-roll clips on `commentary` cards keep `relation = "related"` and remain reusable from the Footage Library; talking-head clips that do not pass `stands_in` still reject as `"commentary"`.
- Preserve `74013268`, `4121faba`, and face-check `10.12`: third-party `search` reposts and `report.post.owner_handle` (the reposter) never count as `clean_original` or stand in as `Main`; clips failing subject face check (`not shown`) never become `same_event`.
- No schema changes on `SourceAttribution` or `ContentSet` (`StrictModel` with `extra="forbid"`).

## Review Focus

- Captionless breaking reposts on active profiles (`overlap == 0` on the newest upload while older posts match topic words): `shortlist()` must keep the closest-before-repost candidate at index `0` (`c1`) ahead of older topic-matching posts.
- Card LLM echoing the reposting aggregator (including uncertain `"?"` suffix) into `card.people[0].accounts` on an unresolved repost run: `_repost_card()` and `names_subject(..., exclude_account=reposter)` must exclude the reposter so its uploads never bypass `_off_story` or count as originals.
- Dotted, `@`-prefixed, or 2-character handles in `card.people[0].accounts` (`"@vincentius.christ76"`, `"@x.y"`): `names_subject()` must gate on `len(normalize(clean)) >= MIN_NAME` and match whole normalized handle tokens without matching bare prefixes (`"vincentius"` alone).
- Talking-head creator original (`answer.kind == "commentary"`) and non-original `search` clip matching a rejected later carousel video (`videos[1:]`): Footage must let a `clean_original` talking-head copy stand in (`relation = "same_event"`), reject non-standing-in talking heads as `"commentary"`, and keep non-original B-roll matching `videos[1:]` as `"related"`.
- Production `MediaScratch` footage pull and missing/corrupt carousel slide isolation in Assembly: `assemble_content` must pull `reports/<id>/footage/*.mp4` on video `unresolved_repost` runs without extra store calls on normal runs, and `_same_recording` must isolate per-slide read errors without aborting remaining carousel videos or failing `assemble_content`.

---

### Task 1: Topic-Aware Attribution Finalist Ranking, `max_finalists = 4`, and Credit Platform Evidence

**Files:**
- Modify: `python/src/thoth_control_plane/attribution/candidates.py:1-68`
- Modify: `python/src/thoth_control_plane/attribution/service.py:96,250-308`
- Modify: `python/tests/attribution/test_candidates.py`
- Modify: `python/tests/attribution/test_service.py`

**Interfaces:**
- Consumes: `thoth_control_plane.domain.planner.content_words(text: str) -> set[str]`, `thoth_control_plane.attribution.credit.normalize(handle: str) -> str`
- Produces:
  - `shortlist(videos: Iterable[DiscoveredVideo], *, repost_owner: str, curated: frozenset[str], repost_time: datetime | None, topic: str = "", credited_handle: str = "") -> tuple[list[DiscoveredVideo], dict[str, int]]`
  - `Tuning.max_finalists: int = 4`
  - `AttributionEvidence(kind="decision", detail=f"credit platform {platform}")` appended when `decided.by_model` resolves a handle

- [ ] **Step 1: Write the failing unit and service tests**

In `python/tests/attribution/test_candidates.py`, update `_video` to accept `caption: str = ""` and `hashtags: list[str] | None = None` (passing `caption=caption, hashtags=hashtags or []` to `DiscoveredVideo`), then add:

```python
def test_topic_matching_candidates_rank_after_the_closest_upload_by_overlap_and_plays() -> None:
    videos = [
        _video(1, "2026-08-23T22:00:00Z", plays=500, caption="hair tutorial"),
        _video(2, "2026-08-22T10:00:00Z", plays=2000, caption="makeup tutorial"),
        _video(3, "2026-08-18T10:00:00Z", plays=10_000, caption="wearing vs styling"),
        _video(
            4,
            "2026-08-15T10:00:00Z",
            plays=90_000,
            caption="akun ig ke report wearing vs styling",
            hashtags=["tiktok", SOURCE],
        ),
        _video(5, "2026-08-21T10:00:00Z", plays=50_000, caption="daily vlog tiktok viral"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="trendingbuzz.id",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic=f"Dudut curhat akun kena report | wearing vs.. | Sumber:TikTok/{SOURCE}",
        credited_handle=SOURCE,
    )

    assert [int(v.post_id) - 7677137235434687000 for v in kept] == [1, 4, 3, 2, 5]


def test_the_closest_video_stays_first_ahead_of_older_topic_matches() -> None:
    videos = [
        _video(1, "2026-08-24T06:50:00Z", plays=100, caption=""),
        _video(2, "2026-08-14T10:00:00Z", plays=80_000, caption="banjir besar di jatim"),
    ]
    kept, _ = shortlist(
        videos,
        repost_owner="detikjatim",
        curated=frozenset(),
        repost_time=REPOST_TIME,
        topic="Banjir besar di Jatim",
        credited_handle=SOURCE,
    )

    assert [int(v.post_id) - 7677137235434687000 for v in kept] == [1, 2]
```

In `python/tests/attribution/test_service.py`, update `_report` line 43 to `post_id=url.rstrip("/").rsplit("/", 1)[1]` so trailing-slash Instagram URLs validate cleanly, then add:

```python
@pytest.mark.asyncio
async def test_the_fourth_finalist_matches_by_topic_rank_and_records_platform() -> None:
    videos = [
        {**_video(1, "2026-08-23T22:00:00Z"), "caption": "ootd senin"},
        {**_video(2, "2026-08-23T12:00:00Z"), "caption": "banjir besar jatim sore"},
        {**_video(3, "2026-08-22T12:00:00Z"), "caption": "banjir besar jatim pagi"},
        {**_video(4, "2026-08-21T12:00:00Z"), "caption": "ootd kamis"},
        {**_video(5, "2026-08-15T12:00:00Z"), "caption": "banjir jatim"},
    ]
    case = _case(
        discovery={"videos": videos},
        acquired={
            _url(1): {"report": _report(owner=SOURCE, url=_url(1)), "frames": "other"},
            _url(2): {"report": _report(owner=SOURCE, url=_url(2)), "frames": "other"},
            _url(3): {"report": _report(owner=SOURCE, url=_url(3)), "frames": "other"},
            _url(5): {"report": _report(owner=SOURCE, url=_url(5)), "frames": "original"},
        },
    )
    report = _report(
        url="https://www.instagram.com/p/DgZcJZFgVBP/",
        text="Banjir besar di Jatim",
    )
    report["source"]["platform"] = "instagram"

    outcome, ports = await _identify(case, report, finalist_concurrency=2)

    assert ports.acquirer.acquired == ["wf_ref-c1", "wf_ref-c2", "wf_ref-c3", "wf_ref-c4"]
    assert outcome.attribution.verdict == "replaced"
    assert str(outcome.attribution.source.canonical_url) == _url(5)
    details = {item.detail for item in outcome.attribution.evidence}
    assert "credit platform tiktok" in details
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run (from WSL): `make test T='tests/attribution/test_candidates.py tests/attribution/test_service.py'`
Expected: FAIL (`TypeError: shortlist() got an unexpected keyword argument 'topic'`)

- [ ] **Step 3: Implement `shortlist` topic ranking, `max_finalists = 4`, and platform evidence**

In `python/src/thoth_control_plane/attribution/candidates.py`:
- Define `MIN_TOPIC_WORD = 3` and `GENERIC_TOPIC_WORDS = frozenset({"tiktok", "instagram", "youtube", "threads", "reels", "reel", "video", "viral", "fyp", "foryou", "foryoupage", "trend", "trending", "sumber", "source", "credit", "via", "dok"})`.
- Compute distinctive topic tokens from `content_words(topic)` with `len(w) >= MIN_TOPIC_WORD`, minus `GENERIC_TOPIC_WORDS`, minus `{normalize(repost_owner), normalize(credited_handle)}`, and minus `content_words(f"{repost_owner} {credited_handle}")`.
- Sort `kept` by `_order(video, repost_time)` into `by_time`. If `not tokens` or `len(by_time) <= 1`, return `by_time, dict(counts)`.
- Otherwise keep `by_time[0]` first; partition `by_time[1:]` by `overlap(v) = len(tokens & content_words(f"{v.caption} {' '.join(v.hashtags)}"))`, sorting `overlap > 0` by `(-overlap(v), -v.engagement.get("play", 0), _order(v, repost_time)[0])`, followed by `overlap == 0` in `by_time` order.

In `python/src/thoth_control_plane/attribution/service.py`:
- Change `max_finalists: int = 4` on `Tuning`.
- After `platform` is computed (line 250), when `decided.by_model` is `True`, append `AttributionEvidence(kind="decision", detail=f"credit platform {platform}")`.
- Track `target_handle = decided.handle` (updated to `variant` when `near_variants` finds a non-empty listing).
- Build `rank_topic = "\n".join([report.post.text, *([cover.headline] if cover and cover.headline else []), *lines])[: self._tuning.topic_chars]` before `shortlist(...)` and pass `topic=rank_topic, credited_handle=target_handle` to `shortlist(...)` (keeping `topic = "\n".join([report.post.text, *lines])[: self._tuning.topic_chars]` for `_evaluate`).

- [ ] **Step 4: Run attribution tests and linter**

Run (from WSL): `make test T='tests/attribution' && make lint`
Expected: PASS, exit 0

- [ ] **Step 5: Commit**

```bash
git add -f docs/superpowers/specs/2026-12-06-repost-original-recovery-design.md docs/superpowers/plans/2026-12-06-repost-original-recovery.md
git commit -m "docs: add repost original recovery spec and plan"
git add python/src/thoth_control_plane/attribution/candidates.py python/src/thoth_control_plane/attribution/service.py python/tests/attribution/test_candidates.py python/tests/attribution/test_service.py
git commit -m "feat(attribution): rank finalists by topic overlap and record platform"
```

---

### Task 2: Subject Account Recognition (`people[0].accounts`) and Unresolved Credit Tracing in Footage

**Files:**
- Modify: `python/src/thoth_control_plane/footage/reposts.py:1-82`
- Modify: `python/src/thoth_control_plane/footage/context.py:342-487`
- Modify: `python/src/thoth_control_plane/footage/service.py:573-630,680-982,1140-1170,1840-1848`
- Modify: `python/tests/footage/test_reposts.py`
- Modify: `python/tests/footage/test_context.py`
- Modify: `python/tests/footage/test_service.py`

**Interfaces:**
- Consumes: `SourceAttribution` and `unresolved_repost` from `thoth_control_plane.attribution.models`, `"credit platform <platform>"` decision evidence from Task 1
- Produces:
  - `credited_in_attribution(attribution: SourceAttribution | None) -> CreditRef | None` in `footage/reposts.py`
  - `names_subject(text: str, card: ContextCard, *, exclude_account: str = "") -> bool`
  - `names_subject_with_context(said: str, card: ContextCard, *, exclude_account: str = "") -> bool`
  - `context_reason(text: str, card: ContextCard, *, exclude_account: str = "") -> Literal["story"] | None`

- [ ] **Step 1: Write the failing tests across `test_reposts.py`, `test_context.py`, and `test_service.py`**

Add to `python/tests/footage/test_reposts.py`:

```python
def test_credited_in_attribution_reads_corrected_handle_and_platform() -> None:
    from thoth_control_plane.attribution.models import (
        AttributedPost,
        AttributionEvidence,
        SourceAttribution,
    )
    from thoth_control_plane.footage.reposts import credited_in_attribution

    verdict = SourceAttribution(
        workflow_id="wf_a",
        input=AttributedPost(
            platform="instagram",
            canonical_url="https://www.instagram.com/p/DgZcJZFgVBP/",
            owner_handle="trendingbuzz.id",
        ),
        verdict="unresolved",
        reason="no_match",
        evidence=[
            AttributionEvidence(kind="decision", detail="credit @dubibers17", confidence=0.93),
            AttributionEvidence(kind="decision", detail="credit platform tiktok"),
            AttributionEvidence(kind="decision", detail="credit corrected to @vincentius.christ76."),
        ],
    )
    assert credited_in_attribution(verdict) == CreditRef(
        "vincentius.christ76", "vincentius.christ76", "tiktok"
    )
```

Add to `python/tests/footage/test_context.py`:

```python
def test_a_dotted_subject_account_matches_its_handle_whole() -> None:
    card = ContextCard(
        main_kind="commentary",
        event="Dudut viral karena konten Wearing vs Styling",
        spoken=["report", "akun"],
        people=[
            CardPerson(name="Dudut", accounts=["@vincentius.christ76?", "@dubbers17", "@x.y"])
        ],
    )
    assert context_reason("akun ig aku ke report dubbers17", card) is None
    assert context_reason("akun ig aku ke report vincentius.christ76", card) is None
    assert context_reason("resep kue enak dubbers17", card) == "story"
    assert context_reason("akun ig aku ke report vincentius", card) == "story"
    assert context_reason("akun ig aku ke report x y", card) == "story"


def test_the_reposter_account_never_counts_as_the_subject_account() -> None:
    card = ContextCard(
        people=[CardPerson(name="Dudut", accounts=["@trendingbuzz.id?", "@dubbers17"])]
    )
    assert (
        context_reason("berita hari ini trendingbuzz.id", card, exclude_account="trendingbuzz.id")
        == "story"
    )
    assert (
        context_reason("ootd hari ini dubbers17", card, exclude_account="trendingbuzz.id") is None
    )
```

Add to `python/tests/footage/test_service.py`:

```python
async def test_an_unresolved_repost_traces_its_attributed_account_and_keeps_subject_account_search_hits(
    store: FootageStore, tmp_path: Path
) -> None:
    from dataclasses import replace

    from thoth_control_plane.attribution.models import AttributionEvidence
    from thoth_control_plane.footage.context import CardPerson, ContextCard

    card = ContextCard(
        main_kind="commentary",
        event="Dudut viral karena konten Wearing vs Styling dan akun kena report",
        spoken=["report", "akun"],
        queries=["Dudut akun kena report"],
        people=[CardPerson(name="Dudut", aliases=["Desi Daliyanti"], accounts=["@akun?"])],
    )
    search_hit = _video(
        1,
        owner="dubbers17",
        caption="whic one is the best? akun ig aku ke report jadi itu bukan aku",
    )
    traced_hit = _video(2, owner="dubbers17", caption="Wearing vs Styling outfit hari ini")
    inputs = _repost_inputs(tmp_path, _video_main(tmp_path))
    assert inputs.attribution is not None
    verdict = inputs.attribution.model_copy(
        update={
            "evidence": [
                AttributionEvidence(kind="decision", detail="credit @dubbers17", confidence=0.9),
                AttributionEvidence(kind="decision", detail="credit platform tiktok"),
            ]
        }
    )
    inputs = replace(inputs, attribution=verdict)
    judge = Judge()
    await _builder(
        store,
        search=Search(_hits(search_hit, query="Dudut akun kena report")),
        judge=judge,
        card=Cards(card),
        context_enabled=True,
        creator=AnyCreator([traced_hit]),
        photos=Photos(),
    ).build(inputs)

    rows = {c.url: c for c in store.candidates("wf_a")}
    assert rows[str(search_hit.canonical_url)].status == "admitted"
    assert rows[str(search_hit.canonical_url)].story_score == 1.0
    assert rows[str(traced_hit.canonical_url)].source == "trace"
    assert rows[str(traced_hit.canonical_url)].status == "admitted"
    run = store.run("wf_a")
    assert run is not None and run.context is not None
    accounts = run.context["people"][0]["accounts"]
    assert "@dubbers17" in accounts and not any("akun" in a for a in accounts)
    assert all("dudut" not in v.lower() for v in judge.visuals)  # names stripped from vision
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run (from WSL): `make test T='tests/footage/test_reposts.py tests/footage/test_context.py tests/footage/test_service.py -k "credited_in_attribution or subject_account or attributed_account"'`
Expected: FAIL (`ImportError: cannot import name 'credited_in_attribution'`)

- [ ] **Step 3: Implement `credited_in_attribution`, subject account matching, card sanitization, and unresolved credit tracing**

In `python/src/thoth_control_plane/footage/reposts.py`:
- Implement `credited_in_attribution(attribution: SourceAttribution | None) -> CreditRef | None`:
  - Parse `kind == "text_rule"` (`^@(\S+) on (\S+)$`) and `kind == "decision"` (`^credit @(\S+)$`, `^credit corrected to @(\S+)$`, `^credit platform (\S+)$`).
  - Clean handle with `.lstrip("@").rstrip(".")`; return `None` when empty or `normalize(handle) == normalize(attribution.input.owner_handle)`.
  - Return `CreditRef(handle, handle, platform or attribution.input.platform)`.

In `python/src/thoth_control_plane/footage/context.py`:
- Add `_subject_account_forms(card: ContextCard, *, exclude: str = "") -> list[str]`:
  - Return `[]` if `not card.people`.
  - Set `excluded = normalize(exclude.replace("?", ""))`.
  - For each `raw` in `card.people[0].accounts`, set `clean = raw.replace("?", "")` and `key = normalize(clean)`. Skip when `len(key) < MIN_NAME` or `(excluded and key == excluded)`.
  - Yield deduplicated `norm(clean)` and `key` strings (both `>= MIN_NAME`).
- Update `names_subject`, `names_subject_with_context`, and `context_reason` to accept `*, exclude_account: str = ""` and match against `[*subject_names(card), *_subject_account_forms(card, exclude=exclude_account)]` without changing `subject_names()` or `card_names()`.

In `python/src/thoth_control_plane/footage/service.py`:
- Add `_repost_card(card: ContextCard, attribution: SourceAttribution | None, reposter: str) -> ContextCard`: when `unresolved_repost(attribution)` is `True`, strip any account `a` where `normalize(a.replace("?", "")) == normalize(reposter)` from every `person.accounts` on `card.people`, and if `ref := credited_in_attribution(attribution)` is not `None` and `card.people` is non-empty and `normalize(ref.account)` is not already in `{normalize(a.replace("?", "")) for a in card.people[0].accounts}`, append `f"@{ref.account}"` to `card.people[0].accounts`.
- Apply `_repost_card` in `_start_context` (before `card_objects` and `set_context`), when loading `run.context` in `_build`, and on `refined` in `_rounds` before `set_context`.
- Add `reposter: str = ""` to `_off_story` (passing `exclude_account=reposter` into `names_subject`, `names_subject_with_context`, and `context_reason`), and pass `reposter` from `_creator`, `_context_gate`, `_rounds`, `_trace_rows`, `_trace_ocr_credits`, and `exclude_account=state.reposter` in `_may_discuss`.
- Update `_trace_rows` to make `repost: CandidateView | None = None` and accept `visual: str = "", reposter: str = ""` (using `visual or (repost.visual if repost else DEFAULT_VISUAL)` and `query or (repost.query if repost else OCR_TRACED)`).
- Update `_trace(..., attribution: SourceAttribution | None = None)`: when `unresolved_repost(attribution)` is `True` and `ref := credited_in_attribution(attribution)` is not `None`, resolve `platform = ref.platform or main.source.platform`; if `platform in CREATOR_PLATFORMS`, list `(platform, ref.account)` via `_trace_listing` (falling back to `_trace_search` on YouTube when listing yields no pending rows) unconditionally (ignoring `full`), creating `source="trace"`, `query=OCR_TRACED`, `visual=(strip_names(card.event, card) or DEFAULT_VISUAL)[:300]` candidates scored `OWN_SCORE`.

- [ ] **Step 4: Run footage tests and linter**

Run (from WSL): `make test T='tests/footage' && make lint`
Expected: PASS, exit 0

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/footage/reposts.py python/src/thoth_control_plane/footage/context.py python/src/thoth_control_plane/footage/service.py python/tests/footage/test_reposts.py python/tests/footage/test_context.py python/tests/footage/test_service.py
git commit -m "feat(footage): recognize subject accounts and trace unresolved credits"
```

---

### Task 3: ORB Stand-In on Commentary Reposts, Talking-Head Originals, and Multi-Video Carousels in Footage

**Files:**
- Modify: `python/src/thoth_control_plane/footage/service.py:212-252,1427-1470,1653-1700,1786-1873`
- Modify: `python/tests/footage/test_service.py`

**Interfaces:**
- Consumes: `clean_original(facts: CopyFacts) -> bool`, `is_duplicate`, `_copy_of`, `is_own_account`
- Produces:
  - `_Build.slide_recordings: list[list[Any]] | None = None` and `_Build.slide_hashes: list[list[int]] = field(default_factory=list)`
  - `_Evidence.copies_repost: bool = False`
  - `AdmittedClip(relation="same_event")` for `shown` `clean_original` clips copying `videos[0]` or `videos[1:]` on `state.repost_main` runs (including talking-head originals where Vision returns `kind="commentary"`), while keeping `state.reference = None` on `commentary` cards, rejecting non-standing-in talking heads as `"commentary"`, and keeping non-original B-roll as `"related"`

- [ ] **Step 1: Write the failing tests in `python/tests/footage/test_service.py`**

Add to `python/tests/footage/test_service.py`:

```python
class _CommentaryJudge(Judge):
    """Calls a chosen clip commentary and everything else footage."""

    def __init__(self, commentary_urls: set[str]) -> None:
        super().__init__()
        self.commentary_urls = commentary_urls

    async def judge(self, frames: Sequence[Frame], visual: str, **kw: Any) -> FootageAnswer:
        await super().judge(frames, visual, **kw)
        data = b"".join(frame.jpeg for frame in frames)
        if any(url.encode() in data for url in self.commentary_urls):
            return FootageAnswer(kind="commentary", shows_object="yes", description="talking head")
        return FootageAnswer(kind="footage", shows_object="yes", description="event b-roll")


async def test_a_commentary_repost_keeps_a_talking_head_clean_original_copy_without_showing_vision_the_main(
    store: FootageStore, tmp_path: Path
) -> None:
    own = _video(1, caption=DENIAL, owner="fadlizon")
    other_talk = _video(2, caption=f"{DENIAL} reaksi", owner="komentatorlain")
    b_roll = _video(3, caption=STAGE, owner="liputan")
    card = _ffi(main_kind="commentary")
    card.people[2].accounts.append("@fadlizon")
    judge = _CommentaryJudge({str(own.canonical_url), str(other_talk.canonical_url)})
    ports = _copies(
        MAINREC="rec9",
        **{
            str(own.canonical_url): "rec9",
            str(other_talk.canonical_url): "other1",
            str(b_roll.canonical_url): "other2",
        },
    )
    search = Search(
        {
            ("tiktok", "Fadli Zon menyangkal 1998"): [own, other_talk],
            ("tiktok", "FFI 2026 3 jari"): [b_roll],
        }
    )
    await _builder(
        store, search=search, judge=judge, card=Cards(card), context_enabled=True, **ports
    ).build(_repost_inputs(tmp_path, _video_main(tmp_path)))

    assert judge.references and all(ref is None for ref in judge.references)  # wf_0c1e0f15 intact
    assert _relations(store) == {
        str(own.canonical_url): "same_event",
        str(b_roll.canonical_url): "related",  # wf_3bde7dc3 intact
    }
    rows = {c.url: c for c in store.candidates("wf_a")}
    assert rows[str(other_talk.canonical_url)].reason == "commentary"


def _carousel_repost_main(tmp_path: Path) -> SourceReport:
    from pathlib import PurePosixPath

    media_dir = tmp_path / "reports" / "wf_a" / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    (media_dir / "1.mp4").write_bytes(b"MAINREC" * 50)
    (media_dir / "2.mp4").write_bytes(b"SLIDE2REC" * 50)
    (media_dir / "3.mp4").write_bytes(b"SLIDE3REC" * 50)
    base = support_report(
        url="https://www.instagram.com/p/DgZcJZFgVBP/",
        owner="trendingbuzz.id",
        text="Repost kompilasi viral hari ini",
        media="video",
    )
    first = base.media[0].model_copy(
        update={"index": 1, "location": PurePosixPath("reports/wf_a/media/1.mp4")}
    )
    second = base.media[0].model_copy(
        update={
            "index": 2,
            "location": PurePosixPath("reports/wf_a/media/2.mp4"),
            "checksum": "sha256:" + "2" * 64,
        }
    )
    third = base.media[0].model_copy(
        update={
            "index": 3,
            "location": PurePosixPath("reports/wf_a/media/3.mp4"),
            "checksum": "sha256:" + "3" * 64,
        }
    )
    return base.model_copy(
        update={
            "source": base.source.model_copy(update={"platform": "instagram"}),
            "media": [first, second, third],
        }
    )


async def test_a_third_party_clip_matching_a_later_repost_slide_stays_b_roll_while_clean_original_becomes_same_event(
    store: FootageStore, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _ocr_credits(monkeypatch, {"SLIDE2REC": [["subtitle"]], "SLIDE3REC": [["subtitle"]]})
    own = _video(1, caption=SHOWN, owner="dennysumargo")
    third_party = _video(2, caption=SHOWN, owner="nyata_media")
    ports = _copies(
        MAINREC="rec1",
        SLIDE2REC="rec2",
        SLIDE3REC="rec3",
        **{str(own.canonical_url): "rec2", str(third_party.canonical_url): "rec3"},
    )
    await _builder(
        store,
        search=Search({("tiktok", "Mutant USS Denny Sumargo"): [own, third_party]}),
        judge=Judge(),
        card=Cards(_card().model_copy(update={"main_kind": "commentary"})),
        context_enabled=True,
        **ports,
    ).build(_repost_inputs(tmp_path, _carousel_repost_main(tmp_path)))

    assert _relations(store) == {
        str(own.canonical_url): "same_event",
        str(third_party.canonical_url): "related",
    }
```

- [ ] **Step 2: Run targeted tests to verify they fail**

Run (from WSL): `make test T='tests/footage/test_service.py -k "talking_head_clean_original or later_repost_slide"'`
Expected: FAIL (`own` rejected as `commentary` / `duplicate`)

- [ ] **Step 3: Implement ORB/dHash stand-in promotion, deferred commentary check, and `slide_recordings` / `slide_hashes` in `footage/service.py`**

In `python/src/thoth_control_plane/footage/service.py`:
- Add `slide_recordings: list[list[Any]] | None = None` and `slide_hashes: list[list[int]] = field(default_factory=list)` to `_Build`, and `copies_repost: bool = False` to `_Evidence`.
- Inside `_check_all`, when `state.repost_main and not carousel and state.slide_recordings is None`, populate `state.slide_hashes` and `state.slide_recordings` from `[m for m in main.media if m.kind == "video"][1 : MAX_FOOTAGE + 1]`.
- In `_check_all` line 1468, pass `person` as `c.query in people or c.source == "section" or (c.query == OCR_TRACED and state.card is not None and is_own_account(c.owner_handle, state.card))`.
- In `_evidence`, compute `copies_main = await self._copy_of(features, state.main_recording or [])` and `copies_slide = any([await self._copy_of(features, rec) for rec in (state.slide_recordings or [])])` when `state.repost_main and candidate.source != "carousel"` (else `False`), setting `copies_repost = copies_main or copies_slide`.
- In `_check`:
  - Check `answer.shows_object == "no"` first.
  - Reject `answer.kind == "commentary" and candidate.source != "section"` immediately UNLESS `state.repost_main and self._original(candidate, state)`.
  - Compute `copies_repost = copies_main or (state.repost_main and candidate.source != "carousel" and (is_duplicate(hashes, state.slide_hashes) or (evidence is not None and evidence.copies_repost)))`.
  - Compute `stands_in = shown and state.repost_main and evidence is not None and clean_original(evidence.facts) and (relation == "same_event" or copies_repost)`.
  - If `stands_in` is `True`, set `relation = "same_event"`.
  - Otherwise, if `answer.kind == "commentary" and candidate.source != "section"`, return `await self._reject(..., "commentary", state, **seen)`.

- [ ] **Step 4: Run all footage tests (including `wf_0c1e0f15`, `wf_3bde7dc3`, `74013268`, `4121faba`) and linter**

Run (from WSL): `make test T='tests/footage' && make lint`
Expected: PASS, exit 0

- [ ] **Step 5: Commit**

```bash
git add python/src/thoth_control_plane/footage/service.py python/tests/footage/test_service.py
git commit -m "feat(footage): keep clean original copies on commentary and carousels"
```

---

### Task 4: Multi-Video Carousel Recording Match in Assembly `_stand_in`, Footage `MediaScratch` Pull, and Docs/CHANGELOG

**Files:**
- Modify: `python/src/thoth_control_plane/activities/content_assembly.py:135-148`
- Modify: `python/src/thoth_control_plane/assembly/service.py:450-504`
- Modify: `python/tests/activities/test_content_assembly.py`
- Modify: `python/tests/assembly/test_service.py`
- Modify: `docs/superpowers/specs/2026-12-01-mixed-carousel-ocr-and-credit-attribution-design.md`
- Modify: `CHANGELOG.md`

**Interfaces:**
- Consumes: `AdmittedClip(relation="same_event")` from Task 3, `MediaStore.list(prefix: str) -> list[str]`, `unresolved_repost`
- Produces: `MediaScratch` populated with `reports/<workflow_id>/footage/*.mp4` on video `unresolved_repost` runs; `Main(source="footage", match=...)` matching `videos[0]` (`"same recording: ..."`) or `videos[1:]` (`"same recording (slide {video.index}): ..."`)

- [ ] **Step 1: Write the failing assembly and activity tests**

Add to `python/tests/assembly/test_service.py`:

```python
class SequenceMatcher:
    """Returns one inlier list per compare() call in order."""

    def __init__(self, responses: list[list[int]]) -> None:
        self.responses, self.calls = list(responses), 0

    async def prepare(self, frames: Any) -> list[bytes]:
        return [frame.jpeg for frame in frames]

    async def compare(self, repost: Any, candidate: Any) -> list[int]:
        answer = self.responses[self.calls]
        self.calls += 1
        return answer


def _multi_video_mixed(workflow_id: str = "wf_a") -> SourceReport:
    data = json.loads(report(workflow_id=workflow_id).model_dump_json())
    video = data["media"][0]
    data["media"] = [
        video,
        video
        | {
            "media_id": "media_2",
            "kind": "image",
            "index": 2,
            "location": f"reports/{workflow_id}/media/2.jpg",
            "media_type": "image/jpeg",
            "bytes": 5000,
            "duration_seconds": None,
            "checksum": "sha256:" + "2" * 64,
        },
        video
        | {
            "media_id": "media_3",
            "kind": "video",
            "index": 3,
            "location": f"reports/{workflow_id}/media/3.mp4",
            "checksum": "sha256:" + "3" * 64,
        },
        video
        | {
            "media_id": "media_4",
            "kind": "image",
            "index": 4,
            "location": f"reports/{workflow_id}/media/4.jpg",
            "media_type": "image/jpeg",
            "bytes": 5000,
            "duration_seconds": None,
            "checksum": "sha256:" + "4" * 64,
        },
    ]
    return SourceReport.model_validate_json(json.dumps(data))


def test_a_carousel_repost_stands_in_when_a_later_video_slide_holds_the_recording(
    tmp_path: Path,
) -> None:
    base = _multi_video_mixed()
    matcher = SequenceMatcher([[0, 5, 2], [0, 92, 61, 4]])
    content = _swap_build(tmp_path, _scene_view(), main=base, matcher=matcher)  # type: ignore[arg-type]

    assert (content.main.source, content.main.owner_handle) == ("footage", "kemangfeed")
    assert (
        content.main.match == "same recording (slide 3): 2 repost frames hold it, up to 92 inliers"
    )
    assert len(content.slides) == 2


def test_a_missing_later_carousel_video_keeps_the_repost_main(tmp_path: Path) -> None:
    base = _multi_video_mixed()
    matcher = SequenceMatcher([[0, 5, 2]])
    touch(tmp_path, base)
    second_video = next(m for m in base.media if m.kind == "video" and m.index == 3)
    (tmp_path / second_video.location).unlink()
    view = _scene_view()
    clip = tmp_path / view.media_location
    clip.parent.mkdir(parents=True, exist_ok=True)
    clip.write_bytes(b"clip")
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(),
            probe=Probe(),
            text=Clean(),
            footage=FootageReader(_run(), [view]),
            matcher=matcher,
        ),
        clock=lambda: NOW,
    )

    content = asyncio.run(
        assembler.build(AssemblyInputs("wf_a", base, _repost_verdict(), None, tmp_path))
    )

    assert content.main.source == "input"
```

Add to `python/tests/activities/test_content_assembly.py`:

```python
def test_an_unresolved_video_repost_pulls_footage_clips_into_scratch(
    tmp_path: Path, report_store: Reports
) -> None:
    from thoth_control_plane.attribution.models import AttributedPost, SourceAttribution
    from thoth_control_plane.infrastructure.media_store import LocalMediaStore

    store_root = tmp_path / "store"
    store_root.mkdir()
    media = LocalMediaStore(store_root)
    persist(report_store)
    verdict = SourceAttribution(
        workflow_id="wf_a",
        input=AttributedPost(
            platform="tiktok",
            canonical_url="https://www.tiktok.com/@creator/video/7400000000000000001",
            owner_handle="creator",
        ),
        verdict="unresolved",
        reason="no_match",
    )
    attr_loc = "reports/wf_a/source-attribution.json"
    report_store.put(attr_loc, "source_attribution", verdict.model_dump_json().encode())
    src = tmp_path / "src.mp4"
    src.write_bytes(b"video-bytes")
    media.put_file(str(report(workflow_id="wf_a").media[0].location), src)
    clip_loc = "reports/wf_a/footage/abc123.mp4"
    media.put_file(clip_loc, src)
    seen: list[bool] = []

    class CheckingAssembler(FakeAssembler):
        async def build(self, inputs: AssemblyInputs) -> ContentSet:
            seen.append((inputs.artifact_root / clip_loc).is_file())
            return await super().build(inputs)

    result = asyncio.run(
        _run(
            ContentAssemblyActivityInput(workflow_id="wf_a", attribution=attr_loc),
            tmp_path / "unused-root",
            CheckingAssembler(),
            report_store,
            media=media,
            scratch_dir=tmp_path / "scratch",
        )
    )

    assert result.failure is None and seen == [True]
```

- [ ] **Step 2: Run targeted assembly and activity tests to verify they fail**

Run (from WSL): `make test T='tests/assembly/test_service.py tests/activities/test_content_assembly.py -k "later_video_slide or missing_later_carousel or pulls_footage_clips"'`
Expected: FAIL (`content.main.source == "input"` and `seen == [False]`)

- [ ] **Step 3: Implement `MediaScratch` footage pull in `activities/content_assembly.py` and multi-video `_same_recording` in `assembly/service.py`**

In `python/src/thoth_control_plane/activities/content_assembly.py`:
- Import `unresolved_repost` from `thoth_control_plane.attribution.models`.
- Inside `_run`, before `await scratch.pull(...)`, when `unresolved_repost(attribution) and any(m.kind == "video" for m in report.media)`, call `await asyncio.to_thread(store.list, f"reports/{input_.workflow_id}/footage/")` inside `try ... except Exception:` (logging a warning on failure) and pass `[loc for loc in listed if loc.endswith(".mp4")]` alongside `media_locations(report)` and `media_locations(original)` into `scratch.pull(...)`.

In `python/src/thoth_control_plane/assembly/service.py`:
- Update `_stand_in` line 468 to call `await self._same_recording(inputs.artifact_root, videos[: MAX_FOOTAGE + 1], item)`.
- Update `_same_recording(self, root: Path, videos: Sequence[MaterializedMedia], item: Footage) -> str | None`:
  - Check `matcher` and `clip` file once; sample and `matcher.prepare` `clip` once. If `not candidate`, return `None`.
  - Iterate `pos, video in enumerate(videos)`: sample and `matcher.prepare` `_video_path(root, _media_ref(video))` inside `try ... except Exception:` (logging a warning and `continue` so one missing/corrupt slide does not abort remaining slides or candidates).
  - Run `summarize_matches(await matcher.compare(repost, candidate), min_inliers=DEFAULT_TUNING.min_inliers)`. On the first `summary` with `summary[0] >= DEFAULT_TUNING.min_matched_frames`, return `"same recording: ..."` when `pos == 0`, else `f"same recording (slide {video.index}): {summary[0]} repost frames hold it, up to {summary[1]} inliers"`.

- [ ] **Step 4: Run full verification suite (`make lint`, `make test`, `make test-postgres`) and update `CHANGELOG.md` + SDD checkpoints**

Run (from WSL):
- `make lint` -> exit 0
- `make test` -> all pass, exit 0
- `make test-postgres` -> all pass, exit 0

Update `.superpowers/sdd/2026-12-06-repost-original-recovery/progress.md` (and `.superpowers/sdd/2026-12-01-mixed-carousel-ocr-and-credit-attribution/progress.md`), append a short amendment pointer in `docs/superpowers/specs/2026-12-01-mixed-carousel-ocr-and-credit-attribution-design.md`, and add a dated `2026-12-06` entry at the top of `CHANGELOG.md` with actual test counts and **Next steps**.

- [ ] **Step 5: Commit implementation and docs**

```bash
git add python/src/thoth_control_plane/activities/content_assembly.py python/src/thoth_control_plane/assembly/service.py python/tests/activities/test_content_assembly.py python/tests/assembly/test_service.py
git commit -m "feat(assembly): pull repost stand-in clips and match carousel slides"
git add -f docs/superpowers/specs/2026-12-01-mixed-carousel-ocr-and-credit-attribution-design.md
git add CHANGELOG.md
git commit -m "docs: record repost original recovery in changelog and specs"
```
