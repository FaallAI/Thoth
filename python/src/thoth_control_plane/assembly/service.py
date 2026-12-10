"""Build the Content Set of one workflow: main and its final OCR, comments, figures.

The main is the original when attribution replaced the post, else the post itself. Figures run
alongside the OCR (they never read it). Comments and figures degrade; the main, its OCR, and
validation are required and raise `AssemblyError` with a reason code.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import textwrap
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any, Literal, Protocol

from pydantic import ValidationError

from thoth_control_plane import progress
from thoth_control_plane.acquisition.models import CardArtifact, MaterializedMedia, SourceReport
from thoth_control_plane.assembly.comment_judge import MAX_CANDIDATES, judge_inputs, judged
from thoth_control_plane.assembly.comments import card_ref, merge_comments, post_card_ref
from thoth_control_plane.assembly.figures import figure_prompt, normalize_figures
from thoth_control_plane.assembly.models import (
    MAX_COMMENTS,
    MAX_FOOTAGE,
    MAX_PHOTOS,
    MAX_SLIDES,
    Comment,
    ContentSet,
    Figure,
    Footage,
    FootageStatus,
    Main,
    MainOcr,
    MediaRef,
    Photo,
    SlideReading,
)
from thoth_control_plane.assembly.ocr import analyze_main_ocr
from thoth_control_plane.assembly.ports import (
    AssemblyError,
    BandReader,
    CaptionJudge,
    CommentJudge,
    DurationProbe,
    FigureModel,
    FrameDecoder,
    FrameSampler,
    RegionTracker,
    SlideVisionReader,
    TextReader,
    TopicJudge,
)
from thoth_control_plane.assembly.slides import Candidate, analyze_carousel_slides
from thoth_control_plane.attribution.credit import normalize
from thoth_control_plane.attribution.matching import summarize_matches
from thoth_control_plane.attribution.models import SourceAttribution, unresolved_repost
from thoth_control_plane.attribution.ports import Embedder, Frame, VisualMatcher
from thoth_control_plane.attribution.service import DEFAULT_TUNING
from thoth_control_plane.domain.narration import TranscriptSegment
from thoth_control_plane.footage.adapters.embedder import cosine
from thoth_control_plane.footage.recording import MIN_INLIERS, is_copy

logger = logging.getLogger(__name__)
HEADLINE_PREFIX = "headline: "
TITLE_CHARS = 120
FiguresStatus = Literal["ok", "none", "unavailable"]
# A repost's main given to footage of its own scene (operator, 2026-12-02): the clips checked,
# and the frames sampled from each video at attribution's width, where its inlier threshold
# was calibrated.
STAND_IN_CHECKS = 3
MATCH_FRAMES = 12
MATCH_WIDTH = 360
# The text-masked fallback (spec 2026-12-06 overlaid repost, goal 2), at 1 fps: each repost
# video's first seconds against the clip's first minute.
MASKED_REPOST_SECONDS = 15
MASKED_CANDIDATE_SECONDS = 60


class FootageReader(Protocol):
    def run(self, workflow_id: str) -> Any: ...
    def admitted(self, workflow_id: str) -> list[Any]: ...


@dataclass(frozen=True)
class AssemblyPorts:
    frames: FrameSampler
    probe: DurationProbe
    text: TextReader
    figures: FigureModel | None = None
    comments: CommentJudge | None = None
    tracker: RegionTracker | None = None
    judge: CaptionJudge | None = None
    footage: FootageReader | None = None
    decoder: FrameDecoder | None = None
    bands: BandReader | None = None
    slide_reader: SlideVisionReader | None = None
    # A repost's main given to footage (operator, 2026-12-02): the recording match for a video
    # main, the text prefilter and the topic judge for a photo main. None: the main stays.
    matcher: VisualMatcher | None = None
    embedder: Embedder | None = None
    topic: TopicJudge | None = None


@dataclass(frozen=True)
class AssemblyInputs:
    workflow_id: str
    report: SourceReport
    attribution: SourceAttribution | None
    original: SourceReport | None
    artifact_root: Path


def _media_ref(media: MaterializedMedia) -> MediaRef:
    return MediaRef(
        location=media.location,
        media_type=media.media_type,
        checksum=media.checksum,
        bytes=media.bytes,
        width=media.width,
        height=media.height,
        duration_seconds=media.duration_seconds,
    )


def _title(text: str) -> str:
    """A long post's title ends on a whole word; one endless word can only be cut."""
    short = textwrap.shorten(text, TITLE_CHARS, placeholder="…")
    return text[:TITLE_CHARS] if short == "…" else short


def _main_fields(report: SourceReport, source: Literal["input", "original"]) -> dict[str, Any]:
    text = report.post.text.strip()
    fields: dict[str, Any] = {
        "source": source,
        "url": report.source.canonical_url,
        "platform": report.source.platform,
        "title": _title(text),
        "description": text,
        "owner_handle": report.post.owner_handle,
        "published_at": report.post.published_at,
        "engagement": dict(report.post.engagement),
        "profile_card": card_ref(report.profile_card),
        "profile_page": card_ref(report.profile_page),
    }
    videos = [media for media in report.media if media.kind == "video"]
    images = [media for media in report.media if media.kind == "image"]
    if videos:
        fields.update(kind="video", video=_media_ref(videos[0]))
    elif images:
        fields.update(kind="images", images=[_media_ref(media) for media in images])
    elif report.post_card is not None:
        fields.update(kind="card", card=card_ref(report.post_card))
    else:
        raise AssemblyError("main_media_missing")
    if fields["kind"] != "card":
        # A text-only post's card already is the main (spec 5c-2, G1).
        fields["post_card"] = post_card_ref(report.post_card)
    return fields


def _footage_fields(item: Footage, match: str, story: dict[str, Any]) -> dict[str, Any]:
    """The main a footage clip makes: its video and its account's credit, with no cards. The
    post's title and words stay, so the script tells the story the operator picked."""
    return {
        "source": "footage",
        "url": item.url,
        "platform": item.platform,
        "title": story["title"],
        "description": story["description"],
        "owner_handle": item.owner_handle,
        "published_at": item.published_at,
        "engagement": dict(item.engagement),
        "profile_card": None,
        "profile_page": None,
        "kind": "video",
        "video": item.video,
        "post_card": None,
        "match": match,
    }


def _slide_candidates(
    reports: Sequence[tuple[Literal["input", "original"], SourceReport]],
) -> list[Candidate]:
    """Photo slides of the main's post, then of the repost it replaced (operator option A,
    spec 2026-12-01): the same bytes or file once, at most `MAX_SLIDES`."""
    seen: set[str] = set()
    candidates: list[Candidate] = []
    for source, report in reports:
        for media in report.media:
            keys = {media.checksum, str(media.location)}
            if media.kind != "image" or keys & seen:
                continue
            seen |= keys
            candidates.append((media.index, source, _media_ref(media)))
    return candidates[:MAX_SLIDES]


def _past_cards(fields: dict[str, Any], slides: Sequence[SlideReading]) -> dict[str, Any]:
    """A photo carousel's main skips the title card it opens on and the end card it closes on
    (operator, 2026-12-10); both stay among the slides. One image is always kept. A title card
    at the end is an outro: the vision model marks an outlet's closing promotion either way."""
    images = list(fields.get("images") or [])
    if fields["kind"] != "images":
        return fields
    covers = {reading.media.location for reading in slides if reading.cover}
    ends = {reading.media.location for reading in slides if reading.closing or reading.cover}
    if len(images) > 1 and images[0].location in covers:
        logger.info("carousel opens on a title card; the main starts at the next slide")
        images = images[1:]
    if len(images) > 1 and images[-1].location in ends:
        logger.info("carousel closes on an end card; the main stops before it")
        images = images[:-1]
    fields["images"] = images
    return fields


def _headline(attribution: SourceAttribution | None) -> str:
    for item in attribution.evidence if attribution is not None else []:
        if item.kind == "cover_vision" and item.detail.startswith(HEADLINE_PREFIX):
            return item.detail[len(HEADLINE_PREFIX) :]
    return ""


def _said(lines: Any) -> list[TranscriptSegment]:
    """The stored lines a footage source says; a bad line is dropped, never the clip."""
    kept = []
    for line in lines if isinstance(lines, list) else []:
        try:
            kept.append(TranscriptSegment.model_validate(line, strict=False))
        except ValidationError:
            continue
    return kept[:200]


def _footage_item(view: Any) -> Footage | None:
    try:
        return Footage(
            source=view.source,
            url=view.url,
            platform=view.platform,
            owner_handle=view.owner_handle,
            published_at=view.published_at,
            engagement=view.engagement,
            query=view.query,
            visual=view.visual,
            caption=view.caption[:2000],
            description=(view.description or "")[:300],
            video=MediaRef(
                location=PurePosixPath(view.media_location),
                media_type="video/mp4",
                checksum=view.media_checksum,
                bytes=view.media_bytes,
                duration_seconds=view.clip_duration,
            ),
            clip_start=view.clip_start or 0.0,
            ocr=MainOcr.model_validate(view.ocr or {}, strict=False),  # jsonb holds a JSON dump
            story_score=min(1.0, max(0.0, view.story_score or 0.0)),
            said=_said(view.said),
            shows_object=view.shows_object,
        )
    except (ValidationError, TypeError, ValueError):
        logger.warning("a stored footage clip failed validation; it is left out")
        return None


IMAGE_TYPES = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def _photo_item(view: Any) -> Photo | None:
    location = PurePosixPath(view.media_location or "")
    try:
        return Photo(
            source=view.source,
            url=view.url,
            platform=view.platform,
            owner_handle=view.owner_handle,
            caption=view.caption[:2000],
            image=MediaRef(
                location=location,
                media_type=IMAGE_TYPES.get(location.suffix, ""),
                checksum=view.media_checksum,
                bytes=view.media_bytes,
            ),
            story_score=min(1.0, max(0.0, view.story_score or 0.0)),
        )
    except (ValidationError, TypeError, ValueError):
        logger.warning("a stored creator photo failed validation; it is left out")
        return None


def _video_path(root: Path, video: MediaRef) -> Path:
    base = root.resolve()
    path = (root / video.location).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        raise AssemblyError("main_media_missing")
    return path


class ContentAssembler:
    def __init__(
        self,
        ports: AssemblyPorts,
        *,
        max_frames: int = 12,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        story_min: float = 0.36,
    ) -> None:
        self._ports = ports
        self._max_frames = max_frames
        self._clock = clock
        self._story_min = story_min

    async def build(self, inputs: AssemblyInputs) -> ContentSet:
        verdict = inputs.attribution.verdict if inputs.attribution is not None else "none"
        if verdict == "replaced":
            if inputs.original is None:
                raise AssemblyError("original_report_missing")
            main_report, source = inputs.original, "original"
            sources = [("original", inputs.original), ("input", inputs.report)]
        else:
            main_report, source = inputs.report, "input"
            sources = [("input", inputs.report)]

        # The post's own words tell the story, whichever video becomes the main.
        story = _main_fields(main_report, source)  # type: ignore[arg-type]
        footage, footage_status, scenes = await self._footage(inputs.workflow_id)
        photos, page = await self._creator(inputs.workflow_id)
        slides = await self._slides(main_report, source, verdict, inputs)
        stand_in = await self._stand_in(inputs, footage, scenes, slides)
        fields = _past_cards(dict(story), slides)
        if stand_in is not None:
            chosen, match = stand_in
            footage = [item for item in footage if item is not chosen]
            footage_status = footage_status if footage else "none"
            fields = _footage_fields(chosen, match, story)
        elif fields["profile_page"] is None:
            # TikTok's page card comes from the footage run's creator listing (spec 5c-2).
            fields["profile_page"] = page
        figures_task = asyncio.create_task(
            self._figures(
                story["title"],
                story["description"],
                _headline(inputs.attribution),
                [item.description for item in footage],
            )
        )
        try:
            ocr: MainOcr | None = stand_in[0].ocr if stand_in is not None else None
            if fields["kind"] == "video" and stand_in is None:
                video: MediaRef = fields["video"]
                await progress.step("assembly.read_subtitles")
                ocr = await analyze_main_ocr(
                    _video_path(inputs.artifact_root, video),
                    video.duration_seconds,
                    frames=self._ports.frames,
                    probe=self._ports.probe,
                    text=self._ports.text,
                    max_frames=self._max_frames,
                    now=self._clock(),
                    # A trim is for a main that may be a repost (amendment, 2026-10-12).
                    trim_allowed=source == "input" and verdict in ("unresolved", "none"),
                    tracker=self._ports.tracker,
                    judge=self._ports.judge,
                    decoder=self._ports.decoder,
                    bands=self._ports.bands,
                )
        except BaseException:
            figures_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await figures_task
            raise
        figures, status = await figures_task
        comments = await self._comments(
            story["description"],
            _headline(inputs.attribution),
            merge_comments(sources, MAX_CANDIDATES),  # type: ignore[arg-type]
        )

        try:
            return ContentSet(
                workflow_id=inputs.workflow_id,
                attribution_verdict=verdict,
                main=Main(**fields, ocr=ocr),
                comments=comments,
                figures=figures,
                figures_status=status,
                footage=footage,
                footage_status=footage_status,
                photos=photos,
                slides=slides,
                style_a=True,
            )
        except ValidationError:
            logger.warning("content set rejected by its validators")
            raise AssemblyError("content_set_invalid") from None

    async def _slides(
        self,
        main_report: SourceReport,
        source: Literal["input", "original"],
        verdict: str,
        inputs: AssemblyInputs,
    ) -> list[SlideReading]:
        reports: list[tuple[Literal["input", "original"], SourceReport]] = [(source, main_report)]
        if verdict == "replaced":
            reports.append(("input", inputs.report))
        candidates = _slide_candidates(reports)
        if not candidates:
            return []
        try:
            return await analyze_carousel_slides(
                candidates,
                root=inputs.artifact_root,
                text=self._ports.text,
                vision=self._ports.slide_reader,
            )
        except Exception:
            logger.warning("carousel slides unreadable; the content set continues without them")
            return []

    async def _footage(self, workflow_id: str) -> tuple[list[Footage], FootageStatus, set[str]]:
        """The admitted clips, their status, and the URLs of those showing the main's own scene
        (`same_event`, footage spec 10.3)."""
        reader = self._ports.footage
        if reader is None:
            return [], "disabled", set()
        try:
            run = await asyncio.to_thread(reader.run, workflow_id)
            views = await asyncio.to_thread(reader.admitted, workflow_id) if run else []
        except Exception:
            logger.warning("footage state unavailable; the content set continues without it")
            return [], "unavailable", set()
        if run is None or run.status != "done":
            return [], "unavailable", set()
        items: list[Footage] = []
        scenes: set[str] = set()
        for view in views:
            item = _footage_item(view)
            if item is None:
                continue
            items.append(item)
            if getattr(view, "relation", "unknown") == "same_event":
                scenes.add(str(item.url))
        if len(items) > MAX_FOOTAGE:
            logger.warning("footage over the cap: %d stored, keeping %d", len(items), MAX_FOOTAGE)
            items = items[:MAX_FOOTAGE]
        if run.footage_status == "ok":
            return items, "ok" if items else "none", scenes
        return [], run.footage_status or "unavailable", set()

    async def _stand_in(
        self,
        inputs: AssemblyInputs,
        footage: Sequence[Footage],
        scenes: set[str],
        slides: Sequence[SlideReading],
    ) -> tuple[Footage, str] | None:
        """The clip a repost whose original was not found gives its main to, and what proved
        it (operator, 2026-12-02); None keeps the repost. Only a clip of the main's own scene
        that shows its object and fits the story is checked. The footage run keeps such a clip
        only from a clean original (the creator, a traced credit, or a person's own account).
        The post's own account is the reposter, so its clips never stand in. A video main needs
        the clip's recording in its frames; a photo main needs the same topic. A failing check
        keeps the repost."""
        if not unresolved_repost(inputs.attribution):
            return None
        report = inputs.report
        videos = [media for media in report.media if media.kind == "video"]
        images = [media for media in report.media if media.kind == "image"]
        if not videos and not images:
            return None
        eligible = sorted(
            (
                item
                for item in footage
                if str(item.url) in scenes
                and normalize(item.owner_handle) != normalize(report.post.owner_handle)
                and item.shows_object == "yes"
                and item.story_score >= self._story_min
            ),
            key=lambda item: (item.source != "trace", -item.story_score),
        )
        for item in eligible[:STAND_IN_CHECKS]:
            try:
                match = (
                    await self._same_recording(
                        inputs.artifact_root, videos[: MAX_FOOTAGE + 1], item
                    )
                    if videos
                    else await self._same_topic(report, slides, item)
                )
            except Exception as error:
                logger.warning(
                    "footage stand-in check unavailable; the main stays error=%s",
                    type(error).__name__,
                )
                return None
            if match is not None:
                logger.info("repost main given to footage source=%s", item.source)
                return item, match
        return None

    async def _same_recording(
        self, root: Path, videos: Sequence[MaterializedMedia], item: Footage
    ) -> str | None:
        """Attribution's measure: the clip's recording held by enough frames of one of the
        repost's videos, the main first (spec 2026-12-06, 4). A video that cannot be read is
        skipped; the others are still tried."""
        matcher = self._ports.matcher
        clip = (root / item.video.location).resolve()
        if matcher is None or not clip.is_relative_to(root.resolve()) or not clip.is_file():
            return None
        candidate = await matcher.prepare(await self._sample(clip, item.video.duration_seconds))
        if not candidate:
            return None
        for position, video in enumerate(videos):
            try:
                repost = await matcher.prepare(
                    await self._sample(_video_path(root, _media_ref(video)), video.duration_seconds)
                )
            except Exception as error:
                logger.warning(
                    "repost video unreadable for the stand-in check index=%d error=%s",
                    video.index,
                    type(error).__name__,
                )
                continue
            if not repost:
                continue
            summary = summarize_matches(
                await matcher.compare(repost, candidate), min_inliers=DEFAULT_TUNING.min_inliers
            )
            if summary is None or summary[0] < DEFAULT_TUNING.min_matched_frames:
                continue
            return _recording_match(position, video, summary[0], summary[1])
        return await self._masked_recording(root, videos, clip, item)

    async def _masked_recording(
        self, root: Path, videos: Sequence[MaterializedMedia], clip: Path, item: Footage
    ) -> str | None:
        """A repost's pasted text can hold nearly every ORB corner: with each repost video's
        text masked, it must still line up in time with the clip (`is_copy`), which a static
        wall filmed twice never does. Only a video with text is tried again."""
        matcher: Any = self._ports.matcher
        if not (hasattr(matcher, "prepare_masked") and hasattr(matcher, "matrix")):
            return None
        candidate = await matcher.prepare_masked(
            await self._sample_1fps(clip, item.video.duration_seconds, MASKED_CANDIDATE_SECONDS),
            None,
            step=1,
        )
        if not candidate:
            return None
        for position, video in enumerate(videos):
            try:
                frames = await self._sample_1fps(
                    _video_path(root, _media_ref(video)),
                    video.duration_seconds,
                    MASKED_REPOST_SECONDS,
                )
                boxes = [await self._ports.text.read(frame) for frame in frames]
                if not any(boxes):
                    continue
                repost = await matcher.prepare_masked(frames, boxes, step=1)
                rows = await matcher.matrix(repost, candidate) if repost else []
            except Exception as error:
                logger.warning(
                    "repost video unreadable for the masked stand-in check index=%d error=%s",
                    video.index,
                    type(error).__name__,
                )
                continue
            if rows and is_copy(rows):
                held = sum(1 for row in rows if row and max(row) >= MIN_INLIERS)
                best = max(max(row) for row in rows if row)
                return _recording_match(position, video, held, best)
        return None

    async def _sample_1fps(self, video: Path, duration: float | None, limit: int) -> list[Frame]:
        seconds = duration or await self._ports.probe.duration(video)
        count = max(1, min(int(seconds), limit))
        return [
            await self._ports.frames.frame_at(video, n + 0.5, width=MATCH_WIDTH)
            for n in range(count)
        ]

    async def _sample(self, video: Path, duration: float | None) -> list[Frame]:
        seconds = duration or await self._ports.probe.duration(video)
        return [
            await self._ports.frames.frame_at(
                video, seconds * (n + 0.5) / MATCH_FRAMES, width=MATCH_WIDTH
            )
            for n in range(MATCH_FRAMES)
        ]

    async def _same_topic(
        self, report: SourceReport, slides: Sequence[SlideReading], item: Footage
    ) -> str | None:
        """Attribution's topic check: the post's caption and photo text against the clip's
        caption and speech; the text prefilter spares the paid judge plainly unrelated clips."""
        if self._ports.topic is None:
            return None
        tuning = DEFAULT_TUNING
        lines = [slide.ocr_text for slide in slides if slide.ocr_text]
        topic = "\n".join([report.post.text, *lines])[: tuning.topic_chars]
        said = " ".join(segment.text for segment in item.said)
        text = f"{item.caption}\n{said}".strip()[: tuning.topic_chars]
        if not topic.strip() or not text:
            return None
        similarity: float | None = None
        if self._ports.embedder is not None:
            vectors = await self._ports.embedder.embed([topic, text])
            similarity = max(0.0, min(1.0, cosine(vectors[0], vectors[1])))
            if similarity < tuning.topic_floor:
                return None
        score = await self._ports.topic.same_topic({"repost_text": topic, "candidate_text": text})
        if score < tuning.topic_threshold:
            return None
        detail = "" if similarity is None else f", text similarity {similarity:.2f}"
        return f"same topic {score:.2f}{detail}"

    async def _creator(self, workflow_id: str) -> tuple[list[Photo], MediaRef | None]:
        """The creator photos and the page card a finished footage run kept (spec 5c-2)."""
        reader = self._ports.footage
        if reader is None:
            return [], None
        try:
            run = await asyncio.to_thread(reader.run, workflow_id)
            if run is None or run.status != "done":
                return [], None
            views = await asyncio.to_thread(reader.admitted, workflow_id, "image")
        except Exception:
            logger.warning("creator photos unavailable; the content set continues without them")
            return [], None
        photos = [item for item in (_photo_item(view) for view in views) if item is not None]
        page = None
        if run.profile_page is not None:
            try:
                page = card_ref(CardArtifact.model_validate(run.profile_page, strict=False))
            except ValidationError:
                logger.warning("a stored page card failed validation; it is left out")
        return photos[:MAX_PHOTOS], page

    async def _comments(self, post: str, headline: str, candidates: list[Comment]) -> list[Comment]:
        """Jev's relevant comments; the noise check alone when it cannot answer (spec D2)."""
        texts = judge_inputs(post, headline, candidates)
        if texts is None or self._ports.comments is None:
            return candidates[:MAX_COMMENTS]
        try:
            probabilities = await self._ports.comments.keep_probabilities(post, headline, texts)
        except Exception:
            probabilities = None
        if probabilities is None or len(probabilities) != len(texts):
            logger.warning("comment judge unavailable; the noise check alone decides")
            return candidates[:MAX_COMMENTS]
        kept = judged(candidates, probabilities)
        await progress.step(
            "assembly.judge_comments", params={"count": len(kept)}, total=len(candidates)
        )
        logger.info("comment judge kept=%d of=%d", len(kept), len(candidates))
        return kept

    async def _figures(
        self, title: str, description: str, headline: str, footage: Sequence[str] = ()
    ) -> tuple[list[Figure], FiguresStatus]:
        prompt = figure_prompt(title, description, headline, footage)
        if prompt is None:
            return [], "none"
        if self._ports.figures is None:
            return [], "unavailable"
        try:
            answer = await self._ports.figures.read(prompt)
        except Exception:
            logger.warning("figures unavailable; the content set continues without them")
            return [], "unavailable"
        if answer is None:
            return [], "unavailable"
        figures = normalize_figures(answer)
        await progress.step("assembly.find_figures", params={"count": len(figures)})
        return figures, "ok" if figures else "none"


def _recording_match(position: int, video: MaterializedMedia, held: int, best: int) -> str:
    where = "" if position == 0 else f" (slide {video.index})"
    return f"same recording{where}: {held} repost frames hold it, up to {best} inliers"
