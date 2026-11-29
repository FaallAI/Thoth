-- Style templates slice 1 (spec 2026-11-29, 3): archiving custom templates, declarative workspace
-- skills, and the creator-approved gallery with its publish requests.
-- Rollback: images before 0037 never read the new column or tables, so they may stay.

-- Archiving marks every revision of a template, so an older one never resurfaces in a picker.
ALTER TABLE style_templates ADD COLUMN archived_at TIMESTAMPTZ;

CREATE TABLE workspace_skills (
    skill_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id),
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    targets JSONB NOT NULL DEFAULT '["narration_script"]',
    instructions TEXT NOT NULL,
    template_id TEXT,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    origin TEXT NOT NULL DEFAULT 'custom' CHECK (origin IN ('built_in', 'custom', 'gallery')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    source_gallery_id TEXT,
    source_gallery_version INTEGER,
    creator_credit TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, slug)
);
CREATE INDEX workspace_skills_workspace ON workspace_skills (workspace_id, enabled, updated_at DESC);

-- A published snapshot is frozen: a new publication of the same item is a new version.
CREATE TABLE gallery_items (
    gallery_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    kind TEXT NOT NULL CHECK (kind IN ('style_template', 'skill')),
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    source_workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id),
    source_item_id TEXT NOT NULL,
    creator_credit TEXT NOT NULL,
    payload JSONB NOT NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    archived_at TIMESTAMPTZ,
    PRIMARY KEY (gallery_id, version)
);
CREATE INDEX gallery_items_kind_published ON gallery_items (kind, published_at DESC);

-- Nothing reaches the gallery without its creator's approval (operator ruling, 2026-10-31).
CREATE TABLE gallery_publish_requests (
    request_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('style_template', 'skill')),
    source_workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id),
    source_item_id TEXT NOT NULL,
    source_revision INTEGER NOT NULL CHECK (source_revision > 0),
    proposed_credit TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
    requested_by TEXT NOT NULL,
    decided_by TEXT,
    gallery_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ
);
CREATE INDEX gallery_publish_requests_workspace
    ON gallery_publish_requests (source_workspace_id, status, created_at DESC);
