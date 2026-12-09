"""Tests for the editor database migration set, including Prompt Lab tables."""

from __future__ import annotations

import hashlib
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations" / "editor"
MIGRATION_FILES = sorted(path.name for path in MIGRATIONS.glob("*.sql"))


def migration(name: str) -> str:
    return (MIGRATIONS / name).read_text(encoding="utf-8")


def test_each_sql_file_is_one_revision_of_a_linear_alembic_chain() -> None:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS / "alembic"))
    script = ScriptDirectory.from_config(config)
    chain = list(reversed(list(script.walk_revisions())))

    assert [Path(revision.path).stem for revision in chain] == [
        Path(name).stem for name in MIGRATION_FILES
    ]
    assert [revision.revision for revision in chain] == [name[:4] for name in MIGRATION_FILES]
    assert script.get_heads() == [MIGRATION_FILES[-1][:4]]


def test_editor_migrations_stay_explicit_forward_only_sql_files() -> None:
    assert MIGRATION_FILES == [
        "0001_edit_document_revisions.sql",
        "0002_prompt_lab_foundation.sql",
        "0003_prompt_lab_ai_proposals.sql",
        "0004_advanced_timeline_foundation.sql",
        "0005_revision_bound_render_jobs.sql",
        "0006_studio_review_events.sql",
        "0007_studio_import_sources.sql",
        "0008_source_accounts.sql",
        "0009_source_account_safety.sql",
        "0010_footage.sql",
        "0011_workflow_reports.sql",
        "0012_projects_and_workflow_runs.sql",
        "0013_accounts.sql",
        "0014_project_workspaces.sql",
        "0015_metering.sql",
        "0016_billing.sql",
        "0017_studio_import_decision_reason.sql",
        "0018_footage_creator.sql",
        "0019_workflow_steps.sql",
        "0020_workflow_run_acknowledged.sql",
        "0021_render_job_frames.sql",
        "0022_user_locale.sql",
        "0023_run_listing.sql",
        "0024_studio_draft_source_run.sql",
        "0025_story_assist_prompt_stage.sql",
        "0026_access_token_creator.sql",
        "0027_narration.sql",
        "0028_style_templates.sql",
        "0029_style_script_stage.sql",
        "0030_narration_previous.sql",
        "0031_workspace_assets.sql",
        "0032_planner.sql",
        "0033_footage_library.sql",
        "0034_footage_said.sql",
        "0035_footage_relation.sql",
        "0036_stressed_voice_model.sql",
        "0037_style_templates_and_skills.sql",
        "0038_source_proxy_health.sql",
        "0039_style_harness_runs.sql",
    ]
    for name in MIGRATION_FILES:
        sql = migration(name).lower()
        assert "schema_migrations" not in sql
        assert "alembic" not in sql


def test_prompt_proposal_schema_enforces_one_active_generation_per_stage() -> None:
    sql = migration("0003_prompt_lab_ai_proposals.sql")

    assert "CREATE UNIQUE INDEX prompt_proposals_one_active_generation" in sql
    assert "WHERE status IN ('queued', 'running')" in sql


def test_prompt_proposal_tables_carry_closed_constraints_and_bounds() -> None:
    sql = " ".join(migration("0003_prompt_lab_ai_proposals.sql").split())

    for table in (
        "prompt_provider_preferences",
        "prompt_layer_locks",
        "prompt_proposals",
        "prompt_proposal_changes",
        "prompt_proposal_idempotency",
        "prompt_proposal_applications",
    ):
        assert f"CREATE TABLE {table}" in sql
    assert "PRIMARY KEY (project_id, stage_id)" in sql
    assert "PRIMARY KEY (project_id, stage_id, layer)" in sql
    assert "PRIMARY KEY (proposal_id, change_id)" in sql
    assert "PRIMARY KEY (project_id, idempotency_key)" in sql
    assert "kind TEXT NOT NULL CHECK (kind IN ('improve', 'translate'))" in sql
    assert (
        "status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', "
        "'applied', 'rejected', 'superseded'))" in sql
    )
    assert "layer TEXT NOT NULL CHECK (layer IN ('template', 'project_override'))" in sql
    assert "REFERENCES prompt_template_revisions (project_id, template_id, revision)" in sql
    assert "ownership TEXT NOT NULL CHECK (ownership = 'ai_assisted')" in sql
    assert "approval_mode TEXT NOT NULL CHECK (approval_mode = 'user_approved')" in sql
    assert (
        "(status IN ('queued', 'running') AND finished_at IS NULL) "
        "OR (status NOT IN ('queued', 'running') AND finished_at IS NOT NULL)" in sql
    )


def test_earlier_editor_migrations_remain_byte_identical() -> None:
    assert "CREATE TABLE IF NOT EXISTS prompt_template_revisions" in migration(
        "0002_prompt_lab_foundation.sql"
    )
    assert "CREATE TABLE IF NOT EXISTS edit_document_revisions" in migration(
        "0001_edit_document_revisions.sql"
    )
    assert "ALTER TABLE" not in migration("0001_edit_document_revisions.sql").upper()
    assert "ALTER TABLE" not in migration("0002_prompt_lab_foundation.sql").upper()
    assert "ALTER TABLE" not in migration("0003_prompt_lab_ai_proposals.sql").upper()
    assert "ALTER TABLE" not in migration("0004_advanced_timeline_foundation.sql").upper()
    assert "ALTER TABLE" not in migration("0005_revision_bound_render_jobs.sql").upper()


#: SHA-256 of each shipped migration with line endings normalized to LF, so a
#: checkout with CRLF endings still compares the bytes that were applied.
SHIPPED_MIGRATION_DIGESTS = {
    "0001_edit_document_revisions.sql": (
        "516d2c3a6c23bab218870ed6804a4ef534e81b4bc1bdff9f01b088b8afe87152"
    ),
    "0002_prompt_lab_foundation.sql": (
        "4defcffec2c92234974bbc038951f29392849ba1e2a66d1158b3fc18883f662b"
    ),
    "0003_prompt_lab_ai_proposals.sql": (
        "0921ce53c1d38617c69ee38ba075c94df19c78df86c62bf84a19fca2a504040e"
    ),
    "0004_advanced_timeline_foundation.sql": (
        "1b0db489c1ba358db87bbee11a46a9fcfccbd6432a0fb78d2ba3e367c0757587"
    ),
    "0005_revision_bound_render_jobs.sql": (
        "36d3d230d6949c6ac5f6e084c79cce85fcec2c485c40eb83bb56c3de8265638e"
    ),
    "0006_studio_review_events.sql": (
        "8e5ced985574bd03609b007a4691ecfd1f08281235ea175bc37e43cd318d5726"
    ),
}


def test_shipped_editor_migrations_keep_their_exact_bytes() -> None:
    for name, digest in SHIPPED_MIGRATION_DIGESTS.items():
        content = (MIGRATIONS / name).read_bytes().replace(b"\r\n", b"\n")
        assert hashlib.sha256(content).hexdigest() == digest, name


def test_studio_import_sources_are_append_only_and_bound_to_saved_revisions() -> None:
    sql = " ".join(migration("0007_studio_import_sources.sql").split())

    assert "CREATE TABLE studio_import_drafts" in sql
    assert "CREATE TABLE studio_import_decisions" in sql
    assert "UNIQUE (project_id, idempotency_key)" in sql
    assert "PRIMARY KEY (project_id, document_id, item_id)" in sql
    assert "REFERENCES edit_document_revisions (project_id, document_id, revision)" in sql
    assert (
        "FOREIGN KEY (project_id, asset_id) REFERENCES editor_assets (project_id, asset_id)" in sql
    )
    assert "CHECK ((disposition = 'attached') = (asset_id IS NOT NULL))" in sql
    for statement in ("UPDATE ", "DELETE ", "ALTER TABLE", "DROP "):
        assert statement not in sql.upper()
    for forbidden in ("source_url", "locator", "path", "http"):
        assert forbidden not in sql.lower()


def test_editor_assets_table_is_project_scoped_with_bounded_media_metadata() -> None:
    sql = " ".join(migration("0004_advanced_timeline_foundation.sql").split())

    assert "CREATE TABLE editor_assets" in sql
    assert "PRIMARY KEY (project_id, asset_id)" in sql
    assert "UNIQUE (asset_id)" in sql
    assert "kind TEXT NOT NULL CHECK (kind IN ('video', 'image', 'audio'))" in sql
    assert (
        "validation_state TEXT NOT NULL CHECK "
        "(validation_state IN ('ready', 'rejected', 'pending'))" in sql
    )
    assert "media_type TEXT NOT NULL CHECK (media_type ~ '^[a-z]+/[a-z0-9.+-]{1,64}$')" in sql
    assert (
        "duration_in_frames INTEGER CHECK "
        "(duration_in_frames IS NULL OR duration_in_frames > 0)" in sql
    )
    assert "width INTEGER CHECK (width IS NULL OR width > 0)" in sql
    assert "height INTEGER CHECK (height IS NULL OR height > 0)" in sql
    assert "fps DOUBLE PRECISION CHECK (fps IS NULL OR (fps > 0 AND fps <= 240))" in sql
    assert "checksum TEXT CHECK (checksum IS NULL OR checksum ~ '^sha256:[0-9a-f]{64}$')" in sql
    assert "provenance TEXT NOT NULL CHECK (length(btrim(provenance)) BETWEEN 1 AND 200)" in sql


def test_editor_asset_locator_is_server_only_relative_and_length_bounded() -> None:
    sql = " ".join(migration("0004_advanced_timeline_foundation.sql").split())

    assert (
        "artifact_location TEXT NOT NULL CHECK ( length(artifact_location) BETWEEN 1 AND 512" in sql
    )
    assert "artifact_location ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'" in sql
    assert "artifact_location NOT LIKE '%..%'" in sql


def test_editor_assets_index_supports_bounded_newest_first_ready_listing() -> None:
    sql = " ".join(migration("0004_advanced_timeline_foundation.sql").split())

    assert (
        "CREATE INDEX editor_assets_project_ready_created_idx ON editor_assets "
        "(project_id, created_at DESC, asset_id DESC) WHERE validation_state = 'ready'" in sql
    )


def test_upgrade_idempotency_table_binds_a_key_to_one_result_revision() -> None:
    sql = " ".join(migration("0004_advanced_timeline_foundation.sql").split())

    assert "CREATE TABLE edit_document_upgrade_idempotency" in sql
    assert "PRIMARY KEY (project_id, idempotency_key)" in sql
    assert (
        "idempotency_key TEXT NOT NULL CHECK "
        "(length(btrim(idempotency_key)) BETWEEN 1 AND 128)" in sql
    )
    assert "payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$')" in sql
    assert "result_revision INTEGER NOT NULL CHECK (result_revision > 1)" in sql
    assert (
        "FOREIGN KEY (document_id, result_revision) "
        "REFERENCES edit_document_revisions (document_id, revision)" in sql
    )


def test_advanced_timeline_migration_stores_no_capability_or_absolute_path() -> None:
    sql = migration("0004_advanced_timeline_foundation.sql").lower()

    for forbidden in ("capability", "signing", "cookie", "secret", "token", "http"):
        assert forbidden not in sql


def test_prompt_template_revisions_table_is_append_only_and_project_scoped() -> None:
    sql = migration("0002_prompt_lab_foundation.sql")

    assert "CREATE TABLE IF NOT EXISTS prompt_template_revisions" in sql
    assert "revision INTEGER NOT NULL CHECK (revision > 0)" in sql
    assert (
        "stage_id TEXT NOT NULL CHECK (stage_id IN "
        "('narrative_plan', 'visual_plan', 'caption_copy'))" in sql
    )
    assert "language TEXT NOT NULL CHECK (language ~ '^[a-z]{2}(-[A-Z]{2})?$')" in sql
    assert "body TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 12000)" in sql
    assert "PRIMARY KEY (project_id, template_id, revision)" in sql


def test_project_prompt_bindings_table_is_optimistically_versioned() -> None:
    sql = " ".join(migration("0002_prompt_lab_foundation.sql").split())

    assert "CREATE TABLE IF NOT EXISTS project_prompt_bindings" in sql
    assert "PRIMARY KEY (project_id, stage_id)" in sql
    assert (
        "FOREIGN KEY (project_id, template_id, template_revision) "
        "REFERENCES prompt_template_revisions (project_id, template_id, revision)" in sql
    )
    assert (
        "project_override TEXT CHECK (project_override IS NULL "
        "OR length(project_override) <= 12000)" in sql
    )
    assert "revision INTEGER NOT NULL CHECK (revision > 0)" in sql


def test_render_jobs_allow_exactly_one_active_render_for_the_installation() -> None:
    sql = " ".join(migration("0005_revision_bound_render_jobs.sql").split())

    assert "CREATE UNIQUE INDEX render_jobs_one_active_slot" in sql
    assert "WHERE status IN ('preparing', 'rendering', 'finalizing')" in sql
    assert "CREATE TABLE render_job_idempotency" in sql
    assert "PRIMARY KEY (project_id, idempotency_key)" in sql
    assert "payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$')" in sql
    assert (
        "CREATE INDEX render_jobs_project_history_idx ON render_jobs "
        "(project_id, created_at DESC, render_job_id DESC)" in sql
    )


def test_render_jobs_bind_one_immutable_saved_revision_and_retry_lineage() -> None:
    sql = " ".join(migration("0005_revision_bound_render_jobs.sql").split())

    assert "CREATE TABLE render_jobs" in sql
    assert "document_revision INTEGER NOT NULL CHECK (document_revision > 0)" in sql
    assert (
        "FOREIGN KEY (document_id, document_revision) "
        "REFERENCES edit_document_revisions (document_id, revision)" in sql
    )
    assert "retry_of_job_id TEXT REFERENCES render_jobs (render_job_id)" in sql
    assert "CHECK (retry_of_job_id IS NULL OR retry_of_job_id <> render_job_id)" in sql


def test_render_job_columns_carry_closed_status_progress_and_provenance_bounds() -> None:
    sql = " ".join(migration("0005_revision_bound_render_jobs.sql").split())

    assert (
        "status TEXT NOT NULL CHECK (status IN ('preparing', 'rendering', 'finalizing', "
        "'completed', 'failed', 'cancelled'))" in sql
    )
    assert (
        "progress_percent INTEGER CHECK (progress_percent IS NULL "
        "OR (progress_percent BETWEEN 0 AND 100))" in sql
    )
    assert "last_event_sequence INTEGER NOT NULL DEFAULT 0 CHECK (last_event_sequence >= 0)" in sql
    assert "template_id TEXT NOT NULL CHECK (template_id = 'vertical_text_story')" in sql
    assert "preset_id TEXT NOT NULL CHECK (preset_id = 'standard_vertical_mp4_v1')" in sql
    assert "provenance JSONB NOT NULL" in sql
    assert (
        "failure_code TEXT CHECK (failure_code IS NULL OR failure_code IN "
        "('render_asset_unavailable', 'render_bundle_invalid', 'render_deadline_exceeded', "
        "'render_dispatch_failed', 'render_engine_failed', 'render_output_invalid', "
        "'render_storage_failed', 'renderer_unavailable'))" in sql
    )


def test_render_job_terminal_rows_close_timestamps_codes_and_output_together() -> None:
    sql = " ".join(migration("0005_revision_bound_render_jobs.sql").split())

    assert (
        "CHECK ( (status IN ('preparing', 'rendering', 'finalizing') AND finished_at IS NULL) "
        "OR (status NOT IN ('preparing', 'rendering', 'finalizing') "
        "AND finished_at IS NOT NULL) )" in sql
    )
    assert "CHECK ((status = 'failed') = (failure_code IS NOT NULL))" in sql
    assert (
        "CHECK ( (status = 'completed' AND output_relative_path IS NOT NULL "
        "AND output_media_type IS NOT NULL AND output_size_bytes IS NOT NULL "
        "AND output_checksum IS NOT NULL) OR (status <> 'completed' "
        "AND output_relative_path IS NULL AND output_media_type IS NULL "
        "AND output_size_bytes IS NULL AND output_checksum IS NULL) )" in sql
    )


def test_render_job_output_projection_is_one_relative_validated_mp4() -> None:
    sql = " ".join(migration("0005_revision_bound_render_jobs.sql").split())

    assert (
        "output_relative_path TEXT CHECK ( output_relative_path IS NULL "
        "OR ( length(output_relative_path) BETWEEN 1 AND 512 "
        "AND output_relative_path ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' "
        "AND output_relative_path NOT LIKE '%..%' ) )" in sql
    )
    assert (
        "output_media_type TEXT CHECK (output_media_type IS NULL "
        "OR output_media_type = 'video/mp4')" in sql
    )
    assert (
        "output_size_bytes BIGINT CHECK (output_size_bytes IS NULL OR output_size_bytes > 0)" in sql
    )
    assert (
        "output_checksum TEXT CHECK (output_checksum IS NULL "
        "OR output_checksum ~ '^sha256:[0-9a-f]{64}$')" in sql
    )
    assert "artifacts_cleaned_at TIMESTAMPTZ" in sql


def test_render_job_migration_stores_no_secret_endpoint_or_absolute_path() -> None:
    sql = migration("0005_revision_bound_render_jobs.sql").lower()

    for forbidden in ("secret", "token", "cookie", "credential", "password", "http", "queue"):
        assert forbidden not in sql


def test_studio_review_events_are_one_append_only_revision_bound_table() -> None:
    sql = " ".join(migration("0006_studio_review_events.sql").split())

    assert sql.count("CREATE TABLE") == 1
    assert "CREATE TABLE studio_review_events" in sql
    assert (
        "CREATE UNIQUE INDEX edit_document_revisions_project_document_revision_key "
        "ON edit_document_revisions (project_id, document_id, revision)" in sql
    )
    assert (
        "FOREIGN KEY (project_id, document_id, revision) "
        "REFERENCES edit_document_revisions (project_id, document_id, revision)" in sql
    )
    assert "UNIQUE (project_id, document_id, operation_id)" in sql
    assert "request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$')" in sql
    for statement in ("UPDATE ", "DELETE ", "ALTER TABLE", "DROP "):
        assert statement not in sql.upper()


def test_studio_review_events_close_kind_specific_columns() -> None:
    sql = " ".join(migration("0006_studio_review_events.sql").split())

    assert "event_kind TEXT NOT NULL CHECK (event_kind IN ('comment', 'decision'))" in sql
    assert (
        "decision TEXT CHECK (decision IS NULL OR decision IN ('approved', 'changes_requested'))"
        in sql
    )
    assert "frame INTEGER CHECK (frame IS NULL OR frame >= 0)" in sql
    assert (
        "comment_text TEXT CHECK (comment_text IS NULL "
        "OR length(btrim(comment_text)) BETWEEN 1 AND 2000)" in sql
    )
    assert "reason TEXT CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 2000)" in sql
    assert (
        "(event_kind = 'comment' AND comment_text IS NOT NULL "
        "AND decision IS NULL AND reason IS NULL) "
        "OR (event_kind = 'decision' AND decision IS NOT NULL "
        "AND comment_text IS NULL AND frame IS NULL)" in sql
    )
    assert "actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'service'))" in sql


def test_studio_review_listing_indexes_follow_each_kinds_order() -> None:
    sql = " ".join(migration("0006_studio_review_events.sql").split())

    assert (
        "CREATE INDEX studio_review_comments_idx ON studio_review_events "
        "(project_id, document_id, created_at, event_id) WHERE event_kind = 'comment'" in sql
    )
    assert (
        "CREATE INDEX studio_review_decisions_idx ON studio_review_events "
        "(project_id, document_id, created_at DESC, event_id DESC) "
        "WHERE event_kind = 'decision'" in sql
    )


def test_studio_review_migration_stores_no_secret_path_or_workflow_approval() -> None:
    sql = migration("0006_studio_review_events.sql").lower()

    for forbidden in ("secret", "token", "cookie", "http", "workflow", "approval_id", "path"):
        assert forbidden not in sql


def test_source_accounts_keep_secrets_sealed_and_proxies_dedicated() -> None:
    sql = " ".join(migration("0008_source_accounts.sql").split())

    for table in ("source_account_policies", "source_proxies", "source_accounts"):
        assert f"CREATE TABLE {table}" in sql
    assert "cookies_ciphertext BYTEA NOT NULL" in sql
    assert "proxy_ciphertext BYTEA NOT NULL" in sql
    assert "proxy_id UUID UNIQUE REFERENCES source_proxies (id) ON DELETE RESTRICT" in sql
    assert "fingerprint TEXT NOT NULL UNIQUE" in sql
    assert "UNIQUE (platform, label)" in sql
    assert "CHECK (mode IN ('anonymous', 'fallback', 'always'))" in sql
    for clear in ("cookie_value", "password", "proxy_url"):
        assert clear not in sql.lower()


def test_source_account_safety_adds_budget_engine_profile_fields() -> None:
    sql = " ".join(migration("0009_source_account_safety.sql").split())

    assert "ADD COLUMN daily_budget INTEGER" in sql
    assert "CHECK (engine IN ('patchright', 'camoufox'))" in sql
    assert "ADD COLUMN locale TEXT NOT NULL DEFAULT 'id-ID'" in sql
    assert "ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta'" in sql
    assert "fingerprint_ciphertext BYTEA" in sql
    assert "CREATE TABLE source_account_usage" in sql
    assert "REFERENCES source_accounts (id) ON DELETE CASCADE" in sql
    assert "GREATEST(min_spacing_seconds, 600)" in sql
    for clear in ("fingerprint_json", "user_agent", "cookie_value"):
        assert clear not in sql.lower()


def test_a_fresh_database_adopts_no_legacy_revision_across_the_whole_chain() -> None:
    # CI run 38528116831: a fresh database (no Alembic version) crashed on 0009 with KeyError,
    # since only the pre-Alembic revisions have a marker table.
    from thoth_control_plane.operations.editor_migrations import _legacy_revision

    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS / "alembic"))
    chain = [
        r.revision for r in reversed(list(ScriptDirectory.from_config(config).walk_revisions()))
    ]

    assert _legacy_revision(set(), chain) is None
    assert _legacy_revision({"edit_document_revisions"}, chain) == "0001"


def test_workflow_steps_table_is_closed_and_runs_without_a_run_row() -> None:
    sql = " ".join(migration("0019_workflow_steps.sql").split())

    assert "CREATE TABLE workflow_steps" in sql
    assert "workflow_id TEXT NOT NULL" in sql
    assert "seq BIGSERIAL PRIMARY KEY" in sql
    assert "attempt INTEGER NOT NULL CHECK (attempt >= 1)" in sql
    assert (
        "stage TEXT NOT NULL CHECK (stage IN ('source', 'attribution', 'footage', 'assembly'))"
        in sql
    )
    assert (
        "kind TEXT NOT NULL CHECK "
        "(kind IN ('info', 'progress', 'wait', 'done', 'warning', 'error'))" in sql
    )
    assert "params JSONB CHECK (params IS NULL OR length(params::text) <= 1024)" in sql
    assert "CREATE INDEX workflow_steps_workflow ON workflow_steps (workflow_id, seq)" in sql
    # The run row is written only after Temporal accepts the start, so a foreign key
    # would drop the first activity's step (spec 2026-10-25, section 4).
    assert "REFERENCES" not in sql
    for forbidden in ("secret", "token", "cookie", "http"):
        assert forbidden not in sql.lower()


def test_workflow_run_acknowledged_adds_one_column_and_the_failure_partial_index() -> None:
    sql = " ".join(migration("0020_workflow_run_acknowledged.sql").split())

    assert "ALTER TABLE workflow_runs ADD COLUMN acknowledged_at TIMESTAMPTZ" in sql
    assert (
        "CREATE INDEX workflow_runs_unacknowledged_failures ON workflow_runs "
        "(actor_type, actor_id, updated_at DESC) "
        "WHERE status = 'failed' AND acknowledged_at IS NULL" in sql
    )
    assert sql.count("ALTER TABLE") == 1
    assert "CREATE TABLE" not in sql


def test_render_job_frames_add_four_bounded_nullable_columns() -> None:
    sql = " ".join(migration("0021_render_job_frames.sql").split())

    assert sql.count("ALTER TABLE") == 1
    assert "ALTER TABLE render_jobs" in sql
    for column in ("rendered_frames", "encoded_frames", "total_frames", "render_stage"):
        assert f"ADD COLUMN {column}" in sql
    assert "NOT NULL" not in sql  # an older renderer reports no frames at all
    assert "render_stage IN ('preparing', 'rendering', 'encoding', 'uploading')" in sql


def test_user_locale_adds_one_nullable_checked_column() -> None:
    sql = " ".join(migration("0022_user_locale.sql").split())

    assert sql.count("ALTER TABLE") == 1
    assert "ALTER TABLE users ADD COLUMN locale TEXT" in sql
    assert "locale IN ('en', 'id')" in sql
    assert "NOT NULL" not in sql  # NULL until the user chooses: the browser language decides


def test_run_listing_adds_three_nullable_columns_and_the_actor_index() -> None:
    sql = " ".join(migration("0023_run_listing.sql").split())

    assert sql.count("ALTER TABLE") == 1
    for column in ("title", "owner_handle", "post_card_location"):
        assert f"ADD COLUMN {column} TEXT" in sql
    assert "NOT NULL" not in sql  # NULL until the source report is read
    assert (
        "CREATE INDEX workflow_runs_actor ON workflow_runs"
        " (actor_type, actor_id, created_at DESC, workflow_id DESC)" in sql
    )


def test_studio_draft_source_run_adds_one_nullable_column() -> None:
    sql = " ".join(migration("0024_studio_draft_source_run.sql").split())

    assert sql.count("ALTER TABLE studio_import_drafts") == 1
    assert "ADD COLUMN source_workflow_id TEXT" in sql
    assert "NOT NULL" not in sql  # drafts made before it, or not from a run, have none


def test_story_assist_joins_every_prompt_stage_check() -> None:
    sql = " ".join(migration("0025_story_assist_prompt_stage.sql").split())

    assert sql.count("DROP CONSTRAINT") == 6
    assert sql.count("'caption_copy', 'story_assist'") == 6


def test_workflow_reports_keep_exact_content_and_a_queryable_body() -> None:
    sql = " ".join(migration("0011_workflow_reports.sql").split())

    assert "CREATE TABLE workflow_reports" in sql
    assert "location TEXT PRIMARY KEY" in sql
    assert "content TEXT NOT NULL" in sql
    assert "CREATE FUNCTION workflow_report_body(content TEXT) RETURNS JSONB" in sql
    assert "LANGUAGE plpgsql IMMUTABLE" in sql
    assert "EXCEPTION WHEN others THEN RETURN NULL" in sql
    assert r"RETURN regexp_replace(content, '(?<!\\)((?:\\\\)*)\\u0000', '\1', 'g')::jsonb;" in sql
    assert "body JSONB GENERATED ALWAYS AS (workflow_report_body(content)) STORED" in sql
    assert "created_at TIMESTAMPTZ NOT NULL DEFAULT now()" in sql
    assert "updated_at TIMESTAMPTZ NOT NULL DEFAULT now()" in sql
    assert (
        "kind IN ('source_report', 'original_source_report', 'source_attribution', 'content_set')"
        in sql
    )
    assert "CREATE INDEX workflow_reports_workflow ON workflow_reports (workflow_id, kind)" in sql


def test_narration_joins_every_prompt_stage_check() -> None:
    sql = " ".join(migration("0027_narration.sql").split())

    assert sql.count("DROP CONSTRAINT") == 6
    assert sql.count("'story_assist', 'narration_script'") == 6


def test_source_proxy_health_only_adds_nullable_columns() -> None:
    """Accounts page full management (spec 2026-11-30): three proxy check columns and the
    cooldown start, all nullable, so images before 0038 keep working."""
    sql = " ".join(migration("0038_source_proxy_health.sql").split())
    for column in ("last_check_at TIMESTAMPTZ", "last_check_result TEXT", "last_check_source TEXT"):
        assert f"ALTER TABLE source_proxies ADD COLUMN {column};" in sql
    assert "ALTER TABLE source_accounts ADD COLUMN cooldown_started_at TIMESTAMPTZ;" in sql
    assert "NOT NULL" not in sql and "DROP TABLE" not in sql and "DROP COLUMN" not in sql
    # The outcome check widens to take a refused proxy.
    assert "ADD CONSTRAINT source_accounts_last_outcome_check" in sql
    assert "'proxy_failed'" in sql
    # The new text columns are closed, as the store's literals are.
    assert "CHECK (last_check_result IN ('ok', 'auth_failed', 'unreachable', 'timeout'))" in sql
    assert "CHECK (last_check_source IN ('test', 'acquisition'))" in sql


def test_style_templates_and_skills_are_additive_with_closed_checks() -> None:
    """Style templates slice 1 (spec 2026-11-29, 3): one nullable column, three new tables whose
    CHECKs the stores mirror."""
    sql = " ".join(migration("0037_style_templates_and_skills.sql").split())

    assert "ALTER TABLE style_templates ADD COLUMN archived_at TIMESTAMPTZ;" in sql
    for table in ("workspace_skills", "gallery_items", "gallery_publish_requests"):
        assert f"CREATE TABLE {table}" in sql
    assert sql.count("REFERENCES workspaces(workspace_id)") == 3
    assert (
        "origin TEXT NOT NULL DEFAULT 'custom' CHECK (origin IN ('built_in', 'custom', 'gallery'))"
        in sql
    )
    assert "targets JSONB NOT NULL DEFAULT '[\"narration_script\"]'" in sql
    assert "UNIQUE (workspace_id, slug)" in sql
    assert sql.count("kind TEXT NOT NULL CHECK (kind IN ('style_template', 'skill'))") == 2
    assert "PRIMARY KEY (gallery_id, version)" in sql
    assert "status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined'))" in sql
    assert "DROP" not in sql and "DELETE" not in sql and "UPDATE" not in sql  # purely additive


def test_0039_allows_one_running_harness_run_per_template() -> None:
    sql = " ".join(migration("0039_style_harness_runs.sql").lower().split())
    assert (
        "create unique index style_harness_runs_one_running_idx on style_harness_runs "
        "(workspace_id, template_id) where status = 'running'"
    ) in sql
