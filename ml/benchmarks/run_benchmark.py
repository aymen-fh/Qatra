"""Edge-vs-cloud inference benchmark (spec 5.3). The SAME script and the SAME seeded test sets run on the Banana Pi (--location edge) and on the cloud server
(--location cloud); each run writes one JSON that `python -m app.cli_benchmark` (or POST /security/benchmarks) imports into `inference_benchmarks`.

    ml/.venv/bin/python ml/benchmarks/run_benchmark.py --location cloud --out result_cloud.json
    # on the gateway (needs only the repo + python3; add --irrigation when numpy/scikit-learn are installed):
    python3 ml/benchmarks/run_benchmark.py --location edge --out result_edge.json

IDS models are pure Python (no numpy), so they run on any gateway. Latency is measured per single request/flow (the way the gateway uses them)."""
import argparse
import hashlib
import json
import os
import platform
import resource
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "ml" / "ids"), str(ROOT / "edge"), str(ROOT / "ml" / "irrigation")]
from app.ids import signatures  # noqa: E402
from app.ids.flow_model import FlowModel  # noqa: E402
from app.ids.http_model import HttpModel, normalize  # noqa: E402

SEED = 4242  # fixed: both locations score the identical test set


def macro_f1(y, p) -> tuple[float, float]:
    labels = sorted(set(y) | set(p))
    f1s = []
    for c in labels:
        tp = sum(1 for a, b in zip(y, p) if a == c and b == c)
        fp = sum(1 for a, b in zip(y, p) if a != c and b == c)
        fn = sum(1 for a, b in zip(y, p) if a == c and b != c)
        f1s.append(0.0 if tp == 0 else 2 * tp / (2 * tp + fp + fn))
    return sum(1 for a, b in zip(y, p) if a == b) / len(y), sum(f1s) / len(f1s)


def rss_mb() -> float:
    r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return r / (1024 * 1024) if sys.platform == "darwin" else r / 1024


def measure(fn, items, warmup: int = 50) -> dict:
    for it in items[:warmup]:
        fn(it)
    lat, preds = [], []
    c0, w0 = time.process_time(), time.perf_counter()
    for it in items:
        t = time.perf_counter()
        preds.append(fn(it))
        lat.append((time.perf_counter() - t) * 1000)
    cpu = (time.process_time() - c0) / max(time.perf_counter() - w0, 1e-9) * 100
    q = statistics.quantiles(lat, n=100, method="inclusive")
    return {"preds": preds, "latency_ms_p50": round(statistics.median(lat), 4), "latency_ms_p95": round(q[94], 4), "cpu_pct": round(cpu, 1), "ram_mb": round(rss_mb(), 1)}


def bench_http(models: Path, n: int) -> dict:
    import http_traffic
    path = models / "ids_http_v1.json"
    m = HttpModel.load(path)
    data = http_traffic.generate(n, SEED, family_split="test")

    def hybrid(r):  # production logic (engine.on_request): confident model verdict, then signatures
        label, conf, _ = m.predict(*r)
        return label if label != "normal" and conf >= 0.85 else (signatures.match(normalize(*r)) or "normal")

    res = measure(hybrid, [r for r, _ in data])
    acc, f1 = macro_f1([l for _, l in data], res.pop("preds"))
    return {"purpose": "ids_http", "version": m.version, "samples": len(data), "accuracy": round(acc, 4), "f1_macro": round(f1, 4), **res,
            "notes": "HTTP detector = model + signatures; synthetic held-out payload families"}


def bench_flow(models: Path, n: int) -> dict:
    import flow_traffic
    m = FlowModel.load(models / "ids_flow_v1.json")
    data = flow_traffic.generate(n, SEED)
    rows = [dict(zip(m.features, x)) if not isinstance(x, dict) else x for x, _ in data]
    res = measure(lambda r: m.predict(r)[0], rows)
    acc, f1 = macro_f1([l for _, l in data], res.pop("preds"))
    return {"purpose": "ids_flow", "version": m.version, "samples": len(data), "accuracy": round(acc, 4), "f1_macro": round(f1, 4), **res, "notes": "flow random forest; synthetic flows"}


def bench_irrigation(n_zones: int) -> dict | None:
    try:
        import simulator
        from qatra_edge.forecast import IrrigationModel
    except ImportError as e:
        print("irrigation benchmark skipped:", e)
        return None
    f = ROOT / "ml" / "irrigation" / "models" / "irrigation_rf_v1.joblib"
    if not f.exists():
        return None
    model = IrrigationModel(str(f), hashlib.sha256(f.read_bytes()).hexdigest())
    ds = simulator.generate(n_zones, 60, SEED)
    rows = [list(map(float, x)) for x in ds.X[:1500]]
    labels = [str(l) for l in ds.y_cls[:1500]]
    res = measure(lambda v: model.predict(v)["decision"], rows)
    acc, f1 = macro_f1(labels, res.pop("preds"))
    return {"purpose": "irrigation", "version": model.version, "samples": len(rows), "accuracy": round(acc, 4), "f1_macro": round(f1, 4), **res,
            "notes": f"RF forecast + classifier, single-row predict (gateway usage); simulated zones, sklearn {model.sklearn_now}"}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--location", required=True, choices=["edge", "cloud"])
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=3000)
    ap.add_argument("--irrigation", action="store_true", help="also benchmark the irrigation model (needs numpy + scikit-learn)")
    ap.add_argument("--host", default="", help="free-text description of the machine, e.g. 'Banana Pi BPI-M5 (Cortex-A55)'")
    a = ap.parse_args()
    models = ROOT / "ml" / "ids" / "models"
    runs = [bench_http(models, a.samples), bench_flow(models, a.samples)]
    if a.irrigation:
        r = bench_irrigation(12)
        if r:
            runs.append(r)
    out = {"location": a.location, "run_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "host": {"description": a.host, "platform": platform.platform(), "machine": platform.machine(), "python": platform.python_version(), "cpu_count": os.cpu_count()}, "runs": runs}
    Path(a.out).write_text(json.dumps(out, indent=1))
    for r in runs:
        print(f"{a.location:5} {r['purpose']:10} n={r['samples']:5} p50={r['latency_ms_p50']}ms p95={r['latency_ms_p95']}ms f1={r['f1_macro']} cpu={r['cpu_pct']}% ram={r['ram_mb']}MB")


if __name__ == "__main__":
    main()
