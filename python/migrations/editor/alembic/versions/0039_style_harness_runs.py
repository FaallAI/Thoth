"""Apply the shipped 0039_style_harness_runs.sql verbatim."""

from thoth_control_plane.operations.editor_migrations import execute_sql_file

revision = "0039"
down_revision = "0038"


def upgrade() -> None:
    execute_sql_file(__file__)
