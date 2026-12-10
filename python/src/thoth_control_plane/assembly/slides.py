"""Carousel photo slides read for text and objects (spec 2026-12-01).

Local RapidOCR reads each slide's text; the vision model, a batch of slides per request, names
the objects, sums each slide up and marks a title card or an end card. Without vision, or when
it fails or answers for slides it was not sent, a slide keeps its OCR text with no objects or
summary, and only the OCR headline rule can mark it a cover.
"""

from __future__ import annotations

import asyncio
import io
import logging
from collections.abc import Sequence
from pathlib import Path
from typing import Literal

from thoth_control_plane.assembly.models import MediaRef, SlideReading
from thoth_control_plane.assembly.ports import SlideDescription, SlideVisionReader, TextReader
from thoth_control_plane.attribution.matching import TextBox
from thoth_control_plane.attribution.ports import Frame

logger = logging.getLogger(__name__)

BATCH_SIZE = 6
MAX_OCR_CHARS = 2_000
MAX_OBJECTS = 20
MAX_OBJECT_CHARS = 60
MAX_SUMMARY_CHARS = 500
JPEG_MAGIC = b"\xff\xd8"
# A headline cover (operator, 2026-12-10): headline lines run about 0.09 of the slide's height
# across most of its width; a screenshot's text stays under 0.045 (measured on
# instagram.com/p/DgwF3VDnY6E). A sign in the photo is tall but narrow.
COVER_LINE_HEIGHT = 0.06
COVER_LINE_WIDTH = 0.5
COVER_MIN_LINES = 2
Candidate = tuple[int, Literal["input", "original"], MediaRef]


def _jpeg(content: bytes) -> bytes:
    """The vision request sends JPEG: a PNG or WebP slide is converted; a JPEG stays as is."""
    if content.startswith(JPEG_MAGIC):
        return content
    from PIL import Image

    try:
        with Image.open(io.BytesIO(content)) as image:
            buffer = io.BytesIO()
            image.convert("RGB").save(buffer, format="JPEG", quality=90)
            return buffer.getvalue()
    except Exception:
        logger.warning("carousel slide is not a readable image; sent as stored")
        return content


def _load(root: Path, ref: MediaRef) -> bytes | None:
    base = root.resolve()
    path = (root / ref.location).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        return None
    return _jpeg(path.read_bytes())


def is_cover(boxes: Sequence[TextBox]) -> bool:
    """Two or more large, wide lines of text: a headline written over the slide."""
    large = [
        box
        for box in boxes
        if box.text.strip()
        and box.bottom - box.top >= COVER_LINE_HEIGHT
        and box.right - box.left >= COVER_LINE_WIDTH
    ]
    return len(large) >= COVER_MIN_LINES


async def _ocr(text: TextReader, jpeg: bytes) -> tuple[str, bool]:
    """The slide's text lines and whether they make a headline cover."""
    try:
        boxes = await text.read(Frame(0.0, jpeg))
    except Exception:
        logger.warning("carousel slide OCR unavailable; the slide keeps no text")
        return "", False
    lines = dict.fromkeys(box.text.strip() for box in boxes if box.text.strip())
    return "\n".join(lines)[:MAX_OCR_CHARS], is_cover(boxes)


async def _describe(
    vision: SlideVisionReader, batch: Sequence[bytes]
) -> dict[int, SlideDescription]:
    try:
        answers = await vision.describe([Frame(0.0, jpeg) for jpeg in batch])
    except Exception:
        logger.warning("carousel slide vision unavailable; slides keep their OCR text")
        return {}
    return {answer.slide: answer for answer in answers if 1 <= answer.slide <= len(batch)}


async def analyze_carousel_slides(
    candidates: Sequence[Candidate],
    *,
    root: Path,
    text: TextReader,
    vision: SlideVisionReader | None = None,
) -> list[SlideReading]:
    """Each readable slide below `root`, read for text and, when vision answers, objects."""
    loaded: list[tuple[Candidate, bytes]] = []
    for candidate in candidates:
        jpeg = await asyncio.to_thread(_load, root, candidate[2])
        if jpeg is None:
            logger.warning("carousel slide missing; skipped")
            continue
        loaded.append((candidate, jpeg))
    texts = [await _ocr(text, jpeg) for _, jpeg in loaded]
    described: list[SlideDescription | None] = [None] * len(loaded)
    if vision is not None:
        for start in range(0, len(loaded), BATCH_SIZE):
            batch = [jpeg for _, jpeg in loaded[start : start + BATCH_SIZE]]
            for position, answer in (await _describe(vision, batch)).items():
                described[start + position - 1] = answer
    readings: list[SlideReading] = []
    for ((index, source, ref), _), (ocr_text, cover), answer in zip(
        loaded, texts, described, strict=True
    ):
        objects = [item.strip()[:MAX_OBJECT_CHARS] for item in (answer.objects if answer else [])]
        readings.append(
            SlideReading(
                index=index,
                media=ref,
                source=source,
                ocr_text=ocr_text,
                objects=[item for item in objects if item][:MAX_OBJECTS],
                summary=(answer.summary.strip() if answer else "")[:MAX_SUMMARY_CHARS],
                # Vision reads what a slide is for; without it, only large headline lines count.
                cover=answer.cover if answer else cover,
                closing=answer.closing if answer else False,
            )
        )
    return readings
