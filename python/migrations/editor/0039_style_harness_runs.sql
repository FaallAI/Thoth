-- Style harness runs (spec 2026-12-09, phase 2): one row per model-driven style create or edit run.
-- One running run per template, enforced by the unique index below.
-- Rollback: images before 0039 never read this table, so it may stay; drop it to undo fully.
CREATE TABLE style_harness_runs (
    run_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    template_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('create', 'edit')),
    prompt TEXT NOT NULL,
    base_revision INTEGER NOT NULL,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    cap_usd DOUBLE PRECISION NOT NULL,
    estimate_usd DOUBLE PRECISION NOT NULL,
    spent_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
    rounds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'running'
        CHECK (status IN ('running', 'finished', 'stopped_cap', 'failed', 'cancelled')),
    events JSONB NOT NULL DEFAULT '[]',
    preview JSONB NOT NULL DEFAULT '{}',
    result_revision INTEGER,
    summary TEXT NOT NULL DEFAULT '',
    failure_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX style_harness_runs_template_idx
    ON style_harness_runs (workspace_id, template_id, created_at);

CREATE UNIQUE INDEX style_harness_runs_one_running_idx
    ON style_harness_runs (workspace_id, template_id) WHERE status = 'running';
