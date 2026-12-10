"""Imports the JSON written by ml/benchmarks/run_benchmark.py into `inference_benchmarks` (one row per model run, tagged edge|cloud)."""
from datetime import datetime, timezone

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import InferenceBenchmark, MLModel


class Run(BaseModel):
    purpose: str = Field(pattern="^(ids_http|ids_flow|irrigation)$")
    version: str | None = Field(default=None, max_length=40)
    samples: int = Field(gt=0, le=10_000_000)
    latency_ms_p50: float = Field(ge=0)
    latency_ms_p95: float = Field(ge=0)
    accuracy: float | None = Field(default=None, ge=0, le=1)
    f1_macro: float | None = Field(default=None, ge=0, le=1)
    cpu_pct: float | None = Field(default=None, ge=0, le=100000)
    ram_mb: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=1000)


class BenchmarkResult(BaseModel):
    location: str = Field(pattern="^(edge|cloud)$")
    run_at: datetime | None = None
    host: dict = Field(default_factory=dict)
    runs: list[Run] = Field(min_length=1, max_length=20)


async def ingest(db: AsyncSession, res: BenchmarkResult) -> list[InferenceBenchmark]:
    out = []
    for r in res.runs:
        q = select(MLModel).where(MLModel.purpose == r.purpose)
        models = (await db.execute(q.order_by(MLModel.is_active.desc(), MLModel.trained_at.desc()))).scalars().all()
        m = next((x for x in models if r.version and x.version.lstrip("v").startswith(r.version.lstrip("v"))), None) or (models[0] if models else None)
        if m is None:
            raise ValueError(f"no registered model for {r.purpose}")
        host = (res.host or {}).get("description") or (res.host or {}).get("machine") or ""
        row = InferenceBenchmark(model_id=m.id, location=res.location, samples=r.samples, latency_ms_p50=r.latency_ms_p50, latency_ms_p95=r.latency_ms_p95, accuracy=r.accuracy,
                                 f1_macro=r.f1_macro, cpu_pct=r.cpu_pct, ram_mb=r.ram_mb, run_at=(res.run_at or datetime.now(timezone.utc)),
                                 notes=" | ".join(x for x in (r.notes, host) if x)[:1000] or None)
        db.add(row)
        out.append(row)
    await db.flush()
    return out
