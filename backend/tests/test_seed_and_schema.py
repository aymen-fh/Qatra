import os
from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from app.models import Base, Crop, Device, Farm, SoilType, User, Valve, Zone
from app.seed import seed

ROOT = Path(__file__).resolve().parents[1]


async def test_seed_loads_fao_catalog_and_demo_data_and_is_idempotent(app, settings):
    async with app.state.session_factory() as db:
        await seed(db, settings)  # second run
        count = lambda m: db.scalar(select(func.count()).select_from(m))
        assert await count(Crop) == 28 and await count(SoilType) == 3 and await count(User) == 3
        assert await count(Farm) == 1 and await count(Zone) == 3 and await count(Valve) == 3 and await count(Device) == 4
        tomato = (await db.execute(select(Crop).where(Crop.code == "tomato"))).scalar_one()
        assert (tomato.stage_ini_days, tomato.stage_dev_days, tomato.stage_mid_days, tomato.stage_late_days) == (30, 40, 45, 30)
        assert (tomato.p_fraction, tomato.raw_fine, tomato.raw_medium, tomato.raw_coarse) == (0.4, 80, 60, 25)
        olive = (await db.execute(select(Crop).where(Crop.code == "olive"))).scalar_one()
        assert olive.is_perennial and olive.stage_ini_days is None and olive.kc_mid_arid == 0.7
        roles = {u.role for u in (await db.execute(select(User))).scalars()}
        assert roles == {"farmer", "admin", "super_admin"}


def test_every_table_compiles_for_postgres_and_is_in_the_migration():
    sql = (ROOT / "alembic/versions/0001_initial.sql").read_text() + (ROOT / "alembic/versions/0002_edge_sync.sql").read_text() + (ROOT / "alembic/versions/0003_irrigation_commands.sql").read_text()
    for t in Base.metadata.sorted_tables:
        CreateTable(t).compile(dialect=postgresql.dialect())
        assert f"CREATE TABLE {t.name} " in sql, t.name
    assert sql.count("CREATE TRIGGER") == 2  # audit_logs + chain_of_custody are append-only
    assert len(Base.metadata.tables) == 41


@pytest.mark.postgres
@pytest.mark.skipif(not os.getenv("POSTGRES_TEST_URL"), reason="needs a real PostgreSQL 16 (set POSTGRES_TEST_URL)")
async def test_migration_runs_on_real_postgres():
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine
    eng = create_async_engine(os.environ["POSTGRES_TEST_URL"])
    async with eng.begin() as conn:
        for f in sorted((ROOT / "alembic/versions").glob("*.sql")):
            for stmt in f.read_text().split("\n--stmt\n"):
                stmt = "\n".join(l for l in stmt.splitlines() if not l.startswith("-- GENERATED")).strip()
                if stmt:
                    await conn.execute(text(stmt))
    await eng.dispose()
