"""Register a trained model: copies it into MODELS_DIR, stores its SHA-256 and marks it active for the edge.
    python -m app.cli_models --file ml/irrigation/models/irrigation_rf_v1.joblib --purpose irrigation --version v1 --algorithm random_forest --metrics ml/irrigation/models/irrigation_rf_v1.json --activate"""
import argparse
import asyncio
import hashlib
import json
import shutil
from pathlib import Path

from sqlalchemy import update

from app.core.config import Settings, get_settings
from app.db.base import utcnow
from app.db.session import make_engine, make_session_factory
from app.models import MLModel


async def register(db, s: Settings, file: Path, purpose: str, version: str, algorithm: str, metrics: dict | None, activate: bool, targets=("edge", "cloud")) -> MLModel:
    models = Path(s.models_dir)
    models.mkdir(parents=True, exist_ok=True)
    dest = models / f"{purpose}_{version}{file.suffix}"
    shutil.copyfile(file, dest)
    m = MLModel(purpose=purpose, algorithm=algorithm, version=version, file_path=str(dest), sha256=hashlib.sha256(dest.read_bytes()).hexdigest(),
                metrics=metrics, trained_at=utcnow(), is_active=False, deployed_targets=list(targets))
    db.add(m)
    await db.commit()
    if activate:
        await db.execute(update(MLModel).where(MLModel.purpose == purpose).values(is_active=False))
        m.is_active = True
        await db.commit()
    return m


async def _main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True); ap.add_argument("--purpose", required=True, choices=["irrigation", "ids_flow", "ids_http"])
    ap.add_argument("--version", required=True); ap.add_argument("--algorithm", default="random_forest")
    ap.add_argument("--metrics"); ap.add_argument("--activate", action="store_true")
    a = ap.parse_args()
    s = get_settings()
    eng = make_engine(s.database_url)
    metrics = json.loads(Path(a.metrics).read_text()).get("metrics") if a.metrics else None
    async with make_session_factory(eng)() as db:
        m = await register(db, s, Path(a.file), a.purpose, a.version, a.algorithm, metrics, a.activate)
        print("registered", m.id, m.sha256, "active" if a.activate else "inactive")
    await eng.dispose()


if __name__ == "__main__":
    asyncio.run(_main())
