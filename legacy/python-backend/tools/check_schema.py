"""Compare the ORM models with a real Postgres database that was built from backend/db/qatra_schema.sql.

    PG_URL=postgresql://user@127.0.0.1:5544/qatra_schema python -m tools.check_schema

Prints every difference (missing/extra tables and columns, type family, nullability, foreign keys). Exit code 1 when anything differs.
The same checks run in tests/test_schema_v3.py when PG_TEST_URL is set."""
from __future__ import annotations

import os
import re
import sys

from sqlalchemy import create_engine, inspect
from sqlalchemy.dialects import postgresql

PARTITION_CHILD = re.compile(r"_(\d{4}_\d{2}|default)$")


def family(t: str) -> str:
    t = t.lower()
    if t.startswith("array") or t.endswith("[]"):
        return "array"
    if t.startswith(("varchar", "character varying", "text", "char", "bpchar", "character", "string")):
        return "text"
    for key, fam in (("uuid", "uuid"), ("bigint", "int"), ("smallint", "int"), ("integer", "int"), ("int", "int"), ("numeric", "numeric"), ("double", "numeric"),
                     ("float", "numeric"), ("real", "numeric"), ("bool", "bool"), ("timestamp", "timestamptz"), ("date", "date"), ("time", "time"), ("jsonb", "json"),
                     ("json", "json"), ("inet", "inet"), ("macaddr", "macaddr"), ("bytea", "bytea"), ("largebinary", "bytea")):
        if t.startswith(key):
            return fam
    return t


def orm_tables():
    from app.db.base import Base
    import app.models  # noqa: F401
    return Base.metadata.tables


def compare(pg_url: str) -> list[str]:
    insp = inspect(create_engine(pg_url))
    db_tables = {t for t in insp.get_table_names() if not PARTITION_CHILD.search(t) and t != "alembic_version"}
    orm = orm_tables()
    out: list[str] = []
    for t in sorted(db_tables - set(orm)):
        out.append(f"table {t}: in the SQL file, missing from the models")
    for t in sorted(set(orm) - db_tables):
        out.append(f"table {t}: in the models, not in the SQL file")
    for t in sorted(db_tables & set(orm)):
        cols = {c["name"]: c for c in insp.get_columns(t)}
        mcols = {c.name: c for c in orm[t].columns}
        for c in sorted(set(cols) - set(mcols)):
            out.append(f"{t}.{c}: in the SQL file, missing from the models")
        for c in sorted(set(mcols) - set(cols)):
            out.append(f"{t}.{c}: in the models, not in the SQL file")
        for c in sorted(set(cols) & set(mcols)):
            d, m = cols[c], mcols[c]
            mt = m.type.compile(dialect=postgresql.dialect())
            if family(str(d["type"])) != family(mt):
                out.append(f"{t}.{c}: type {str(d['type']).lower()} in SQL vs {mt.lower()} in the models")
            pk = c in {k for k in insp.get_pk_constraint(t)["constrained_columns"]}
            if not pk and bool(d["nullable"]) != bool(m.nullable):
                out.append(f"{t}.{c}: nullable={d['nullable']} in SQL vs nullable={m.nullable} in the models")
        fks = {(tuple(f["constrained_columns"]), f["referred_table"]) for f in insp.get_foreign_keys(t)}
        mfks = {(tuple(c.name for c in fk.columns), fk.referred_table.name) for fk in orm[t].foreign_key_constraints}
        for fk in sorted(fks - mfks):
            out.append(f"{t}: foreign key {fk[0]} -> {fk[1]} in SQL, missing from the models")
        for fk in sorted(mfks - fks):
            out.append(f"{t}: foreign key {fk[0]} -> {fk[1]} in the models, not in SQL")
    return out


if __name__ == "__main__":
    url = os.environ.get("PG_URL")
    if not url:
        sys.exit("set PG_URL")
    diffs = compare(url)
    print("\n".join(diffs) or "models match the SQL file")
    print(f"\n{len(diffs)} difference(s)")
    sys.exit(1 if diffs else 0)
