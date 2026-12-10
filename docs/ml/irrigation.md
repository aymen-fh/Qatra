# Irrigation AI (Phase 3)

## Pipeline
`edge/qatra_edge/fao.py` (FAO-24/56 maths) and `features.py` are the **single source of truth**: the simulator, the trainer and the gateway all import them, so training and inference cannot drift apart.

1. `ml/irrigation/simulator.py` builds an hourly soil-water balance per zone (Tripoli climate normals, Gibli heat waves, rain, DHT11-like noise, farmers with different habits). 28 crops, 3 soil types.
2. **Targets are counterfactual**: the moisture θ at +1/3/6/12 h *if nothing were irrigated and no rain fell*. The engine asks "when will this zone cross θ_crit?", not "what will happen after the farmer acts".
3. `train.py` trains Linear Regression and Random Forest forecasters, Logistic/RF classifiers and the FAO rule baseline; split is by **whole zones** (no leakage between train and test).
4. Deployed decision = **hybrid**: RF forecasts θ, then the FAO threshold rule (θ_crit = (1 − p) × 100, p adjusted for ETc) classifies it into `immediate | within_hours | no_need`. Confidence = classifier probability of that class; below `min_confidence` (0.6), or with no model / too little history, the plain FAO rule forecast is used (`used_fallback = true`).

Features (23): current θ, deltas over 1/3/6/12/24 h, air temp/RH now and daily min/max, ET0, Kc, ETc, TAW, RAW, p, hour/day-of-year (sin/cos), days since planting, `theta_crit`, `margin = θ − θ_crit` (the last two were added after the first training run because they make the threshold explicit).

## Results (seed 42, 30 zones × 240 days, 86 220 rows; classes immediate 12 450 / no_need 71 143 / within_hours 2 627)
| Forecast MAE (θ %-points) | FAO rule | Linear Reg. | Random Forest |
|---|---|---|---|
| +1 h | 1.19 | 1.00 | **0.72** |
| +6 h | 1.20 | 1.14 | **0.78** |
| +12 h | 1.22 | 1.32 | **0.86** |

| Decision | Accuracy | Macro-F1 |
|---|---|---|
| FAO rule | 0.9675 | 0.80 |
| Logistic Regression | 0.928 | 0.696 |
| RF classifier | 0.949 | 0.7475 |
| Hybrid (RF forecast + FAO rule) | 0.9646 | 0.768 |

**Honest reading:** the RF cuts forecast error by ~40 % against the rule, but the decision-level accuracy does **not** beat the FAO rule. The simulated data is itself generated from FAO physics, so a rule built on the same physics is almost optimal on it. The ML value will only show on **real** sensor data (noisy soil probe, real weather, real irrigation outcomes). Retrain when real data exists; the pipeline and the safe fallback are ready.

## Limitations
- Trained on simulated data only. No claim of field accuracy.
- Kc for grapes/strawberry is unknown in the catalogue: default 0.75, flagged `kc_assumed` in the prediction.
- Climate normals are Tripoli averages; the live weather inputs are the farm's own DHT11 (coarse: ±2 °C, ±5 % RH, range 0–50 °C), so ET0 falls back to the climate normal when the daily range is implausible (`weather_fallback`).
- Resistive soil sensor needs per-sensor calibration (`soil_calib`).

## Retrain and deploy
```
make ml-venv && make train-irrigation      # writes ml/irrigation/models/irrigation_rf_v1.{joblib,json}
make register-model                        # cloud: copies to MODELS_DIR, stores SHA-256, marks active for the edge
```
The gateway polls `GET /edge/models/active/irrigation`, downloads, **verifies SHA-256**, test-loads the bundle and only then writes `models/active.json` and hot-swaps it. A mismatch is dropped and logged as `model_integrity_failure` (high).

**Security note:** joblib is pickle. Loading an untrusted file executes code, so a bundle is loaded only after its SHA-256 matches the value registered in the cloud DB, delivered over mTLS. The cloud also refuses to serve a file whose hash no longer matches its record. Do not load model files from any other source.
