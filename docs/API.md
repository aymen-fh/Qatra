# API (Phase 1) — base path `/api/v1`, OpenAPI at `/docs` (dev only)

| Method & path | Role | Notes |
|---|---|---|
| POST /auth/login | public | `{email,password}` (dashboards) or `{phone,password}` (farmer app) → tokens, or `{mfa_required, mfa_setup_required, mfa_token}` |
| POST /auth/register | public | Farmer self sign-up `{full_name, phone, password}` → tokens (201). Role always farmer; 409 `phone_exists`, 422 `invalid_phone`/`weak_password`, 429 `too_many_signups` |
| POST /auth/mfa/verify | mfa_token | `{mfa_token,code}` → tokens |
| POST /auth/mfa/setup · /enable | access or mfa token | secret + otpauth URI; enable finishes the first login of a super_admin |
| POST /auth/mfa/disable | any (not super_admin) | needs password + code |
| POST /auth/refresh | refresh token (body or cookie) | rotation + reuse detection |
| POST /auth/logout | any | `{all_devices}` |
| GET /auth/me · /auth/sessions, DELETE /auth/sessions/{id} | any | own data only |
| POST /auth/password/change · forgot · reset | any / public | forgot always answers 202 |
| GET /farms/{id}/tank | farmer (owner) | Water tank level from the level sensor: `{level_pct, raw, updated_at, status: ok/low/empty/stale/unknown}` |
| GET /crops[?all=true] | any authenticated | FAO-24 catalog (all=true includes crops not yet enabled, with `is_active`) |
| GET /crops/{id}/planting-check?on= | any authenticated | Is the date (default today) a good planting time? `{status: good/near/bad/unknown, suitable, message_ar, best_months, next_month}` |
| GET /farms, /farms/{id}, /farms/{id}/zones | farmer | owner only (404 otherwise) |
| GET /admin/stats/overview, GET/POST /admin/users | admin | POST creates farmers only (phone required unless an email is given; email optional). Overview also returns `tanks[]` (level per farm) and `self_signups_7d`; users carry `self_signup` |
| GET /admin/readings?kind=water_level&farm_id= | admin | tank level history of a farm (other kinds use `zone_id`) |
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

## Phase 4: farmer API (all ownership-scoped, 404 for non-owners)
| Method & path | Notes |
|---|---|
| GET/POST /farms · GET/PATCH/DELETE /farms/{id} | soft delete |
| GET/POST /farms/{id}/zones · GET/PATCH/DELETE /zones/{id} | summary: crop, latest readings, AI decision, valve, running event |
| PATCH /zones/{id}/mode | `auto` / `manual` / `off` |
| GET /zones/{id}/latest, /readings?from&to&interval=raw\|5m\|1h\|1d&kind, /predictions/latest, /recommendation | |
| POST /zones/{id}/irrigate | `{confirm:true, duration_min \| volume_l}` → 202. Errors: 409 `zone_off`/`already_irrigating`, 422 `flow_rate_unknown`/`exceeds_max_runtime`, 429 `too_soon`/`too_many_commands` |
| POST /zones/{id}/stop | cancels an undelivered start or queues a stop |
| GET /irrigation-events, /farms/{id}/water-usage?period=day\|week\|month, /farms/{id}/alerts | |
| GET /notifications · PATCH /notifications/{id} · POST /notifications/read-all | |
| POST/DELETE /push-tokens · GET /crops, /soil-types | |
| WS /ws?token= | subscribe `zone:<id>`, `farm:<id>` (super_admin: `security`); messages `subscribe`/`unsubscribe`/`ping` |
| POST /edge/sync/pull | now also returns `commands` (start/stop) for the gateway |

## Phase 5: admin API (`/admin/*`, role `admin` only; every write is audit-logged)
Lists answer `{total, items}` with `limit`/`offset`.
| Method & path | Notes |
|---|---|
| GET /stats/overview | counts, devices online/pending, water today, running events, open alerts, farm coordinates |
| GET/POST /users · PATCH /users/{id} | farmers only; PATCH = name/phone (no lock/disable) |
| GET/POST /farms · GET/PATCH/DELETE /farms/{id} | any owner; POST needs `owner_id` (must be a farmer) |
| GET /zones · GET/PATCH/DELETE /zones/{id} · POST /farms/{id}/zones · PATCH /zones/{id}/mode | zone create/update rejects inactive crops |
| POST /zones/{id}/irrigate · /stop | same rules as the farmer app (confirm, cooldown, limits) |
| GET /crops · PATCH /crops/{id} | FAO parameters + `is_active`; 409 `crop_in_use` |
| GET /soil-types | |
| GET/POST /devices | POST registers as `pending` (409 `device_exists`) |
| GET/POST /gateways · GET /valves · GET /pumps | |
| POST /valves/{id}/test | `{confirm:true, duration_min<=5}` via the command queue |
| GET/POST /schedules · PATCH/DELETE /schedules/{id} | `fixed` needs days + start + (duration xor volume) |
| GET /irrigation-events | filters zone/status/trigger |
| GET /readings?zone_id&kind&interval&from&to&format=json\|csv | |
| GET /alerts · POST /alerts/{id}/ack | non-security alerts only |
| GET /models/irrigation · POST /models/irrigation/{id}/activate · POST /models/irrigation/retrain | retrain queues a job |
| GET /benchmarks?purpose=irrigation | |
| GET /reports/water-usage?from&to&farm_id&format=json\|csv | |
| POST /notifications/broadcast | all farmers or one farm's owner |

## Phase 6 — Security core (`/security/*`, super_admin only)
| Endpoint | Notes |
|---|---|
| GET /security/overview | open cases, detections by label/severity, top IPs, blocks, MTTD/MTTR |
| GET /security/events · /detections · /detections/{id} | filters; POST /detections/{id}/false-positive, /open-case |
| GET /security/cases · /cases/{id} · /timeline · /actions | PATCH status (validated workflow), assign; POST /notes, /actions (needs `confirm`) |
| POST /security/actions/{id}/revert | reverts block / lock / safe mode |
| GET/POST/DELETE /security/blocked-ips | loopback/allowlist refused |
| GET /security/sessions · DELETE /sessions/{id} | |
| GET /security/devices · POST /devices/{id}/approve\|quarantine\|revoke\|credentials | secret shown once, Argon2id-hashed |
| GET /security/models/ids · POST activate · POST retrain | hash-verified models |
| GET/PUT /security/settings | thresholds, durations, playbook toggles, allowlist |
| GET/POST/PUT /security/pentest-reports | |
| GET /edge/security/blocklist | gateway mTLS; scope edge\|both |

## Phase 7 — Forensics (super_admin only)
| Endpoint | Notes |
|---|---|
| GET /security/cases/{id}/evidence · POST /cases/{id}/evidence/collect | auto-collected on case creation; re-collect adds items |
| GET /security/evidence/{id} | metadata; writes custody `viewed` |
| POST /security/evidence/{id}/verify | recompute SHA-256 + GCM tag, custody `verified`, critical event on failure |
| POST /security/evidence/{id}/download | body `{reason}` mandatory; decrypts; custody `decrypted` + `downloaded`; refused (409) if integrity fails |
| GET /security/evidence/{id}/custody · GET /security/custody/verify-chain | |
| POST /security/cases/{id}/report · GET /cases/{id}/reports · GET /security/reports/{id} · /reports/{id}/pdf | versioned, hash stored, PDF hash re-checked on download (audit-logged) |

## Phase 9 — Benchmarks
- `GET /security/benchmarks?purpose=ids|irrigation` · `GET /security/benchmarks/export?purpose=…` (CSV) · `POST /security/benchmarks` (import the JSON from `run_benchmark.py`) — super_admin.
- `GET /admin/benchmarks?purpose=irrigation` — admin (existing).

## Farmer notification help (post Phase 9)
`GET /notifications/{id}/explain` · `POST /notifications/{id}/ask {question}` → `{answer, source: ai|guide|null, resolved}` · `POST /notifications/{id}/contact-admin` (→ admin alert `help_request`). `{id}` is a notification id or `alert:<uuid>`; 404 for anyone else's.
