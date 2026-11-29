"""Workspace templates, skills and the gallery in storage (spec 2026-11-29, 2-3).

SQLite stands in for PostgreSQL here; the stores refuse what the 0037 CHECKs refuse, so a
value PostgreSQL would reject fails in these tests too.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from tests.sqlite_support import sqlite_engine
from thoth_control_plane.domain.gallery import GallerySnapshot
from thoth_control_plane.domain.skills import SkillDraft
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES, StyleTemplate
from thoth_control_plane.infrastructure.skills_store import (
    GalleryStore,
    PublishRequestDecided,
    SkillDuplicateError,
    SkillLimitError,
    SkillStore,
)
from thoth_control_plane.infrastructure.source_account_models import Base
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
    StyleRevisionConflict,
)

NOW = datetime(2026, 11, 29, 12, 0, tzinfo=UTC)
TPL = "tpl_" + "a" * 24


def custom(name: str = "Mine", template_id: str = TPL) -> StyleTemplate:
    return BUILT_IN_STYLES["style_a"].model_copy(
        update={"template_id": template_id, "name": name, "revision": 1, "origin": "custom"}
    )


def draft(slug: str = "calm-news", **changes) -> SkillDraft:
    fields = {"name": "Calm News", "slug": slug, "instructions": "Be calm."} | changes
    return SkillDraft.model_validate(fields)


class Clock:
    def __init__(self) -> None:
        self.now = NOW

    def __call__(self) -> datetime:
        self.now += timedelta(seconds=1)
        return self.now


@pytest.fixture
def engine():
    engine = sqlite_engine()
    Base.metadata.create_all(engine)
    return engine


@pytest.fixture
def skills(engine) -> SkillStore:
    return SkillStore(engine, clock=Clock())


@pytest.fixture
def gallery(engine) -> GalleryStore:
    return GalleryStore(engine, clock=Clock())


# --- workspace style templates ----------------------------------------------------------------


async def test_a_saved_template_bumps_its_revision_and_refuses_a_stale_base() -> None:
    styles = MemoryStyleTemplateRepository()

    first = await styles.save("ws_a", custom("v1"), base_revision=None)
    second = await styles.save("ws_a", custom("v2"), base_revision=1)

    assert (first.revision, second.revision) == (1, 2)
    assert (await styles.get(TPL, "ws_a")).name == "v2"
    assert await styles.get(TPL, "ws_b") is None
    with pytest.raises(StyleRevisionConflict):
        await styles.save("ws_a", custom("stale"), base_revision=1)
    with pytest.raises(StyleRevisionConflict):
        await styles.save("ws_a", custom("again"), base_revision=None)


async def test_an_archived_template_leaves_the_picker_but_still_resolves() -> None:
    styles = MemoryStyleTemplateRepository()
    await styles.save("ws_a", custom("v1"), base_revision=None)
    await styles.save("ws_a", custom("v2"), base_revision=1)

    assert await styles.archive("ws_a", TPL) is True

    assert [s.template_id for s in await styles.list_for("ws_a")] == ["style_a", "style_b"]
    assert await styles.get(TPL, "ws_a") is None  # neither revision resurfaces
    kept = await styles.get(TPL, "ws_a", include_archived=True)
    assert kept is not None and kept.name == "v2"
    assert await styles.archive("ws_a", TPL) is False
    assert await styles.archive("ws_b", TPL) is False
    assert await styles.archive("ws_a", "style_a") is False  # a built-in is never archived
    with pytest.raises(StyleRevisionConflict):
        await styles.save("ws_a", custom("v3"), base_revision=2)


async def test_an_admin_sees_every_workspace_template_but_no_built_in() -> None:
    styles = MemoryStyleTemplateRepository()
    await styles.save("ws_a", custom("A"), base_revision=None)
    await styles.save("ws_b", custom("B", "tpl_" + "b" * 24), base_revision=None)
    await styles.save("ws_b", custom("gone", "tpl_" + "c" * 24), base_revision=None)
    await styles.archive("ws_b", "tpl_" + "c" * 24)

    listed = await styles.list_all_for_admin()

    assert [(ws, t.name) for ws, t in listed] == [("ws_a", "A"), ("ws_b", "B")]


# --- skills -----------------------------------------------------------------------------------


def test_a_skill_belongs_to_one_workspace(skills: SkillStore) -> None:
    made = skills.create("ws_a", draft())

    assert (made.revision, made.origin, made.enabled) == (1, "custom", True)
    assert made.skill_id.startswith("skl_") and len(made.skill_id) == 28
    assert skills.get("ws_a", made.skill_id) == made
    assert skills.get("ws_b", made.skill_id) is None
    assert skills.list("ws_b") == []
    assert skills.delete("ws_b", made.skill_id) is False
    assert skills.delete("ws_a", made.skill_id) is True
    assert skills.list("ws_a") == []


def test_a_slug_is_used_once_per_workspace(skills: SkillStore) -> None:
    skills.create("ws_a", draft())
    with pytest.raises(SkillDuplicateError):
        skills.create("ws_a", draft(name="Other"))
    assert skills.create("ws_b", draft()).slug == "calm-news"


def test_a_workspace_holds_at_most_fifty_skills(skills: SkillStore) -> None:
    for n in range(50):
        skills.create("ws_a", draft(f"skill-{n}"))
    with pytest.raises(SkillLimitError):
        skills.create("ws_a", draft("skill-50"))


def test_the_store_refuses_what_the_checks_refuse(skills: SkillStore) -> None:
    with pytest.raises(ValueError):
        skills.create("ws_a", draft(), origin="plugin")
    made = skills.create("ws_a", draft(name="Calm\x00 News"))
    assert made.name == "Calm News"
    with pytest.raises(ValueError):
        skills.patch("ws_a", made.skill_id, {"targets": ["run_shell"]})


def test_a_patch_bumps_the_revision_and_toggles(skills: SkillStore) -> None:
    made = skills.create("ws_a", draft())

    patched = skills.patch("ws_a", made.skill_id, {"enabled": False, "instructions": "Firm."})

    assert patched is not None
    assert (patched.revision, patched.enabled, patched.instructions) == (2, False, "Firm.")
    assert patched.updated_at > made.updated_at
    assert skills.patch("ws_b", made.skill_id, {"enabled": True}) is None


def test_only_enabled_skills_for_a_stage_are_active(skills: SkillStore) -> None:
    script = skills.create("ws_a", draft("script"))
    both = skills.create("ws_a", draft("both", targets=["planner", "narration_script"]))
    off = skills.create("ws_a", draft("off"))
    skills.patch("ws_a", off.skill_id, {"enabled": False})
    skills.create("ws_b", draft("theirs"))

    active = skills.list_active_for_target("ws_a", "narration_script")

    assert [s.slug for s in active] == ["both", "script"]  # newest first
    assert [s.slug for s in skills.list("ws_a", target="planner")] == ["both"]
    assert {s.skill_id for s in active} == {script.skill_id, both.skill_id}


def test_an_installed_skill_keeps_its_gallery_source(skills: SkillStore) -> None:
    made = skills.create(
        "ws_a",
        draft(),
        origin="gallery",
        source_gallery_id="gal_" + "d" * 24,
        source_gallery_version=3,
        creator_credit="@winnews",
    )
    assert (made.origin, made.source_gallery_version, made.creator_credit) == (
        "gallery",
        3,
        "@winnews",
    )
    assert [ws for ws, _ in skills.list_all_for_admin()] == ["ws_a"]


# --- gallery ----------------------------------------------------------------------------------


def snapshot(name: str = "Calm News") -> GallerySnapshot:
    return GallerySnapshot(
        slug="calm-news", name=name, description="", payload=draft().model_dump(mode="json")
    )


def request(gallery: GalleryStore, workspace: str = "ws_creator", **extra):
    return gallery.create_request(
        kind="skill",
        source_workspace_id=workspace,
        source_item_id="skl_" + "e" * 24,
        source_revision=1,
        proposed_credit="@creator",
        note="Lovely tone",
        requested_by="u_admin",
        **extra,
    )


def test_nothing_is_published_until_the_creator_approves(gallery: GalleryStore) -> None:
    pending = request(gallery)

    assert pending.status == "pending" and gallery.list_published() == []
    assert [r.request_id for r in gallery.list_requests("ws_creator")] == [pending.request_id]
    assert gallery.list_requests("ws_other") == []

    decided, item = gallery.approve(pending.request_id, "u_creator", "@Creator", snapshot())

    assert (decided.status, decided.decided_by, decided.gallery_id) == (
        "approved",
        "u_creator",
        item.gallery_id,
    )
    assert (item.version, item.creator_credit, item.kind) == (1, "@Creator", "skill")
    assert gallery.list_published() == [item]
    with pytest.raises(PublishRequestDecided):
        gallery.decline(pending.request_id, "u_creator")


def test_a_declined_request_publishes_nothing(gallery: GalleryStore) -> None:
    pending = request(gallery)

    declined = gallery.decline(pending.request_id, "u_creator")

    assert declined.status == "declined" and gallery.list_published() == []
    with pytest.raises(PublishRequestDecided):
        gallery.approve(pending.request_id, "u_creator", "@c", snapshot())


def test_a_republished_item_is_a_new_frozen_version(gallery: GalleryStore) -> None:
    first = request(gallery)
    _, v1 = gallery.approve(first.request_id, "u_creator", "@c", snapshot("v1"))
    again = request(gallery)
    _, v2 = gallery.approve(again.request_id, "u_creator", "@c", snapshot("v2"))

    assert (v2.gallery_id, v2.version) == (v1.gallery_id, 2)
    assert [(i.name, i.version) for i in gallery.list_published("skill")] == [("v2", 2)]
    assert gallery.list_published("style_template") == []
    assert gallery.get_published(v1.gallery_id) == v2
    assert gallery.get_published(v1.gallery_id, version=1).name == "v1"  # frozen


def test_an_admin_publishes_their_own_item_in_one_step(gallery: GalleryStore) -> None:
    made = request(gallery, "ws_admin", publish_now=("u_admin", snapshot()))

    assert made.status == "approved" and made.decided_by == "u_admin"
    (item,) = gallery.list_published()
    assert item.gallery_id == made.gallery_id and item.creator_credit == "@creator"


def test_the_gallery_refuses_what_the_checks_refuse(gallery: GalleryStore) -> None:
    with pytest.raises(ValueError):
        gallery.create_request(
            kind="plugin",
            source_workspace_id="ws_a",
            source_item_id="x",
            source_revision=1,
            proposed_credit="@c",
            note="",
            requested_by="u",
        )
    assert gallery.get_request("gpr_" + "0" * 24) is None


def test_a_racing_second_decision_never_publishes_twice(
    gallery: GalleryStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Codex review (2026-11-29): two clicks that both read "pending" before either committed.
    from thoth_control_plane.infrastructure.skills_models import GalleryPublishRequestRow

    pending = request(gallery)
    gallery.approve(pending.request_id, "u_creator", "@c", snapshot("first"))
    monkeypatch.setattr(
        GalleryStore,
        "_pending",
        lambda self, session, request_id: session.get(GalleryPublishRequestRow, request_id),
    )

    with pytest.raises(PublishRequestDecided):
        gallery.approve(pending.request_id, "u_other", "@c", snapshot("second"))
    with pytest.raises(PublishRequestDecided):
        gallery.decline(pending.request_id, "u_other")

    assert [(i.name, i.version) for i in gallery.list_published()] == [("first", 1)]
    decided = gallery.get_request(pending.request_id)
    assert (decided.status, decided.decided_by) == ("approved", "u_creator")
