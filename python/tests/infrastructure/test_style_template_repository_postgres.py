"""Style templates on the migrated PostgreSQL schema (spec 2026-11-10)."""

from __future__ import annotations

import pytest

from tests.postgres_support import DATABASE_URL, empty_tables, needs_postgres, reset_schema
from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES
from thoth_control_plane.infrastructure.editor_database import editor_sessions
from thoth_control_plane.infrastructure.editor_models import StyleTemplateRow
from thoth_control_plane.infrastructure.style_template_repository import (
    PostgresStyleTemplateRepository,
)

pytestmark = [needs_postgres, pytest.mark.asyncio]


@pytest.fixture(scope="module")
def migrated() -> None:
    reset_schema()


@pytest.fixture
def styles(migrated: None) -> PostgresStyleTemplateRepository:
    empty_tables()
    return PostgresStyleTemplateRepository(DATABASE_URL)


def store(workspace_id: str, template_id: str, revision: int, name: str) -> None:
    body = BUILT_IN_STYLES["style_a"].model_copy(
        update={"template_id": template_id, "revision": revision, "name": name}
    )
    with editor_sessions(DATABASE_URL).begin() as session:
        session.add(
            StyleTemplateRow(
                workspace_id=workspace_id,
                template_id=template_id,
                revision=revision,
                body=body.model_dump(mode="json"),
            )
        )


async def test_built_ins_are_listed_for_any_workspace(
    styles: PostgresStyleTemplateRepository,
) -> None:
    listed = await styles.list_for("ws_any")
    assert [style.template_id for style in listed] == ["style_a", "style_b"]


async def test_a_workspace_sees_its_own_latest_revision_only(
    styles: PostgresStyleTemplateRepository,
) -> None:
    store("ws_one", "style_mine", 1, "Mine v1")
    store("ws_one", "style_mine", 2, "Mine v2")
    store("ws_two", "style_theirs", 1, "Theirs")
    listed = {style.template_id: style for style in await styles.list_for("ws_one")}
    assert set(listed) == {"style_a", "style_b", "style_mine"}
    assert listed["style_mine"].name == "Mine v2"
    assert await styles.get("style_theirs", "ws_one") is None
    assert (await styles.get("style_b", "ws_one")) == BUILT_IN_STYLES["style_b"]


async def test_two_workspaces_may_use_the_same_template_id(
    styles: PostgresStyleTemplateRepository,
) -> None:
    # Deferred minor (2026-11-10): a template id is a workspace's own, so the key holds it.
    store("ws_one", "style_news", 1, "One's news")
    store("ws_two", "style_news", 1, "Two's news")
    one = await styles.get("style_news", "ws_one")
    two = await styles.get("style_news", "ws_two")
    assert one is not None and two is not None
    assert (one.name, two.name) == ("One's news", "Two's news")


async def test_a_save_bumps_the_revision_and_refuses_a_stale_base(
    styles: PostgresStyleTemplateRepository,
) -> None:
    from thoth_control_plane.infrastructure.style_template_repository import (
        StyleRevisionConflict,
    )

    mine = BUILT_IN_STYLES["style_a"].model_copy(
        update={"template_id": "tpl_" + "a" * 24, "origin": "custom", "name": "v1"}
    )
    assert (await styles.save("ws_one", mine, base_revision=None)).revision == 1
    second = await styles.save("ws_one", mine.model_copy(update={"name": "v2"}), base_revision=1)
    assert second.revision == 2
    with pytest.raises(StyleRevisionConflict):
        await styles.save("ws_one", mine, base_revision=1)
    assert (await styles.get(mine.template_id, "ws_one")).name == "v2"


async def test_archiving_marks_every_revision(styles: PostgresStyleTemplateRepository) -> None:
    store("ws_one", "tpl_old", 1, "Old v1")
    store("ws_one", "tpl_old", 2, "Old v2")
    store("ws_two", "tpl_keep", 1, "Kept")

    assert await styles.archive("ws_one", "tpl_old") is True

    assert [s.template_id for s in await styles.list_for("ws_one")] == ["style_a", "style_b"]
    assert await styles.get("tpl_old", "ws_one") is None
    kept = await styles.get("tpl_old", "ws_one", include_archived=True)
    assert kept is not None and kept.name == "Old v2"
    with editor_sessions(DATABASE_URL).begin() as session:
        rows = session.query(StyleTemplateRow).filter_by(template_id="tpl_old").all()
        assert all(row.archived_at is not None for row in rows) and len(rows) == 2
    assert [(ws, t.name) for ws, t in await styles.list_all_for_admin()] == [("ws_two", "Kept")]


async def test_a_pinned_revision_resolves_even_when_older_or_archived(
    styles: PostgresStyleTemplateRepository,
) -> None:
    store("ws_one", "tpl_pin", 1, "Pin v1")
    store("ws_one", "tpl_pin", 2, "Pin v2")

    older = await styles.get_revision("tpl_pin", "ws_one", 1)
    assert older is not None and (older.revision, older.name) == (1, "Pin v1")
    assert await styles.get_revision("tpl_pin", "ws_one", 3) is None
    assert await styles.get_revision("tpl_pin", "ws_two", 1) is None
    assert await styles.get_revision("style_b", "ws_one", 1) == BUILT_IN_STYLES["style_b"]

    assert await styles.archive("ws_one", "tpl_pin") is True
    archived = await styles.get_revision("tpl_pin", "ws_one", 2)
    assert archived is not None and archived.name == "Pin v2"
