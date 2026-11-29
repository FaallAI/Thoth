"""Declarative workspace skills and the gallery's public shapes (spec 2026-11-29, 2)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from tests.api.test_openapi_contract import FORBIDDEN_NAMES
from thoth_control_plane.application.styles import StyleSummary
from thoth_control_plane.domain.gallery import GalleryItem, GalleryPublishRequest
from thoth_control_plane.domain.skills import (
    MAX_SKILL_PROMPT_CHARS,
    SkillDraft,
    WorkspaceSkill,
    format_active_skills,
    parse_skill_markdown,
    render_skill_markdown,
)
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES, StyleTemplate

NOW = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)


def skill(
    slug: str, *targets: str, enabled: bool = True, age: int = 0, text: str = "x"
) -> WorkspaceSkill:
    return WorkspaceSkill(
        skill_id=f"skl_{slug.replace('-', '')[:24]:0<24}",
        slug=slug,
        name=slug.title(),
        targets=list(targets or ("narration_script",)),
        instructions=text,
        enabled=enabled,
        revision=1,
        created_at=NOW,
        updated_at=NOW - timedelta(minutes=age),
    )


# --- StyleTemplate stays backward compatible ---------------------------------------------


def test_a_stored_template_without_the_new_fields_still_decodes() -> None:
    body = BUILT_IN_STYLES["style_a"].model_dump(mode="json")
    for key in ("origin", "description", "source_gallery_id", "source_gallery_version"):
        body.pop(key, None)
    body.pop("creator_credit", None)

    style = StyleTemplate.model_validate(body)

    assert (style.origin, style.description, style.creator_credit) == ("built_in", "", None)


@pytest.mark.parametrize("origin", ["built_in", "custom", "prompt", "gallery"])
def test_every_template_origin_is_accepted(origin: str) -> None:
    body = BUILT_IN_STYLES["style_b"].model_dump(mode="json") | {
        "template_id": "tpl_" + "a" * 24,
        "origin": origin,
        "description": "Calm news",
        "source_gallery_id": "gal_" + "b" * 24,
        "source_gallery_version": 2,
        "creator_credit": "@winnews",
    }
    assert StyleTemplate.model_validate(body).origin == origin


def test_an_unknown_origin_is_refused() -> None:
    body = BUILT_IN_STYLES["style_b"].model_dump(mode="json") | {"origin": "plugin"}
    with pytest.raises(ValueError):
        StyleTemplate.model_validate(body)


def test_a_style_summary_defaults_to_a_read_only_built_in() -> None:
    summary = StyleSummary(template_id="style_a", name="Style A", revision=3)
    assert (summary.origin, summary.description, summary.editable) == ("built_in", "", False)


# --- SKILL.md --------------------------------------------------------------------------------

DOC = """---
name: Calm News Tone
description: Firm, steady news delivery
targets:
  - narration_script
  - planner
template_id: tpl_aaaaaaaaaaaaaaaaaaaaaaaa
---

Write short, firm sentences.
Never joke about victims.
"""


def test_a_skill_md_parses_frontmatter_and_body() -> None:
    draft = parse_skill_markdown(DOC)

    assert draft == SkillDraft(
        name="Calm News Tone",
        description="Firm, steady news delivery",
        slug="calm-news-tone",
        targets=["narration_script", "planner"],
        instructions="Write short, firm sentences.\nNever joke about victims.",
        template_id="tpl_aaaaaaaaaaaaaaaaaaaaaaaa",
    )


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("targets: [planner, story_assist]", ["planner", "story_assist"]),
        ("targets: planner, story_assist, planner", ["planner", "story_assist"]),
        ('targets: "prompt_edit"', ["prompt_edit"]),
        ("", ["narration_script"]),
    ],
)
def test_targets_take_a_list_an_inline_list_or_a_comma_string(line: str, expected: list) -> None:
    text = f"---\nname: 'Hook Rules'\nslug: hook-rules\n{line}\n---\nOpen with the claim.\n"
    assert parse_skill_markdown(text).targets == expected


@pytest.mark.parametrize(
    "text",
    [
        "no frontmatter at all",
        "---\ndescription: nameless\n---\nbody\n",
        "---\nname: Empty\n---\n   \n",
        "---\nname: Bad\ntargets: [narration_script, run_shell]\n---\nbody\n",
        "---\nname: Bad\nslug: Not A Slug\n---\nbody\n",
        "---\nname: Never closed\nbody\n",
        "---\nname: Long\n---\n" + "x" * 8_001,
    ],
)
def test_a_malformed_skill_md_is_refused(text: str) -> None:
    with pytest.raises(ValueError):
        parse_skill_markdown(text)


def test_unknown_frontmatter_keys_are_ignored() -> None:
    text = "---\nname: Tone\nlicense: MIT\nallowed-tools: Bash\n# a comment\n---\nBe calm.\n"
    assert parse_skill_markdown(text).instructions == "Be calm."


def test_a_rendered_skill_md_parses_back_to_the_same_skill() -> None:
    draft = parse_skill_markdown(DOC)
    assert parse_skill_markdown(render_skill_markdown(draft)) == draft
    stored = skill("hook-rules", "planner", "story_assist", text="Open with the claim.")
    assert parse_skill_markdown(render_skill_markdown(stored)) == SkillDraft(
        name="Hook-Rules",
        slug="hook-rules",
        targets=["planner", "story_assist"],
        instructions="Open with the claim.",
    )


def test_a_skill_strips_nul_and_dedupes_its_targets() -> None:
    stored = WorkspaceSkill.model_validate(
        skill("tone").model_dump() | {"instructions": "a\x00b", "targets": ["planner", "planner"]}
    )
    assert (stored.instructions, stored.targets) == ("ab", ["planner"])


def test_a_skill_needs_a_target() -> None:
    with pytest.raises(ValueError):
        WorkspaceSkill.model_validate(skill("tone").model_dump() | {"targets": []})


# --- prompt composition -----------------------------------------------------------------------


def test_only_enabled_skills_for_the_stage_are_formatted_newest_first() -> None:
    skills = [
        skill("older", "narration_script", age=10, text="Old rule."),
        skill("planner-only", "planner", text="Plan rule."),
        skill("off", "narration_script", enabled=False, text="Off rule."),
        skill("b-new", "narration_script", text="B rule."),
        skill("a-new", "narration_script", "planner", text="A rule."),
    ]

    text = format_active_skills(skills, "narration_script")

    assert text == (
        "### Skill: A-New\nA rule.\n\n### Skill: B-New\nB rule.\n\n### Skill: Older\nOld rule."
    )
    assert format_active_skills(skills, "story_assist") == ""


def test_the_skill_block_never_exceeds_its_budget() -> None:
    skills = [skill(f"rule-{n}", text="y" * 2_500, age=n) for n in range(4)]

    text = format_active_skills(skills, "narration_script")

    assert len(text) <= MAX_SKILL_PROMPT_CHARS
    assert text.count("### Skill:") == 2  # a skill that does not fit whole is left out
    cut = format_active_skills(skills, "narration_script", max_chars=100)
    assert len(cut) == 100  # one alone over budget is cut


# --- gallery ----------------------------------------------------------------------------------


def test_a_gallery_item_never_names_its_source_workspace() -> None:
    fields = set(GalleryItem.model_fields)
    assert "source_workspace_id" not in fields and "workspace_id" not in fields
    assert fields & FORBIDDEN_NAMES == set()
    assert set(GalleryPublishRequest.model_fields) & FORBIDDEN_NAMES == set()
    assert "workspace_id" not in WorkspaceSkill.model_fields
