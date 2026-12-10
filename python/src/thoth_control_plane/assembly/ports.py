"""What content assembly needs from the outside world; adapters implement it."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from pydantic import BaseModel, Field

from thoth_control_plane.assembly.figures import FigureAnswer
from thoth_control_plane.assembly.subtitles import OcrBox
from thoth_control_plane.attribution.matching import TextBox
from thoth_control_plane.attribution.ports import Frame, TextReader

__all__ = [
    "AssemblyError",
    "BandReader",
    "CaptionJudge",
    "DurationProbe",
    "FigureModel",
    "FrameDecoder",
    "FrameSampler",
    "RegionTracker",
    "SlideDescription",
    "SlideVisionReader",
    "TextReader",
    "TopicJudge",
]


class AssemblyError(Exception):
    """A required part of the Content Set failed; `code` is one of `ASSEMBLY_REASONS`."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class FrameSampler(Protocol):
    async def frame_at(self, video: Path, second: float, *, width: int) -> Frame: ...


class FrameDecoder(Protocol):
    """Many frames from one pass over a video; a second it cannot reach is left out."""

    async def decode(
        self,
        video: Path,
        seconds: Sequence[float],
        *,
        width: int,
        top: float = 0.0,
        bottom: float = 1.0,
    ) -> dict[float, Frame]: ...


class BandReader(Protocol):
    """Text in a horizontal band cut from a frame, in the coordinates of the whole frame."""

    async def read_band(self, frame: Frame, top: float, bottom: float) -> list[TextBox]: ...


class DurationProbe(Protocol):
    async def duration(self, video: Path) -> float: ...


class FigureModel(Protocol):
    async def read(self, prompt: str) -> FigureAnswer | None: ...


class CommentJudge(Protocol):
    async def keep_probabilities(
        self, post: str, headline: str, comments: Sequence[str]
    ) -> list[float] | None: ...


class RegionTracker(Protocol):
    async def first_absent(
        self, video: Path, region: OcrBox, start: float, end: float
    ) -> float | None: ...


class CaptionJudge(Protocol):
    async def speech_captions(self, frames: Sequence[Frame]) -> bool | None: ...


class SlideDescription(BaseModel):
    """One photo slide as the vision model sees it; `slide` is its 1-based place in the batch.
    Bounds are applied by the caller, so a long answer is clipped, never rejected."""

    slide: int = Field(default=0, description="The image's 1-based position in this request")
    objects: list[str] = Field(
        default_factory=list, description="Concrete things visible on the image, a few words each"
    )
    summary: str = Field(default="", description="One factual sentence: what the image shows")
    cover: bool = Field(
        default=False,
        description="True when the image is a title card: a headline written large, introducing "
        "the post",
    )
    closing: bool = Field(
        default=False,
        description="True only for an outro card with no story content: an outlet promotion, a "
        "follow, subscribe, support or read-more call, or a logo-only card",
    )


class SlideVisionReader(Protocol):
    async def describe(self, frames: Sequence[Frame]) -> Sequence[SlideDescription]: ...


class TopicJudge(Protocol):
    """Whether a photo repost and a footage clip cover the same topic (operator, 2026-12-02)."""

    async def same_topic(self, state: dict[str, object]) -> float: ...
