"""Style templates: a style is data, not code (spec 2026-11-10).

A template holds a look per Story beat, the cut rhythm, the caption style and how the narration
speaks. Style A (IsseiNugroho, story explainer) and Style B (WinNews, kinetic-text news) are the
two built-in templates; their values follow the editor readings of the reference videos.
"""

from __future__ import annotations

import hashlib
from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, model_validator

from thoth_control_plane.domain.edit_document_v2 import Background, Dim, FitMode
from thoth_control_plane.domain.models import OpaqueId, StrictModel
from thoth_control_plane.domain.move_presets import MovePreset
from thoth_control_plane.domain.narration import BEAT_ORDER, BeatId

HeadingPlace = Literal["title_top", "title", "title_lower", "card"]
#: Where a template came from (spec 2026-11-29, 2.1): code, an edit, a prompt or the gallery.
StyleOrigin = Literal["built_in", "custom", "prompt", "gallery"]
#: A workspace's own template id; the built-in ones keep their short names.
CUSTOM_TEMPLATE_ID_PATTERN = r"^tpl_[0-9a-f]{24}$"


class BeatLook(StrictModel):
    use: bool = True
    move: MovePreset = "none"
    #: The move for a picture taller than the canvas, a long post or card (spec 5); none: `move`.
    tall_move: MovePreset | None = None
    background: Background = "none"
    #: How a full-frame shot fills the frame; None keeps its material's own fit. Style B fills it,
    #: so a landscape source is not a band under the captions (operator, 2026-11-13).
    fit: FitMode | None = None
    dim: Dim = 0.0
    highlight: bool = False
    arrow: bool = False
    heading_place: HeadingPlace | None = None


class CutRules(StrictModel):
    max_shot_seconds: Annotated[float, Field(ge=1.0, le=20.0)]
    min_shot_seconds: Annotated[float, Field(ge=0.2, le=10.0)] = 1.0
    cut_on_sentences: bool = True
    cycle_materials: bool = True
    card_between_facts: bool = False
    #: Planner stage 1 (spec 2026-11-13): cut on phrase starts, each phrase's picture chosen by
    #: what it says; card lines sit over a phrase instead of taking a slot of their own. On by
    #: default for every style (spec 2026-11-17); a style may still turn it off.
    planned: bool = True
    #: A planned footage pick lasts half its phrase, but never more than this (operator,
    #: 2026-11-17, item 86): a slow style keeps short real cuts; None keeps the half rule.
    pick_cap_seconds: Annotated[float, Field(ge=0.2, le=10.0)] | None = None

    def band(self) -> tuple[float, float]:
        """The phrase lengths this style cuts on, in seconds (spec 2026-11-17, goal 2)."""
        return self.min_shot_seconds, self.max_shot_seconds


class CaptionRules(StrictModel):
    style: Literal["boxed", "kinetic", "word_highlight"]
    words_per_caption: Annotated[int, Field(ge=1, le=8)]


class DeliveryRules(StrictModel):
    """How a style's narration is stressed: Eleven v4 audio tags and stability (spec 2026-11-24)."""

    #: Lower is more expressive; ElevenLabs' own default is 0.5.
    stability: Annotated[float, Field(ge=0.0, le=1.0)] = 0.48
    #: The audio tags the script may use, written as `[tag]` before the words they stress. A
    #: stored template is JSON, where the tuple comes back as a list.
    tags: Annotated[tuple[str, ...], Field(strict=False)] = (
        "curious",
        "emphatically",
        "intrigued",
        "seriously",
    )
    max_tags_per_beat: Annotated[int, Field(ge=1, le=6)] = 3
    guide: Annotated[str, Field(min_length=1, max_length=600)] = (
        "Use tags sparingly before contrast words, key names, numbers, or surprising turns."
    )


#: An unstyled draft's delivery: moderate stress.
DEFAULT_DELIVERY = DeliveryRules()


class NarrationRules(StrictModel):
    starter: Annotated[str, Field(min_length=1, max_length=12_000)]
    target_seconds: Annotated[int, Field(ge=10, le=180)] | None = None
    card_lines: bool = False
    card_line_max_words: Annotated[int, Field(ge=1, le=12)] = 6
    card_seconds: Annotated[float, Field(gt=0.0, le=10.0)] = 2.0
    max_sfx_cues: Annotated[int, Field(ge=0, le=10)] | None = None
    #: Its own copy of the default, so no two templates share one instance.
    delivery: DeliveryRules = Field(default_factory=DeliveryRules)


SlotName = Literal["caption", "heading", "emphasis", "transition", "background"]
SlotStatus = Literal["draft", "probed", "approved", "failed"]
MAX_SLOT_BYTES = 20_000
MAX_PACKAGE_BYTES = 80_000


def module_sha256(source: str) -> str:
    return hashlib.sha256(source.encode("utf-8")).hexdigest()


class ProbeEvidence(StrictModel):
    clip_location: str
    still_locations: Annotated[tuple[str, ...], Field(strict=False)]
    rendered_at: Annotated[datetime, Field(strict=False)]
    notes: str = ""


class SlotModule(StrictModel):
    """A hand-written Remotion module for one slot; real renders use it only once approved."""

    source: str
    sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    #: Set by the service only; a request body carries the source alone.
    status: SlotStatus = "draft"
    probe: ProbeEvidence | None = None
    gate_errors: Annotated[tuple[str, ...], Field(strict=False)] = ()

    @model_validator(mode="after")
    def _source_matches(self) -> SlotModule:
        if len(self.source.encode("utf-8")) > MAX_SLOT_BYTES:
            raise ValueError("slot_too_large")
        if module_sha256(self.source) != self.sha256:
            raise ValueError("slot_hash_mismatch")
        return self


class StyleTemplate(StrictModel):
    template_id: OpaqueId
    name: Annotated[str, Field(min_length=1, max_length=120)]
    revision: Annotated[int, Field(gt=0)]
    origin: StyleOrigin = "built_in"
    beats: dict[BeatId, BeatLook]
    cuts: CutRules
    captions: CaptionRules
    narration: NarrationRules
    description: Annotated[str, Field(max_length=400)] = ""
    #: The gallery snapshot an installed template was copied from, and who made it.
    source_gallery_id: str | None = None
    source_gallery_version: int | None = None
    creator_credit: str | None = None
    #: Written only when set, so a template without code stays readable by older images.
    slots: dict[SlotName, SlotModule] = Field(default_factory=dict, exclude_if=lambda v: not v)
    rules: Annotated[str, Field(max_length=12_000)] = Field(
        default="", exclude_if=lambda v: v == ""
    )
    authored_by: Literal["harness", "operator_path", "user"] = Field(
        default="user", exclude_if=lambda v: v == "user"
    )

    @model_validator(mode="after")
    def _every_beat(self) -> StyleTemplate:
        if set(self.beats) != set(BEAT_ORDER):
            raise ValueError("a style template sets a look for every Story beat")
        return self

    @model_validator(mode="after")
    def _slots_fit(self) -> StyleTemplate:
        if self.slots and self.origin == "built_in":
            raise ValueError("built_in_style")
        if sum(len(m.source.encode("utf-8")) for m in self.slots.values()) > MAX_PACKAGE_BYTES:
            raise ValueError("style_package_too_large")
        return self


def approved_modules(template: StyleTemplate) -> dict[SlotName, SlotModule]:
    return {name: m for name, m in template.slots.items() if m.status == "approved"}


_STARTER_A = (
    "Kamu menulis narasi voiceover gaya story explainer untuk video vertikal dari sebuah post "
    "media sosial.\n"
    "Alurnya Hook -> Tension -> Solution -> Call-To-Value: Hook menyatakan klaim dan "
    "kejutannya dalam 3 detik pertama; lalu klaim itu, lalu bukti yang mengujinya, lalu twist; "
    "tutup dengan opini singkat tentang kenapa penonton perlu peduli.\n"
    "Bahasa sehari-hari yang santai, kalimat pendek, satu gagasan per kalimat, mudah diucapkan.\n"
    "Pakai hanya fakta yang diberikan: judul, deskripsi, figur, komentar dan transkrip. Jangan "
    "pernah mengarang nama, angka atau kutipan. Sebut figur dengan namanya.\n"
    "Pilih efek suara hanya dari daftar yang diberikan, dan hanya bila benar-benar pas."
)

_STARTER_B = (
    "Kamu menulis narasi komentar berita gaya kinetic-text untuk video vertikal.\n"
    "Buka dengan sebuah metafora yang membingkai beritanya (misalnya level dalam game), dan "
    "kembalikan metafora itu di penutup.\n"
    "Setiap fakta langsung diikuti reaksi atau pertanyaan narator sendiri, seperti orang yang "
    "heran: kalimat pendek, nada bertanya, bahasa sehari-hari.\n"
    "Untuk setiap beat tulis juga satu kalimat kartu: reaksi atau pertanyaan narator, paling "
    "banyak enam kata.\n"
    "Pakai hanya fakta yang diberikan: judul, deskripsi, figur, komentar dan transkrip. Jangan "
    "pernah mengarang nama, angka atau kutipan. Sebut figur dengan namanya.\n"
    "Pilih efek suara hanya dari daftar yang diberikan, dan hanya bila benar-benar pas."
)


def _a() -> StyleTemplate:
    moving = BeatLook(move="push_in", background="blur_fill")
    return StyleTemplate(
        template_id="style_a",
        name="Style A",
        # Revision 3 (operator, 2026-11-17, item 88): Style B's b-roll rhythm, Style A's look.
        revision=3,
        origin="built_in",
        beats={
            "hook": moving.model_copy(update={"heading_place": "title_top"}),
            "main": moving.model_copy(update={"tall_move": "pan_across"}),
            "evidence": moving.model_copy(update={"highlight": True, "arrow": True}),
            "reactions": moving.model_copy(update={"tall_move": "scroll_down"}),
            "footage": moving,
            "outro": moving,
        },
        cuts=CutRules(max_shot_seconds=2.4, min_shot_seconds=0.9, planned=True),
        captions=CaptionRules(style="boxed", words_per_caption=4),
        narration=NarrationRules(
            starter=_STARTER_A,
            # Measured on the references (item 94): Style A stretches contrast words, names
            # and numbers, not sentence ends.
            delivery=DeliveryRules(
                stability=0.45,
                tags=("curious", "amused", "excited", "surprised", "emphatically", "whispers"),
                max_tags_per_beat=3,
                guide=(
                    "Expressive conversational commentary. Place tags before contrast or "
                    "interjection words (tapi, ternyata, malah, wah, eh), key names, numbers, "
                    "or plot twists; an ellipsis (...) may precede a surprising reveal."
                ),
            ),
        ),
    )


def _b() -> StyleTemplate:
    # Revision 2 (planner stage 1, 2026-11-13): a still camera, as the WinNews references hold.
    dimmed = BeatLook(move="none", dim=0.45, fit="cover")
    return StyleTemplate(
        template_id="style_b",
        name="Style B",
        revision=2,
        origin="built_in",
        beats={
            "hook": dimmed.model_copy(update={"heading_place": "title_top"}),
            "main": dimmed,
            "evidence": dimmed,
            "reactions": dimmed,
            "footage": dimmed,
            "outro": dimmed,
        },
        cuts=CutRules(
            max_shot_seconds=2.4, min_shot_seconds=0.9, card_between_facts=True, planned=True
        ),
        captions=CaptionRules(style="kinetic", words_per_caption=3),
        narration=NarrationRules(
            starter=_STARTER_B,
            card_lines=True,
            # The WinNews references read steadily, with light stress (item 94).
            delivery=DeliveryRules(
                stability=0.50,
                tags=("seriously", "intrigued", "emphatically", "thoughtful"),
                max_tags_per_beat=2,
                guide=(
                    "Calm, firm news delivery with light stress on numbers, dates, key names, "
                    "and punchlines. Never use laughing, whispering, or overly dramatic reactions."
                ),
            ),
        ),
    )


BUILT_IN_STYLES: dict[str, StyleTemplate] = {style.template_id: style for style in (_a(), _b())}
