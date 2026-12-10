"""Slot modules on a style template (style harness, phase 1)."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from thoth_control_plane.domain.style_templates import (
    BUILT_IN_STYLES,
    ProbeEvidence,
    SlotModule,
    StyleTemplate,
    approved_modules,
    module_sha256,
)


def slot(source: str = "export const X = 1;", **changes) -> SlotModule:
    return SlotModule(source=source, sha256=module_sha256(source), **changes)


def template(**changes) -> StyleTemplate:
    return BUILT_IN_STYLES["style_a"].model_copy(update={"origin": "custom"} | changes)


def revalidate(t: StyleTemplate) -> StyleTemplate:
    return StyleTemplate.model_validate(t.model_dump(mode="json"), strict=False)


def test_hash_must_match_source() -> None:
    with pytest.raises(ValidationError, match="slot_hash_mismatch"):
        SlotModule(source="a", sha256=module_sha256("b"))


def test_package_size_cap() -> None:
    names = ("caption", "heading", "emphasis", "transition", "background")
    big = {name: slot("x" * 19_000) for name in names}
    with pytest.raises(ValidationError, match="style_package_too_large"):
        StyleTemplate.model_validate(template().model_dump() | {"slots": big})


def test_one_slot_is_capped() -> None:
    with pytest.raises(ValidationError, match="slot_too_large"):
        slot("x" * 20_001)


def test_built_in_refuses_slots() -> None:
    with pytest.raises(ValidationError, match="built_in_style"):
        StyleTemplate.model_validate(
            BUILT_IN_STYLES["style_a"].model_dump() | {"slots": {"caption": slot()}}
        )


def test_approved_modules_returns_only_approved() -> None:
    t = template(slots={"caption": slot(status="approved"), "heading": slot("y")})
    assert list(approved_modules(t)) == ["caption"]


def test_a_stored_template_with_a_probe_reads_back_from_json() -> None:
    probe = ProbeEvidence(
        clip_location="a/b.mp4", still_locations=("a/1.png",), rendered_at=datetime.now(UTC)
    )
    t = template(slots={"caption": slot(status="probed", probe=probe, gate_errors=("e",))})
    back = revalidate(t)
    assert back.slots["caption"].probe == probe and back == t
