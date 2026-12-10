# Hardening checklist (spec §11) — status

| Item | Status |
|---|---|
| Argon2id, lockout with backoff, generic login errors | done (Phase 1) |
| JWT EdDSA 15 min + rotated refresh, reuse detection | done |
| RBAC server-side + IDOR tests | done; `test_every_route_has_an_explicit_authentication_dependency` fails if any new route lacks an auth dependency |
| Pydantic validation, ORM only, strict CORS, security headers | done |
| Request size limits | done; Phase 9 also enforces the cap on chunked bodies without Content-Length (test) |
| Rate limiting per IP | done **in-process**; Redis-backed limiter is NOT done (single API instance only) |
| Request logging + HTTP IDS + blocked IPs | done; nginx drop via `scripts/nginx_blocklist.sh` + `infra/nginx/dashboards.conf.example` (not run) |
| TLS, mTLS edge↔cloud, Mosquitto 8883 + ACL | files written (Phases 1–2), never run against real services |
| Secrets via env/Docker secrets | compose uses Docker secrets for DB password and JWT keys |
| DB app role without DDL; forensics role | `infra/postgres/grants.sql` written, **not run** (no PostgreSQL available) |
| Backups | `scripts/backup/pg_backup.sh` / `pg_restore.sh` (encrypted, checksummed), not run |
| Dependency audit | `pip-audit`: none; `npm audit --omit=dev`: react-router-dom upgraded 6→7 to clear 2 advisories (admin + security build and tests pass) |
| Edge nftables applying `/edge/security/blocklist` | NOT done |
| Key rotation for evidence key / JWT | NOT done (key_id is recorded, rotation procedure absent) |

Restore drill: after `pg_restore.sh`, call `/security/audit-logs/verify-chain` and `/security/custody/verify-chain`.
