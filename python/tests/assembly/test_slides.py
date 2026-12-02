"""Carousel photo slides: local OCR plus batched vision objects and summaries (spec 2026-12-01)."""

from __future__ import annotations

import io
import json
from collections.abc import Sequence
from pathlib import Path, PurePosixPath
from typing import Literal

import httpx
import pytest
import respx

from thoth_control_plane.assembly.models import MediaRef
from thoth_control_plane.assembly.ports import SlideDescription
from thoth_control_plane.assembly.slides import BATCH_SIZE, analyze_carousel_slides
from thoth_control_plane.attribution.matching import TextBox
from thoth_control_plane.attribution.ports import AttributionError, Frame

JPEG_MAGIC = b"\xff\xd8"


def _image(color: tuple[int, int, int], fmt: str = "JPEG") -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), color).save(buffer, format=fmt)
    return buffer.getvalue()


def _ref(location: str, media_type: str = "image/jpeg") -> MediaRef:
    checksum = "sha256:" + "a" * 64
    return MediaRef(
        location=PurePosixPath(location), media_type=media_type, checksum=checksum, bytes=10
    )


def _slides(
    root: Path, count: int, fmt: str = "JPEG"
) -> tuple[list[tuple[int, Literal["input", "original"], MediaRef]], dict[bytes, list[str]]]:
    folder = root / "reports" / "wf_a" / "media"
    folder.mkdir(parents=True, exist_ok=True)
    candidates: list[tuple[int, Literal["input", "original"], MediaRef]] = []
    texts: dict[bytes, list[str]] = {}
    for n in range(1, count + 1):
        content = _image((n * 20, 10, 10), fmt)
        name = f"slide-{n}.{fmt.lower()}"
        (folder / name).write_bytes(content)
        candidates.append(
            (n + 1, "input", _ref(f"reports/wf_a/media/{name}", f"image/{fmt.lower()}"))
        )
        texts[content] = [f"Fakta {n}: 120 ribu", f"Fakta {n}: 120 ribu", "Sumber:TikTok/dubbers17"]
    return candidates, texts


class FakeText:
    def __init__(self, texts: dict[bytes, list[str]]) -> None:
        self._texts = texts
        self.seen: list[bytes] = []

    async def read(self, frame: Frame) -> list[TextBox]:
        self.seen.append(frame.jpeg)
        return [TextBox(text, 0.1, 0.2) for text in self._texts.get(frame.jpeg, [])]


class FakeVision:
    def __init__(self, error: Exception | None = None, offset: int = 0) -> None:
        self.batches: list[int] = []
        self._error = error
        self._offset = offset

    async def describe(self, frames: Sequence[Frame]) -> Sequence[SlideDescription]:
        self.batches.append(len(frames))
        assert all(frame.jpeg.startswith(JPEG_MAGIC) for frame in frames)
        if self._error is not None:
            raise self._error
        return [
            SlideDescription(
                slide=n + self._offset, objects=[f"object {n}", "phone", ""], summary=f"slide {n}"
            )
            for n in range(1, len(frames) + 1)
        ]


@pytest.mark.asyncio
async def test_analyze_carousel_slides_reads_ocr_and_vision_batches(tmp_path: Path) -> None:
    candidates, texts = _slides(tmp_path, BATCH_SIZE + 1)
    vision = FakeVision()

    readings = await analyze_carousel_slides(
        candidates, root=tmp_path, text=FakeText(texts), vision=vision
    )

    assert vision.batches == [BATCH_SIZE, 1]
    assert [reading.index for reading in readings] == list(range(2, BATCH_SIZE + 3))
    first = readings[0]
    assert first.ocr_text == "Fakta 1: 120 ribu\nSumber:TikTok/dubbers17"
    assert first.objects == ["object 1", "phone"] and first.summary == "slide 1"
    assert readings[-1].objects == ["object 1", "phone"]  # matched inside its own batch
    assert first.source == "input" and first.media == candidates[0][2]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "vision",
    [
        None,
        FakeVision(error=AttributionError("vision_unavailable")),
        FakeVision(error=RuntimeError("x")),
    ],
)
async def test_analyze_carousel_slides_degrades_to_ocr_only_when_vision_fails(
    tmp_path: Path, vision: FakeVision | None
) -> None:
    candidates, texts = _slides(tmp_path, 2)

    readings = await analyze_carousel_slides(
        candidates, root=tmp_path, text=FakeText(texts), vision=vision
    )

    assert [reading.ocr_text.splitlines()[0] for reading in readings] == [
        "Fakta 1: 120 ribu",
        "Fakta 2: 120 ribu",
    ]
    assert all(reading.objects == [] and reading.summary == "" for reading in readings)


@pytest.mark.asyncio
async def test_a_description_for_a_slide_the_batch_lacks_is_ignored(tmp_path: Path) -> None:
    candidates, texts = _slides(tmp_path, 2)

    readings = await analyze_carousel_slides(
        candidates, root=tmp_path, text=FakeText(texts), vision=FakeVision(offset=1)
    )

    # Answers for positions 2 and 3: only position 2 exists, and it lands on slide 2.
    assert [reading.summary for reading in readings] == ["", "slide 1"]


@pytest.mark.asyncio
async def test_analyze_carousel_slides_skips_missing_image_without_failing(tmp_path: Path) -> None:
    candidates, texts = _slides(tmp_path, 2)
    candidates.insert(0, (1, "input", _ref("reports/wf_a/media/gone.jpg")))
    escape = {"location": PurePosixPath("../outside.jpg")}
    outside = _ref("reports/wf_a/media/x.jpg").model_copy(update=escape)
    candidates.append((9, "original", outside))
    (tmp_path.parent / "outside.jpg").write_bytes(_image((1, 2, 3)))

    readings = await analyze_carousel_slides(candidates, root=tmp_path, text=FakeText(texts))

    assert [reading.index for reading in readings] == [2, 3]


@pytest.mark.asyncio
async def test_png_and_webp_slides_reach_vision_as_jpeg(tmp_path: Path) -> None:
    candidates, texts = _slides(tmp_path, 1, "PNG")
    webp, _ = _slides(tmp_path, 1, "WEBP")
    vision = FakeVision()

    readings = await analyze_carousel_slides(
        [*candidates, *webp], root=tmp_path, text=FakeText(texts), vision=vision
    )

    assert vision.batches == [2] and len(readings) == 2


@pytest.mark.asyncio
async def test_long_ocr_and_objects_are_bounded(tmp_path: Path) -> None:
    candidates, _ = _slides(tmp_path, 1)
    content = (tmp_path / candidates[0][2].location).read_bytes()
    texts = {content: [f"line {n} " + "x" * 50 for n in range(100)]}

    class Wordy(FakeVision):
        async def describe(self, frames: Sequence[Frame]) -> Sequence[SlideDescription]:
            return [SlideDescription(slide=1, objects=["o" * 90] * 30, summary="s" * 900)]

    reading = (
        await analyze_carousel_slides(
            candidates, root=tmp_path, text=FakeText(texts), vision=Wordy()
        )
    )[0]

    assert len(reading.ocr_text) <= 2_000
    assert len(reading.objects) == 20 and all(len(item) <= 60 for item in reading.objects)
    assert len(reading.summary) <= 500


def _completion(content: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "id": "c1",
            "object": "chat.completion",
            "created": 0,
            "model": "m",
            "choices": [
                {
                    "index": 0,
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": content},
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        },
    )


@pytest.mark.asyncio
@respx.mock
async def test_agno_slide_reader_asks_once_per_batch_and_raises_when_down() -> None:
    from thoth_control_plane.assembly.adapters.slides import AgnoSlideReader
    from thoth_control_plane.attribution.adapters.vision import OPENROUTER_BASE_URL

    answer = {"slides": [{"slide": 1, "objects": ["phone"], "summary": "a TikTok profile"}]}
    route = respx.post(f"{OPENROUTER_BASE_URL}/chat/completions").mock(
        return_value=_completion(json.dumps(answer))
    )
    reader = AgnoSlideReader("synthetic-key", "qwen/qwen3-vl-30b-a3b-instruct")
    frames = [Frame(0.0, _image((9, 9, 9)))]

    assert await reader.describe(frames) == [
        SlideDescription(slide=1, objects=["phone"], summary="a TikTok profile")
    ]
    assert "data:image/jpeg;base64" in route.calls.last.request.content.decode()
    route.mock(return_value=httpx.Response(500, json={"error": "down"}))
    with pytest.raises(AttributionError):
        await reader.describe(frames)
