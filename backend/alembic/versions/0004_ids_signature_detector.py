"""IDS: signature detector value

Revision ID: 0004
Revises: 0003
"""
from pathlib import Path

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None
SQL = Path(__file__).with_suffix(".sql")


def upgrade() -> None:
    for stmt in SQL.read_text().split("\n--stmt\n"):
        stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
        if stmt:
            op.execute(stmt)


def downgrade() -> None:
    op.execute("ALTER TABLE ids_detections DROP CONSTRAINT ids_detector")
    op.execute("ALTER TABLE ids_detections ADD CONSTRAINT ids_detector CHECK (detector IN ('flow_model', 'http_model', 'rule'))")
