# Qatra backend (v4: Node.js + MongoDB)

    npm install
    npm test                 # Vitest + in-memory MongoDB (first run downloads a mongod binary)
    MONGO_URL=mongodb://127.0.0.1:27017/qatra npm run dev
    SEED_FARMER_PASSWORD=... SEED_ADMIN_PASSWORD=... SEED_SUPER_ADMIN_PASSWORD=... npx tsx src/seed-cli.ts

`src/models/` = collections (snake_case, uuid string ids), `src/services/seed.ts` = demo farm (2 lines, 1 ESP32, pump, 2 valves) + FAO-24 catalog.
Plan: `../docs/CHANGES_v4_NODE_MONGO_PLAN.md`.

## Auth (step 3)
`/api/v1/auth/{login,register,mfa/*,refresh,logout,me,password/*,sessions}`, RBAC guard `requireRole(app, ...roles)`, audit chain `services/audit.ts`.
Keys: `JWT_PRIVATE_KEY_PATH`/`JWT_PUBLIC_KEY_PATH` (Ed25519 PEM under `secrets/`), `MFA_ENC_KEY` (base64 of 32 random bytes). Tests generate their own.

## Farmer API (step 4)
`routes/farmer.ts` (farms, lines, readings, recommendation, irrigate/stop, water usage, alerts, notifications, push tokens, catalogue) and `routes/ws.ts` (`/api/v1/ws`).
Manual irrigation only queues an `IrrigationEvent`; the MQTT executor (step 7) runs it.

## Admin API (step 5)
`routes/admin.ts` under `/api/v1/admin` (admin role only). Shared farm/line/irrigation rules live in `services/farming.ts`.

## Security & forensics (step 6)
`routes/security.ts` under `/api/v1/security` (super_admin only): overview, events, detections, cases + response actions (confirm + revert), blocked IPs, sessions, accounts, device trust, IDS models, settings, pentest reports, benchmarks, audit log, evidence vault, chain of custody, forensic reports (PDF).
Engine: `src/ids/` (rules, signatures, playbooks, `setClassifier` hook for the Python ids-sensor). Vault: `src/forensics/` (AES-256-GCM, hash-chained custody).
Keys: `FORENSICS_ENC_KEY` (base64 of 32 bytes) or `secrets/forensics_key.b64` (auto-created in dev only); blobs in `EVIDENCE_DIR` (git-ignored).

## MQTT, executor, simulator (step 7)
`src/mqtt/` (bus, protocol, ingest, executor, worker, start) + `src/sim/controller.ts` (fake ESP32 with the same failsafes). The worker runs inside the API process:
`SIMULATE_HARDWARE=true npm run dev` starts an in-memory bus with the fake controller (demo); `MQTT_URL=mqtts://… MQTT_PASSWORD=…` uses a real broker (CA from `MQTT_CA_PATH`).
Topics `qatra/{farm}/dev/{client_id}/{telemetry,status,log,cmd,ack}`, `qatra/{farm}/server/heartbeat`. Firmware itself is not written/flashed yet; the simulator is what the tests exercise.

## ML, weather, AI engine (step 8)
Inference is pure Node (`src/ml/`): FAO-24 maths, feature vector, random forests, HTTP TF-IDF classifier. Python (`ml/`) is for **training only**: `ml/.venv/bin/python ml/export/export_models.py` exports JSON models + parity fixtures.
Register a model: `npm run models -- register ../ml/ids/models/ids_http_v1.json ids_http v1 --activate` (SHA-256 verified on every load).
`services/weather.ts` (Open-Meteo, cached; works offline), `services/ai-engine.ts` (decisions every `AI_INTERVAL_MIN`), `background.ts` (jobs started by `server.ts`).

## Clients, infra, demo (step 9)
Dashboards and the Flutter app speak the line-based contract (`/admin/lines`, `/farms/{id}/lines`, `/lines/{id}/…`, WS `/ws` with channels `line:<id>`, `farm:<id>`, `security`). Verified by walking every page of both dashboards against this API (no failed requests).
- `npm run secrets` (keys + `.env`, never overwrites) · `npm run seed` · `npm run demo -- --yes` (run it with the API stopped) · `npm run dev`
- `TRUST_PROXY` for running behind nginx. `infra/docker-compose.yml` + `infra/mongo/init-roles.js` (audit and custody collections are append-only for the app user).
