"""Users: phone sign-up (email optional, unique phone)

Revision ID: 0007
Revises: 0006
"""
from pathlib import Path

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None
SQL = Path(__file__).with_suffix(".sql")


def upgrade() -> None:
    for stmt in SQL.read_text().split("\n--stmt\n"):
        stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
        if stmt:
            op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP INDEX ix_users_phone")
    op.execute("ALTER TABLE users ALTER COLUMN email SET NOT NULL")  # fails while phone-only users exist (intended)
