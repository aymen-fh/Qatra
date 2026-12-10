# قطرة (Qatra): Secure Smart Irrigation Platform

Monorepo. Spec: `docs/spec/Qatra_Master_Prompt.md`. Rules for the AI agent: `CLAUDE.md`. Decisions: `docs/ASSUMPTIONS.md`.

## Status
- **Phase 1 Foundation: done** (backend, DB schema, auth, RBAC, audit).
- **Phase 2 IoT + Edge: done in simulation** (`edge/`: ingest, valve/pump interlocks, irrigation executor, hardware simulator, local API; `infra/mosquitto`, `scripts/pki`, `firmware/`). Broker config and firmware are written but not run/compiled yet, see `docs/ASSUMPTIONS.md` #16.
- **Phase 3 Agronomy + AI: done in simulation** (FAO engine, simulator dataset, LR/RF training in `ml/irrigation/`, edge inference with FAO fallback, decision engine, irrigation events, edge↔cloud sync with hash-verified model delivery). Trained on simulated data only: see `docs/ml/irrigation.md`.
- **Phase 4 Farmer app (Flutter): done** (`mobile/`: login, home, farm/zone detail with live chart, manual irrigate/stop, auto/manual, water usage, notifications, settings, ar/en). Backend gained the farmer API, WebSocket hub and cloud→edge command queue. FCM is a stub; not yet run on a phone: see `docs/mobile.md`.
- **Phase 8 Security dashboard: done** (`dashboards/security`, port 5174; see `docs/dashboards.md`).
- **Phase 7 Forensics: done** (encrypted evidence vault, hash-chained custody, versioned PDF reports; see `docs/security/forensics.md`).
- **Phase 6 Security core: done** (request logging, rule engine, HTTP + flow IDS, cases/playbooks, `/security/*` API; IDS trained on synthetic data, see `docs/security/ids.md`).
- **Phase 5 Admin dashboard: done** (`dashboards/admin`, `/admin/*` API). Only tomato and potato are active crops. See `docs/dashboards.md`. Not built from the Figma export (unavailable), see `docs/ASSUMPTIONS.md` #40.
- **Phase 9 Benchmarks + attack sim + hardening + docs: done as far as possible without hardware** (`ml/benchmarks`, `security/attack-sim`, `docs/benchmarks.md`, `docs/security/hardening.md`). No Banana Pi benchmark yet; Postgres/Docker/nginx files untested.
- `mobile/_prototype/` is the old React UI kept as a design reference.

## Run the backend (local, SQLite)
```bash
make venv && make secrets   # secrets/ and backend/.env are generated locally and git-ignored
make seed                   # creates tables + FAO crops + demo farm and one user per role
make run                    # http://localhost:8000/docs
make test
```
Seed users: farmer@example.com, admin@example.com, security@example.com (passwords in `backend/.env`). The super admin must set up TOTP at first login.
PostgreSQL: `make up-cloud` (needs Docker, not tested yet) then `alembic upgrade head`.

## Farmer app (Flutter)
```bash
make demo-data        # DEV ONLY: 48 h of readings/predictions/events for the seed farm
make run              # backend on :8000
make mobile-get && make mobile-test
make mobile-web       # web build for a quick look
cd mobile && flutter run --dart-define=API_BASE=http://10.0.2.2:8000/api/v1   # Android emulator
```
Details: `docs/mobile.md`.

## Admin dashboard
```bash
make admin-install && make admin-dev     # http://localhost:5173, needs `make run` for the API
make admin-test
```

## Run the whole farm on a laptop (no hardware)
```bash
make edge-venv && make edge-test
EDGE_API_TOKEN=$(openssl rand -hex 16) make edge-sim      # API on http://127.0.0.1:8100/health
```
