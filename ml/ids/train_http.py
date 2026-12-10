"""Train + evaluate + export the HTTP request detector.
    ml/.venv/bin/python ml/ids/train_http.py [--n 12000 --seed 7 --out ml/ids/models]
Baselines: a keyword rule list (what a WAF-in-a-weekend does). Evaluation uses a held-out payload-family split plus an independent seed."""
import argparse
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path

import _backend_path  # noqa: F401
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix

import http_traffic
from app.ids import signatures  # noqa: E402
from app.ids.http_model import MAX_CHARS, HttpModel, ngram_counts, normalize  # noqa: F401

CLASSES = ["normal", "sql_injection", "xss", "suspicious_api"]
BUCKETS = 8192
KEYWORDS = {"sql_injection": ("union select", "' or ", "or 1=1", "drop table", "sleep(", "--", "xp_cmdshell"), "xss": ("<script", "onerror=", "onload=", "javascript:", "<svg", "<iframe"),
            "suspicious_api": ("../", "/etc/passwd", ".env", "wp-admin", "phpmyadmin", "$(", "jndi:", "__proto__", "$ne")}


def keyword_rule(text: str) -> str:
    for label, kws in KEYWORDS.items():
        if any(k in text for k in kws):
            return label
    return "normal"


def featurize(reqs, idf=None):
    docs = [ngram_counts(normalize(*r), BUCKETS) for r in reqs]
    if idf is None:
        df = np.zeros(BUCKETS)
        for d in docs:
            for b in d:
                df[b] += 1
        idf = (np.log((1 + len(docs)) / (1 + df)) + 1.0)
    X = np.zeros((len(docs), BUCKETS), dtype=np.float32)
    for i, d in enumerate(docs):
        for b, c in d.items():
            X[i, b] = (1 + math.log(c)) * idf[b]
        n = np.linalg.norm(X[i]) or 1.0
        X[i] /= n
    return X, idf


def metrics(y, p) -> dict:
    rep = classification_report(y, p, labels=CLASSES, output_dict=True, zero_division=0)
    return {"per_class": {c: {k: round(rep[c][k], 4) for k in ("precision", "recall", "f1-score", "support")} for c in CLASSES}, "accuracy": round(rep["accuracy"], 4),
            "f1_macro": round(rep["macro avg"]["f1-score"], 4), "confusion_matrix": {"labels": CLASSES, "matrix": confusion_matrix(y, p, labels=CLASSES).tolist()}}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=12000); ap.add_argument("--seed", type=int, default=7); ap.add_argument("--out", default=str(Path(__file__).parent / "models"))
    a = ap.parse_args()
    train = http_traffic.generate(a.n, a.seed, family_split="train")
    test = http_traffic.generate(a.n // 3, a.seed + 1, family_split="test")  # unseen payload families
    Xtr, idf = featurize([r for r, _ in train])
    ytr = [l for _, l in train]
    Xte, _ = featurize([r for r, _ in test], idf)
    same = http_traffic.generate(a.n // 3, a.seed + 2, family_split="train")  # same payload families, fresh samples
    yte = [l for _, l in test]
    clf = LogisticRegression(max_iter=400, C=8.0).fit(Xtr, ytr)
    order = [list(clf.classes_).index(c) for c in CLASSES]
    coef, inter = clf.coef_[order], clf.intercept_[order]
    spec = {"kind": "http_tfidf_lr", "version": "v1", "buckets": BUCKETS, "ngram": [2, 4], "classes": CLASSES, "idf": [round(float(x), 4) for x in idf],
            "coef": [[round(float(x), 4) for x in row] for row in coef], "intercept": [round(float(x), 4) for x in inter]}
    model = HttpModel(spec)
    pred = [model.predict(*r)[0] for r, _ in test]  # the exact code path used in production
    base = [keyword_rule(normalize(*r)) for r, _ in test]
    pred_same = [model.predict(*r)[0] for r, _ in same]

    def hybrid(r):  # production logic: confident model verdict first, then signatures
        label, conf, _ = model.predict(*r)
        return label if label != "normal" and conf >= 0.85 else (signatures.match(normalize(*r)) or "normal")
    spec["metrics"] = {"model": metrics(yte, pred), "model_seen_families": metrics([l for _, l in same], pred_same), "keyword_baseline": metrics(yte, base), "hybrid_model_plus_signatures": metrics(yte, [hybrid(r) for r, _ in test]),
                       "model_confident_only": metrics(yte, [(lambda t: t[0] if t[1] >= 0.85 else "normal")(model.predict(*r)) for r, _ in test]),
                       "dataset": {"source": "synthetic (ml/ids/http_traffic.py)", "train_requests": len(train), "test_requests": len(test), "test_split": "held-out payload families, independent seed",
                                   "real_datasets_used": False}, "limits": "Trained on synthetic traffic: precision on real-world traffic is unmeasured."}
    spec["trained_at"] = datetime.now(timezone.utc).isoformat()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    f = out / "ids_http_v1.json"
    f.write_text(json.dumps(spec, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {f} ({f.stat().st_size // 1024} KB) sha256={hashlib.sha256(f.read_bytes()).hexdigest()[:16]}")
    print(f"model  acc={spec['metrics']['model']['accuracy']} f1_macro={spec['metrics']['model']['f1_macro']}")
    print(f"model@0.85 f1_macro={spec['metrics']['model_confident_only']['f1_macro']}  hybrid f1_macro={spec['metrics']['hybrid_model_plus_signatures']['f1_macro']}")
    print(f"keyword baseline acc={spec['metrics']['keyword_baseline']['accuracy']} f1_macro={spec['metrics']['keyword_baseline']['f1_macro']}")


if __name__ == "__main__":
    main()
