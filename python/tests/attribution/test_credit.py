"""Credits read from captions and frame text."""

from __future__ import annotations

from thoth_control_plane.attribution import credit


def test_caption_conventions_name_the_account_and_platform() -> None:
    assert credit.text_rule_credit("Viral [📸 @kreator.asli] lokasi") == (
        "kreator.asli",
        "instagram",
    )
    assert credit.text_rule_credit("cr tt/@abc_def") == ("abc_def", "tiktok")
    assert credit.text_rule_credit("📸 @ig.user tt/tt.user") == ("ig.user", "instagram")
    assert credit.text_rule_credit("📸 @akun") is None
    assert credit.text_rule_credit("scott/plain text") is None


def test_caption_handles_skip_a_reply_target_and_placeholders() -> None:
    text = "Membalas @fan.account video dari @vincentius.christ76. dan @akun @Vincentius.Christ76"

    assert credit.text_handles(text) == ["vincentius.christ76"]
    assert credit.text_handles("mail me at a@b.com") == []


def test_frame_text_yields_at_handles_and_bare_watermark_usernames() -> None:
    lines = ["♪ vincentius.christ76   detikjatim", "www.tiktok.com", "0:15 / 1:30", "@DetikJatim"]

    assert credit.frame_handles(lines) == ["vincentius.christ76", "DetikJatim"]


def test_credit_options_never_offer_the_reposting_account() -> None:
    options = credit.credit_options(
        ["Vincentius.Christ76"], ["vincentius.christ76", "detikjatim", "detik_jatim"], "detikjatim"
    )

    assert options == ["Vincentius.Christ76"]
    assert credit.credit_options([], ["detik.jatim"], "detikjatim") == []
    # OCR misreads the owner's own watermark; a near variant is still the owner.
    assert credit.credit_options([], ["detikjatlm", "detikjatm"], "detikjatim") == []


def test_frame_text_tolerates_a_space_after_the_at_sign() -> None:
    assert credit.frame_handles(["TikTok", "@ manicsofficials"]) == ["manicsofficials"]
    assert credit.text_handles("email @ home") == []  # captions keep the strict rule


def test_near_variants_come_only_from_the_evidence() -> None:
    options = ["ferdysambo_offcial", "ferdysambo_official", "other.account", "FerdySambo_Offcial"]

    assert credit.near_variants("ferdysambo_offcial", options) == ["ferdysambo_official"]
    assert credit.near_variants("other.account", options) == []


def test_frame_handles_extracts_named_credits_and_ocr_typos() -> None:
    lines = ["TRENDINGBUZZ", "Sumber:TaTok/dubbers17", "Vd:tt)", "user16602878885-Pencipta"]
    assert "dubbers17" in credit.frame_handles(lines)
    assert credit.frame_explicit_credits(lines) == [("dubbers17", "tiktok")]


def test_a_credit_prefix_box_joins_the_label_box_beside_it() -> None:
    assert credit.frame_explicit_credits(["Sumber:", "TakTok/dubibers17"]) == [
        ("dubibers17", "tiktok")
    ]


def test_platform_words_tolerate_ocr_misreads() -> None:
    assert credit.normalize_platform_word("TaTok") == "tiktok"
    assert credit.normalize_platform_word("TiTok") == "tiktok"
    assert credit.normalize_platform_word("YouTube") == "youtube"
    assert credit.normalize_platform_word("Instgram") == "instagram"
    assert credit.normalize_platform_word("Twitter") == "x"
    assert credit.normalize_platform_word("Tokyo") is None


def test_has_third_party_credit_ignores_owner_and_placeholders() -> None:
    assert credit.has_third_party_credit("", ["Sumber:TikTok/dubbers17"], "trendingbuzz.id")
    assert not credit.has_third_party_credit(
        "", ["Sumber:TikTok/trendingbuzz.id"], "trendingbuzz.id"
    )
    assert not credit.has_third_party_credit("", ["Sumber: Istimewa"], "trendingbuzz.id")
    assert credit.has_third_party_credit("cr: @orig_creator", [], "reposter")
    assert not credit.has_third_party_credit("lucu banget @teman", [], "reposter")


def test_a_plain_channel_name_is_not_a_third_party_account() -> None:
    assert not credit.has_third_party_credit("", ["Sumber: Kompas TV"], "creator")
    assert not credit.has_third_party_credit("Sumber YT : DPR RI", [], "creator")
