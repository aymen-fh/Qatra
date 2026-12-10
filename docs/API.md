# API (Phase 1) — base path `/api/v1`, OpenAPI at `/docs` (dev only)

| Method & path | Role | Notes |
|---|---|---|
| POST /auth/login | public | `{email,password}` → tokens, or `{mfa_required, mfa_setup_required, mfa_token}` |
| POST /auth/mfa/verify | mfa_token | `{mfa_token,code}` → tokens |
| POST /auth/mfa/setup · /enable | access or mfa token | secret + otpauth URI; enable finishes the first login of a super_admin |
| POST /auth/mfa/disable | any (not super_admin) | needs password + code |
| POST /auth/refresh | refresh token (body or cookie) | rotation + reuse detection |
| POST /auth/logout | any | `{all_devices}` |
| GET /auth/me · /auth/sessions, DELETE /auth/sessions/{id} | any | own data only |
| POST /auth/password/change · forgot · reset | any / public | forgot always answers 202 |
| GET /crops | any authenticated | FAO-24 catalog |
| GET /farms, /farms/{id}, /farms/{id}/zones | farmer | owner only (404 otherwise) |
| GET /admin/stats/overview, GET/POST /admin/users | admin | POST creates farmers only |
| GET /security/overview, /audit-logs, /audit-logs/verify-chain, /login-attempts | super_admin | |
| POST /security/users, /users/{id}/lock, /users/{id}/unlock | super_admin | creates admins; never locks a super_admin |

Errors are `{"detail": "<code>"}`. Login failures are always `401 invalid_credentials`.
Every write under `/admin` and `/security` is written to `audit_logs` (hash-chained) by middleware.

## Edge gateway API (Phase 3, mTLS)
Identity comes from nginx (`X-Client-Verify: SUCCESS`, `X-Client-DN: CN=<gateway uuid>`) plus `X-Proxy-Secret`; the backend returns 503 if `EDGE_PROXY_SECRET` is empty, 401 for missing/invalid identity, 403 for a revoked gateway (logged as a security event). Config: `infra/nginx/edge-mtls.conf.example`.

| Method + path | Purpose |
|---|---|
| `POST /api/v1/edge/sync/push` | ≤500 items `{tbl,row_id,op,payload}`. Tables: sensor_readings, predictions, irrigation_events (upsert), alerts, security_events, notifications. Response `{accepted:[row_id], duplicates, rejected:[{tbl,row_id,error}]}`. Idempotent: inserts are deduplicated by `edge_sync_receipts`; every zone/sensor must belong to the gateway's own farm. |
| `GET /api/v1/edge/sync/pull?since_version=N` | Farm snapshot (zones, devices + trust status + soil calibration, valves, pump, crops). `version` is a content hash; `changed:false` when equal. |
| `GET /api/v1/edge/models/active/{purpose}` | Active model metadata + SHA-256 + download path. |
| `GET /api/v1/edge/models/{id}/file` | Model bundle (only from `MODELS_DIR`, hash re-checked before serving). |
| `POST /api/v1/edge/security/events` | Gateway security events (≤500). |
