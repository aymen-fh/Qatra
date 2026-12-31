# قطرة (Qatra): Secure Smart Irrigation Platform

Monorepo. Spec: `docs/spec/Qatra_Master_Prompt.md`. Rules for the AI agent: `CLAUDE.md`. Decisions: `docs/ASSUMPTIONS.md`. v4 plan: `docs/CHANGES_v4_NODE_MONGO_PLAN.md`.

**v4 stack:** Node.js 22 (Fastify) + MongoDB · React dashboards (admin :5173, security :5174) · Flutter app · ESP32 over MQTT/TLS · Python only for offline ML training (`ml/`).
One ESP32 field controller per farm drives 2 irrigation lines (valves on relay CH1/CH2), one pump and reads soil moisture, DHT11 and a flow sensor. Everything runs locally (Banana Pi); the internet is optional (weather only).

## Layout
| Path | What |
|---|---|
| `backend/` | API, WebSocket, MQTT worker + executor, AI engine, IDS, forensics (`backend/README.md`) |
| `dashboards/{admin,security}` | React 18 + TS + Tailwind RTL, shared `packages/` |
| `mobile/` | Flutter farmer app (Riverpod, dio, go_router) |
| `ml/` | training scripts, exported JSON models, benchmarks (Python, offline) |
| `firmware/` | PlatformIO sketches (field controller not written yet) |
| `infra/` | docker-compose (MongoDB + Mosquitto + API), mongo roles, nginx, mosquitto |
| `legacy/` | frozen v3 Python backend and Postgres/Docker files (reference only) |

## Run it (laptop, no hardware)
```bash
make install              # npm deps (backend + dashboards)
make mongo                # MongoDB on :27017 in .data/mongo (separate terminal), or point MONGO_URL at yours
make demo                 # (API stopped) creates secrets + backend/.env, seeds users/crops/farm, loads 3 days of demo data + AI predictions
make register-models      # optional: hash-register the 3 ML models (demo already does it if ml/ files exist)
make run                  # API on :8000 with a simulated ESP32 (SIMULATE_HARDWARE=true)
make dev-admin            # http://localhost:5173
make dev-security         # http://localhost:5174
make demo-security        # optional: demo attacks through the real IDS (cases, evidence, a report)
make attack-demo          # optional: live attack-shaped requests to localhost, watch the security dashboard
make test                 # 115 API tests + dashboard tests
```
Seed users: farmer@example.com, admin@example.com, security@example.com. Passwords are random and live only in `backend/.env` (git-ignored). The super admin must enrol TOTP at first login.
The "skip login" buttons in the dashboards need `.env.development.local` and are temporary (ASSUMPTIONS #68).

## Farmer app
```bash
make mobile-get && make mobile-test
cd mobile && flutter run -d "iPhone 16 Pro" --dart-define=API_BASE=http://localhost:8000     # iOS simulator (needs CocoaPods)
cd mobile && flutter run --dart-define=API_BASE=http://10.0.2.2:8000                         # Android emulator
```
Details: `docs/mobile.md`.

## Real hardware / server
`make secrets && make pki && make acl FARM=<id>` then `make up` (Docker: MongoDB with a restricted app role, Mosquitto TLS, API). Not run yet: Docker is not installed on the dev machine. Details: `docs/security/hardening.md`, `infra/`.

## ML
Runtime inference is Node (`backend/src/ml/`). Training is Python: `make ml-venv train-irrigation train-ids export-models register-models`, then `make test` (parity tests vs Python). Trained on simulated data only: `docs/ml/irrigation.md`, `docs/security/ids.md`.

## Status
Steps 1-9 of the v4 rewrite are done (see `docs/CHANGES_v4_NODE_MONGO_PLAN.md`). Not done / mock: field-controller firmware (not written or flashed), Docker stack (untested), FCM push is a stub, ML models trained on simulated data, no Banana Pi benchmark yet, no real pentest.
`mobile/_prototype/` is the old React UI kept as a design reference.
