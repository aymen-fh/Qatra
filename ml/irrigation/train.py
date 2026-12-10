"""Train + evaluate + export the irrigation models.
    ml/.venv/bin/python train.py [--zones 30 --days 240 --trees 60 --seed 42 --out models]
Baselines: FAO rule-based forecast and Linear Regression / Logistic Regression; main model: Random Forest (as in the project document)."""
import argparse
import hashlib
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import sklearn
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import simulator
from qatra_edge.features import FEATURES, HORIZONS
from qatra_edge.forecast import CLASSES, decide, rule_forecast

HERE = Path(__file__).resolve().parent


def reg_metrics(Y, P) -> dict:
    return {f"+{h}h": {"mae": round(float(mean_absolute_error(Y[:, i], P[:, i])), 3), "rmse": round(float(np.sqrt(mean_squared_error(Y[:, i], P[:, i]))), 3),
                       "r2": round(float(r2_score(Y[:, i], P[:, i])), 4)} for i, h in enumerate(HORIZONS)}


def cls_metrics(y, p) -> dict:
    return {"accuracy": round(float(accuracy_score(y, p)), 4), "f1_macro": round(float(f1_score(y, p, average="macro", labels=list(CLASSES))), 4),
            "confusion_matrix": {"labels": list(CLASSES), "matrix": confusion_matrix(y, p, labels=list(CLASSES)).tolist()}}


def rule_predictions(ds, idx):
    ti, ei, ci = FEATURES.index("taw"), FEATURES.index("etc"), FEATURES.index("theta_crit")
    P, C = [], []
    for row, h in zip(ds.X[idx], ds.hour[idx]):
        f = rule_forecast(row[0], {"taw": row[ti], "etc": row[ei], "hour": h})
        P.append(f)
        C.append(decide(row[0], row[ci], f))
    return np.asarray(P), np.asarray(C)


def run(zones=30, days=240, trees=40, seed=42, out: Path | None = None, version="v1") -> dict:
    t0 = time.time()
    ds = simulator.generate(zones, days, seed)
    tr, te = next(GroupShuffleSplit(1, test_size=0.2, random_state=seed).split(ds.X, groups=ds.groups))  # whole zones held out: no leakage
    Xtr, Xte, Ytr, Yte, ctr, cte = ds.X[tr], ds.X[te], ds.Y[tr], ds.Y[te], ds.y_cls[tr], ds.y_cls[te]
    lr = LinearRegression().fit(Xtr, Ytr)
    rf = RandomForestRegressor(n_estimators=trees, max_depth=12, min_samples_leaf=15, n_jobs=-1, random_state=seed).fit(Xtr, Ytr)
    lc = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced")).fit(Xtr, ctr)
    rc = RandomForestClassifier(n_estimators=trees, max_depth=12, min_samples_leaf=15, class_weight="balanced_subsample", n_jobs=-1, random_state=seed).fit(Xtr, ctr)
    rule_P, rule_C = rule_predictions(ds, te)
    ci = FEATURES.index("theta_crit")
    hybrid_C = np.asarray([decide(r[0], r[ci], list(f)) for r, f in zip(Xte, rf.predict(Xte))])  # decision = FAO threshold rule on the RF forecast
    classes, counts = np.unique(ds.y_cls, return_counts=True)
    metrics = {
        "regression": {"rule_based_fao": reg_metrics(Yte, rule_P), "linear_regression": reg_metrics(Yte, lr.predict(Xte)), "random_forest": reg_metrics(Yte, rf.predict(Xte))},
        "classification": {"rule_based_fao": cls_metrics(cte, rule_C), "logistic_regression": cls_metrics(cte, lc.predict(Xte)), "random_forest_classifier": cls_metrics(cte, rc.predict(Xte)),
                           "hybrid_rf_forecast_plus_fao_rule": cls_metrics(cte, hybrid_C)},
        "feature_importance_rf_regressor": {n: round(float(v), 4) for n, v in sorted(zip(FEATURES, rf.feature_importances_), key=lambda kv: -kv[1])},
        "dataset": {"source": "simulator.py (FAO-24 water balance, Tripoli-like climate, DHT11-like noise)", "zones": zones, "days_per_zone": days, "rows": int(len(ds.X)),
                    "train_rows": int(len(tr)), "test_rows": int(len(te)), "test_zones_held_out": int(len(set(ds.groups[te]))),
                    "class_counts": dict(zip(map(str, classes), map(int, counts))), "seed": seed},
        "limits": "Trained on SIMULATED data only. Targets are counterfactual (no irrigation, no rain). Retrain on real readings when enough are collected.",
    }
    bundle = {"regressor": rf, "classifier": rc, "features": FEATURES, "horizons": list(HORIZONS), "classes": list(rc.classes_),
              "sklearn_version": sklearn.__version__, "version": version, "algorithm": "random_forest",
              "trained_at": datetime.now(timezone.utc).isoformat()}
    result = {"metrics": metrics, "bundle": bundle, "train_seconds": round(time.time() - t0, 1)}
    if out is not None:
        out.mkdir(parents=True, exist_ok=True)
        path = out / f"irrigation_rf_{version}.joblib"
        joblib.dump(bundle, path, compress=3)
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        result.update(path=str(path), sha256=sha, size_kb=round(path.stat().st_size / 1024))
        (out / f"irrigation_rf_{version}.json").write_text(json.dumps({"sha256": sha, "sklearn_version": sklearn.__version__, "metrics": metrics}, indent=2, ensure_ascii=False))
    return result


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--zones", type=int, default=30); ap.add_argument("--days", type=int, default=240)
    ap.add_argument("--trees", type=int, default=40); ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", default=str(HERE / "models")); ap.add_argument("--version", default="v1")
    a = ap.parse_args()
    r = run(a.zones, a.days, a.trees, a.seed, Path(a.out), a.version)
    m = r["metrics"]
    print(f"trained in {r['train_seconds']} s, model {r['size_kb']} KB, sha256 {r['sha256']}")
    print("dataset:", m["dataset"]["rows"], "rows, classes", m["dataset"]["class_counts"])
    for h in ("+1h", "+6h", "+12h"):
        print(h, "MAE  rule %.2f | LR %.2f | RF %.2f" % tuple(m["regression"][k][h]["mae"] for k in ("rule_based_fao", "linear_regression", "random_forest")))
    for k, v in m["classification"].items():
        print("class", k, "acc", v["accuracy"], "f1", v["f1_macro"])
    print("top features:", list(m["feature_importance_rf_regressor"])[:6])
