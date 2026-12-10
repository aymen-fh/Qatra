"""Soil-moisture forecast: FAO rule-based fallback + the trained RandomForest model (hash-verified before loading)."""
import hashlib
import json
from pathlib import Path

from qatra_edge import fao
from qatra_edge.features import FEATURES, HORIZONS

CLASSES = ("no_need", "within_hours", "immediate")


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def rule_forecast(theta_now: float, ctx: dict) -> list[float]:
    """Pure FAO physics: moisture falls by hourly ETc / TAW (no irrigation, no rain). Used as fallback and as the baseline in the report."""
    taw, etc, hour = ctx["taw"], ctx["etc"], ctx["hour"]
    out, depletion = [], 0.0
    for h in range(max(HORIZONS)):
        depletion += fao.hourly_etc_mm(etc, (hour + h) % 24)
        if (h + 1) in HORIZONS:
            out.append(max(0.0, theta_now - depletion / taw * 100.0))
    return out


def decide(theta_now: float, crit: float, forecast: list[float]) -> str:
    if theta_now <= crit:
        return "immediate"
    return "within_hours" if min(forecast) <= crit else "no_need"


def hours_to_threshold(theta_now: float, crit: float, forecast: list[float]) -> float | None:
    """First time the (piecewise-linear) forecast crosses theta_crit; 0 if already below, None if not within the horizon."""
    if theta_now <= crit:
        return 0.0
    pts = [(0.0, theta_now)] + list(zip(HORIZONS, forecast))
    for (h0, v0), (h1, v1) in zip(pts, pts[1:]):
        if v1 <= crit:
            return h0 + (h1 - h0) * (v0 - crit) / (v0 - v1) if v0 != v1 else h1
    return None


class IrrigationModel:
    """Loads a joblib bundle ONLY after its SHA-256 matches the expected value (joblib is pickle: loading an unverified file can run code)."""

    def __init__(self, path: str, expected_sha256: str):
        actual = sha256_file(path)
        if actual != expected_sha256:
            raise ValueError(f"model hash mismatch: expected {expected_sha256[:12]}..., file is {actual[:12]}...")
        import joblib
        import sklearn
        bundle = joblib.load(path)
        if bundle["features"] != FEATURES:
            raise ValueError("model was trained with a different feature list")
        self.sklearn_trained = bundle.get("sklearn_version")
        self.sklearn_now = sklearn.__version__
        self.reg, self.clf, self.version = bundle["regressor"], bundle["classifier"], bundle.get("version", "?")
        self.classes = list(self.clf.classes_)
        self.sha256 = actual

    def predict(self, vec: list[float]) -> dict:
        import numpy as np
        x = np.asarray([vec], dtype=float)
        theta = [float(v) for v in self.reg.predict(x)[0]]
        proba = self.clf.predict_proba(x)[0]
        i = int(proba.argmax())
        return {"theta": theta, "decision": self.classes[i], "confidence": float(proba[i]), "proba": dict(zip(self.classes, map(float, proba)))}


def load_active_model(models_dir: str) -> IrrigationModel | None:
    """`models/active.json` = {"path": "...joblib", "sha256": "..."}; returns None (=> rule-based fallback) when absent or invalid."""
    meta = Path(models_dir) / "active.json"
    if not meta.exists():
        return None
    m = json.loads(meta.read_text())
    return IrrigationModel(str(Path(models_dir) / m["path"]), m["sha256"])
