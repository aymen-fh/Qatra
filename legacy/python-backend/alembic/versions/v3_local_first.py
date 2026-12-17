"""v3 local-first schema: the whole database becomes db/qatra_schema.sql (43 tables, triggers, functions, views, roles, seed rows).

Revision ID: v3_local_first
Revises: (none: the 0001-0007 chain was replaced)

The v2 tables (zones, irrigation_commands, edge sync, tank sensor ...) have no 1:1 equivalent, and v2 only ever held demo data, so this is the ONLY migration
(the old 0001-0007 chain is gone). On a database that still has v2 tables (alembic_version 0007) it refuses to run unless QATRA_V3_RESET=yes is set (it then drops every
v2 table first). On an empty database it simply creates the v3 schema. Fresh installs therefore always equal db/qatra_schema.sql."""
import os
import re
from pathlib import Path

from alembic import op
from sqlalchemy import text

revision = "v3_local_first"
down_revision = None
branch_labels = None
depends_on = None
SCHEMA = Path(__file__).resolve().parents[2] / "db" / "qatra_schema.sql"


def upgrade() -> None:
    conn = op.get_bind()
    old = [r[0] for r in conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'alembic_version'"))]
    if old:
        if os.getenv("QATRA_V3_RESET") != "yes":
            raise RuntimeError("v2 tables found (%d). v3 replaces them (demo data is not converted). Back up, then re-run with QATRA_V3_RESET=yes." % len(old))
        for v in [r[0] for r in conn.execute(text("SELECT viewname FROM pg_views WHERE schemaname = 'public'"))]:
            conn.execute(text(f'DROP VIEW IF EXISTS "{v}" CASCADE'))
        for t in old:
            conn.execute(text(f'DROP TABLE IF EXISTS "{t}" CASCADE'))
    sql = re.sub(r"^\s*(BEGIN|COMMIT);\s*$", "", SCHEMA.read_text(), flags=re.M)
    conn.exec_driver_sql(sql.replace("%", "%%"))  # one multi-statement script (DO blocks and function bodies contain ";" and "%"; psycopg wants "%" doubled)


def downgrade() -> None:
    raise RuntimeError("v3 has no downgrade: restore the pg_dump taken before the upgrade")
