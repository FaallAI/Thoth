"""SQLAlchemy ORM mapping of workspace skills and the gallery (editor migration 0037)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from thoth_control_plane.infrastructure.source_account_models import Base, UtcDateTime

# No ORM foreign key to `workspaces`, like run_models: the 0037 constraint is the authority,
# and SQLite fixtures build these tables without one.


class WorkspaceSkillRow(Base):
    __tablename__ = "workspace_skills"
    __table_args__ = (UniqueConstraint("workspace_id", "slug"),)

    skill_id: Mapped[str] = mapped_column(String, primary_key=True)
    workspace_id: Mapped[str] = mapped_column(String)
    slug: Mapped[str] = mapped_column(String)
    name: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(String, default="")
    targets: Mapped[list[str]] = mapped_column(JSON)
    instructions: Mapped[str] = mapped_column(String)
    template_id: Mapped[str | None] = mapped_column(String, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    origin: Mapped[str] = mapped_column(String, default="custom")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    source_gallery_id: Mapped[str | None] = mapped_column(String, nullable=True)
    source_gallery_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    creator_credit: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)
    updated_at: Mapped[datetime] = mapped_column(UtcDateTime)


class GalleryItemRow(Base):
    __tablename__ = "gallery_items"

    gallery_id: Mapped[str] = mapped_column(String, primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String)
    slug: Mapped[str] = mapped_column(String)
    name: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(String, default="")
    source_workspace_id: Mapped[str] = mapped_column(String)
    source_item_id: Mapped[str] = mapped_column(String)
    creator_credit: Mapped[str] = mapped_column(String)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON)
    published_at: Mapped[datetime] = mapped_column(UtcDateTime)
    archived_at: Mapped[datetime | None] = mapped_column(UtcDateTime, nullable=True)


class GalleryPublishRequestRow(Base):
    __tablename__ = "gallery_publish_requests"

    request_id: Mapped[str] = mapped_column(String, primary_key=True)
    kind: Mapped[str] = mapped_column(String)
    source_workspace_id: Mapped[str] = mapped_column(String)
    source_item_id: Mapped[str] = mapped_column(String)
    source_revision: Mapped[int] = mapped_column(Integer)
    proposed_credit: Mapped[str] = mapped_column(String)
    note: Mapped[str] = mapped_column(String, default="")
    status: Mapped[str] = mapped_column(String)
    requested_by: Mapped[str] = mapped_column(String)
    decided_by: Mapped[str | None] = mapped_column(String, nullable=True)
    gallery_id: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)
    decided_at: Mapped[datetime | None] = mapped_column(UtcDateTime, nullable=True)
