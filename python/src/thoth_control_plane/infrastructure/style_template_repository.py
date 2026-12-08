"""Style templates: built-in ones from code, a workspace's own from PostgreSQL (spec 2026-11-10).

SQLAlchemy ORM on the shared editor pool; async callers reach the synchronous session through
`asyncio.to_thread`. A workspace sees the built-in templates and the latest revision of its own.
An archived template (spec 2026-11-29, 2.1) leaves the pickers, every revision of it, yet still
resolves for the drafts that use it.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from thoth_control_plane.domain.style_templates import BUILT_IN_STYLES, StyleTemplate
from thoth_control_plane.infrastructure.editor_database import editor_sessions
from thoth_control_plane.infrastructure.editor_models import StyleTemplateRow


class StyleRevisionConflict(Exception):
    """The template moved past the revision the edit started from, or was archived."""


def _latest(rows: list[StyleTemplateRow]) -> list[StyleTemplateRow]:
    latest: dict[tuple[str, str], StyleTemplateRow] = {}
    for row in rows:
        key = (row.workspace_id, row.template_id)
        if key not in latest or row.revision > latest[key].revision:
            latest[key] = row
    return sorted(latest.values(), key=lambda row: (row.workspace_id, row.template_id))


def _style(row: StyleTemplateRow) -> StyleTemplate:
    return StyleTemplate.model_validate(row.body)


def _next(template: StyleTemplate, latest: int, archived: bool, base: int | None) -> StyleTemplate:
    if archived or latest != (base or 0):
        raise StyleRevisionConflict(template.template_id)
    return template.model_copy(update={"revision": latest + 1})


class PostgresStyleTemplateRepository:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    def _rows(self, workspace_id: str | None, include_archived: bool) -> list[StyleTemplate]:
        query = select(StyleTemplateRow)
        if workspace_id is not None:
            query = query.where(StyleTemplateRow.workspace_id == workspace_id)
        if not include_archived:
            query = query.where(StyleTemplateRow.archived_at.is_(None))
        with editor_sessions(self._database_url).begin() as session:
            return [_style(row) for row in _latest(list(session.scalars(query).all()))]

    async def list_for(self, workspace_id: str) -> list[StyleTemplate]:
        own = await asyncio.to_thread(self._rows, workspace_id, False)
        return [*BUILT_IN_STYLES.values(), *own]

    async def get(
        self, template_id: str, workspace_id: str, include_archived: bool = False
    ) -> StyleTemplate | None:
        if template_id in BUILT_IN_STYLES:
            return BUILT_IN_STYLES[template_id]
        own = await asyncio.to_thread(self._rows, workspace_id, include_archived)
        return next((style for style in own if style.template_id == template_id), None)

    def _revision(self, template_id: str, workspace_id: str, revision: int) -> StyleTemplate | None:
        query = select(StyleTemplateRow).where(
            StyleTemplateRow.workspace_id == workspace_id,
            StyleTemplateRow.template_id == template_id,
            StyleTemplateRow.revision == revision,
        )
        with editor_sessions(self._database_url).begin() as session:
            row = session.scalars(query).one_or_none()
            return None if row is None else _style(row)

    async def get_revision(
        self, template_id: str, workspace_id: str, revision: int
    ) -> StyleTemplate | None:
        """Exactly the revision a draft applied, archived or not; a built-in has only one."""
        if template_id in BUILT_IN_STYLES:
            return BUILT_IN_STYLES[template_id]
        return await asyncio.to_thread(self._revision, template_id, workspace_id, revision)

    def _save(self, workspace_id: str, template: StyleTemplate, base: int | None) -> StyleTemplate:
        with editor_sessions(self._database_url).begin() as session:
            rows = session.scalars(
                select(StyleTemplateRow).where(
                    StyleTemplateRow.workspace_id == workspace_id,
                    StyleTemplateRow.template_id == template.template_id,
                )
            ).all()
            saved = _next(
                template,
                max((row.revision for row in rows), default=0),
                any(row.archived_at is not None for row in rows),
                base,
            )
            session.add(
                StyleTemplateRow(
                    workspace_id=workspace_id,
                    template_id=saved.template_id,
                    revision=saved.revision,
                    body=saved.model_dump(mode="json"),
                )
            )
            try:
                session.flush()
            except IntegrityError as error:  # two saves of one revision raced
                raise StyleRevisionConflict(template.template_id) from error
            return saved

    async def save(
        self, workspace_id: str, template: StyleTemplate, base_revision: int | None
    ) -> StyleTemplate:
        """Store the next revision; `base_revision` None creates the template."""
        return await asyncio.to_thread(self._save, workspace_id, template, base_revision)

    def _archive(self, workspace_id: str, template_id: str) -> bool:
        with editor_sessions(self._database_url).begin() as session:
            done = session.execute(
                update(StyleTemplateRow)
                .where(
                    StyleTemplateRow.workspace_id == workspace_id,
                    StyleTemplateRow.template_id == template_id,
                    StyleTemplateRow.archived_at.is_(None),
                )
                .values(archived_at=datetime.now(UTC))
            )
            return bool(done.rowcount)

    async def archive(self, workspace_id: str, template_id: str) -> bool:
        return await asyncio.to_thread(self._archive, workspace_id, template_id)

    def _admin(self) -> list[tuple[str, StyleTemplate]]:
        query = select(StyleTemplateRow).where(StyleTemplateRow.archived_at.is_(None))
        with editor_sessions(self._database_url).begin() as session:
            rows = _latest(list(session.scalars(query)))
            return [(row.workspace_id, _style(row)) for row in rows]

    async def list_all_for_admin(self) -> list[tuple[str, StyleTemplate]]:
        """Every workspace's active templates, for the platform admin's gallery review."""
        return await asyncio.to_thread(self._admin)


class MemoryStyleTemplateRepository:
    """The same behaviour over in-memory templates, for tests and installs without a database."""

    def __init__(self, own: dict[str, list[StyleTemplate]] | None = None) -> None:
        #: workspace -> template id -> every revision, oldest first.
        self._own: dict[str, dict[str, list[StyleTemplate]]] = {}
        self._archived: set[tuple[str, str]] = set()
        for workspace_id, styles in (own or {}).items():
            for style in styles:
                self._own.setdefault(workspace_id, {}).setdefault(style.template_id, []).append(
                    style
                )

    def _active(self, workspace_id: str) -> list[StyleTemplate]:
        return [
            revisions[-1]
            for template_id, revisions in sorted(self._own.get(workspace_id, {}).items())
            if (workspace_id, template_id) not in self._archived
        ]

    async def list_for(self, workspace_id: str) -> list[StyleTemplate]:
        return [*BUILT_IN_STYLES.values(), *self._active(workspace_id)]

    async def get(
        self, template_id: str, workspace_id: str, include_archived: bool = False
    ) -> StyleTemplate | None:
        if template_id in BUILT_IN_STYLES:
            return BUILT_IN_STYLES[template_id]
        revisions = self._own.get(workspace_id, {}).get(template_id)
        if not revisions or (
            not include_archived and (workspace_id, template_id) in self._archived
        ):
            return None
        return revisions[-1]

    async def get_revision(
        self, template_id: str, workspace_id: str, revision: int
    ) -> StyleTemplate | None:
        if template_id in BUILT_IN_STYLES:
            return BUILT_IN_STYLES[template_id]
        revisions = self._own.get(workspace_id, {}).get(template_id, [])
        return next((style for style in revisions if style.revision == revision), None)

    async def save(
        self, workspace_id: str, template: StyleTemplate, base_revision: int | None
    ) -> StyleTemplate:
        revisions = self._own.get(workspace_id, {}).get(template.template_id, [])
        saved = _next(
            template,
            revisions[-1].revision if revisions else 0,
            (workspace_id, template.template_id) in self._archived,
            base_revision,
        )
        self._own.setdefault(workspace_id, {}).setdefault(saved.template_id, []).append(saved)
        return saved

    async def archive(self, workspace_id: str, template_id: str) -> bool:
        key = (workspace_id, template_id)
        if template_id not in self._own.get(workspace_id, {}) or key in self._archived:
            return False
        self._archived.add(key)
        return True

    async def list_all_for_admin(self) -> list[tuple[str, StyleTemplate]]:
        return [
            (workspace_id, style)
            for workspace_id in sorted(self._own)
            for style in self._active(workspace_id)
        ]
