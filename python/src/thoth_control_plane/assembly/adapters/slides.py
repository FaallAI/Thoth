"""Carousel photo slides described by the source vision model, a batch per request."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic import BaseModel, Field

from thoth_control_plane.assembly.ports import SlideDescription
from thoth_control_plane.assembly.slides import BATCH_SIZE
from thoth_control_plane.attribution.adapters.vision import AgnoVisionReader
from thoth_control_plane.attribution.ports import Frame

SLIDE_PROMPT = (
    "These images are photo slides of one social media post, in order. For each image, give "
    "its 1-based position, list the concrete things visible on it (people, objects, screenshots, "
    "logos, charts), a few words each, and one factual sentence saying what it shows. Set "
    "cover when the image is a title card: a headline written large over or beside a picture, "
    "introducing the post. Set closing only when the image is an outro card with no story "
    "content of its own: a promotion of the outlet or its channels, a call to follow, "
    "subscribe, support or read more, or a logo-only card. A photo, a screenshot of a post, "
    "reply or comment, a quote, or a slide that continues the story's text is never closing, "
    "even when it is the last image. Do not guess names that are not printed on the image. "
    "Answer in JSON."
)


class SlideBatchAnswer(BaseModel):
    slides: list[SlideDescription] = Field(default_factory=list)


class AgnoSlideReader(AgnoVisionReader):
    """`SlideVisionReader` over the vision adapter; a failure raises `vision_unavailable`."""

    async def describe(self, frames: Sequence[Frame]) -> Sequence[SlideDescription]:
        answer = await self._run(SlideBatchAnswer, SLIDE_PROMPT, frames[:BATCH_SIZE])
        return answer.slides
