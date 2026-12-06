"""S1 to S6 of source attribution: is this post the original, and if not, which post is?

`SourceAttributor.identify` reads evidence from the repost, decides the credit, discovers the
credited account's videos, filters them by free metadata, matches frames, and acquires at most a
few finalists, stopping at the first measured match. A failure about external content degrades
one piece of evidence or one candidate; a required tool, model, or provider that cannot work
raises `AttributionError` (operator, 2026-10-13).
"""

from __future__ import annotations

import asyncio
import logging
from collections import Counter
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, TypeVar

from thoth_control_plane import progress
from thoth_control_plane.acquisition.models import DiscoveredVideo, SourceReport
from thoth_control_plane.attribution import credit
from thoth_control_plane.attribution.adapters.frames import ToolMissing
from thoth_control_plane.attribution.candidates import parse_time, shortlist
from thoth_control_plane.attribution.matching import (
    TextBox,
    looks_like_burned_in_speech,
    summarize_matches,
)
from thoth_control_plane.attribution.models import (
    MAX_EVIDENCE,
    AttributedPost,
    AttributionEvidence,
    Platform,
    SourceAttribution,
    Verdict,
)
from thoth_control_plane.attribution.ports import (
    AcquiredCandidate,
    AttributionError,
    CandidateAcquirer,
    CoverReading,
    DecisionModel,
    Diarizer,
    Discoverer,
    Embedder,
    Frame,
    FrameSource,
    MotionProbe,
    SceneDetector,
    TextReader,
    Transcriber,
    VisionReader,
    VisualMatcher,
)
from thoth_control_plane.attribution.reaction import (
    engagement_ratio,
    has_subject_shot,
    judge,
    reaction_age_hours,
    split_speech,
    subject_heard,
    subject_moves,
)
from thoth_control_plane.attribution.scenes import Shot, label, shots, vision_frames
from thoth_control_plane.footage.adapters.embedder import cosine
from thoth_control_plane.footage.recording import MIN_INLIERS, is_copy

logger = logging.getLogger(__name__)
T = TypeVar("T")
# The text-masked fallback (spec 2026-12-06 overlaid repost, goal 2): each repost video's
# first seconds against the candidate's first minute, both at 1 fps.
MASKED_REPOST_SECONDS = 15.0
MASKED_CANDIDATE_SECONDS = 60.0
# A carousel item beside the main video: what it is and where its file is (spec 2026-12-01).
Slide = tuple[Literal["video", "image"], Path]


@dataclass(frozen=True)
class Tuning:
    """Calibrated on the live golden captures of 2026-10-10 and 2026-10-11."""

    frame_fps: float = 1.0
    # A candidate is sampled up to here: a long upload would cost minutes of ffmpeg and ORB.
    candidate_seconds: float = 600.0
    credit_seconds: float = 3.0
    reaction_frames: int = 10
    # A repost frame holds a candidate frame at this many RANSAC inliers. Live captures
    # (2026-10-10): true originals 124 to 418, unrelated videos at most 16; 40 also stays
    # above a logo or an end card the account stamps on every video.
    min_inliers: int = 40
    # At 3000 ORB features a text label can line up with another label in one frame
    # (2026-10-11: 45 inliers, unrelated pair); every true original held at least 5 frames.
    min_matched_frames: int = 2
    # Operator, 2026-10-13 (research 2026-10-13-repost-threshold-research.md): a false original
    # keeps a reposter's headline and skips the source search, a false unresolved renders the
    # same; uncredited reposts scored as low as 0.40.
    repost_threshold: float = 0.35
    handle_threshold: float = 0.5
    # Four finalists at concurrency 2 still take two batches (spec 2026-12-06).
    max_finalists: int = 4
    finalist_concurrency: int = 2
    # Reactions (spec 2026-10-13): only the first minutes are transcribed; the thresholds are
    # calibrated on the reaction goldens.
    transcript_seconds: float = 180.0
    reaction_contribution: float = 0.5
    reaction_discussion: float = 0.5
    # Operator, 2026-10-13: 0.8 (DeHz54GT4ea, an original reaction, measured 0.9x).
    reaction_engagement: float = 0.8
    # Spec 5.7: younger than this, views say nothing yet and engagement is not judged.
    min_engagement_age_hours: float = 6.0
    # Spec 5.8: frame change above this inside a subject shot means it is not a still image.
    still_threshold: float = 0.02
    # With no repost frames to match, a candidate must cover the same topic (operator,
    # 2026-12-01): below the floor the texts are plainly unrelated and the paid judge is skipped.
    topic_floor: float = 0.2
    topic_threshold: float = 0.6
    topic_chars: int = 4000


DEFAULT_TUNING = Tuning()


@dataclass(frozen=True)
class AttributionPorts:
    frames: FrameSource
    matcher: VisualMatcher
    text: TextReader
    discoverer: Discoverer
    acquirer: CandidateAcquirer
    vision: VisionReader
    decisions: DecisionModel
    scenes: SceneDetector
    transcriber: Transcriber
    diarizer: Diarizer
    motion: MotionProbe
    embedder: Embedder | None = None


@dataclass(frozen=True)
class AttributionOutcome:
    attribution: SourceAttribution
    original: AcquiredCandidate | None = None


@dataclass(frozen=True)
class _Credit:
    handle: str | None
    platform: Platform | None
    repost_probability: float
    by_model: bool


@dataclass
class _Finalist:
    video: DiscoveredVideo
    candidate_id: str
    checked: bool = False
    acquired: AcquiredCandidate | None = None
    matched_frames: int = 0
    inliers: int | None = None
    rejected: str | None = None
    # The topic check of an unmeasured finalist: the judge's probability and the text similarity.
    topic: float | None = None
    similarity: float | None = None


@dataclass
class _MaskedRepost:
    """Each repost video's frames, the OCR already read on them, and their text-masked
    features, built once on the first finalist that needs them."""

    videos: list[list[Frame]]
    read: dict[int, list[TextBox]]  # id(frame): its boxes
    features: list[Any] | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


def _supports_masked(matcher: object) -> bool:
    return hasattr(matcher, "prepare_masked") and hasattr(matcher, "matrix")


class SourceAttributor:
    def __init__(
        self,
        ports: AttributionPorts,
        tuning: Tuning = DEFAULT_TUNING,
        curated: frozenset[str] = frozenset(),
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._ports = ports
        self._tuning = tuning
        self._curated = curated
        self._clock = clock

    @property
    def ports(self) -> AttributionPorts:
        return self._ports

    async def identify(
        self,
        workflow_id: str,
        report: SourceReport,
        video: Path | None,
        *,
        slides: Sequence[Slide] = (),
    ) -> AttributionOutcome:
        outcome = await self._identify(workflow_id, report, video, slides)
        # The verdict write leaves the event loop (`step` runs it on a worker thread):
        # on the loop thread the insert would block heartbeats and every other activity.
        await progress.step("attribution.verdict", params={"verdict": outcome.attribution.verdict})
        return outcome

    async def _identify(
        self, workflow_id: str, report: SourceReport, video: Path | None, slides: Sequence[Slide]
    ) -> AttributionOutcome:
        frames = await self._frames(video)
        if video is not None and not frames:
            # The video exists but sampling failed: no evidence, so no verdict on the source.
            return self._finish(workflow_id, report, "unresolved", [], reason="frames_failed")
        # Every other carousel item is read too: a credit is often printed on later slides
        # only, and the original can match a later video slide (spec 2026-12-01).
        slide_frames: list[Frame] = []
        videos = [frames]
        to_read = [frame for frame in frames if frame.second < self._tuning.credit_seconds]
        for kind, path in slides:
            if kind == "image":
                image = await self._guard(asyncio.to_thread(path.read_bytes), "slide")
                if image:
                    to_read.append(Frame(0.0, image))
                continue
            sampled = await self._frames(path, self._tuning.candidate_seconds)
            slide_frames += sampled
            videos.append(sampled)
            to_read += [frame for frame in sampled if frame.second < self._tuning.credit_seconds]
        lines: list[str] = []
        if to_read:
            await progress.step("attribution.read_text")
        read: dict[int, list[TextBox]] = {}
        for frame in to_read:
            read[id(frame)] = await self._read(frame)
            lines += [box.text for box in read[id(frame)]]
        masked = _MaskedRepost([video for video in videos if video], read)
        cover, labelled = await self._cover(frames, video)
        owner = report.post.owner_handle
        caption_handles = credit.text_handles(report.post.text)
        found_in_frames = credit.frame_handles(lines)
        read_by_vision = credit.vision_handles(cover.handles) if cover is not None else []
        options = credit.credit_options(caption_handles, [*found_in_frames, *read_by_vision], owner)
        evidence = _text_evidence(caption_handles, found_in_frames, read_by_vision, owner, cover)
        # Only a credit burned into a frame or slide marks another creator's clip; creators
        # credit the clip they react to in the caption (operator, 2026-12-01).
        credited = credit.has_third_party_credit("", lines, owner)
        if (
            cover is not None
            and video is not None
            and cover.reaction_shape != "none"
            and not _repost_shaped(cover, credited)
            and await self._reaction(report, video, frames, cover, labelled, lines, evidence)
        ):
            return self._finish(workflow_id, report, "original", evidence, confidence="high")
        decided = await self._credit(report, options, lines, cover, evidence)

        if decided.handle is None:
            repost = decided.repost_probability >= self._tuning.repost_threshold
            return self._finish(
                workflow_id,
                report,
                "unresolved" if repost else "original",
                evidence,
                reason="no_credit" if repost else None,
                confidence="high" if decided.by_model else "low",
            )

        platform: Platform = (
            decided.platform or _credited_platform(decided.handle, lines) or report.source.platform
        )
        if decided.by_model:
            evidence.append(
                AttributionEvidence(kind="decision", detail=f"credit platform {platform}")
            )
        target_handle = decided.handle
        counts: Counter[str] = Counter()
        if not self._ports.discoverer.supports(platform):
            return self._finish(
                workflow_id, report, "unresolved", evidence, reason="discovery_unsupported"
            )
        videos = await self._guard(
            self._ports.discoverer.discover(platform, decided.handle), "discovery"
        )
        if videos is None:
            return self._finish(
                workflow_id, report, "unresolved", evidence, reason="discovery_failed"
            )
        if not videos:
            # An OCR misread names a profile that does not exist; a near variant the
            # evidence also holds (another frame, the vision reading) may be the real one.
            for variant in credit.near_variants(decided.handle, options):
                found = await self._guard(
                    self._ports.discoverer.discover(platform, variant), "discovery"
                )
                if found:
                    evidence.append(
                        AttributionEvidence(
                            kind="decision", detail=f"credit corrected to @{variant}"
                        )
                    )
                    videos = found
                    target_handle = variant
                    break
        counts["discovered"] = len(videos)
        await progress.step("attribution.search_candidates", params={"count": len(videos)})
        headline = [cover.headline] if cover is not None and cover.headline else []
        rank_topic = "\n".join([report.post.text, *headline, *lines])[: self._tuning.topic_chars]
        kept, dropped = shortlist(
            videos,
            repost_owner=owner,
            curated=self._curated,
            repost_time=parse_time(report.post.published_at),
            topic=rank_topic,
            credited_handle=target_handle,
        )
        counts.update(dropped)
        if not kept:
            return self._finish(
                workflow_id,
                report,
                "unresolved",
                evidence,
                reason="no_plausible_candidate",
                counts=counts,
            )

        finalists = [
            _Finalist(video, f"{workflow_id}-c{index}")
            for index, video in enumerate(kept[: self._tuning.max_finalists], start=1)
        ]
        winner: _Finalist | None = None
        try:
            topic = "\n".join([report.post.text, *lines])[: self._tuning.topic_chars]
            winner = await self._evaluate(
                finalists, await self._prepare([*frames, *slide_frames]), topic, masked
            )
        finally:
            # Also on cancellation: an acquired finalist is a directory of media on disk.
            for finalist in finalists:
                if finalist is not winner and finalist.acquired is not None:
                    await self._guard(
                        self._ports.acquirer.discard(finalist.candidate_id), "discard"
                    )
        for finalist in finalists:
            counts[_outcome(finalist)] += 1
        if winner is None or winner.acquired is None:
            return self._finish(
                workflow_id, report, "unresolved", evidence, reason="no_match", counts=counts
            )

        acquired = winner.acquired
        evidence.append(
            AttributionEvidence(
                kind="visual_match",
                detail=(
                    f"{winner.matched_frames} repost frames hold it, up to {winner.inliers} inliers"
                )
                if winner.inliers is not None
                else _topic_detail(winner),
            )
        )
        source = AttributedPost(
            platform=acquired.report.source.platform,
            canonical_url=acquired.report.source.canonical_url,
            owner_handle=acquired.report.post.owner_handle,
        )
        attribution = self._attribution(
            workflow_id,
            report,
            "replaced",
            evidence,
            source=source,
            confidence="high" if winner.inliers is not None else "low",
            counts=counts,
        )
        return AttributionOutcome(attribution, original=acquired)

    async def _credit(
        self,
        report: SourceReport,
        options: list[str],
        lines: list[str],
        cover: CoverReading | None,
        evidence: list[AttributionEvidence],
    ) -> _Credit:
        owner_key = credit.normalize(report.post.owner_handle)
        rule = credit.text_rule_credit(report.post.text)
        if rule is not None and credit.normalize(rule[0]) != owner_key:
            handle, platform = rule
            evidence.append(
                AttributionEvidence(kind="text_rule", detail=f"@{handle} on {platform}")
            )
            return _Credit(handle, platform, 1.0, by_model=False)
        state: dict[str, object] = {
            "caption": report.post.text[:2000],
            "frame_text": " | ".join(lines)[:2000],
            "headline": cover.headline if cover else "",
            "scene": cover.scene if cover else "",
            "platform_icon": cover.icon if cover else "",
            "reposting_account": report.post.owner_handle,
            "reposting_platform": report.source.platform,
            "handles_found": list(options),
        }
        await progress.step("attribution.ask_vision")
        decided = await self._ports.decisions.decide(state, options)
        evidence.append(
            AttributionEvidence(
                kind="decision",
                detail=f"repost probability {decided.is_repost:.2f}",
                confidence=decided.is_repost,
            )
        )
        handle = (
            decided.handle if decided.handle_probability >= self._tuning.handle_threshold else None
        )
        if handle is not None:
            evidence.append(
                AttributionEvidence(
                    kind="decision",
                    detail=f"credit @{handle}",
                    confidence=decided.handle_probability,
                )
            )
        return _Credit(handle, decided.platform, decided.is_repost, by_model=True)

    async def _reaction(
        self,
        report: SourceReport,
        video: Path,
        frames: list[Frame],
        cover: CoverReading,
        labelled: list[Shot],
        lines: list[str],
        evidence: list[AttributionEvidence],
    ) -> bool:
        """Spec 2026-10-13: is this reaction an original? Unmeasured parts keep it a repost."""
        shape = cover.reaction_shape
        seconds = self._tuning.transcript_seconds
        turns = await self._ports.diarizer.turns(video, seconds=seconds)
        if cover.subject_media in ("text", "image"):
            # Spec 5.8: a still subject neither moves nor talks; either signal sends it on.
            changes = await self._guard_tool(self._ports.motion.changes(frames))
            contradiction = (
                "subject moves"
                if subject_moves(
                    [frame.second for frame in frames],
                    changes,
                    labelled,
                    threshold=self._tuning.still_threshold,
                )
                else "another voice"
                if subject_heard(turns, labelled)
                else None
            )
            if contradiction is None:
                checked = (
                    "" if has_subject_shot(labelled) else " (no subject shot: motion not checked)"
                )
                evidence.append(
                    AttributionEvidence(
                        kind="reaction",
                        detail=f"{shape} reaction to a {cover.subject_media} post{checked}",
                    )
                )
                return True
            evidence.append(
                AttributionEvidence(
                    kind="reaction",
                    detail=f"{cover.subject_media} subject not confirmed: {contradiction}",
                )
            )
        transcript = await self._ports.transcriber.transcribe(video, seconds=seconds)
        speech = split_speech(transcript, turns, labelled)
        comments = [comment.text for comment in report.comments][:12]
        await progress.step("attribution.ask_vision")
        assessment = await self._ports.decisions.assess(
            {
                "caption": report.post.text[:2000],
                "frame_text": " | ".join(lines)[:2000],
                "headline": cover.headline,
                "scene": cover.scene,
                "reaction_shape": shape,
                "creator_speech": speech.creator[:6000],
                "subject_speech": speech.subject[:6000],
                "comments": comments,
            },
            with_comments=bool(comments),
        )
        platform = report.source.platform
        now = self._clock()
        age = reaction_age_hours(report.post.published_at, now)
        measurable = age is not None and age >= self._tuning.min_engagement_age_hours
        videos = (
            await self._guard(
                self._ports.discoverer.discover(platform, report.post.owner_handle), "baseline"
            )
            if measurable and self._ports.discoverer.supports(platform)
            else None
        )
        engagement = engagement_ratio(
            report.post.post_id,
            report.post.engagement,
            videos or [],
            url=str(report.source.canonical_url),
            platform=platform,
            published_at=report.post.published_at,
            now=now,
            min_age_hours=self._tuning.min_engagement_age_hours,
        )
        if engagement.ratio is None and not engagement.too_early:
            logger.warning("reaction baseline unavailable platform=%s", platform)
        call = judge(
            assessment,
            engagement,
            contribution=self._tuning.reaction_contribution,
            discussion=self._tuning.reaction_discussion,
            engagement_threshold=self._tuning.reaction_engagement,
        )
        discussion = "-" if assessment.discussion is None else f"{assessment.discussion:.2f}"
        shown = (
            "too early"
            if engagement.too_early
            else "-"
            if engagement.ratio is None
            else f"{engagement.ratio:.1f}x"
        )
        evidence.append(
            AttributionEvidence(
                kind="reaction",
                detail=(
                    f"{shape}, {cover.subject_media} subject, contribution "
                    f"{assessment.contribution:.2f}, discussion {discussion}, engagement "
                    f"{shown}: {call.reason}"
                )[:300],
                confidence=assessment.contribution,
            )
        )
        return call.original

    async def _evaluate(
        self,
        finalists: list[_Finalist],
        repost: object,
        topic: str,
        masked: _MaskedRepost | None = None,
    ) -> _Finalist | None:
        step = max(1, self._tuning.finalist_concurrency)
        for start in range(0, len(finalists), step):
            batch = finalists[start : start + step]
            # Every finalist settles before an error leaves, so the `finally` in `_identify`
            # sees (and discards) each one it acquired.
            results = await asyncio.gather(
                *(self._check(finalist, repost, topic, masked) for finalist in batch),
                return_exceptions=True,
            )
            for result in results:
                if isinstance(result, BaseException):
                    raise result
            # One step per batch, after its checks: the count is finalists compared
            # so far, never a finalist about to be compared.
            await progress.step(
                "attribution.compare_frames", n=start + len(batch), total=len(finalists)
            )
            # A measured match, or an unmeasured one on the same topic, ends the search.
            if any(
                f.rejected is None and (f.inliers is not None or f.topic is not None) for f in batch
            ):
                break
        accepted = [f for f in finalists if f.checked and f.rejected is None]
        measured = [f for f in accepted if f.inliers is not None]
        if measured:
            return max(measured, key=lambda f: f.inliers or 0)
        return accepted[0] if accepted else None

    async def _check(
        self,
        finalist: _Finalist,
        repost: object,
        topic: str,
        masked: _MaskedRepost | None = None,
    ) -> None:
        finalist.checked = True
        acquired = await self._guard(
            self._ports.acquirer.acquire(finalist.candidate_id, str(finalist.video.canonical_url)),
            "acquisition",
        )
        if acquired is None:
            finalist.rejected = "acquisition_failed"
            return
        finalist.acquired = acquired
        frames = await self._frames(acquired.video, self._tuning.candidate_seconds)
        if acquired.video is not None and not frames:
            finalist.rejected = "frames_failed"
            return
        if repost:
            candidate = await self._prepare(frames)
            scores = (
                await self._guard(self._ports.matcher.compare(repost, candidate), "match")
                if candidate
                else None
            )
            summary = summarize_matches(scores or [], min_inliers=self._tuning.min_inliers)
            if summary is None:
                finalist.rejected = "no_video"
                return
            finalist.matched_frames, finalist.inliers = summary
            if finalist.matched_frames < self._tuning.min_matched_frames and not (
                await self._masked_match(finalist, frames, masked)
            ):
                finalist.rejected = "no_match"
            # Matched footage is the source whatever its genre: vision calls talking-head
            # originals "commentary", so the genre checks below run only when unmeasured.
            return
        if frames:
            await progress.step("attribution.ask_vision")
            kind = await self._ports.vision.classify(frames[:3])
            if kind == "commentary":
                finalist.rejected = "commentary"
                return
        readings: list[Sequence[TextBox]] = []
        for frame in frames[: self._tuning.reaction_frames]:
            readings.append(await self._read(frame))
        if looks_like_burned_in_speech(readings):
            finalist.rejected = "reaction"
            return
        if not await self._on_topic(finalist, acquired, topic):
            finalist.rejected = "off_topic"

    async def _masked_match(
        self, finalist: _Finalist, frames: list[Frame], masked: _MaskedRepost | None
    ) -> bool:
        """A repost's pasted text can hold nearly every ORB corner (spec 2026-12-06 overlaid
        repost, goal 2): with its text masked, a repost video must still line up in time with
        the candidate (`is_copy`), which a static wall filmed twice never does."""
        matcher: Any = self._ports.matcher  # an OrbMatcher: prepare_masked and matrix
        if masked is None or not _supports_masked(matcher):
            return False
        videos = await self._masked_videos(masked)
        window = [frame for frame in frames if frame.second < MASKED_CANDIDATE_SECONDS]
        if not videos or not window:
            return False
        candidate = await self._guard(matcher.prepare_masked(window, None, step=1), "match")
        if not candidate:
            return False
        for video in videos:
            rows = await self._guard(matcher.matrix(video, candidate), "match")
            if rows and is_copy(rows):
                finalist.matched_frames = sum(1 for row in rows if row and max(row) >= MIN_INLIERS)
                finalist.inliers = max(max(row) for row in rows if row)
                return True
        return False

    async def _masked_videos(self, masked: _MaskedRepost) -> list[Any]:
        """Each repost video's first seconds with their text masked; a video without text has
        nothing to unmask and is left out."""
        matcher: Any = self._ports.matcher
        async with masked.lock:
            if masked.features is None:
                masked.features = []
                for video in masked.videos:
                    window = [f for f in video if f.second < MASKED_REPOST_SECONDS]
                    boxes = [
                        masked.read[id(f)] if id(f) in masked.read else await self._read(f)
                        for f in window
                    ]
                    if not any(boxes):
                        continue
                    prepared = await self._guard(
                        matcher.prepare_masked(window, boxes, step=1),
                        "match",
                    )
                    if prepared:
                        masked.features.append(prepared)
            return masked.features

    async def _on_topic(self, finalist: _Finalist, acquired: AcquiredCandidate, topic: str) -> bool:
        """No repost frames to match (operator, 2026-12-01): the candidate replaces the post only
        when its caption and speech cover the same topic as the post's caption and photo text."""
        said = ""
        if acquired.video is not None:
            transcript = await self._guard_tool(
                self._ports.transcriber.transcribe(
                    acquired.video, seconds=self._tuning.transcript_seconds
                )
            )
            said = " ".join(segment.text for segment in transcript.segments)
        text = f"{acquired.report.post.text}\n{said}".strip()[: self._tuning.topic_chars]
        if not text or not topic.strip():
            return False
        if self._ports.embedder is not None:
            vectors = await self._guard(self._ports.embedder.embed([topic, text]), "embedding")
            if vectors:
                finalist.similarity = max(0.0, min(1.0, cosine(vectors[0], vectors[1])))
                if finalist.similarity < self._tuning.topic_floor:
                    return False
        await progress.step("attribution.ask_vision")
        finalist.topic = await self._ports.decisions.same_topic(
            {"repost_text": topic, "candidate_text": text}
        )
        return finalist.topic >= self._tuning.topic_threshold

    async def _frames(self, video: Path | None, seconds: float | None = None) -> list[Frame]:
        if video is None:
            return []
        frames = await self._guard(
            self._ports.frames.frames(video, fps=self._tuning.frame_fps, seconds=seconds), "frames"
        )
        return frames or []

    async def _read(self, frame: Frame) -> list[TextBox]:
        return await self._guard(self._ports.text.read(frame), "ocr") or []

    async def _cover(
        self, frames: list[Frame], video: Path | None
    ) -> tuple[CoverReading | None, list[Shot]]:
        """The cover reading from the cover and the longest shots, and each shot's label."""
        if not frames or video is None:
            return None, []
        end = frames[-1].second + 1.0 / self._tuning.frame_fps
        cut = shots(await self._guard_tool(self._ports.scenes.cuts(video)), end)
        sent = vision_frames(frames, cut)
        await progress.step("attribution.ask_vision")
        cover = await self._ports.vision.read_cover(sent)
        return cover, label(cut, sent, cover.shows)

    async def _guard_tool(self, awaitable: Awaitable[T]) -> T:
        """A required local tool: a missing binary is its own code, never a degraded verdict."""
        try:
            return await awaitable
        except ToolMissing as missing:
            raise AttributionError(missing.code) from missing

    async def _prepare(self, frames: list[Frame]) -> object:
        """Matcher features for a video's frames; falsy when nothing can be matched."""
        if not frames:
            return None
        return await self._guard(self._ports.matcher.prepare(frames), "match")

    async def _guard(self, awaitable: Awaitable[T], what: str) -> T | None:
        try:
            return await awaitable
        except (asyncio.CancelledError, AttributionError):
            raise
        except ToolMissing as missing:
            raise AttributionError(missing.code) from missing
        except Exception:
            logger.warning("source attribution %s unavailable; continuing without it", what)
            return None

    def _attribution(
        self,
        workflow_id: str,
        report: SourceReport,
        verdict: Verdict,
        evidence: list[AttributionEvidence],
        *,
        source: AttributedPost | None = None,
        confidence: Literal["high", "low"] = "low",
        reason: str | None = None,
        counts: Counter[str] | None = None,
    ) -> SourceAttribution:
        return SourceAttribution(
            workflow_id=workflow_id,
            input=AttributedPost(
                platform=report.source.platform,
                canonical_url=report.source.canonical_url,
                owner_handle=report.post.owner_handle,
            ),
            verdict=verdict,
            source=source,
            confidence=confidence,
            reason=reason,
            evidence=evidence[:MAX_EVIDENCE],
            candidates=dict(counts or {}),
        )

    def _finish(
        self,
        workflow_id: str,
        report: SourceReport,
        verdict: Verdict,
        evidence: list[AttributionEvidence],
        **fields: object,
    ) -> AttributionOutcome:
        return AttributionOutcome(
            self._attribution(workflow_id, report, verdict, evidence, **fields)  # type: ignore[arg-type]
        )


def _repost_shaped(cover: CoverReading, credited: bool) -> bool:
    """A reaction that cannot be an original: it names a third-party source, or it lays a text
    or image post out with no creator on screen (a news card, spec 2026-12-01)."""
    creatorless = cover.subject_media in ("text", "image") and not any(
        shown in ("creator", "both") for shown in cover.shows
    )
    return credited or creatorless


def _credited_platform(handle: str, lines: list[str]) -> Platform | None:
    """The platform a frame credit names beside the chosen handle ("Sumber:TikTok/x")."""
    key = credit.normalize(handle)
    return next(
        (
            platform
            for found, platform in credit.frame_explicit_credits(lines)
            if credit.normalize(found) == key
        ),
        None,
    )


def _topic_detail(winner: _Finalist) -> str:
    if winner.topic is None:
        return "match_unmeasured"
    similarity = "" if winner.similarity is None else f", text similarity {winner.similarity:.2f}"
    return f"no frames to match; same topic {winner.topic:.2f}{similarity}"


def _outcome(finalist: _Finalist) -> str:
    if not finalist.checked:
        return "not_evaluated"
    if finalist.rejected is not None:
        return finalist.rejected
    return "matched" if finalist.inliers is not None else "unmeasured"


def _text_evidence(
    caption_handles: list[str],
    found_in_frames: list[str],
    read_by_vision: list[str],
    owner: str,
    cover: CoverReading | None,
) -> list[AttributionEvidence]:
    owner_key = credit.normalize(owner)
    evidence = [
        AttributionEvidence(kind="caption", detail=f"@{handle}")
        for handle in caption_handles
        if credit.normalize(handle) != owner_key
    ]
    evidence += [
        AttributionEvidence(kind="frame_text", detail=f"@{handle}")
        for handle in found_in_frames
        if credit.normalize(handle) != owner_key
    ]
    evidence += [
        AttributionEvidence(kind="cover_vision", detail=f"handle: @{handle}")
        for handle in read_by_vision
        if credit.normalize(handle) != owner_key
    ]
    if cover is not None:
        for label, text in (("headline", cover.headline), ("icon", cover.icon)):
            if text.strip():
                evidence.append(
                    AttributionEvidence(
                        kind="cover_vision", detail=f"{label}: {text.strip()}"[:300]
                    )
                )
    return evidence
