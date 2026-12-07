"""The narration script: the request to the model, the answer it must be, and the evidence check.

Spec 2026-10-31, section 5. The prompt is the project's saved `narration_script` prompt (else the
starter) with the answer contract always appended. The answer is refused when the draft cannot
use it; tokens the evidence does not contain are listed for the approval screen, never refused,
because the operator reads the script before any voice is made.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Sequence
from typing import Any

from pydantic import Field, ValidationError

from thoth_control_plane.acquisition.substance import without_emotes
from thoth_control_plane.domain.models import StrictModel
from thoth_control_plane.domain.narration import (
    BEAT_ORDER,
    BeatId,
    NarrationPreset,
    NarrationScript,
    SfxCue,
    SfxEntry,
    TranscriptSegment,
)
from thoth_control_plane.domain.skills import with_skills
from thoth_control_plane.domain.style_templates import DEFAULT_DELIVERY, DeliveryRules
from thoth_control_plane.voice.audio_tags import (
    sanitize_script_tags,
    strip_audio_tags,
    supports_audio_tags,
)

logger = logging.getLogger(__name__)

STAGE = "narration_script"
FOOTAGE_ROLES = frozenset({"footage", "creator_footage"})
SLIDE_TEXT_LIMIT = 600
PLATFORM_NAMES = {"youtube": "YouTube", "tiktok": "TikTok", "x": "X", "instagram": "Instagram"}
FOOTAGE_TALK_LIMIT = 1500  # the section's discussion window (spec 2026-11-15, 9.3)
#: Always asked for, whatever a project's saved prompt says, so the answer stays parseable.
ANSWER_CONTRACT = (
    'Answer with one JSON object: {"beats": [{"beat": a beat id from the list, "text": the '
    'narration for that beat}], "sfx_cues": [{"sfx_id": an id from the sound effect list, "beat": '
    'a beat id, "moment": why it plays, "word_index": the 0-based word of that beat\'s text it '
    "lands on}]}. Write every listed beat once, in order."
)
#: Added when the draft's style shows narrator cards (spec 2026-11-10).
CARD_CONTRACT = 'Each beat object also has "card_line": the short line for that beat\'s card.'
#: The top of the video holds two lines of about 58 characters (composition headingFitChars).
HEADLINE_MAX = 55
HEADLINE_CONTRACT = 'The object also has "headline": the headline for the top of the video.'
#: Always sent as well: a script that mixes up who said what reads as made up.
SOURCE_RULES = (
    "Comments were written by viewers: never present them as said by the people in the video. "
    "The transcript is what the people in the video say: never present it as written by viewers. "
    "It is machine-heard and may be misheard: use only what clearly makes sense and never quote "
    "an unclear part. The title and description are raw captions: use what they mean, never read "
    "them out word for word. Never write an account handle in the narration. "
    "What people say in other videos is what they said there (a podcast, an interview): say "
    "who said it and where, never present it as said in the main video or as fact."
)
#: What is on screen during each beat, so the voice talks about what the viewer sees.
BEAT_GUIDE: dict[BeatId, str] = {
    "hook": "the opening seconds: the surprise or problem that makes someone stay.",
    "main": "the original video plays: what happens in it and what its people say.",
    "evidence": "the post and its author's profile are on screen: what the post is about.",
    "reactions": "viewer comment cards appear in the order of the comment list: what viewers "
    "wrote, in that order, from the comments only.",
    "footage": "related videos of the same subject play: why this matters to the viewer, with no "
    "new fact.",
    "outro": "the closing seconds: why this matters to the viewer, with no new fact.",
}
#: How far past the target length an answer may run before it is refused.
LENGTH_SLACK = 1.25
DESCRIPTION_LIMIT = 500
COMMENT_LIMIT = 200
COMMENTS_SHOWN = 10
TRANSCRIPT_LIMIT = 3000
ANSWER_SHOWN = 300  # how much of a refused answer the log keeps
MOMENT_LIMIT = 60  # SfxCue.moment
_URL = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_SENTENCE_END = re.compile(r"[.!?…]\s*$")
_HANDLE_AT = re.compile(r"(?<!\w)@(?=\w)")
#: Punctuation that wraps a token; the curly quotes are written as escapes.
_QUOTES = "\"'()[],;:\u201c\u201d\u2018\u2019"


class ScriptInvalid(ValueError):
    """The model's answer is not a script this draft can use."""


class FootageTalk(StrictModel):
    """What people say in one footage video (spec 2026-11-15, 9.5), labelled by its source."""

    label: str
    text: str


class SlideFact(StrictModel):
    """What one of the post's photos says and shows (spec 2026-12-01): OCR, may be misread."""

    label: str
    ocr_text: str = ""
    objects: list[str] = Field(default_factory=list)
    summary: str = ""


class ScriptFacts(StrictModel):
    """Everything the script may state, taken from the run's Content Set and attribution."""

    title: str = ""
    description: str = ""
    owner_handle: str = ""
    platform: str = ""
    figures: list[str] = Field(default_factory=list)
    comments: list[str] = Field(default_factory=list)
    footage_talk: list[FootageTalk] = Field(default_factory=list)
    slides: list[SlideFact] = Field(default_factory=list)


def _clean(text: str, limit: int) -> str:
    return " ".join(_URL.sub("", text).split())[:limit]


def _delivery_rules(delivery: DeliveryRules) -> str:
    """How Eleven v4 is told where to stress (spec 2026-11-24, 5.3)."""
    tags = ", ".join(f"[{tag}]" for tag in delivery.tags)
    return (
        "Delivery: the voice reads English audio tags written in square brackets inside a beat's "
        f"text. Allowed tags: {tags}. Use at most {delivery.max_tags_per_beat} tags per beat, "
        f"each right before the word or clause it stresses. {delivery.guide} Never write any "
        "other bracketed tag, never a tag in Indonesian, and never a tag in the headline or on "
        "a card. In sfx_cues, word_index counts spoken words only: tags are not words."
    )


def build_script_request(
    *,
    prompt: str,
    beats: Sequence[BeatId],
    facts: ScriptFacts,
    transcript: Sequence[TranscriptSegment],
    preset: NarrationPreset,
    sfx: Sequence[SfxEntry],
    note: str | None = None,
    card_lines: bool = False,
    card_line_max_words: int = 6,
    delivery: DeliveryRules | None = None,
    skills_prompt: str = "",
) -> tuple[str, str]:
    """The system prompt (the stage's prompt plus the contract) and the user message.

    The workspace's skills follow the prompt and come before the fact rules and the contract,
    so no skill can loosen what the answer must hold (spec 2026-11-29, 4.3)."""
    words = round(preset.target_seconds * preset.words_per_second)
    lines = [
        f"Beats to write, in order: {', '.join(beats)}",
        *(f"- {beat}: {BEAT_GUIDE[beat]}" for beat in beats),
        f"Language: {preset.language}. Length: about {words} words in total "
        f"({preset.target_seconds} seconds).",
        f"Title: {_clean(facts.title, DESCRIPTION_LIMIT)}" if facts.title else "",
        f"Post description: {_clean(facts.description, DESCRIPTION_LIMIT)}"
        if facts.description
        else "",
        f"Figures: {', '.join(_clean(name, 120) for name in facts.figures)}"
        if facts.figures
        else "",
    ]
    comments = [_clean(comment, COMMENT_LIMIT) for comment in facts.comments[:COMMENTS_SHOWN]]
    if comments:
        lines.append("Comments written by viewers, not said in the video:")
        lines += [f"- {comment}" for comment in comments if comment]
    spoken = _clean(" ".join(segment.text for segment in transcript), TRANSCRIPT_LIMIT)
    if spoken:
        lines.append(f"Machine transcript of the people in the video, may be misheard: {spoken}")
    if facts.footage_talk:
        lines.append("What people say in other videos (auto-captions, may be misheard):")
        lines += [f"- from {talk.label}: {talk.text}" for talk in facts.footage_talk]
    if facts.slides:
        lines.append("The post's photos (text read by OCR, may be misread):")
        lines += [_slide_line(slide) for slide in facts.slides]
    if sfx:
        lines.append(f"Sound effects (at most {preset.max_sfx_cues}):")
        for entry in sfx:
            description = _clean(str(entry.labels.get("description", "")), 160)
            moments = entry.labels.get("moments") or []
            moment_text = ", ".join(str(moment) for moment in moments)
            lines.append(f"- {entry.sfx_id}: {description} ({moment_text})")
    if not sfx:
        lines.append("No sound effects are available: sfx_cues must be [].")
    if note:
        lines.append(f"Operator note on the previous script: {_clean(note, 500)}")
    # The raw caption ran past the two lines the top of the video holds (operator, 2026-11-12).
    lines.append(
        f"Headline: write one news headline of at most {HEADLINE_MAX} characters for the top "
        "of the video, in the narration's language, from the facts only, with no account handle, "
        "in sentence case: a capital only for the first word and for names."
    )
    contract = f"{ANSWER_CONTRACT} {HEADLINE_CONTRACT}"
    if card_lines:
        # A style's narrator card (spec 2026-11-10): shown on a white card, never read aloud.
        lines.append(
            f"Card lines: give every beat a card_line of at most {card_line_max_words} words, "
            "the narrator's own reaction or question. It shows on a white card and is not "
            "read aloud."
        )
        contract = f"{contract} {CARD_CONTRACT}"
    system = f"{with_skills(prompt, skills_prompt)}\n\n{SOURCE_RULES}\n\n{contract}"
    # Every style and every saved prompt gets stressed delivery; a model that would read a tag
    # aloud is never asked for one.
    if supports_audio_tags(preset.voice_model):
        system = f"{system}\n\n{_delivery_rules(delivery or DEFAULT_DELIVERY)}"
    return system, "\n".join(line for line in lines if line)


def _slide_line(slide: SlideFact) -> str:
    parts = [
        f"text: {_clean(slide.ocr_text, SLIDE_TEXT_LIMIT)}" if slide.ocr_text else "",
        f"shows: {', '.join(slide.objects)}" if slide.objects else "",
        _clean(slide.summary, SLIDE_TEXT_LIMIT),
    ]
    return f"- {slide.label}: " + "; ".join(part for part in parts if part)


def _cue(raw: dict[str, Any]) -> SfxCue | None:
    """One sound effect, or None when the model wrote it badly. The contract asks why it plays,
    which can run past the stored moment, so a long reason is cut instead of costing the cue."""
    moment = str(raw.get("moment", "")).strip()[:MOMENT_LIMIT]
    try:
        return SfxCue.model_validate({**raw, "moment": moment})
    except ValidationError:
        return None


def _card_line(item: dict[str, Any], max_words: int | None) -> dict[str, str]:
    """A beat's card line when the style asked for one and it is short enough, else nothing."""
    if max_words is None:
        return {}
    line = _HANDLE_AT.sub("", strip_audio_tags(str(item.get("card_line") or "")))
    if not line or len(line.split()) > max_words or len(line) > 80:
        return {}
    return {"card_line": line}


def _headline(raw: object) -> dict[str, str]:
    """The headline when it fits the top of the video and names no account, else nothing: the
    draft then keeps its caption cut to fit (operator, 2026-11-12)."""
    line = strip_audio_tags(str(raw or ""))
    if not line or len(line) > HEADLINE_MAX or "@" in line:
        return {}
    return {"headline": line}


def parse_script(
    answer: object,
    *,
    beats: Sequence[BeatId],
    preset: NarrationPreset,
    sfx_ids: set[str],
    card_line_max_words: int | None = None,
    allowed_tags: frozenset[str] | None = None,
    max_tags_per_beat: int | None = None,
) -> NarrationScript:
    if not isinstance(answer, dict):
        raise ScriptInvalid("not an object")
    raw_beats = answer.get("beats")
    if not isinstance(raw_beats, list) or not raw_beats:
        raise ScriptInvalid(f"no beats in {str(answer)[:ANSWER_SHOWN]}")
    # The style's tags only, and none for a model that would read them aloud (spec 2026-11-24).
    tags = frozenset(DEFAULT_DELIVERY.tags) if allowed_tags is None else allowed_tags
    if not supports_audio_tags(preset.voice_model):
        tags = frozenset()
    limit = max_tags_per_beat or DEFAULT_DELIVERY.max_tags_per_beat

    def text_of(item: dict[str, Any]) -> str:
        return sanitize_script_tags(str(item.get("text", "")).strip(), tags, max_tags=limit)

    # A beat the model left empty, or wrote only tags for, keeps its visuals and gets no voice.
    raw_beats = [
        item
        for item in raw_beats
        if not (isinstance(item, dict) and not strip_audio_tags(text_of(item)))
    ]
    if not raw_beats:
        raise ScriptInvalid("no beats")
    allowed = set(beats)
    for item in raw_beats:
        if not isinstance(item, dict) or item.get("beat") not in allowed:
            raise ScriptInvalid(f"unknown beat in {str(item)[:ANSWER_SHOWN]}")
    ordered = sorted(raw_beats, key=lambda item: BEAT_ORDER.index(item["beat"]))
    # A sound effect is optional: one the draft cannot use is dropped, never fatal.
    written_beats = {item["beat"] for item in ordered}
    cues = [
        usable
        for cue in (answer.get("sfx_cues") or [])
        if isinstance(cue, dict)
        and cue.get("sfx_id") in sfx_ids
        and cue.get("beat") in written_beats
        and (usable := _cue(cue)) is not None
    ][: preset.max_sfx_cues]
    try:
        script = NarrationScript.model_validate(
            {
                "beats": [
                    # The voice reads "@" aloud, whatever the prompt asked.
                    {
                        "beat": item["beat"],
                        "text": _HANDLE_AT.sub("", text_of(item)),
                        **_card_line(item, card_line_max_words),
                    }
                    for item in ordered
                ],
                "sfx_cues": cues,
                **_headline(answer.get("headline")),
            }
        )
    except ValidationError as error:
        raise ScriptInvalid(f"not a script: {str(error)[:ANSWER_SHOWN]}") from error
    words = sum(len(strip_audio_tags(beat.text).split()) for beat in script.beats)
    if words > preset.target_seconds * preset.words_per_second * LENGTH_SLACK:
        raise ScriptInvalid(f"too long: {words} words")
    return script


def _fold(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower().lstrip("@"))


def _evidence(
    facts: ScriptFacts, transcript: Sequence[TranscriptSegment]
) -> tuple[set[str], set[str]]:
    """The words and numbers the run's facts and transcript hold."""
    evidence_text = " ".join(
        [
            facts.title,
            facts.description,
            facts.owner_handle,
            facts.platform,
            *facts.figures,
            *facts.comments,
            *(talk.text for talk in facts.footage_talk),
            *(
                f"{slide.ocr_text} {' '.join(slide.objects)} {slide.summary}"
                for slide in facts.slides
            ),
            *(segment.text for segment in transcript),
        ]
    )
    # "Sumber:TikTok/dubbers17" holds a platform and a handle: its parts count as words too.
    tokens = [*evidence_text.split(), *re.split(r"[\s/:]+", evidence_text)]
    words = {_fold(token) for token in tokens} - {""}
    numbers = {re.sub(r"\D", "", token) for token in re.findall(r"\d[\d.,]*", evidence_text)}
    return words, numbers


def _missing(text: str, words: set[str], numbers: set[str]) -> list[str]:
    """Every number, @handle and mid-sentence capitalised word of `text` the evidence lacks."""
    missing: list[str] = []
    sentence_start = True
    # A tag is not spoken: it neither counts as a word nor ends a sentence.
    for token in strip_audio_tags(text).split():
        stripped = token.strip(_QUOTES)
        if re.fullmatch(r"\d[\d.,]*", stripped.rstrip(".!?")):
            if re.sub(r"\D", "", stripped) not in numbers:
                missing.append(stripped.rstrip(".!?"))
        elif stripped.startswith("@"):
            if _fold(stripped.rstrip(".!?")) not in words:
                missing.append(stripped.rstrip(".!?,"))
        elif stripped[:1].isupper() and not sentence_start:
            name = stripped.rstrip(".!?")
            if _fold(name) not in words:
                missing.append(name)
        sentence_start = bool(_SENTENCE_END.search(token))
    return missing


def unsupported_tokens(
    script: NarrationScript, facts: ScriptFacts, transcript: Sequence[TranscriptSegment]
) -> dict[BeatId, list[str]]:
    """Per beat: every number, @handle and mid-sentence capitalised word the evidence lacks."""
    words, numbers = _evidence(facts, transcript)
    found: dict[BeatId, list[str]] = {}
    for beat in script.beats:
        if missing := _missing(beat.text, words, numbers):
            found[beat.beat] = missing
    return found


def supported_headline(
    script: NarrationScript, facts: ScriptFacts, transcript: Sequence[TranscriptSegment]
) -> NarrationScript:
    """`script` without its headline when the headline names what the facts lack: unlike a
    beat, nobody reviews it before it shows (2026-11-12)."""
    if script.headline is None:
        return script
    missing = _missing(script.headline, *_evidence(facts, transcript))
    if not missing:
        return script
    # Shown, never silent: the draft falls back to its caption cut to fit (side review, 2026-11-12).
    logger.warning("headline dropped, the facts lack: %s", ", ".join(missing))
    return script.model_copy(update={"headline": None})


def facts_from_materials(
    materials: Any, context: tuple[str, str] | None, comments: Sequence[str] = ()
) -> ScriptFacts:
    """The script's facts from Story mode's materials and the run's title, description and
    comments. A card's label only names its author, so it is not a comment."""
    main = next((item for item in materials.items if item.role == "main"), None)
    title, description = context or ("", "")
    return ScriptFacts(
        title=title,
        description=description,
        owner_handle=(main.owner_handle or "") if main else "",
        platform=(main.platform or "") if main else "",
        figures=[figure.name for figure in materials.figures],
        # Older runs stored comments raw, so emote tokens can still arrive here.
        comments=[text for comment in comments if (text := without_emotes(comment))],
        footage_talk=_footage_talk(materials),
        slides=_slides(materials),
    )


def _slides(materials: Any) -> list[SlideFact]:
    """The post's photos that say or show something, in Materials order (spec 2026-12-01)."""
    slides: list[SlideFact] = []
    for item in materials.items:
        if item.role not in ("main", "slide") or item.media_kind != "image":
            continue
        text, objects = getattr(item, "ocr_text", None) or "", getattr(item, "objects", None) or []
        summary = getattr(item, "description", None) or ""
        if text or objects or summary:
            slides.append(
                SlideFact(
                    label=f"Photo {len(slides) + 1}",
                    ocr_text=text,
                    objects=list(objects),
                    summary=summary,
                )
            )
    return slides


def _footage_talk(materials: Any) -> list[FootageTalk]:
    """What each footage video says, labelled by platform and number only: the voice never sees
    an account, so it cannot read one out (final review, 9)."""
    talk: list[FootageTalk] = []
    for item in materials.items:
        if item.role not in FOOTAGE_ROLES or not getattr(item, "said", None):
            continue
        platform = PLATFORM_NAMES.get(item.platform or "", "Social media")
        talk.append(
            FootageTalk(
                label=f"{platform} video {len(talk) + 1}",
                text=_clean(" ".join(line.text for line in item.said), FOOTAGE_TALK_LIMIT),
            )
        )
    return talk
