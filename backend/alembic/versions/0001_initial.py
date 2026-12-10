"""initial schema (sections 7.1-7.4 of the spec)

Revision ID: 0001
Revises:
"""
from pathlib import Path

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

SQL = Path(__file__).with_suffix(".sql")

# TimescaleDB is optional: if the extension is missing the table stays a plain table
# (the spec's fallback is monthly native partitions, to be added in the hardening phase).
TIMESCALE = """
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS timescaledb;
  PERFORM create_hypertable('sensor_readings', 'recorded_at', if_not_exists => TRUE);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'TimescaleDB not available (%), sensor_readings stays a regular table', SQLERRM;
END $$
"""


def upgrade() -> None:
    for stmt in SQL.read_text().split("\n--stmt\n"):
        stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
        if stmt:
            op.execute(stmt)
    op.execute(TIMESCALE)


def downgrade() -> None:
    raise NotImplementedError("initial schema: drop the database instead")
