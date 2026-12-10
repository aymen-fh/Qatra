# قطرة (Qatra): Secure Smart Irrigation Platform

Monorepo. Spec: `docs/spec/Qatra_Master_Prompt.md`. Rules for the AI agent: `CLAUDE.md`. Decisions: `docs/ASSUMPTIONS.md`.

## Status
- **Phase 1 Foundation: done** (backend, DB schema, auth, RBAC, audit).
- Phases 2–9: not started. `edge/`, `firmware/`, `dashboards/`, `ml/` are empty placeholders. `mobile/_prototype/` is the old React UI kept as a design reference.

## Run the backend (local, SQLite)
```bash
make venv && make secrets   # secrets/ and backend/.env are generated locally and git-ignored
make seed                   # creates tables + FAO crops + demo farm and one user per role
make run                    # http://localhost:8000/docs
make test
```
Seed users: farmer@example.com, admin@example.com, security@example.com (passwords in `backend/.env`). The super admin must set up TOTP at first login.
PostgreSQL: `make up-cloud` (needs Docker, not tested yet) then `alembic upgrade head`.
