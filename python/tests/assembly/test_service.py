"""The assembler end to end over fake ports."""

from __future__ import annotations

import asyncio
import json
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any

import pytest

from tests.assembly.support import comment, report
from thoth_control_plane.acquisition.models import MediaBox, SourceReport
from thoth_control_plane.assembly.figures import FigureAnswer
from thoth_control_plane.assembly.models import ContentSet, MainOcr
from thoth_control_plane.assembly.ports import AssemblyError
from thoth_control_plane.assembly.service import AssemblyInputs, AssemblyPorts, ContentAssembler
from thoth_control_plane.attribution.matching import TextBox
from thoth_control_plane.attribution.models import SourceAttribution
from thoth_control_plane.attribution.ports import Frame
from thoth_control_plane.footage.models import CandidateView, RunView

NOW = datetime(2026, 10, 11, 12, 0, tzinfo=UTC)
ORIGINAL_URL = "https://www.tiktok.com/@source/video/9999999999"


class Frames:
    async def frame_at(self, video: Path, second: float, *, width: int) -> Frame:
        assert video.is_file()
        return Frame(second, b"jpeg")


class Probe:
    async def duration(self, video: Path) -> float:
        return 30.0


class Clean:
    async def read(self, frame: Frame) -> list[TextBox]:
        return []


class Figures:
    def __init__(self, answer: FigureAnswer | Exception | None = None) -> None:
        self.answer, self.prompts = answer, []

    async def read(self, prompt: str) -> FigureAnswer | None:
        self.prompts.append(prompt)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def attribution(verdict: str, headline: str | None = None) -> SourceAttribution:
    data: dict[str, Any] = {
        "workflow_id": "wf_a",
        "input": {
            "platform": "tiktok",
            "canonical_url": "https://www.tiktok.com/@creator/video/1234567890",
            "owner_handle": "creator",
        },
        "verdict": verdict,
        "evidence": [{"kind": "cover_vision", "detail": f"headline: {headline}"}]
        if headline
        else [],
    }
    if verdict == "replaced":
        data["source"] = {
            "platform": "tiktok",
            "canonical_url": ORIGINAL_URL,
            "owner_handle": "source",
        }
    return SourceAttribution.model_validate_json(json.dumps(data))


def touch(root: Path, *reports: SourceReport) -> None:
    for item in reports:
        for media in item.media:
            path = root / media.location
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"x")


def build(
    tmp_path: Path,
    main: SourceReport,
    *,
    verdict: str | None = None,
    original: SourceReport | None = None,
    figures: Figures | None = None,
    headline: str | None = None,
    comments: Any = None,
):
    touch(tmp_path, main, *([original] if original else []))
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(), probe=Probe(), text=Clean(), figures=figures, comments=comments
        ),
        clock=lambda: NOW,
    )
    return asyncio.run(
        assembler.build(
            AssemblyInputs(
                workflow_id="wf_a",
                report=main,
                attribution=attribution(verdict, headline) if verdict else None,
                original=original,
                artifact_root=tmp_path,
            )
        )
    )


def test_an_original_post_is_its_own_main(tmp_path: Path) -> None:
    content = build(tmp_path, report(profile_card=True), verdict="original")

    assert content.attribution_verdict == "original"
    assert content.main.source == "input" and content.main.kind == "video"
    assert content.main.title == "Banjir di Jakarta hari ini"
    assert content.main.ocr is not None and content.main.ocr.outcome == "clean"
    assert content.main.profile_card is not None
    assert content.figures_status == "unavailable"


def test_a_long_post_title_ends_on_a_whole_word(tmp_path: Path) -> None:
    text = " ".join(["banjir"] * 40)

    main = build(tmp_path, report(text=text)).main

    assert main.title.endswith("banjir…") and len(main.title) <= 120
    assert main.description == text


def test_a_post_of_one_long_word_still_has_a_title(tmp_path: Path) -> None:
    assert build(tmp_path, report(text="x" * 200)).main.title == "x" * 120


def test_without_attribution_the_verdict_is_none(tmp_path: Path) -> None:
    assert build(tmp_path, report()).attribution_verdict == "none"


def test_replaced_main_is_the_original_with_both_discussions(tmp_path: Path) -> None:
    repost = report(comments=[comment("a", "ini repost dari akun lain", 9)])
    original = report(
        workflow_id="wf_a-c1",
        owner="source",
        url=ORIGINAL_URL,
        comments=[comment("b", "ini video aslinya ternyata", 3)],
    )

    content = build(tmp_path, repost, verdict="replaced", original=original)

    assert content.main.source == "original"
    assert str(content.main.url) == ORIGINAL_URL
    assert [(c.author, c.source) for c in content.comments] == [("a", "input"), ("b", "original")]


def test_replaced_without_the_original_report_fails(tmp_path: Path) -> None:
    with pytest.raises(AssemblyError) as raised:
        build(tmp_path, report(), verdict="replaced")
    assert raised.value.code == "original_report_missing"


def test_an_images_post_needs_no_ocr(tmp_path: Path) -> None:
    content = build(tmp_path, report(media="images"))

    assert content.main.kind == "images" and len(content.main.images) == 2
    assert content.main.ocr is None


def test_text_post_uses_its_card(tmp_path: Path) -> None:
    content = build(tmp_path, report(media="none", post_card=True))

    assert content.main.kind == "card" and content.main.card is not None


def test_text_post_without_card_fails(tmp_path: Path) -> None:
    with pytest.raises(AssemblyError) as raised:
        build(tmp_path, report(media="none"))
    assert raised.value.code == "main_media_missing"


def test_a_missing_video_file_fails(tmp_path: Path) -> None:
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=Clean(), figures=None)
    )
    with pytest.raises(AssemblyError) as raised:
        asyncio.run(
            assembler.build(
                AssemblyInputs("wf_a", report(), None, None, tmp_path)  # no file written
            )
        )
    assert raised.value.code == "main_media_missing"


def test_figures_use_title_description_and_the_cover_headline(tmp_path: Path) -> None:
    figures = Figures(
        FigureAnswer.model_validate({"figures": [{"name": "Pramono Anung", "type": "person"}]})
    )

    content = build(tmp_path, report(), verdict="original", figures=figures, headline="BANJIR LAGI")

    assert content.figures_status == "ok" and content.figures[0].name == "Pramono Anung"
    assert "[HEADLINE]: BANJIR LAGI" in figures.prompts[0]


@pytest.mark.parametrize(
    ("answer", "status"),
    [(FigureAnswer(), "none"), (None, "unavailable"), (RuntimeError("down"), "unavailable")],
)
def test_figure_failures_never_fail_the_set(tmp_path: Path, answer: Any, status: str) -> None:
    assert build(tmp_path, report(), figures=Figures(answer)).figures_status == status


class Headline:
    """A headline for two seconds, then nothing: a cover verdict."""

    async def read(self, frame: Frame) -> list[TextBox]:
        if frame.second <= 2:
            return [TextBox("BANJIR BESAR JAKARTA", 0.3, 0.36, 0.08, 0.92)]
        return []


@pytest.mark.parametrize(
    ("verdict", "trimmed"),
    [(None, True), ("unresolved", True), ("original", False)],
)
def test_only_a_possible_repost_is_trimmed(
    tmp_path: Path, verdict: str | None, trimmed: bool
) -> None:
    main = report()
    touch(tmp_path, main)
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=Headline()), clock=lambda: NOW
    )

    content = asyncio.run(
        assembler.build(
            AssemblyInputs("wf_a", main, attribution(verdict) if verdict else None, None, tmp_path)
        )
    )

    ocr = content.main.ocr
    assert ocr is not None
    assert (ocr.outcome, ocr.trim_start > 0) == (("cover", True) if trimmed else ("clean", False))


class FootageReader:
    def __init__(
        self, run: object, admitted: list[object], photos: list[object] | Exception | None = None
    ) -> None:
        self._run = run
        self._admitted = admitted
        self._photos = photos or []

    def run(self, workflow_id: str) -> object:
        return self._run

    def admitted(self, workflow_id: str, media_kind: str = "video") -> list[object]:
        if media_kind == "video":
            return self._admitted
        if isinstance(self._photos, Exception):
            raise self._photos
        return self._photos


def _clip_view(ocr: dict[str, Any]) -> CandidateView:
    return CandidateView(
        url="https://www.tiktok.com/@broll/video/7400000000000000002",
        platform="tiktok",
        source="search",
        query="banjir jakarta",
        visual="a flooded street",
        owner_handle="broll",
        caption="Banjir di jalan",
        published_at=None,
        engagement={"likes": 10},
        source_duration=40.0,
        status="admitted",
        reason=None,
        story_score=0.8,
        kind="footage",
        shows_object="yes",
        description="A flooded street.",
        media_location="reports/wf_a/footage/abc.mp4",
        media_checksum="sha256:" + "a" * 64,
        media_bytes=2048,
        clip_duration=20.0,
        clip_start=4.2,
        ocr=ocr,
        position=0,
    )


def _footage_build(
    tmp_path: Path,
    reader: FootageReader | None,
    figures: Figures | None = None,
    main: SourceReport | None = None,
):
    main = main or report()
    touch(tmp_path, main)
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(), probe=Probe(), text=Clean(), figures=figures, footage=reader
        ),
        clock=lambda: NOW,
    )
    return asyncio.run(assembler.build(AssemblyInputs("wf_a", main, None, None, tmp_path)))


def _run(status: str = "done", footage_status: str | None = "ok") -> RunView:
    return RunView(workflow_id="wf_a", status=status, footage_status=footage_status, objects=[])


def _clean_ocr() -> dict[str, Any]:
    return MainOcr(
        analyzed_at=NOW,
        requested_frames=4,
        valid_frames=4,
        outcome="clean",
        trim_start=0.0,
        mute_audio=False,
    ).model_dump(mode="json")


def test_without_a_footage_reader_footage_is_disabled(tmp_path: Path) -> None:
    content = _footage_build(tmp_path, None)
    assert (content.footage, content.footage_status) == ([], "disabled")


def test_no_footage_run_is_unavailable(tmp_path: Path) -> None:
    content = _footage_build(tmp_path, FootageReader(None, []))
    assert (content.footage, content.footage_status) == ([], "unavailable")


def test_a_run_still_running_is_unavailable(tmp_path: Path) -> None:
    reader = FootageReader(_run(status="running", footage_status=None), [])
    assert _footage_build(tmp_path, reader).footage_status == "unavailable"


def test_admitted_clips_become_footage_and_feed_figures(tmp_path: Path) -> None:
    figures = Figures(FigureAnswer())
    reader = FootageReader(_run(), [_clip_view(_clean_ocr())])

    content = _footage_build(tmp_path, reader, figures)

    assert content.footage_status == "ok" and len(content.footage) == 1
    item = content.footage[0]
    assert item.description == "A flooded street." and item.clip_start == 4.2
    assert (
        item.video.location.as_posix() == "reports/wf_a/footage/abc.mp4"
        and item.shows_object == "yes"
    )
    assert "A flooded street." in figures.prompts[0]


def test_more_than_eight_stored_clips_are_capped(tmp_path: Path) -> None:
    reader = FootageReader(
        _run(),
        [
            replace(
                _clip_view(_clean_ocr()),
                url=f"https://www.tiktok.com/@broll/video/74000000000000000{n}",
                media_location=f"reports/wf_a/footage/clip{n}.mp4",
            )
            for n in range(9)
        ],
    )
    content = _footage_build(tmp_path, reader)
    assert content.footage_status == "ok" and len(content.footage) == 8  # spec 10.6


def test_a_broken_stored_clip_is_left_out(tmp_path: Path) -> None:
    reader = FootageReader(_run(), [_clip_view({})])
    content = _footage_build(tmp_path, reader)
    assert (content.footage, content.footage_status) == ([], "none")


# --- Stage 5c-2: style A materials (spec 2026-10-22) ---

PAGE_CARD = {
    "location": "reports/wf_a/cards/profile-page.png",
    "media_type": "image/png",
    "bytes": 4000,
    "checksum": "sha256:" + "d" * 64,
    "width": 400,
    "height": 600,
}


def test_video_main_carries_its_post_card_and_media_box(tmp_path: Path) -> None:
    main = report(post_card=True)
    assert main.post_card is not None
    box = MediaBox(x=0.0, y=0.3, w=1.0, h=0.5)
    main = main.model_copy(
        update={"post_card": main.post_card.model_copy(update={"media_box": box})}
    )
    content = build(tmp_path, main)
    assert content.main.kind == "video"
    assert content.main.post_card is not None and content.main.post_card.media_box == box
    assert content.main.post_card.location == main.post_card.location


def test_card_main_has_no_separate_post_card(tmp_path: Path) -> None:
    content = build(tmp_path, report(media="none", post_card=True))
    assert content.main.kind == "card" and content.main.card is not None
    assert content.main.post_card is None


def test_the_profile_page_comes_from_the_report_else_the_footage_run(tmp_path: Path) -> None:
    run = replace(_run(), profile_page=PAGE_CARD)
    content = _footage_build(tmp_path, FootageReader(run, []))
    assert content.main.profile_page is not None
    assert content.main.profile_page.location.as_posix() == PAGE_CARD["location"]
    own = report().model_copy(
        update={
            "profile_page": report(post_card=True).post_card.model_copy(
                update={"location": PurePosixPath("reports/wf_a/cards/own-page.png")}
            )
        }
    )
    content = _footage_build(tmp_path, FootageReader(run, []), main=own)
    assert content.main.profile_page.location.as_posix() == "reports/wf_a/cards/own-page.png"


def test_creator_footage_and_photos_reach_the_content_set(tmp_path: Path) -> None:
    clip = replace(_clip_view(_clean_ocr()), source="creator", query="creator:@creator")
    photo = replace(
        _clip_view({}),
        url="https://www.tiktok.com/@creator/photo/7600000000000000001",
        source="creator",
        media_kind="image",
        media_location="reports/wf_a/footage/photo-7600000000000000001.jpg",
        clip_duration=0.0,
        story_score=0.6,
    )
    content = _footage_build(tmp_path, FootageReader(_run(), [clip], [photo]))
    assert [item.source for item in content.footage] == ["creator"]
    assert len(content.photos) == 1
    assert content.photos[0].image.media_type == "image/jpeg"
    assert content.photos[0].story_score == 0.6


def test_photos_missing_store_degrades_to_none(tmp_path: Path) -> None:
    reader = FootageReader(_run(), [_clip_view(_clean_ocr())], RuntimeError("db down"))
    content = _footage_build(tmp_path, reader)
    assert content.photos == [] and len(content.footage) == 1


def test_the_caption_read_gets_the_decode_pass_and_the_band_reader(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from thoth_control_plane.assembly import service

    seen: dict[str, Any] = {}
    real = service.analyze_main_ocr

    async def spy(*args: Any, **kwargs: Any) -> Any:
        seen.update(kwargs)
        return await real(*args, **kwargs)

    monkeypatch.setattr(service, "analyze_main_ocr", spy)
    main = report()
    touch(tmp_path, main)
    decoder, bands = object(), object()
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=Clean(), decoder=decoder, bands=bands),  # type: ignore[arg-type]
        clock=lambda: NOW,
    )

    asyncio.run(assembler.build(AssemblyInputs("wf_a", main, None, None, tmp_path)))

    assert seen["decoder"] is decoder and seen["bands"] is bands


def test_context_path_clips_reach_the_content_set(tmp_path: Path) -> None:
    """Footage library (spec 2026-11-15): a caption section, a traced original and a library clip
    are footage like any other."""
    from dataclasses import replace

    base = _clip_view(_clean_ocr())
    views = [
        replace(
            base,
            source="section",
            url="https://www.youtube.com/watch?v=Sy_S4TgvKbY#t=165.4",
            platform="youtube",
        ),
        replace(
            base,
            source="trace",
            url="https://www.youtube.com/watch?v=Sy_S4TgvKbZ",
            platform="youtube",
            media_location="reports/wf_a/footage/b.mp4",
        ),
        replace(
            base,
            source="library",
            url="https://www.tiktok.com/@broll/video/7400000000000000003",
            story_score=None,
            media_location="reports/wf_a/footage/c.mp4",
        ),
    ]
    content = _footage_build(tmp_path, FootageReader(_run(), views))
    assert [item.source for item in content.footage] == ["section", "trace", "library"]


def test_admitted_said_reaches_the_footage(tmp_path: Path) -> None:  # spec 2026-11-15, 9.5
    said = [
        {"text": "dia bawa pedang", "start_seconds": 292.0, "end_seconds": 296.0},
        {"text": 5},  # a bad entry is dropped, not the clip
    ]
    reader = FootageReader(_run(), [replace(_clip_view(_clean_ocr()), said=said)])
    content = _footage_build(tmp_path, reader)
    [item] = content.footage
    assert [(s.text, s.start_seconds) for s in item.said] == [("dia bawa pedang", 292.0)]


def test_a_clip_without_said_has_none(tmp_path: Path) -> None:
    content = _footage_build(tmp_path, FootageReader(_run(), [_clip_view(_clean_ocr())]))
    assert content.footage[0].said == []


def _mixed(workflow_id: str = "wf_a") -> SourceReport:
    data = json.loads(report(workflow_id=workflow_id).model_dump_json())
    video = data["media"][0]
    data["media"] = [video] + [
        video
        | {
            "media_id": f"media_{n}",
            "kind": "image",
            "index": n,
            "location": f"reports/{workflow_id}/media/{n}.jpg",
            "media_type": "image/jpeg",
            "bytes": 5000,
            "duration_seconds": None,
            "checksum": "sha256:" + str(n) * 64,
        }
        for n in (2, 3)
    ]
    return SourceReport.model_validate_json(json.dumps(data))


class SlideText:
    async def read(self, frame: Frame) -> list[TextBox]:
        return [TextBox("Sumber:TikTok/dubbers17", 0.8, 0.9)] if frame.jpeg == b"x" else []


class SlideVision:
    def __init__(self) -> None:
        self.calls = 0

    async def describe(self, frames: Any) -> Any:
        from thoth_control_plane.assembly.ports import SlideDescription

        self.calls += 1
        return [
            SlideDescription(slide=n, objects=["TikTok profile screenshot"], summary="a profile")
            for n in range(1, len(frames) + 1)
        ]


def test_mixed_carousel_video_main_keeps_and_reads_input_photo_slides_when_replaced(
    tmp_path: Path,
) -> None:
    repost = _mixed()
    original = report(workflow_id="wf_a-c1", owner="source", url=ORIGINAL_URL)
    touch(tmp_path, repost, original)
    vision = SlideVision()
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=SlideText(), slide_reader=vision),
        clock=lambda: NOW,
    )

    content = asyncio.run(
        assembler.build(
            AssemblyInputs(
                workflow_id="wf_a",
                report=repost,
                attribution=attribution("replaced"),
                original=original,
                artifact_root=tmp_path,
            )
        )
    )

    assert content.main.kind == "video" and content.main.source == "original"
    assert [(s.index, s.source) for s in content.slides] == [(2, "input"), (3, "input")]
    assert content.slides[0].ocr_text == "Sumber:TikTok/dubbers17"
    assert content.slides[0].objects == ["TikTok profile screenshot"]
    assert vision.calls == 1


def test_an_images_main_reads_each_photo_once(tmp_path: Path) -> None:
    data = json.loads(report(media="images").model_dump_json())
    for n, item in enumerate(data["media"], start=1):
        item["checksum"] = "sha256:" + str(n) * 64
    main = SourceReport.model_validate_json(json.dumps(data))
    touch(tmp_path, main)
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=SlideText()), clock=lambda: NOW
    )

    content = asyncio.run(
        assembler.build(AssemblyInputs("wf_a", main, None, None, artifact_root=tmp_path))
    )

    assert content.main.kind == "images"
    assert [(s.index, s.objects) for s in content.slides] == [(1, []), (2, [])]


def test_a_failing_slide_analysis_leaves_the_content_set_without_slides(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # AGENTS.md: a new feature degrades; an unexpected error must not fail the Content Set.
    from thoth_control_plane.assembly import service

    async def broken(*args: Any, **kwargs: Any) -> Any:
        raise OSError("disk")

    monkeypatch.setattr(service, "analyze_carousel_slides", broken)
    content = build(tmp_path, _mixed())

    assert content.main.kind == "video" and content.slides == []


# A repost's main replaced by footage of its own scene (operator, 2026-12-02).


class Matcher:
    """Each repost frame's best inlier count against the clip, fixed per test."""

    def __init__(self, inliers: list[int]) -> None:
        self.inliers, self.calls = inliers, 0

    async def prepare(self, frames: Any) -> list[bytes]:
        return [frame.jpeg for frame in frames]

    async def compare(self, repost: Any, candidate: Any) -> list[int]:
        self.calls += 1
        return self.inliers


class TopicJudge:
    def __init__(self, answer: float | Exception) -> None:
        self.answer, self.states = answer, []

    async def same_topic(self, state: dict[str, object]) -> float:
        self.states.append(state)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


class FloodEmbedder:
    async def embed(self, texts: Any) -> list[list[float]]:
        return [[1.0, 0.0] if "anjir" in text else [0.0, 1.0] for text in texts]


def _repost_verdict(reason: str = "no_match", verdict: str = "unresolved") -> SourceAttribution:
    data = json.loads(attribution(verdict).model_dump_json())
    data["reason"] = reason
    return SourceAttribution.model_validate_json(json.dumps(data))


def _scene_view(**changes: Any) -> CandidateView:
    view = replace(
        _clip_view(_clean_ocr()),
        url="https://www.tiktok.com/@kemangfeed/video/7400000000000000009",
        owner_handle="kemangfeed",
        source="creator",
        relation="same_event",
        caption="Banjir Kemang dari dekat",
        said=[{"start_seconds": 0.0, "end_seconds": 4.0, "text": "air banjir masuk rumah warga"}],
    )
    return replace(view, **changes)


def _swap_build(
    tmp_path: Path,
    view: CandidateView,
    *,
    main: SourceReport | None = None,
    verdict: SourceAttribution | None = None,
    matcher: Matcher | None = None,
    topic: TopicJudge | None = None,
    text: Any = None,
):
    main = main or report()
    touch(tmp_path, main)
    clip = tmp_path / view.media_location
    clip.parent.mkdir(parents=True, exist_ok=True)
    clip.write_bytes(b"clip")
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(),
            probe=Probe(),
            text=text or Clean(),
            footage=FootageReader(_run(), [view]),
            matcher=matcher,
            embedder=FloodEmbedder(),
            topic=topic,
        ),
        clock=lambda: NOW,
    )
    inputs = AssemblyInputs("wf_a", main, verdict or _repost_verdict(), None, tmp_path)
    return asyncio.run(assembler.build(inputs))


def test_a_video_repost_takes_a_clean_original_of_its_recording_as_main(tmp_path: Path) -> None:
    content = _swap_build(tmp_path, _scene_view(), matcher=Matcher([0, 87, 52, 3]))

    main = content.main
    assert (main.source, main.kind, main.owner_handle) == ("footage", "video", "kemangfeed")
    assert str(main.url) == "https://www.tiktok.com/@kemangfeed/video/7400000000000000009"
    assert main.video is not None and str(main.video.location) == "reports/wf_a/footage/abc.mp4"
    assert main.ocr is not None and main.ocr.outcome == "clean"
    assert main.match == "same recording: 2 repost frames hold it, up to 87 inliers"
    # Only the picture and its credit move: the post's words still tell the story.
    assert (main.title, main.description) == (
        "Banjir di Jakarta hari ini",
        "Banjir di Jakarta hari ini",
    )
    assert content.attribution_verdict == "unresolved"
    assert content.footage == []  # the clip is the main now, not b-roll as well


def test_a_clip_held_by_one_repost_frame_is_not_the_main(tmp_path: Path) -> None:
    content = _swap_build(tmp_path, _scene_view(), matcher=Matcher([87, 12, 3]))

    assert content.main.source == "input"
    assert len(content.footage) == 1


@pytest.mark.parametrize(
    "changes",
    [{"relation": "related"}, {"shows_object": "partly"}, {"story_score": 0.2}],
)
def test_only_a_shown_same_event_story_clip_may_stand_in(
    tmp_path: Path, changes: dict[str, Any]
) -> None:
    matcher = Matcher([87, 87, 87])
    content = _swap_build(tmp_path, _scene_view(**changes), matcher=matcher)

    assert content.main.source == "input" and matcher.calls == 0


@pytest.mark.parametrize(
    ("verdict", "reason"),
    [("original", None), ("unresolved", "frames_failed"), ("unresolved", None)],
)
def test_a_post_that_is_no_known_repost_keeps_its_main(
    tmp_path: Path, verdict: str, reason: str | None
) -> None:
    matcher = Matcher([87, 87, 87])
    content = _swap_build(
        tmp_path, _scene_view(), verdict=_repost_verdict(reason, verdict), matcher=matcher
    )

    assert content.main.source == "input" and matcher.calls == 0


def test_without_a_matcher_a_video_repost_keeps_its_main(tmp_path: Path) -> None:
    assert _swap_build(tmp_path, _scene_view()).main.source == "input"


def test_a_photo_repost_takes_footage_on_the_same_topic(tmp_path: Path) -> None:
    topic = TopicJudge(0.82)
    main = report(media="images", text="Banjir besar di Kemang")
    content = _swap_build(tmp_path, _scene_view(), main=main, topic=topic, text=SlideText())

    assert (content.main.source, content.main.kind) == ("footage", "video")
    assert content.main.match == "same topic 0.82, text similarity 1.00"
    state = topic.states[0]
    assert "Banjir besar di Kemang" in state["repost_text"]
    assert "Sumber:TikTok/dubbers17" in state["repost_text"]  # the photos' own text
    assert "air banjir masuk rumah warga" in state["candidate_text"]
    assert content.slides and {s.source for s in content.slides} == {"input"}  # photos stay


@pytest.mark.parametrize("answer", [0.4, RuntimeError("jev down")])
def test_a_photo_repost_keeps_its_photos_without_a_sure_topic(
    tmp_path: Path, answer: float | Exception
) -> None:
    main = report(media="images", text="Banjir besar di Kemang")
    content = _swap_build(tmp_path, _scene_view(), main=main, topic=TopicJudge(answer))

    assert content.main.kind == "images" and len(content.footage) == 1


def test_a_plainly_unrelated_clip_never_reaches_the_topic_judge(tmp_path: Path) -> None:
    topic = TopicJudge(0.9)
    main = report(media="images", text="Banjir besar di Kemang")
    view = _scene_view(caption="resep kue", said=[])
    content = _swap_build(tmp_path, view, main=main, topic=topic)

    assert content.main.kind == "images" and topic.states == []


def test_the_reposters_own_clip_never_stands_in(tmp_path: Path) -> None:
    # The post's own account is the reposter: its clip is no source, whatever footage said.
    matcher = Matcher([87, 87, 87])
    content = _swap_build(tmp_path, _scene_view(owner_handle="Creator"), matcher=matcher)

    assert content.main.source == "input" and matcher.calls == 0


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

    async def prepare_masked(self, frames: Any, boxes: Any = None, *, step: int = 1) -> list[bytes]:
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


class CoverText:
    """OCR that finds a headline cover on the file holding `b"cover"`."""

    async def read(self, frame: Frame) -> list[TextBox]:
        if frame.jpeg != b"cover":
            return []
        return [
            TextBox("Penumpang protes", 0.58 + n * 0.08, 0.67 + n * 0.08, 0.05, 0.93)
            for n in range(3)
        ]


def _images_with_cover(tmp_path: Path, count: int) -> SourceReport:
    data = json.loads(report(media="images").model_dump_json())
    data["media"] = [dict(data["media"][0]) for _ in range(count)]
    for n, item in enumerate(data["media"], start=1):
        item["index"], item["media_id"] = n, f"media_{n}"
        item["location"] = f"reports/wf_a/media/{n}.jpg"
        item["checksum"] = "sha256:" + str(n) * 64
        path = tmp_path / item["location"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"cover" if n == 1 else b"photo")
    return SourceReport.model_validate_json(json.dumps(data))


def _assemble(tmp_path: Path, main: SourceReport) -> ContentSet:
    assembler = ContentAssembler(
        AssemblyPorts(frames=Frames(), probe=Probe(), text=CoverText()), clock=lambda: NOW
    )
    return asyncio.run(
        assembler.build(AssemblyInputs("wf_a", main, None, None, artifact_root=tmp_path))
    )


def test_a_headline_cover_never_becomes_the_images_main(tmp_path: Path) -> None:
    content = _assemble(tmp_path, _images_with_cover(tmp_path, 3))

    assert [str(image.location) for image in content.main.images] == [
        "reports/wf_a/media/2.jpg",
        "reports/wf_a/media/3.jpg",
    ]
    assert [(s.index, s.cover) for s in content.slides] == [(1, True), (2, False), (3, False)]


def test_a_lone_cover_stays_the_main(tmp_path: Path) -> None:
    content = _assemble(tmp_path, _images_with_cover(tmp_path, 1))

    assert [str(image.location) for image in content.main.images] == ["reports/wf_a/media/1.jpg"]


class CoverAndClosing:
    """Vision that calls the first slide a cover and the last a closing card."""

    async def describe(self, frames: Any) -> Any:
        from thoth_control_plane.assembly.ports import SlideDescription

        last = len(frames)
        return [
            SlideDescription(slide=n, cover=n == 1, closing=n == last) for n in range(1, last + 1)
        ]


def _assemble_with_vision(tmp_path: Path, main: SourceReport) -> ContentSet:
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(), probe=Probe(), text=CoverText(), slide_reader=CoverAndClosing()
        ),
        clock=lambda: NOW,
    )
    return asyncio.run(
        assembler.build(AssemblyInputs("wf_a", main, None, None, artifact_root=tmp_path))
    )


@pytest.mark.parametrize(("count", "kept"), [(4, ["2", "3"]), (3, ["2"]), (2, ["2"]), (1, ["1"])])
def test_the_images_main_skips_its_cover_and_closing_card_but_keeps_one(
    tmp_path: Path, count: int, kept: list[str]
) -> None:
    content = _assemble_with_vision(tmp_path, _images_with_cover(tmp_path, count))

    assert [image.location.stem for image in content.main.images] == kept


class CoverAtBothEnds:
    """Vision that calls the first and the last slide a title card, as it does an outro promo."""

    async def describe(self, frames: Any) -> Any:
        from thoth_control_plane.assembly.ports import SlideDescription

        last = len(frames)
        return [SlideDescription(slide=n, cover=n in (1, last)) for n in range(1, last + 1)]


def test_a_title_card_at_the_end_is_skipped_as_an_outro(tmp_path: Path) -> None:
    assembler = ContentAssembler(
        AssemblyPorts(
            frames=Frames(), probe=Probe(), text=CoverText(), slide_reader=CoverAtBothEnds()
        ),
        clock=lambda: NOW,
    )
    main = _images_with_cover(tmp_path, 4)

    content = asyncio.run(
        assembler.build(AssemblyInputs("wf_a", main, None, None, artifact_root=tmp_path))
    )

    assert [image.location.stem for image in content.main.images] == ["2", "3"]
