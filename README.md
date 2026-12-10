# قطرة (Qatra): Secure Smart Irrigation Platform

Monorepo. Spec: `docs/spec/Qatra_Master_Prompt.md`. Rules for the AI agent: `CLAUDE.md`. Decisions: `docs/ASSUMPTIONS.md`.

## Status
- **Phase 1 Foundation: done** (backend, DB schema, auth, RBAC, audit).
- **Phase 2 IoT + Edge: done in simulation** (`edge/`: ingest, valve/pump interlocks, irrigation executor, hardware simulator, local API; `infra/mosquitto`, `scripts/pki`, `firmware/`). Broker config and firmware are written but not run/compiled yet, see `docs/ASSUMPTIONS.md` #16.
- **Phase 3 Agronomy + AI: done in simulation** (FAO engine, simulator dataset, LR/RF training in `ml/irrigation/`, edge inference with FAO fallback, decision engine, irrigation events, edge↔cloud sync with hash-verified model delivery). Trained on simulated data only: see `docs/ml/irrigation.md`.
- Phases 4–9: not started. `dashboards/`, `ml/` are empty placeholders. `mobile/_prototype/` is the old React UI kept as a design reference.

## Run the backend (local, SQLite)
```bash
make venv && make secrets   # secrets/ and backend/.env are generated locally and git-ignored
make seed                   # creates tables + FAO crops + demo farm and one user per role
make run                    # http://localhost:8000/docs
make test
```
Seed users: farmer@example.com, admin@example.com, security@example.com (passwords in `backend/.env`). The super admin must set up TOTP at first login.
PostgreSQL: `make up-cloud` (needs Docker, not tested yet) then `alembic upgrade head`.

## Run the whole farm on a laptop (no hardware)
```bash
make edge-venv && make edge-test
EDGE_API_TOKEN=$(openssl rand -hex 16) make edge-sim      # API on http://127.0.0.1:8100/health
```
