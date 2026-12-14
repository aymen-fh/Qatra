"""Alerts: help_request kind (farmer asks the admin for help)

Revision ID: 0005
Revises: 0004
"""
from pathlib import Path

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None
SQL = Path(__file__).with_suffix(".sql")


def upgrade() -> None:
    for stmt in SQL.read_text().split("\n--stmt\n"):
        stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
        if stmt:
            op.execute(stmt)


def downgrade() -> None:
    op.execute("ALTER TABLE alerts DROP CONSTRAINT alert_kind")
    op.execute("ALTER TABLE alerts ADD CONSTRAINT alert_kind CHECK (kind IN ('low_moisture', 'sensor_offline', 'abnormal_value', 'pump_fault', 'valve_fault', 'irrigation_failed', 'security'))")
