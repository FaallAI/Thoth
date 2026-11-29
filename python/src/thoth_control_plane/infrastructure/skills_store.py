"""Workspace skills and the gallery in storage (editor migration 0037, spec 2026-11-29).

Synchronous like the footage store; callers wrap calls in `asyncio.to_thread`. Every skill read
names the workspace, and the stores refuse what the 0037 CHECKs refuse, so SQLite tests fail
where PostgreSQL would.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import create_engine, func, select, update
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.orm.attributes import set_committed_value

from thoth_control_plane.domain.gallery import (
    GALLERY_KINDS,
    PUBLISH_REQUEST_STATUSES,
    GalleryItem,
    GalleryPublishRequest,
    GallerySnapshot,
)
from thoth_control_plane.domain.skills import (
    MAX_SKILLS_PER_WORKSPACE,
    SKILL_ORIGINS,
    SKILL_TARGETS,
    SkillDraft,
    WorkspaceSkill,
)
from thoth_control_plane.infrastructure.skills_models import (
    GalleryItemRow,
    GalleryPublishRequestRow,
    WorkspaceSkillRow,
)

#: What a skill patch may change; the slug and the gallery source stay as they were made.
PATCHABLE = frozenset({"name", "description", "targets", "instructions", "template_id", "enabled"})


class SkillDuplicateError(ValueError):
    """The workspace already has a skill with this slug."""


class SkillLimitError(ValueError):
    """The workspace already holds MAX_SKILLS_PER_WORKSPACE skills."""


class PublishRequestDecided(ValueError):
    """The publish request was already approved or declined."""


def _text(value: str) -> str:
    """PostgreSQL TEXT refuses NUL."""
    return value.replace("\x00", "")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:24]}"


def _check(value: str, allowed: frozenset[str], what: str) -> str:
    if value not in allowed:
        raise ValueError(f"unknown {what} {value}")
    return value


def _engine(database_url: str) -> Engine:
    url = make_url(database_url).set(drivername="postgresql+psycopg")
    return create_engine(url, pool_pre_ping=True, pool_size=2, max_overflow=2)


def _skill(row: WorkspaceSkillRow) -> WorkspaceSkill:
    return WorkspaceSkill(
        skill_id=row.skill_id,
        slug=row.slug,
        name=row.name,
        description=row.description,
        targets=list(row.targets),
        instructions=row.instructions,
        template_id=row.template_id,
        enabled=row.enabled,
        origin=row.origin,  # type: ignore[arg-type]
        revision=row.revision,
        source_gallery_id=row.source_gallery_id,
        source_gallery_version=row.source_gallery_version,
        creator_credit=row.creator_credit,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _newest_first(skills: list[WorkspaceSkill]) -> list[WorkspaceSkill]:
    return sorted(skills, key=lambda s: (-s.updated_at.timestamp(), s.slug))


class SkillStore:
    def __init__(
        self, engine: Engine, clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    ) -> None:
        self._sessions = sessionmaker(engine, expire_on_commit=False)
        self._clock = clock

    @classmethod
    def connect(cls, database_url: str) -> SkillStore:
        return cls(_engine(database_url))

    def _row(self, session: Session, workspace_id: str, skill_id: str) -> WorkspaceSkillRow | None:
        return session.scalar(
            select(WorkspaceSkillRow).where(
                WorkspaceSkillRow.workspace_id == workspace_id,
                WorkspaceSkillRow.skill_id == skill_id,
            )
        )

    def create(
        self,
        workspace_id: str,
        draft: SkillDraft,
        *,
        origin: str = "custom",
        source_gallery_id: str | None = None,
        source_gallery_version: int | None = None,
        creator_credit: str | None = None,
    ) -> WorkspaceSkill:
        """Raises ValueError for a bad origin or target, SkillDuplicateError and
        SkillLimitError for a used slug or a full workspace."""
        _check(origin, SKILL_ORIGINS, "skill origin")
        for target in draft.targets:
            _check(target, SKILL_TARGETS, "skill target")
        now = self._clock()
        with self._sessions.begin() as session:
            held = session.scalar(
                select(func.count())
                .select_from(WorkspaceSkillRow)
                .where(WorkspaceSkillRow.workspace_id == workspace_id)
            )
            if session.scalar(
                select(WorkspaceSkillRow.skill_id).where(
                    WorkspaceSkillRow.workspace_id == workspace_id,
                    WorkspaceSkillRow.slug == draft.slug,
                )
            ):
                raise SkillDuplicateError(f"the workspace already has a skill {draft.slug}")
            if (held or 0) >= MAX_SKILLS_PER_WORKSPACE:
                raise SkillLimitError(
                    f"a workspace holds at most {MAX_SKILLS_PER_WORKSPACE} skills"
                )
            row = WorkspaceSkillRow(
                skill_id=_new_id("skl"),
                workspace_id=workspace_id,
                slug=draft.slug,
                name=_text(draft.name),
                description=_text(draft.description),
                targets=list(draft.targets),
                instructions=draft.instructions,
                template_id=draft.template_id,
                enabled=True,
                origin=origin,
                revision=1,
                source_gallery_id=source_gallery_id,
                source_gallery_version=source_gallery_version,
                creator_credit=_text(creator_credit) if creator_credit else None,
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            try:
                session.flush()
            except IntegrityError as error:  # two creates of one slug raced
                raise SkillDuplicateError(
                    f"the workspace already has a skill {draft.slug}"
                ) from error
            return _skill(row)

    def get(self, workspace_id: str, skill_id: str) -> WorkspaceSkill | None:
        with self._sessions.begin() as session:
            row = self._row(session, workspace_id, skill_id)
            return _skill(row) if row else None

    def list(self, workspace_id: str, target: str | None = None) -> list[WorkspaceSkill]:
        with self._sessions.begin() as session:
            rows = session.scalars(
                select(WorkspaceSkillRow).where(WorkspaceSkillRow.workspace_id == workspace_id)
            ).all()
            skills = [_skill(row) for row in rows]
        return _newest_first([s for s in skills if target is None or target in s.targets])

    def list_active_for_target(self, workspace_id: str, target: str) -> list[WorkspaceSkill]:
        return [skill for skill in self.list(workspace_id, target) if skill.enabled]

    def patch(
        self, workspace_id: str, skill_id: str, changes: dict[str, Any]
    ) -> WorkspaceSkill | None:
        """The next revision with `changes`; None when the workspace has no such skill."""
        unknown = set(changes) - PATCHABLE
        if unknown:
            raise ValueError(f"a skill patch cannot change {sorted(unknown)}")
        with self._sessions.begin() as session:
            row = self._row(session, workspace_id, skill_id)
            if row is None:
                return None
            patched = WorkspaceSkill.model_validate(
                _skill(row).model_dump()
                | changes
                | {"revision": row.revision + 1, "updated_at": self._clock()}
            )
            for target in patched.targets:
                _check(target, SKILL_TARGETS, "skill target")
            row.name = _text(patched.name)
            row.description = _text(patched.description)
            row.targets = list(patched.targets)
            row.instructions = patched.instructions
            row.template_id = patched.template_id
            row.enabled = patched.enabled
            row.revision = patched.revision
            row.updated_at = patched.updated_at
            return _skill(row)

    def delete(self, workspace_id: str, skill_id: str) -> bool:
        with self._sessions.begin() as session:
            row = self._row(session, workspace_id, skill_id)
            if row is None:
                return False
            session.delete(row)
            return True

    def list_all_for_admin(self) -> list[tuple[str, WorkspaceSkill]]:
        """Every workspace's skills, for the platform admin's gallery review."""
        with self._sessions.begin() as session:
            rows = session.scalars(
                select(WorkspaceSkillRow).order_by(
                    WorkspaceSkillRow.workspace_id, WorkspaceSkillRow.slug
                )
            ).all()
            return [(row.workspace_id, _skill(row)) for row in rows]


def _request(row: GalleryPublishRequestRow) -> GalleryPublishRequest:
    return GalleryPublishRequest(
        request_id=row.request_id,
        kind=row.kind,  # type: ignore[arg-type]
        source_workspace_id=row.source_workspace_id,
        source_item_id=row.source_item_id,
        source_revision=row.source_revision,
        proposed_credit=row.proposed_credit,
        note=row.note,
        status=row.status,  # type: ignore[arg-type]
        requested_by=row.requested_by,
        decided_by=row.decided_by,
        gallery_id=row.gallery_id,
        created_at=row.created_at,
        decided_at=row.decided_at,
    )


def _item(row: GalleryItemRow) -> GalleryItem:
    return GalleryItem(
        gallery_id=row.gallery_id,
        version=row.version,
        kind=row.kind,  # type: ignore[arg-type]
        slug=row.slug,
        name=row.name,
        description=row.description,
        creator_credit=row.creator_credit,
        payload=dict(row.payload),
        published_at=row.published_at,
    )


class GalleryStore:
    def __init__(
        self, engine: Engine, clock: Callable[[], datetime] = lambda: datetime.now(UTC)
    ) -> None:
        self._sessions = sessionmaker(engine, expire_on_commit=False)
        self._clock = clock

    @classmethod
    def connect(cls, database_url: str) -> GalleryStore:
        return cls(_engine(database_url))

    def create_request(
        self,
        *,
        kind: str,
        source_workspace_id: str,
        source_item_id: str,
        source_revision: int,
        proposed_credit: str,
        note: str,
        requested_by: str,
        publish_now: tuple[str, GallerySnapshot] | None = None,
    ) -> GalleryPublishRequest:
        """A pending request for the creator to decide; `publish_now` (the deciding admin and
        the snapshot) approves it at once, for an admin's own workspace item."""
        _check(kind, GALLERY_KINDS, "gallery kind")
        with self._sessions.begin() as session:
            row = GalleryPublishRequestRow(
                request_id=_new_id("gpr"),
                kind=kind,
                source_workspace_id=source_workspace_id,
                source_item_id=source_item_id,
                source_revision=source_revision,
                proposed_credit=_text(proposed_credit).strip(),
                note=_text(note).strip(),
                status="pending",
                requested_by=requested_by,
                created_at=self._clock(),
            )
            session.add(row)
            if publish_now is not None:
                decided_by, snapshot = publish_now
                self._publish(session, row, decided_by, row.proposed_credit, snapshot)
            return _request(row)

    def _pending(self, session: Session, request_id: str) -> GalleryPublishRequestRow:
        row = session.get(GalleryPublishRequestRow, request_id)
        if row is None:
            raise LookupError(request_id)
        if row.status != "pending":
            raise PublishRequestDecided(request_id)
        return row

    def _decide(
        self,
        session: Session,
        row: GalleryPublishRequestRow,
        status: str,
        decided_by: str,
        gallery_id: str | None = None,
    ) -> None:
        """Move the request out of `pending` in one conditional UPDATE: of two decisions that
        both read it pending, only one moves it; the other gets PublishRequestDecided."""
        values = {
            "status": _check(status, PUBLISH_REQUEST_STATUSES, "publish request status"),
            "decided_by": decided_by,
            "decided_at": self._clock(),
            "gallery_id": gallery_id,
        }
        session.flush()  # a request made and published in one step is written first
        moved = session.execute(
            update(GalleryPublishRequestRow)
            .where(
                GalleryPublishRequestRow.request_id == row.request_id,
                GalleryPublishRequestRow.status == "pending",
            )
            .values(values)
            .execution_options(synchronize_session=False)
        )
        if moved.rowcount != 1:
            raise PublishRequestDecided(row.request_id)
        for key, value in values.items():
            set_committed_value(row, key, value)

    def _publish(
        self,
        session: Session,
        row: GalleryPublishRequestRow,
        decided_by: str,
        credit: str,
        snapshot: GallerySnapshot,
    ) -> GalleryItemRow:
        """Freeze the snapshot as the next version of the item's gallery entry."""
        previous = session.scalars(
            select(GalleryItemRow)
            .where(
                GalleryItemRow.kind == row.kind,
                GalleryItemRow.source_workspace_id == row.source_workspace_id,
                GalleryItemRow.source_item_id == row.source_item_id,
            )
            .order_by(GalleryItemRow.version.desc())
        ).first()
        gallery_id = previous.gallery_id if previous else _new_id("gal")
        # Claimed before the item is written, so a lost race inserts no second version.
        self._decide(session, row, "approved", decided_by, gallery_id)
        item = GalleryItemRow(
            gallery_id=gallery_id,
            version=previous.version + 1 if previous else 1,
            kind=row.kind,
            slug=snapshot.slug,
            name=_text(snapshot.name),
            description=_text(snapshot.description),
            source_workspace_id=row.source_workspace_id,
            source_item_id=row.source_item_id,
            creator_credit=_text(credit).strip(),
            payload=snapshot.payload,
            published_at=self._clock(),
        )
        session.add(item)
        return item

    def approve(
        self, request_id: str, decided_by: str, creator_credit: str, snapshot: GallerySnapshot
    ) -> tuple[GalleryPublishRequest, GalleryItem]:
        """The creator's yes: LookupError when missing, PublishRequestDecided when decided."""
        with self._sessions.begin() as session:
            row = self._pending(session, request_id)
            item = self._publish(session, row, decided_by, creator_credit, snapshot)
            return _request(row), _item(item)

    def decline(self, request_id: str, decided_by: str) -> GalleryPublishRequest:
        with self._sessions.begin() as session:
            row = self._pending(session, request_id)
            self._decide(session, row, "declined", decided_by)
            return _request(row)

    def get_request(self, request_id: str) -> GalleryPublishRequest | None:
        with self._sessions.begin() as session:
            row = session.get(GalleryPublishRequestRow, request_id)
            return _request(row) if row else None

    def list_requests(self, workspace_id: str | None) -> list[GalleryPublishRequest]:
        """One workspace's requests, newest first; None lists every workspace's (admin)."""
        query = select(GalleryPublishRequestRow).order_by(
            GalleryPublishRequestRow.created_at.desc()
        )
        if workspace_id is not None:
            query = query.where(GalleryPublishRequestRow.source_workspace_id == workspace_id)
        with self._sessions.begin() as session:
            return [_request(row) for row in session.scalars(query)]

    def list_published(self, kind: str | None = None) -> list[GalleryItem]:
        """The latest version of every live gallery entry, newest first."""
        query = select(GalleryItemRow).where(GalleryItemRow.archived_at.is_(None))
        if kind is not None:
            query = query.where(GalleryItemRow.kind == _check(kind, GALLERY_KINDS, "gallery kind"))
        with self._sessions.begin() as session:
            latest: dict[str, GalleryItemRow] = {}
            for row in session.scalars(query):
                if row.gallery_id not in latest or row.version > latest[row.gallery_id].version:
                    latest[row.gallery_id] = row
            return [
                _item(row)
                for row in sorted(latest.values(), key=lambda r: r.published_at, reverse=True)
            ]

    def get_published(self, gallery_id: str, version: int | None = None) -> GalleryItem | None:
        query = select(GalleryItemRow).where(
            GalleryItemRow.gallery_id == gallery_id, GalleryItemRow.archived_at.is_(None)
        )
        if version is not None:
            query = query.where(GalleryItemRow.version == version)
        with self._sessions.begin() as session:
            row = session.scalars(query.order_by(GalleryItemRow.version.desc())).first()
            return _item(row) if row else None
