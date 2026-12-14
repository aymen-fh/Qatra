"""Sensors: water_level kind (tank level sensor)

Revision ID: 0006
Revises: 0005
"""
from pathlib import Path

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None
SQL = Path(__file__).with_suffix(".sql")


def upgrade() -> None:
    for stmt in SQL.read_text().split("\n--stmt\n"):
        stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
        if stmt:
            op.execute(stmt)


def downgrade() -> None:
    op.execute("ALTER TABLE sensors DROP CONSTRAINT sensor_kind")
    op.execute("ALTER TABLE sensors ADD CONSTRAINT sensor_kind CHECK (kind IN ('soil_moisture', 'air_temperature', 'air_humidity', 'flow'))")
