"""Apply the shipped 0037_style_templates_and_skills.sql verbatim."""

from thoth_control_plane.operations.editor_migrations import execute_sql_file

revision = "0037"
down_revision = "0036"


def upgrade() -> None:
    execute_sql_file(__file__)
