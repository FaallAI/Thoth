"""The narration script: its prompt, the answer it must be, and the evidence check (Task 6)."""

from __future__ import annotations

import pytest

from thoth_control_plane.application.narration_script import (
    HEADLINE_MAX,
    ScriptFacts,
    ScriptInvalid,
    build_script_request,
    parse_script,
    supported_headline,
    unsupported_tokens,
)
from thoth_control_plane.domain.narration import (
    NarrationPreset,
    NarrationScript,
    ScriptBeat,
    SfxEntry,
    TranscriptSegment,
)

FACTS = ScriptFacts(
    title="Kucing oren viral di pasar",
    description="Video kucing oren mencuri ikan https://example.com/x di Pasar Minggu",
    owner_handle="pecintakucing.id",
    platform="TikTok",
    figures=["Budi Santoso"],
    comments=["lucu banget 😂", "itu kucing saya!"],
)
TRANSCRIPT = [
    TranscriptSegment(text="Lihat itu, 3 ekor ikan diambil", start_seconds=0.0, end_seconds=2.0)
]
SFX = [
    SfxEntry(
        sfx_id="whoosh",
        file_name="whoosh.mp3",
        location="sfx/a.mp3",
        checksum="sha256:a",
        duration_seconds=1.0,
        labels={"description": "Swipe whoosh", "moments": ["comment_appear"]},
    )
]
BEATS = ["hook", "main", "reactions"]


def answer(**overrides: object) -> dict[str, object]:
    value: dict[str, object] = {
        "beats": [
            {"beat": "hook", "text": "Kucing ini bikin satu pasar heboh."},
            {"beat": "main", "text": "Tiga ekor ikan diambil dalam sekejap."},
            {"beat": "reactions", "text": "Warganet malah tertawa."},
        ],
        "sfx_cues": [
            {"sfx_id": "whoosh", "beat": "reactions", "moment": "comment_appear", "word_index": 0}
        ],
    }
    value.update(overrides)
    return value


def test_the_prompt_carries_the_facts_transcript_and_sfx_but_no_url() -> None:
    system, user = build_script_request(
        prompt="Tulis naskah.",
        beats=BEATS,  # type: ignore[arg-type]
        facts=FACTS,
        transcript=TRANSCRIPT,
        preset=NarrationPreset(),
        sfx=SFX,
        note="Hook kurang tajam",
    )
    assert system.startswith("Tulis naskah.") and '"beats"' in system
    for expected in (
        "Kucing oren viral",
        "Budi Santoso",
        "3 ekor ikan",
        "whoosh",
        "Hook kurang tajam",
        "135",
    ):
        assert expected in user
    assert "http" not in user
    assert "hook, main, reactions" in user


def _user_message(beats: list[str]) -> str:
    _system, user = build_script_request(
        prompt="Tulis naskah.",
        beats=beats,  # type: ignore[arg-type]
        facts=FACTS,
        transcript=TRANSCRIPT,
        preset=NarrationPreset(),
        sfx=[],
    )
    return user


def test_each_requested_beat_says_what_is_on_screen() -> None:
    user = _user_message(["main", "reactions"])
    assert "- main: " in user and "- reactions: " in user
    # A beat this draft lacks is not described, so the model is not led to write about it.
    assert "- footage: " not in user and "- hook: " not in user


def test_comments_and_the_transcript_are_told_apart_by_who_said_them() -> None:
    user = _user_message(["main"])
    assert "Comments written by viewers, not said in the video:" in user
    assert "Machine transcript of the people in the video, may be misheard:" in user


def test_the_source_rules_hold_whatever_prompt_the_project_saved() -> None:
    system, _user = build_script_request(
        prompt="Prompt tersimpan.",
        beats=BEATS,  # type: ignore[arg-type]
        facts=FACTS,
        transcript=TRANSCRIPT,
        preset=NarrationPreset(),
        sfx=[],
    )
    assert system.startswith("Prompt tersimpan.")
    for rule in ("viewers", "handle", "misheard", "word for word"):
        assert rule in system


def test_the_model_is_not_given_the_account_so_the_voice_cannot_read_it() -> None:
    assert "pecintakucing" not in _user_message(["main"])


def test_the_attribution_verdict_is_not_offered_to_the_model() -> None:
    assert not hasattr(FACTS, "verdict")
    assert "Attribution" not in _user_message(["main"])


def test_a_handle_loses_its_at_sign_before_the_voice_reads_it() -> None:
    beats = [{"beat": "main", "text": "Kritik dari @syarieffaid (@warga.jogja) ini keras."}]
    script = parse_script(
        answer(beats=beats, sfx_cues=[]), beats=BEATS, preset=NarrationPreset(), sfx_ids=set()
    )  # type: ignore[arg-type]
    assert script.beats[0].text == "Kritik dari syarieffaid (warga.jogja) ini keras."


def test_a_valid_answer_becomes_a_script_in_story_order() -> None:
    shuffled = answer(beats=list(reversed(answer()["beats"])))  # type: ignore[arg-type]
    script = parse_script(shuffled, beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"})  # type: ignore[arg-type]
    assert [beat.beat for beat in script.beats] == BEATS
    assert script.sfx_cues[0].sfx_id == "whoosh"


@pytest.mark.parametrize(
    "bad",
    [
        "not json",
        answer(beats=[{"beat": "outro", "text": "Bukan beat draft ini."}]),
        answer(beats=[{"beat": "main", "text": ""}]),
        answer(beats=[{"beat": "main", "text": "kata " * 200}]),
    ],
    ids=[
        "not-an-object",
        "unknown-beat",
        "empty-text",
        "too-long",
    ],
)
def test_an_answer_the_draft_cannot_use_is_refused(bad: object) -> None:
    with pytest.raises(ScriptInvalid):
        parse_script(bad, beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"})  # type: ignore[arg-type]


def test_tokens_the_evidence_lacks_are_listed_per_beat() -> None:
    script = NarrationScript(
        beats=[
            ScriptBeat(
                beat="hook", text="Budi Santoso kaget. Ada 3 ikan dan 12 kucing di Pasar Minggu."
            ),
            ScriptBeat(beat="main", text="Kata @pecintakucing.id, Andi yang menolong."),
        ],
        sfx_cues=[],
    )
    found = unsupported_tokens(script, FACTS, TRANSCRIPT)
    assert found == {"hook": ["12"], "main": ["Andi"]}


def test_the_facts_come_from_the_materials_and_the_run_context() -> None:
    from thoth_control_plane.application.narration_script import facts_from_materials
    from thoth_control_plane.domain.studio_imports import (
        MaterialFigure,
        StudioMaterial,
        StudioMaterials,
    )

    materials = StudioMaterials(
        document_id="edoc_1",
        provenance_available=True,
        items=[
            StudioMaterial(
                item_id="main",
                role="main",
                label="Main",
                media_kind="video",
                disposition="attached",
                owner_handle="pecintakucing.id",
                platform="tiktok",
                verdict="original",
            ),
            # A card's label names its author: what the author wrote comes from the run.
            StudioMaterial(
                item_id="comment_card_000",
                role="comment_card",
                label="@andi",
                media_kind="image",
                disposition="attached",
            ),
        ],
        figures=[MaterialFigure(name="Budi Santoso", type="person", role="owner")],
    )

    facts = facts_from_materials(materials, ("Judul", "Deskripsi"), ["itu kucing saya!"])

    assert (facts.title, facts.description, facts.owner_handle, facts.platform) == (
        "Judul",
        "Deskripsi",
        "pecintakucing.id",
        "tiktok",
    )
    assert (facts.figures, facts.comments) == (["Budi Santoso"], ["itu kucing saya!"])


def test_a_stored_quote_reaches_the_script_without_emote_tokens() -> None:
    # Older runs stored comments raw; the voice must not read "[Terkekeh]" aloud.
    from thoth_control_plane.application.narration_script import facts_from_materials
    from thoth_control_plane.domain.studio_imports import StudioMaterials

    comments = ["kasihan [Terkekeh] warganya [Sedih]", "[Terkekeh][Tertawa]", "[2024] banjir lagi"]
    materials = StudioMaterials(document_id="edoc_1", provenance_available=True, items=[])

    assert facts_from_materials(materials, None, comments).comments == [
        "kasihan warganya",
        "[2024] banjir lagi",
    ]


def test_sound_effects_the_draft_cannot_use_are_dropped_not_fatal() -> None:
    """An optional SFX never costs the whole script (final review, minor 11 re-graded)."""
    cues = [
        {"sfx_id": "airhorn", "beat": "main", "moment": "x"},
        {"sfx_id": "whoosh", "beat": "footage", "moment": "x"},
    ] + [{"sfx_id": "whoosh", "beat": "main", "moment": "x"}] * 4
    script = parse_script(
        answer(sfx_cues=cues), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
    )  # type: ignore[arg-type]
    assert [cue.sfx_id for cue in script.sfx_cues] == ["whoosh"] * 3


@pytest.mark.parametrize(
    "broken",
    [
        {"sfx_id": "whoosh", "beat": "main"},
        {"sfx_id": "whoosh", "beat": "main", "moment": ""},
        {"sfx_id": "whoosh", "beat": "main", "moment": "x", "word_index": "3"},
        {"sfx_id": "whoosh", "beat": "main", "moment": "x", "word_index": -1},
        {"sfx_id": "whoosh", "beat": "main", "moment": "x", "why": "extra field"},
    ],
)
def test_a_badly_written_cue_is_dropped_and_the_script_stands(broken: dict[str, object]) -> None:
    good = {"sfx_id": "whoosh", "beat": "main", "moment": "x"}
    script = parse_script(
        answer(sfx_cues=[broken, good]), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
    )  # type: ignore[arg-type]
    assert [(cue.moment, cue.word_index) for cue in script.sfx_cues] == [("x", None)]


def test_a_long_reason_for_a_cue_keeps_the_cue() -> None:
    # The contract asks the model why it plays, and the stored field holds 60 characters.
    cue = {"sfx_id": "whoosh", "beat": "main", "moment": "y" * 200}
    script = parse_script(
        answer(sfx_cues=[cue]), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
    )  # type: ignore[arg-type]
    assert [cue.moment for cue in script.sfx_cues] == ["y" * 60]


def test_an_empty_library_asks_for_no_sound_effects() -> None:
    _system, user = build_script_request(
        prompt="Tulis naskah.",
        beats=BEATS,
        facts=FACTS,
        transcript=TRANSCRIPT,  # type: ignore[arg-type]
        preset=NarrationPreset(),
        sfx=[],
    )
    assert "sfx_cues must be []" in user


def test_a_beat_the_model_leaves_empty_is_dropped_not_fatal() -> None:
    """Review Focus 2: an empty beat keeps its visuals and simply has no voice."""
    beats = [*answer()["beats"], {"beat": "main", "text": "   "}]  # type: ignore[misc]
    beats = [beats[0], {"beat": "main", "text": "  "}, beats[2]]
    script = parse_script(
        answer(beats=beats), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
    )  # type: ignore[arg-type]
    assert [beat.beat for beat in script.beats] == ["hook", "reactions"]


# Style templates (spec 2026-11-10): a style may ask for one short card line per beat.
def _request(**changes: object) -> tuple[str, str]:
    return build_script_request(
        prompt="Tulis naskah.",
        beats=BEATS,  # type: ignore[arg-type]
        facts=FACTS,
        transcript=TRANSCRIPT,
        preset=NarrationPreset(),
        sfx=[],
        **changes,  # type: ignore[arg-type]
    )


def test_a_style_b_script_asks_for_card_lines() -> None:
    plain_system, plain_user = _request()
    system, user = _request(card_lines=True, card_line_max_words=6)
    assert "card_line" not in plain_system + plain_user
    assert "card_line" in system and "6 words" in user


def test_an_old_script_without_card_lines_still_parses() -> None:
    script = parse_script(
        answer(), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}, card_line_max_words=6
    )  # type: ignore[arg-type]
    assert all(beat.card_line is None for beat in script.beats)
    assert "card_line" not in script.model_dump()["beats"][0]


def test_a_card_line_is_kept_and_a_too_long_one_dropped() -> None:
    value = answer()
    value["beats"][0]["card_line"] = "Kok bisa ya?"  # type: ignore[index]
    value["beats"][1]["card_line"] = "satu dua tiga empat lima enam tujuh"  # type: ignore[index]
    script = parse_script(
        value, beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}, card_line_max_words=6
    )  # type: ignore[arg-type]
    assert [beat.card_line for beat in script.beats] == ["Kok bisa ya?", None, None]


# A headline for the top of the video (operator, 2026-11-12): the raw caption ran past two lines.
def test_every_script_asks_for_a_short_headline() -> None:
    system, user = _request()
    assert '"headline"' in system
    assert f"at most {HEADLINE_MAX} characters" in user


def test_a_short_headline_is_kept_and_a_long_or_handled_one_dropped() -> None:
    def parsed(headline: object) -> str | None:
        return parse_script(
            answer(headline=headline), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
        ).headline  # type: ignore[arg-type]

    assert parsed("  Kucing oren curi ikan di pasar  ") == "Kucing oren curi ikan di pasar"
    assert parsed("x" * (HEADLINE_MAX + 1)) is None
    assert parsed("@pecintakucing.id viral") is None
    assert parsed(None) is None
    assert (
        "headline"
        not in parse_script(
            answer(), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
        ).model_dump()
    )  # type: ignore[arg-type]


def test_a_headline_naming_what_the_facts_lack_is_dropped() -> None:
    def kept(headline: str) -> str | None:
        script = parse_script(
            answer(headline=headline), beats=BEATS, preset=NarrationPreset(), sfx_ids={"whoosh"}
        )  # type: ignore[arg-type]
        return supported_headline(script, FACTS, TRANSCRIPT).headline

    assert kept("Kucing oren curi 3 ikan di Pasar Minggu") is not None
    assert kept("Kucing Joko curi 9 ikan") is None


def test_the_headline_asks_for_sentence_case_so_the_name_check_holds() -> None:
    # Side review, 2026-11-12: a Title Case headline reads every word as a name, and one word
    # the facts lack would drop the whole headline.
    _, user = _request()
    assert "sentence case" in user
    assert "capital only for the first word and for names" in user


def test_a_dropped_headline_is_logged_with_what_the_facts_lack(
    caplog: pytest.LogCaptureFixture,
) -> None:
    script = parse_script(
        answer(headline="Kucing Joko curi ikan"),
        beats=BEATS,
        preset=NarrationPreset(),
        sfx_ids={"whoosh"},
    )  # type: ignore[arg-type]
    with caplog.at_level("WARNING"):
        assert supported_headline(script, FACTS, TRANSCRIPT).headline is None
    assert "Joko" in caplog.text


# Footage talk (spec 2026-11-15, 9.5): what people say in the footage videos.

PODCAST_TALK = "Saiful bilang dia bawa pedang karena mau diundang ke podcast"


def _talk_facts() -> ScriptFacts:
    from thoth_control_plane.application.narration_script import FootageTalk

    return FACTS.model_copy(
        update={"footage_talk": [FootageTalk(label="YouTube video 1", text=PODCAST_TALK)]}
    )


def test_footage_talk_is_sent_with_its_source() -> None:
    _system, user = build_script_request(
        prompt="Tulis naskah.",
        beats=BEATS,  # type: ignore[arg-type]
        facts=_talk_facts(),
        transcript=TRANSCRIPT,
        preset=NarrationPreset(),
        sfx=[],
    )
    assert "What people say in other videos (auto-captions, may be misheard):" in user
    assert f"- from YouTube video 1: {PODCAST_TALK}" in user


def test_no_footage_talk_no_block() -> None:
    assert "other videos" not in _request()[1]


def test_the_system_prompt_says_to_attribute_footage_talk() -> None:
    system, _user = _request()
    assert "other videos" in system and "who said it and where" in system


def test_footage_talk_counts_as_evidence() -> None:
    script = NarrationScript(
        beats=[ScriptBeat(beat="main", text="Di podcast, Saiful mengaku membawa pedang.")],
        sfx_cues=[],
    )
    assert unsupported_tokens(script, FACTS, TRANSCRIPT) == {"main": ["Saiful"]}
    assert unsupported_tokens(script, _talk_facts(), TRANSCRIPT) == {}


def test_footage_said_becomes_footage_talk_in_the_facts() -> None:
    from thoth_control_plane.application.narration_script import facts_from_materials
    from thoth_control_plane.domain.studio_imports import (
        SpokenLine,
        StudioMaterial,
        StudioMaterials,
    )

    def item(item_id: str, role: str, said: list[SpokenLine]) -> StudioMaterial:
        return StudioMaterial(
            item_id=item_id,
            role=role,  # type: ignore[arg-type]
            label="Footage",
            media_kind="video",
            disposition="attached",
            platform="youtube",
            owner_handle="CURHAT BANG",
            said=said,
        )

    lines = [
        SpokenLine(text="Saiful bilang dia bawa pedang", start_seconds=292.0, end_seconds=296.0),
        SpokenLine(text="karena mau diundang", start_seconds=296.0, end_seconds=298.0),
    ]
    materials = StudioMaterials(
        document_id="edoc_1",
        provenance_available=True,
        items=[item("footage_000", "footage", lines), item("footage_001", "footage", [])],
    )
    facts = facts_from_materials(materials, None)
    assert [(t.label, t.text) for t in facts.footage_talk] == [
        ("YouTube video 1", "Saiful bilang dia bawa pedang karena mau diundang")
    ]
    # The voice never sees an account (final review, Important 9).
    assert "CURHAT" not in facts.model_dump_json()


# Stressed delivery (spec 2026-11-24): Eleven v4 audio tags inside the beat text.
def test_build_script_request_includes_delivery_rules_for_v4_and_omits_for_v2() -> None:
    from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES

    def request(model: str, **changes: object) -> str:
        system, _ = build_script_request(
            prompt="Tulis naskah.",
            beats=BEATS,  # type: ignore[arg-type]
            facts=FACTS,
            transcript=TRANSCRIPT,
            preset=NarrationPreset(voice_model=model),
            sfx=[],
            **changes,  # type: ignore[arg-type]
        )
        return system

    style_a = BUILT_IN_STYLES["style_a"].narration.delivery
    system = request("eleven_v4", delivery=style_a)
    assert "[curious]" in system and "[amused]" in system
    assert "at most 3 tags per beat" in system
    assert style_a.guide in system
    assert "word_index counts spoken words only" in system

    default = request("eleven_v4")
    assert "[intrigued]" in default and "[amused]" not in default

    v2 = request("eleven_multilingual_v2", delivery=style_a)
    assert "[curious]" not in v2 and "tags per beat" not in v2


def test_parse_script_sanitizes_caps_and_drops_tags_where_they_cannot_go() -> None:
    tagged = answer(
        beats=[
            {
                "beat": "hook",
                "text": "[curious] Kucing ini [tertawa] bikin heboh.",
                "card_line": "[amused] Wah",
            },
            {"beat": "main", "text": "[curious] Tiga [amused] ikan [excited] diambil."},
            {"beat": "reactions", "text": "[curious] [excited]"},
        ],
        headline="[curious] Kucing oren viral di pasar",
    )
    allowed = frozenset({"curious", "amused", "excited"})
    script = parse_script(
        tagged,
        beats=BEATS,  # type: ignore[arg-type]
        preset=NarrationPreset(voice_model="eleven_v4"),
        sfx_ids={"whoosh"},
        card_line_max_words=6,
        allowed_tags=allowed,
        max_tags_per_beat=2,
    )
    assert [beat.text for beat in script.beats] == [
        "[curious] Kucing ini bikin heboh.",
        "[curious] Tiga [amused] ikan diambil.",
    ]
    assert script.beats[0].card_line == "Wah"
    assert script.headline == "Kucing oren viral di pasar"

    plain = parse_script(
        tagged,
        beats=BEATS,  # type: ignore[arg-type]
        preset=NarrationPreset(voice_model="eleven_multilingual_v2"),
        sfx_ids={"whoosh"},
        allowed_tags=allowed,
    )
    assert [beat.text for beat in plain.beats] == [
        "Kucing ini bikin heboh.",
        "Tiga ikan diambil.",
    ]

    with pytest.raises(ScriptInvalid):
        parse_script(
            answer(beats=[{"beat": "hook", "text": "[curious] [excited]"}]),
            beats=BEATS,  # type: ignore[arg-type]
            preset=NarrationPreset(voice_model="eleven_v4"),
            sfx_ids=set(),
            allowed_tags=allowed,
        )

    # The length limit counts spoken words: 168 words fit 45 s x 3 w/s x 1.25, tags do not count.
    words = " ".join(["kata"] * 54)
    long_tagged = answer(
        beats=[
            {"beat": beat, "text": f"[curious] {words} [amused] lagi [excited] ya"}
            for beat in BEATS
        ]
    )
    fits = parse_script(
        long_tagged,
        beats=BEATS,  # type: ignore[arg-type]
        preset=NarrationPreset(voice_model="eleven_v4", target_seconds=45, words_per_second=3.0),
        sfx_ids=set(),
        allowed_tags=allowed,
    )
    assert len(fits.beats) == 3


def test_unsupported_tokens_ignores_tags_and_preserves_sentence_start() -> None:
    script = NarrationScript(
        beats=[
            ScriptBeat(
                beat="hook",
                text="[curious] Mutant nggak suka. [amused] Tiba-tiba Densu datang sama Budi.",
            )
        ],
        sfx_cues=[],
    )
    facts = ScriptFacts(title="Densu datang", description="")
    assert unsupported_tokens(script, facts, []) == {"hook": ["Budi"]}


def _slide_materials() -> object:
    from thoth_control_plane.domain.studio_imports import StudioMaterial, StudioMaterials

    return StudioMaterials(
        document_id="edoc_1",
        provenance_available=True,
        items=[
            StudioMaterial(
                item_id="main_000",
                role="main",
                label="Main",
                media_kind="video",
                disposition="attached",
                owner_handle="trendingbuzz.id",
                platform="instagram",
            ),
            StudioMaterial(
                item_id="slide_000",
                role="slide",
                label="Slide 2",
                media_kind="image",
                disposition="excluded",
                ocr_text="Sumber:TikTok/dubbers17\nDitonton 120.000 kali",
                objects=["TikTok profile screenshot", "phone"],
                description="A TikTok profile page",
            ),
            StudioMaterial(
                item_id="slide_001",
                role="slide",
                label="Slide 3",
                media_kind="image",
                disposition="excluded",
            ),
        ],
    )


def test_facts_from_materials_and_evidence_include_slide_ocr_and_objects() -> None:
    from thoth_control_plane.application.narration_script import SlideFact, facts_from_materials

    facts = facts_from_materials(_slide_materials(), ("Judul", "Deskripsi"))

    assert facts.slides == [
        SlideFact(
            label="Photo 1",
            ocr_text="Sumber:TikTok/dubbers17\nDitonton 120.000 kali",
            objects=["TikTok profile screenshot", "phone"],
            summary="A TikTok profile page",
        )
    ]
    script = NarrationScript(
        beats=[
            ScriptBeat(
                beat="hook", text="Video dari @dubbers17 di TikTok sudah ditonton 120.000 kali."
            )
        ],
        sfx_cues=[],
    )
    assert unsupported_tokens(script, facts, []) == {}


def test_the_script_request_shows_what_the_photos_say_and_show() -> None:
    from thoth_control_plane.application.narration_script import facts_from_materials

    facts = facts_from_materials(_slide_materials(), ("Judul", "Deskripsi"))

    _, message = build_script_request(
        prompt="p", beats=BEATS, facts=facts, transcript=[], preset=NarrationPreset(), sfx=[]
    )

    assert "Sumber:TikTok/dubbers17 Ditonton 120.000 kali" in message
    assert "TikTok profile screenshot, phone" in message
