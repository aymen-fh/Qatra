# Database (39 tables, spec §7.1–7.4)

Source of truth: `backend/app/models/*.py`. PostgreSQL DDL snapshot: `backend/alembic/versions/0001_initial.sql`.
Append-only (DB triggers): `audit_logs`, `chain_of_custody`. Hash-chained: `audit_logs` (done), `chain_of_custody` (Phase 7).

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ login_attempts : makes
  users ||--o{ password_resets : requests
  users ||--o{ push_tokens : owns
  users ||--o{ farms : owns
  farms ||--o{ zones : contains
  crops ||--o{ zones : "grown in"
  soil_types ||--o{ zones : "soil of"
  farms ||--o{ edge_gateways : has
  edge_gateways ||--o{ devices : manages
  zones ||--o{ devices : "monitored by"
  devices ||--o{ sensors : has
  devices ||--o{ device_credentials : "authenticates with"
  sensors ||--o{ sensor_readings : produces
  zones ||--|| valves : "fed by"
  farms ||--o{ pumps : has
  zones ||--o{ predictions : gets
  ml_models ||--o{ predictions : makes
  zones ||--o{ irrigation_events : runs
  zones ||--o{ irrigation_schedules : has
  zones ||--o{ daily_water_usage : aggregates
  farms ||--o{ alerts : raises
  users ||--o{ notifications : receives
  security_cases ||--o{ ids_detections : groups
  security_cases ||--o{ case_timeline : logs
  security_cases ||--o{ response_actions : takes
  security_cases ||--o{ evidence : collects
  security_cases ||--o{ forensic_reports : produces
  evidence ||--o{ chain_of_custody : tracked_by
  ml_models ||--o{ inference_benchmarks : measured_in
```
Standalone: `security_events`, `api_request_logs`, `blocked_ips`, `audit_logs`, `pentest_reports`, `security_settings`, `encryption_keys`, `training_jobs`.

Permissions (applied in the deployment step): `qatra_app` has DML only (no DDL); `qatra_forensics` is the only role that may INSERT into `evidence` / `chain_of_custody`; neither may UPDATE/DELETE the append-only tables (the triggers enforce it as well).
