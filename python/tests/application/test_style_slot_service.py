"""Slot modules through the style template service and the gallery (style harness, phase 1)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from thoth_control_plane.application.gallery import (
    GalleryRefused,
    GalleryService,
    PublishRequestCreate,
)
from thoth_control_plane.application.styles import (
    CreateStyleTemplateRequest,
    StyleTemplateBody,
    StyleTemplateRefused,
    StyleTemplateService,
    UpdateStyleTemplateRequest,
)
from thoth_control_plane.auth.models import Principal
from thoth_control_plane.domain.style_templates import (
    BUILT_IN_STYLES,
    SlotModule,
    module_sha256,
)
from thoth_control_plane.infrastructure.style_template_repository import (
    MemoryStyleTemplateRepository,
)

WS = "ws_a"
BASE = BUILT_IN_STYLES["style_a"].model_dump(
    exclude={"template_id", "revision", "origin", "source_gallery_id", "source_gallery_version"}
    | {"creator_credit", "authored_by", "slots"}
)


def body(cls=CreateStyleTemplateRequest, caption: str = "export const A = 1;", **changes):
    return cls.model_validate(
        BASE | {"slots": {"caption": {"source": caption}}} | changes, strict=False
    )


async def approved_template(service: StyleTemplateService, repo) -> str:
    made = await service.create(WS, body())
    stored = await repo.get(made.template_id, WS)
    source = stored.slots["caption"].source
    approved = SlotModule(source=source, sha256=module_sha256(source), status="approved")
    await repo.save(WS, stored.model_copy(update={"slots": {"caption": approved}}), base_revision=1)
    return made.template_id


@pytest.fixture
def repo() -> MemoryStyleTemplateRepository:
    return MemoryStyleTemplateRepository()


@pytest.fixture
def service(repo) -> StyleTemplateService:
    return StyleTemplateService(repo)


async def test_changed_source_resets_an_approved_slot_to_draft(service, repo) -> None:
    template_id = await approved_template(service, repo)
    updated = await service.update(
        WS, template_id, body(UpdateStyleTemplateRequest, "export const B = 2;", base_revision=2)
    )
    caption = updated.slots["caption"]
    assert (caption.status, caption.probe) == ("draft", None)
    assert caption.sha256 == module_sha256("export const B = 2;")


async def test_unchanged_source_keeps_approval_across_an_unrelated_edit(service, repo) -> None:
    template_id = await approved_template(service, repo)
    updated = await service.update(
        WS, template_id, body(UpdateStyleTemplateRequest, name="Renamed", base_revision=2)
    )
    caption = updated.slots["caption"]
    assert (updated.name, caption.status) == ("Renamed", "approved")
    assert caption.sha256 == module_sha256("export const A = 1;")


def test_body_cannot_set_status_or_probe() -> None:
    with pytest.raises(ValidationError):
        StyleTemplateBody.model_validate(
            BASE | {"slots": {"caption": {"source": "x", "status": "approved"}}}, strict=False
        )


async def test_duplicate_resets_every_slot_to_draft(service, repo) -> None:
    template_id = await approved_template(service, repo)
    copy = await service.duplicate(WS, template_id)
    assert copy.slots["caption"].status == "draft"
    assert copy.authored_by == "user"


async def test_built_in_cannot_be_edited_into_having_slots(service) -> None:
    with pytest.raises(StyleTemplateRefused, match="built_in_style"):
        await service.update(WS, "style_a", body(UpdateStyleTemplateRequest, base_revision=3))


async def test_gallery_refuses_a_template_with_slots(service, repo) -> None:
    template_id = await approved_template(service, repo)
    gallery = GalleryService(object(), None, repo)
    request = PublishRequestCreate(
        kind="style_template",
        source_workspace_id=WS,
        source_item_id=template_id,
        proposed_credit="Thoth",
    )
    principal = Principal("u_a", WS, frozenset({"read", "write"}), "token", role="owner")
    with pytest.raises(GalleryRefused) as refused:
        await gallery.request_publish(principal, request)
    assert refused.value.code == "style_has_code"


#: StyleTemplate's fields at f6fc3561, the image a rollback past this branch restores.
OLD_IMAGE_KEYS = frozenset(
    {"template_id", "name", "revision", "origin", "beats", "cuts", "captions", "narration"}
    | {"description", "source_gallery_id", "source_gallery_version", "creator_credit"}
)


async def test_template_without_code_stays_readable_by_older_images(service, repo) -> None:
    made = await service.create(WS, CreateStyleTemplateRequest.model_validate(BASE, strict=False))
    stored = await repo.get(made.template_id, WS)
    body_dump = stored.model_dump(mode="json")
    _, snapshot = await GalleryService(object(), None, repo)._source(
        "style_template", WS, made.template_id
    )
    for dumped in (body_dump, snapshot.payload):
        assert not {"slots", "rules", "authored_by"} & dumped.keys()
        assert dumped.keys() <= OLD_IMAGE_KEYS
