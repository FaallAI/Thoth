"""The template and skill gallery (spec 2026-11-29, 2.3): frozen snapshots any workspace installs.

A workspace's item reaches the gallery only when its creator approves a platform admin's
publish request (operator ruling, 2026-10-31). The public item never names the workspace it
came from.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, get_args

from pydantic import Field, StringConstraints

from thoth_control_plane.domain.models import OpaqueId, StrictModel

GalleryKind = Literal["style_template", "skill"]
GALLERY_KINDS: frozenset[str] = frozenset(get_args(GalleryKind))
PublishRequestStatus = Literal["pending", "approved", "declined"]
PUBLISH_REQUEST_STATUSES: frozenset[str] = frozenset(get_args(PublishRequestStatus))
PublishDecision = Literal["approve", "decline"]
#: Stripped first, so a blank credit is refused (422) instead of failing the 0037 CHECK.
Credit = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class GallerySnapshot(StrictModel):
    """What an approval freezes: the item as its creator approved it."""

    slug: str
    name: str
    description: str = ""
    payload: dict[str, Any]


class GalleryItem(StrictModel):
    """One published version: its payload is a `StyleTemplate` or a `SkillDraft`, as JSON."""

    gallery_id: OpaqueId
    version: Annotated[int, Field(ge=1)]
    kind: GalleryKind
    slug: str
    name: str
    description: str = ""
    creator_credit: str
    payload: dict[str, Any]
    published_at: datetime


class GalleryPublishRequest(StrictModel):
    request_id: OpaqueId
    kind: GalleryKind
    source_workspace_id: str
    source_item_id: str
    source_revision: Annotated[int, Field(ge=1)]
    proposed_credit: Credit
    note: Annotated[str, Field(max_length=1_000)] = ""
    status: PublishRequestStatus
    requested_by: str
    decided_by: str | None = None
    gallery_id: str | None = None
    created_at: datetime
    decided_at: datetime | None = None
