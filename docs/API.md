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
