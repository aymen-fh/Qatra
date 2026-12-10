"""Train + evaluate + export the network-flow detector (random forest -> JSON, pure-Python inference).
    ml/.venv/bin/python ml/ids/train_flow.py [--n 20000 --trees 30 --depth 9 --seed 11]"""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import _backend_path  # noqa: F401
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

import flow_traffic
from app.ids.flow_model import FEATURES, FlowModel

CLASSES = flow_traffic.CLASSES


def metrics(y, p) -> dict:
    rep = classification_report(y, p, labels=CLASSES, output_dict=True, zero_division=0)
    return {"per_class": {c: {k: round(rep[c][k], 4) for k in ("precision", "recall", "f1-score", "support")} for c in CLASSES}, "accuracy": round(rep["accuracy"], 4),
            "f1_macro": round(rep["macro avg"]["f1-score"], 4), "confusion_matrix": {"labels": CLASSES, "matrix": confusion_matrix(y, p, labels=CLASSES).tolist()}}


def export_tree(est, rf_classes, class_order) -> dict:
    t = est.tree_
    v = t.value[:, 0, :]
    v = v / v.sum(axis=1, keepdims=True)
    idx = [list(rf_classes).index(c) if c in rf_classes else None for c in class_order]  # sub-trees use the forest's class order
    leaf_v = [[round(float(row[i]), 4) if i is not None else 0.0 for i in idx] for row in v]
    return {"f": [int(x) for x in t.feature], "t": [round(float(x), 4) for x in t.threshold], "l": [int(x) for x in t.children_left], "r": [int(x) for x in t.children_right], "v": leaf_v}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20000); ap.add_argument("--trees", type=int, default=30); ap.add_argument("--depth", type=int, default=9)
    ap.add_argument("--seed", type=int, default=11); ap.add_argument("--out", default=str(Path(__file__).parent / "models"))
    a = ap.parse_args()
    X = lambda rows: [[r[f] for f in FEATURES] for r, _ in rows]  # noqa: E731
    train, test = flow_traffic.generate(a.n, a.seed), flow_traffic.generate(a.n // 3, a.seed + 1)
    ytr, yte = [l for _, l in train], [l for _, l in test]
    rf = RandomForestClassifier(n_estimators=a.trees, max_depth=a.depth, min_samples_leaf=3, random_state=a.seed, class_weight="balanced").fit(X(train), ytr)
    lr = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500)).fit(X(train), ytr)
    spec = {"kind": "flow_rf", "version": "v1", "features": list(FEATURES), "classes": CLASSES, "trees": [export_tree(e, rf.classes_, CLASSES) for e in rf.estimators_]}
    model = FlowModel(spec)
    pred = [model.predict(r)[0] for r, _ in test]
    spec["metrics"] = {"model": metrics(yte, pred), "logistic_regression_baseline": metrics(yte, lr.predict(X(test))),
                       "dataset": {"source": "synthetic (ml/ids/flow_traffic.py)", "train_flows": len(train), "test_flows": len(test), "real_datasets_used": False},
                       "feature_importance": {f: round(float(i), 4) for f, i in sorted(zip(FEATURES, rf.feature_importances_), key=lambda x: -x[1])},
                       "limits": "Trained on synthetic flows: real nfstream traffic and the public datasets are not used yet."}
    spec["trained_at"] = datetime.now(timezone.utc).isoformat()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    f = out / "ids_flow_v1.json"
    f.write_text(json.dumps(spec, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {f} ({f.stat().st_size // 1024} KB) sha256={hashlib.sha256(f.read_bytes()).hexdigest()[:16]}")
    print(f"model acc={spec['metrics']['model']['accuracy']} f1_macro={spec['metrics']['model']['f1_macro']}  LR baseline f1_macro={spec['metrics']['logistic_regression_baseline']['f1_macro']}")


if __name__ == "__main__":
    main()
