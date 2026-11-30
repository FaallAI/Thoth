"""Apply the shipped 0038_source_proxy_health.sql verbatim."""

from thoth_control_plane.operations.editor_migrations import execute_sql_file

revision = "0038"
down_revision = "0037"


def upgrade() -> None:
    execute_sql_file(__file__)
