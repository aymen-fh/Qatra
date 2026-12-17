"""Training-side tool: converts the trained scikit-learn bundle to a JSON model that the Node backend evaluates (no pickle at runtime),
and writes parity fixtures: inputs plus the outputs of the Python reference code, so the Node port can be checked number by number.
    ml/.venv/bin/python ml/export/export_models.py
Outputs: ml/irrigation/models/irrigation_rf_v1.model.json, backend/test/fixtures/parity.json"""
import hashlib
import importlib.util
import json
import random
import sys
from datetime import date, datetime
from pathlib import Path

import joblib

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "edge"))
from qatra_edge import fao  # noqa: E402
from qatra_edge.features import FEATURES, HORIZONS, FeatureInput, build_features  # noqa: E402
from qatra_edge.forecast import decide, hours_to_threshold, rule_forecast  # noqa: E402


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def tree_json(t, classifier: bool) -> dict:
    tr = t.tree_
    v = tr.value
    if classifier:   # per-node class probabilities (sklearn >= 1.4 stores fractions already; normalise anyway)
        vals = [[float(x) for x in (row[0] / row[0].sum())] for row in v]
    else:
        vals = [[float(x) for x in row[:, 0]] for row in v]
    return {"l": [int(x) for x in tr.children_left], "r": [int(x) for x in tr.children_right], "f": [int(x) for x in tr.feature],
            "t": [float(x) for x in tr.threshold], "v": vals}


def main() -> None:
    mdir = ROOT / "ml" / "irrigation" / "models"
    bundle = joblib.load(mdir / "irrigation_rf_v1.joblib")
    assert bundle["features"] == FEATURES
    reg, clf = bundle["regressor"], bundle["classifier"]
    spec = {"kind": "irrigation_rf", "version": bundle.get("version", "v1"), "features": FEATURES, "horizons": list(HORIZONS), "classes": [str(c) for c in clf.classes_],
            "regressor": [tree_json(t, False) for t in reg.estimators_], "classifier": [tree_json(t, True) for t in clf.estimators_],
            "sklearn_version": bundle.get("sklearn_version"), "metrics": json.loads((mdir / "irrigation_rf_v1.json").read_text()).get("metrics")}
    out = mdir / "irrigation_rf_v1.model.json"
    out.write_text(json.dumps(spec, separators=(",", ":")))
    print("wrote", out, round(out.stat().st_size / 1e6, 2), "MB sha256", hashlib.sha256(out.read_bytes()).hexdigest())

    rnd = random.Random(7)
    crops = {c["code"]: c for c in json.loads((ROOT / "data" / "crops_seed.json").read_text())["crops"]}
    fx: dict = {"irrigation": [], "features": [], "http": [], "flow": [], "fao": []}

    # ---- irrigation model: realistic vectors built by build_features, then perturbed
    cases = []
    for code in ["potato", "tomato", "olive", "wheat", "strawberry"] + rnd.sample(sorted(crops), 6):
        crop = fao.Crop.from_seed(crops[code])
        for soil in ("fine", "medium", "coarse"):
            th = rnd.uniform(15, 95)
            fi = FeatureInput(now_local=datetime(2026, rnd.choice([1, 4, 6, 8, 10]), rnd.randint(1, 27), rnd.randint(0, 23), rnd.choice([0, 30])), lat=32.9, soil_type=soil, crop=crop,
                              planting=date(2026, rnd.randint(1, 3), rnd.randint(1, 28)) if rnd.random() < 0.8 else None, theta_now=th,
                              theta_1h_ago=th + rnd.uniform(0, 2), theta_3h_ago=th + rnd.uniform(0, 5) if rnd.random() < 0.8 else None, theta_6h_ago=th + rnd.uniform(0, 9),
                              temp_now=rnd.uniform(10, 40), hum_now=rnd.uniform(25, 90), temp_mean_6h=rnd.uniform(10, 40), hum_mean_6h=rnd.uniform(25, 90),
                              tmax_24h=rnd.uniform(15, 42), tmin_24h=rnd.uniform(5, 14), rh_min_24h=rnd.uniform(20, 70),
                              hours_since_irrigation=rnd.choice([None, rnd.uniform(1, 200)]), last_irrigation_l_m2=rnd.uniform(0, 12), moisture_min_override=rnd.choice([None, None, 55.0]))
            cases.append((code, fi))
    import numpy as np
    for code, fi in cases:
        vec, ctx = build_features(fi)
        fx["features"].append({"crop": code, "input": {
            "now_local": fi.now_local.isoformat(), "lat": fi.lat, "soil_type": fi.soil_type, "planting": fi.planting.isoformat() if fi.planting else None, "theta_now": fi.theta_now,
            "theta_1h_ago": fi.theta_1h_ago, "theta_3h_ago": fi.theta_3h_ago, "theta_6h_ago": fi.theta_6h_ago, "temp_now": fi.temp_now, "hum_now": fi.hum_now,
            "temp_mean_6h": fi.temp_mean_6h, "hum_mean_6h": fi.hum_mean_6h, "tmax_24h": fi.tmax_24h, "tmin_24h": fi.tmin_24h, "rh_min_24h": fi.rh_min_24h,
            "hours_since_irrigation": fi.hours_since_irrigation, "last_irrigation_l_m2": fi.last_irrigation_l_m2, "moisture_min_override": fi.moisture_min_override},
            "vec": vec, "ctx": ctx, "rule_forecast": rule_forecast(fi.theta_now, ctx), "decide": decide(fi.theta_now, ctx["theta_crit"], rule_forecast(fi.theta_now, ctx)),
            "hours": hours_to_threshold(fi.theta_now, ctx["theta_crit"], rule_forecast(fi.theta_now, ctx))})
        x = np.asarray([vec], float)
        proba = clf.predict_proba(x)[0]
        fx["irrigation"].append({"vec": vec, "theta": [float(v) for v in reg.predict(x)[0]], "proba": dict(zip([str(c) for c in clf.classes_], map(float, proba)))})
    for _ in range(10):   # also raw random vectors (off-distribution inputs must still match tree for tree)
        vec = [rnd.uniform(-5, 100) if i < 4 else rnd.uniform(0, 40) if i < 8 else rnd.uniform(-1, 1) if i < 12 else rnd.uniform(0, 300) for i in range(len(FEATURES))]
        x = np.asarray([vec], float)
        proba = clf.predict_proba(x)[0]
        fx["irrigation"].append({"vec": vec, "theta": [float(v) for v in reg.predict(x)[0]], "proba": dict(zip([str(c) for c in clf.classes_], map(float, proba)))})

    # ---- fao helpers
    for theta, target, taw, area, flow, method, eff, cap in [(40, 90, 120, 800, 5, "drip", None, 60), (70, 90, 100, 1200, 4, "sprinkler", 0.7, 30), (95, 90, 80, 500, None, "surface", None, None)]:
        fx["fao"].append({"args": [theta, target, taw, area, flow, method, eff, cap], "plan": fao.irrigation_plan(theta, target, taw, area, flow, method, eff, cap)})
    fx["fao"].append({"et0": [[32.9, d, tx, tn] for d, tx, tn in [(15, 18, 8), (120, 26, 14), (200, 34, 22), (300, 25, 15)]],
                      "et0_out": [fao.et0_hargreaves(32.9, d, tx, tn) for d, tx, tn in [(15, 18, 8), (120, 26, 14), (200, 34, 22), (300, 25, 15)]]})

    # ---- IDS
    hm = load("http_model", ROOT / "legacy/python-backend/app/ids/http_model.py")
    fm = load("flow_model", ROOT / "legacy/python-backend/app/ids/flow_model.py")
    http = hm.HttpModel(json.loads((ROOT / "ml/ids/models/ids_http_v1.json").read_text()))
    flow = fm.FlowModel(json.loads((ROOT / "ml/ids/models/ids_flow_v1.json").read_text()))
    reqs = [("GET", "/api/v1/farms", "q=%27%20OR%201%3D1--", None), ("POST", "/api/v1/farms", None, json.dumps({"name": "<img src=x onerror=alert(1)>"})), ("GET", "/api/v1/../../etc/passwd", None, None),
            ("GET", "/api/v1/farms", None, None), ("POST", "/api/v1/farms", None, json.dumps({"name": "O'Brien farm"})), ("POST", "/api/v1/farms", None, json.dumps({"name": "مزرعة النور"})),
            ("GET", "/api/v1/lines/3f2a9c1e-5b7d-4e8a-9c3d-1a2b3c4d5e6f/readings", "interval=1h&from=2026-01-01", None), ("GET", "/farms", "q=%27%20UNION%20SELECT%20NULL%2Cusername%2Cpassword%20FROM%20users--", None),
            ("POST", "/api/v1/auth/login", None, json.dumps({"email": "a@b.co", "password": "x"})), ("GET", "/api/v1/farms", "id=%2527%20or%20%271%27=%271", None),
            ("GET", "/wp-admin/../.env", None, None), ("POST", "/api/v1/farms", None, json.dumps({"location_text": "select a crop, drop-in visit"}))]
    for m, p, q, b in reqs:
        label, conf, probs = http.predict(m, p, q, b)
        fx["http"].append({"method": m, "path": p, "query": q, "body": b, "normalized": hm.normalize(m, p, q, b), "label": label, "conf": conf, "probs": probs})
    for _ in range(10):
        f = {k: rnd.uniform(0, 1) * (1 if k.endswith("ratio") else 500) for k in fm.FEATURES}
        f["unique_dst_ports"] = rnd.choice([1, 3, 90]); f["flows_from_src"] = rnd.choice([2, 40, 120]); f["syn_ratio"] = rnd.choice([0.1, 0.95])
        label, conf, probs = flow.predict(f)
        fx["flow"].append({"flow": f, "label": label, "conf": conf, "probs": probs})
    p = ROOT / "backend/test/fixtures/parity.json"
    p.write_text(json.dumps(fx, default=str))
    print("wrote", p, {k: len(v) for k, v in fx.items()})


if __name__ == "__main__":
    main()
