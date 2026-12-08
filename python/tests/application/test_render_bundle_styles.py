"""Only the approved slot modules of the style revision a draft applied reach a render."""

from __future__ import annotations

import json
from typing import Any

import pytest

from tests.application import test_render_jobs as jobs
from tests.application.test_render_bundles import Artifacts, Assets, Documents, document, settings
from tests.application.test_render_bundles import build_request as bundle_request
from thoth_control_plane.application.render_bundles import (
    RenderBundleV1,
    RenderStyleModule,
    build_render_bundle,
)
from thoth_control_plane.domain.style_templates import (
    BUILT_IN_STYLES,
    SlotModule,
    StyleTemplate,
    module_sha256,
)
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)

WS = "ws_one"
TEMPLATE = "tpl_" + "c" * 24
CAPTION_V3 = "export default function Caption() { return null; }\n"
CAPTION_V4 = "export default function Caption() { return null; } // v4\n"
TRANSITION = "export default function Transition() { return null; }\n"


def slot(source: str, status: str) -> SlotModule:
    return SlotModule(source=source, sha256=module_sha256(source), status=status)  # type: ignore[arg-type]


def custom(revision: int, **slots: SlotModule) -> StyleTemplate:
    return BUILT_IN_STYLES["style_a"].model_copy(
        update={
            "template_id": TEMPLATE,
            "origin": "custom",
            "revision": revision,
            "slots": slots,
        }
    )


def repository() -> MemoryStyleTemplateRepository:
    return MemoryStyleTemplateRepository(
        {
            WS: [
                custom(1),
                custom(2),
                custom(
                    3,
                    caption=slot(CAPTION_V3, "approved"),
                    transition=slot(TRANSITION, "draft"),
                ),
                custom(4, caption=slot(CAPTION_V4, "approved")),
            ]
        }
    )


def styled(template_id: str, revision: int) -> Documents:
    return Documents({3: document(style={"template_id": template_id, "revision": revision})})


async def build(
    documents: Documents,
    styles: Any = None,
    workspace_id: str | None = WS,
) -> tuple[RenderBundleV1, Artifacts]:
    artifacts = Artifacts()
    bundle = await build_render_bundle(
        bundle_request(workspace_id=workspace_id),
        documents=documents,
        assets=Assets(),
        artifacts=artifacts,
        settings=settings(),
        styles=styles if styles is not None else repository(),
    )
    return bundle, artifacts


@pytest.mark.asyncio
async def test_bundle_carries_only_approved_modules_of_the_applied_revision() -> None:
    bundle, artifacts = await build(styled(TEMPLATE, 3))

    assert bundle.style_modules == (
        RenderStyleModule(slot="caption", sha256=module_sha256(CAPTION_V3), source=CAPTION_V3),
    )
    written = json.loads(artifacts.bundles[0])
    assert written["style_modules"] == [
        {"slot": "caption", "sha256": module_sha256(CAPTION_V3), "source": CAPTION_V3}
    ]


@pytest.mark.asyncio
async def test_bundle_without_applied_style_has_no_modules() -> None:
    bundle, artifacts = await build(Documents())

    assert bundle.style_modules == ()
    # A bundle without modules is the shape older renderers accept, byte for byte.
    assert "style_modules" not in json.loads(artifacts.bundles[0])


@pytest.mark.asyncio
async def test_bundle_for_a_built_in_style_has_no_modules() -> None:
    bundle, _ = await build(styled("style_a", 1))

    assert bundle.style_modules == ()


@pytest.mark.asyncio
async def test_an_unknown_template_or_revision_degrades_to_no_modules(
    caplog: pytest.LogCaptureFixture,
) -> None:
    for documents in (styled("tpl_" + "d" * 24, 1), styled(TEMPLATE, 9)):
        bundle, _ = await build(documents)
        assert bundle.style_modules == ()
    assert "style template not found" in caplog.text


@pytest.mark.asyncio
async def test_another_workspace_never_sees_the_modules() -> None:
    bundle, _ = await build(styled(TEMPLATE, 3), workspace_id="ws_two")

    assert bundle.style_modules == ()


@pytest.mark.asyncio
async def test_an_older_bundle_without_the_field_still_parses() -> None:
    _, artifacts = await build(Documents())
    older = json.loads(artifacts.bundles[0])
    older.pop("style_modules", None)

    assert RenderBundleV1.model_validate_json(json.dumps(older)).style_modules == ()


def test_a_module_whose_source_does_not_match_its_hash_is_refused() -> None:
    with pytest.raises(ValueError):
        RenderStyleModule(slot="caption", sha256="0" * 64, source=CAPTION_V3)


# --- the repository resolves the exact revision a draft applied --------------


@pytest.mark.asyncio
async def test_memory_repository_resolves_a_revision_that_is_not_the_latest() -> None:
    styles = repository()

    pinned = await styles.get_revision(TEMPLATE, WS, 3)
    assert pinned is not None and pinned.revision == 3
    assert pinned.slots["caption"].source == CAPTION_V3
    assert await styles.get_revision(TEMPLATE, WS, 9) is None
    assert await styles.get_revision(TEMPLATE, "ws_two", 3) is None
    assert await styles.get_revision("style_b", WS, 1) == BUILT_IN_STYLES["style_b"]


@pytest.mark.asyncio
async def test_memory_repository_resolves_an_archived_template_for_its_drafts() -> None:
    styles = repository()
    assert await styles.archive(WS, TEMPLATE) is True

    archived = await styles.get_revision(TEMPLATE, WS, 3)
    assert archived is not None and archived.revision == 3


# --- the render service scopes the lookup to the creating actor's workspace ---


@pytest.mark.asyncio
async def test_a_render_carries_the_modules_of_the_creating_actors_workspace() -> None:
    styles = MemoryStyleTemplateRepository(
        {jobs.ACTOR: [custom(1, caption=slot(CAPTION_V3, "approved"))]}
    )
    artifacts = jobs.Artifacts()
    service = jobs.build_service(
        documents=jobs.Documents(
            {jobs.REVISION: jobs.document(style={"template_id": TEMPLATE, "revision": 1})}
        ),
        artifacts=artifacts,
        styles=styles,
    )

    job = await jobs.create_one(service)

    written = json.loads(artifacts.bundles[job.render_job_id])
    assert [module["slot"] for module in written["style_modules"]] == ["caption"]
