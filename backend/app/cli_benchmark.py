"""Import a benchmark result (edge or cloud):  python -m app.cli_benchmark --file result_edge.json"""
import argparse
import asyncio
import json

from app.core.config import get_settings
from app.db.session import make_engine, make_session_factory
from app.services.benchmarks import BenchmarkResult, ingest


async def _main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True)
    a = ap.parse_args()
    s = get_settings()
    engine = make_engine(s.database_url)
    async with make_session_factory(engine)() as db:
        rows = await ingest(db, BenchmarkResult(**json.load(open(a.file))))
        await db.commit()
        print(f"imported {len(rows)} benchmark rows")
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(_main())
