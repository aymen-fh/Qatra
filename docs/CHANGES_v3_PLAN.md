# CHANGES v3 — implementation plan (step 1 of `QATRA_CHANGES_v3.md`)

Status: **plan only, no code changed yet.** Source of the requirements: `docs/spec/QATRA_CHANGES_v3.md` (copied from Downloads when work starts). It overrides `Qatra_Master_Prompt.md` where they conflict.

## A. Before we start: things you need to decide or provide

| # | Item | Why it matters |
|---|---|---|
| 1 | **`qatra_schema.sql` is not on this machine** (searched Downloads and the whole disk). | Section 5 says it is the single source of truth (43 tables, triggers, functions, views). Step 2 (DB) cannot start without it. I will not invent it. Please send it. Steps 1 and 3-onwards-that-don't-touch-the-DB can proceed, but the order of work needs it early. |
| 2 | **Tank sensor conflict.** v3 §1 #10 says "the tank water-level sensor is not part of this version. Do not add it." We already built it earlier at your request (migration `0006`, tank card on the app Home, `TankDrop` in the admin overview, `water_level` readings, firmware pin, demo data, ~25 files). | Plan: **remove it everywhere** (the v3 file is newer and explicit), through the `v3_local_first` migration. If you want to keep it, tell me before step 3 and I will leave it out of the removal list. |
| 3 | **128 files are uncommitted** since Phase 9 (the dashboard redesigns, phone sign-up, demo data, etc.). | v3 rewrites a large share of the same files. I recommend **one checkpoint commit first** so the refactor has a clean base and can be reviewed or reverted on its own. |
| 4 | Phase rule in `CLAUDE.md`: stop after each phase and wait. | I will treat each of the 9 steps in §11 as a checkpoint: tests, README/ASSUMPTIONS, short report, then wait for your "go". |

## B. Current state (what exists today)

- **Two runtimes.** Cloud: `backend/` (FastAPI, SQLAlchemy 2, Postgres 16, Redis only in `services/hub.py`). Edge: `edge/qatra_edge/` (17 modules, SQLite WAL + `sync_outbox`) that owns the decision engine, valves (GPIO), pump client, MQTT ingest, weather (rain hold) and the sync agent. v3 merges both into **one local server**.
- **Size.** backend/app 6.2k lines · backend/tests 1.7k (90 tests) · edge 1.9k + tests 0.9k (69 tests) · mobile/lib 7.9k · admin 1.3k · security 1.0k · packages 0.5k · ml/irrigation 0.3k (3 tests) · firmware 0.3k.
- **"zone" occurrences (code only):** backend ≈ 327, mobile ≈ 276, edge/ml/firmware/scripts ≈ 344, dashboards ≈ 78, plus docs, ARB files and tests.
- **DB:** 41 tables today (`zones`, `edge_sync_receipts`, … ) in `backend/app/models/{agri,identity,ml,security}.py`; Alembic `0001`–`0007` (each with a `.sql` twin).
- **Compose:** `infra/docker-compose.cloud.yml` + `docker-compose.edge.yml`. Mosquitto ACL has a `gateway` user and device patterns for the old `pump/%c/*` topics.
- **Firmware:** `firmware/sensor-node` and `firmware/pump-controller` (one `main.cpp` each).
- **ML:** `ml/irrigation/{train,simulator}.py` + one RF model; the edge loads it.

## C. Design decisions I will make (and write in `docs/ASSUMPTIONS.md` #69 onwards)

1. **One shared Python package, several entry points.** Keep `backend/app` as the only codebase. The v3 services (`worker`, `ai-engine`, `weather`, `ids-sensor`) become thin top-level folders `services/<name>/` with a Dockerfile and a `main.py` that imports `app.*`. This avoids duplicated models. The edge's logic moves into `backend/app/services/`.
2. **Edge → backend port, not a rewrite.** `engine`, `fao`, `features`, `forecast`, `irrigation`, `pump`, `valves`, `ingest`, `sim`, `weather` are ported to async SQLAlchemy over Postgres (the edge used raw SQLite SQL). Their 69 tests are ported and kept, not dropped.
3. **Redis:** removed. `hub.py` switches to Postgres `LISTEN/NOTIFY`, with the in-process hub kept as the fallback so tests (SQLite) still run. Rate limiting becomes in-process (`slowapi`, memory).
4. **Tests keep running on SQLite** for speed, **except** the migration test and the schema-equality test, which need a real Postgres 16 (see risks).
5. **Hardware simulator** = a Python fake field controller on the same MQTT topics (`SIMULATE_HARDWARE=true`), plus `SIMULATE_WEATHER=true` with scripted scenarios (rain tomorrow, heat wave, frost, rain-didn't-come).
6. **Relay server, tunnel client, backup, PKI, avahi** are delivered as config + docs and unit-checked where possible; they cannot be exercised against a real VPS here, so they are reported as **"configured, not run"**.
7. **Training data from the Open-Meteo archive** needs internet once. The download script is included; if the network is blocked when I run it, a clearly-labelled synthetic climatology for Tripoli is used and noted in ASSUMPTIONS.

## D. Work by section of the v3 file

### §2 Rename zone → irrigation line (mechanical, step 3)
- Backend: `models/agri.py` (`Zone`→`IrrigationLine`, `zones`→`irrigation_lines`, enum `zone_mode`→`line_mode`, every `zone_id`→`line_id`), `api/{farms,admin,edge,ws,security_core,security_forensics}.py`, `services/{events,explain,season,hub}.py`, `ids/*`, `forensics/*`, `seed.py`, `demo_data.py`, `tools/`, `cli_*`.
- Routes: `/farms/{id}/zones`→`/lines`, `/zones/{id}/*`→`/lines/{id}/*`, `/admin/zones`→`/admin/lines`, WS `zone:{id}`→`line:{id}`, `max_parallel_zones`→`max_parallel_lines`, view `v_zone_latest`→`v_line_latest`.
- Mobile: `features/zones/` → `features/lines/` (`zone_card`, `zone_detail_screen`, `zone_form_screen`, `decision_ui`, `charts`, `irrigate_sheet`), `farms/{api,models,providers,home_screen,farms_screens,flow_diagram}.dart`, `alerts`, `irrigation`, `core/api`, ARB ar/en (11 + en), generated `app_localizations*.dart`, tests.
- Dashboards: admin pages (`Farms, Overview, Readings, Schedules, ValvesPumps, IrrigationLog, Devices, Alerts, AiModel…`), `packages/api-client`, `packages/ui`, tests.
- Arabic UI: `منطقة / المنطقة / المناطق / مسار / المسارات` → `خط ري / خطوط الري`. **Not touched:** `المنطقة الزمنية`, `المنطقة الجغرافية`. The 6 notification templates in §2 are added verbatim.
- Also: `ml/`, `edge/` (before it is removed), `scripts/`, docs, `docs/screens/MAPPING.md`.
- Done when: the existing 90 backend + mobile + dashboard tests pass under the new names, and a grep for `zone` only finds timezone/region and the Alembic history.

### §3 Hardware docs (step 5)
`docs/hardware/wiring.md` + `hardware.md` rewritten: 1 BPI (Ethernet only, no GPIO), 1 ESP32, pin map (GPIO 34/35 soil, 4 DHT22, 32 flow via divider, 25/26/33/14 relays), active-LOW/HIGH configurable in `config.h`. Tank/water-level wiring removed.

### §4 Architecture and deployment (step 4)
- **New** `infra/docker-compose.yml` (linux/arm64): `nginx, api, worker, postgres, mosquitto, ai-engine, weather, ids-sensor, admin-dashboard, security-dashboard, backup, tunnel-client`; memory limit per container; `shared_buffers=256MB`, `work_mem=8MB`, uvicorn 2 workers.
- **Delete:** `docker-compose.cloud.yml`, `docker-compose.edge.yml`, the whole `edge/` package, `sync_outbox/sync_state/edge_sync_receipts`, `/edge/sync/*`, `/edge/models/*`, every "sync to cloud" string in code, UI and docs.
- **Retention + backup jobs** (nightly, in `worker`): raw readings 90 d (hourly/daily aggregates kept), `api_request_logs` 14 d, `security_events` 180 d; `pg_dump` to the external disk, 7 daily + 4 weekly; optional AES-256-GCM upload (off by default). `docs/deploy/backup-restore.md`.
- **Relay:** `infra/relay/` (Caddy/nginx + frps, SNI passthrough; Cloudflare Tunnel as the documented alternative), `tunnel-client` (frpc) in the compose. `edge_gateways.relay_connected` is set by a health check and shown in both dashboards. Trusted `X-Forwarded-For` only from the relay; admin IP allowlist applies through it. A page documents exactly what the relay can and cannot see.
- **PKI/mDNS:** `scripts/pki/` local CA → nginx + Mosquitto certificates; `qatra.local` via avahi; the Flutter app pins the CA.
- **Clients:** Flutter server-URL setting with auto-detect (`https://qatra.local` → relay domain) and a connection indicator (local / remote / offline); FCM token registered on the local server. Dashboards already use relative URLs.
- `GET /system/status` (DB, MQTT, controller online, last weather fetch, relay, disk).
- `Makefile`: `up, seed, test, demo` (replaces `up-cloud`, `edge-*`, `bench-cloud`).

### §5 Database (step 2, **blocked on `qatra_schema.sql`**)
- `backend/db/qatra_schema.sql` placed as the source of truth; models aligned to it table-for-table; **one** Alembic migration `v3_local_first` (rename `zones`→`irrigation_lines`, `zone_id`→`line_id`, device types, valves `device_id/relay_channel/gpio_pin` + `UNIQUE(device_id, relay_channel)`, drop `driver/gpio_line`, pumps `flow_sensor_id/no_flow_timeout_s`, `sensors.pulses_per_litre`, `irrigation_events.flow_verified`, `edge_gateways.relay_connected`, new `weather_forecasts`, `predictions` + `postpone_rain/forecast_id/rain_expected_mm/forecast_et0_mm`, alert kinds, planting tables + `planting_suitability()`, **drop sync tables and the tank sensor kind**).
- Keep: interlock / append-only / hash-chain triggers, `verify_audit_chain()`, roles `qatra_app / qatra_forensics / qatra_readonly`.
- Seed: 1 user per role (existing seed users kept), **1 farm with 2 lines** ("خط 1 — بطاطا" medium soil, "خط 2 — طماطم"), 1 field controller, 1 pump, 2 valves (CH2/CH3), 4 sensors + flow; FAO catalog from `data/crops_seed.json`; potato planting windows.
- `/lines/{id}/planting-check`, `/crops/{code}/planting-check?soil=&date=`; replaces `services/season.py` (month rule) with the DB function. Acceptance cases from §10 are tests.
- Test: old schema → `v3_local_first` → equals `qatra_schema.sql` (**needs Postgres 16**).

### §6–7 MQTT and firmware (step 5)
- `firmware/field-controller/` (PlatformIO) replaces `sensor-node/` and `pump-controller/` (both deleted). 30 s sampling (median of 5), flow by interrupt, `irrigate` sequence local on the ESP32, failsafes (a)–(g): no pump without an open valve, hard cap, heartbeat loss 15 s, boot = all OFF, no-flow 10 s, leak 30 s, E-stop + LED. NVS credentials, pinned CA, watchdog, backoff.
- Topics `qatra/{farm}/dev/{device}/{telemetry,status,log,cmd,ack}` + `qatra/{farm}/server/heartbeat`; `infra/mosquitto/acl.template` and `scripts/mqtt/render_acl.sh` rewritten (one credential per device, own topics only); replay protection (`ts` > 60 s, repeated `seq/nonce`) with a security event on invalid payloads. `config` command at boot maps line → relay channel.
- Python fake controller with the same topics and the same failsafes, for the server tests and `make demo`.

### §8 Weather + AI (steps 6–7)
- `services/weather/`: `WeatherProvider` abstraction + Open-Meteo (hourly + daily, 3 days), hourly fetch into `weather_forecasts`; decision path reads **only** the cache; offline rules (cache < 24 h, else sensors only + Hargreaves ET0, `forecast_id = NULL`); 06:00 and evening heat/frost alerts with configurable thresholds.
- `ml/irrigation/`: new hourly FAO-24 soil-water-balance `simulator.py` driven by archive weather, labelling the optimal action; models: RF classifier (decision), RF regressor (volume), RF regressors θ +1/3/6/12 h, plus linear/logistic baselines; forecast features and `forecast_available` flag; < 50 ms inference.
- `services/ai-engine/`: every 15 min and on each new reading, per line; safety rules enforced in code after the model (low confidence/missing → FAO-24 fallback; critical θ ignores rain; `postpone_rain` only with enough rain that arrives in time and re-evaluation after a miss; never above max runtime / pump cap / daily budget; manual/off/safe_mode lines get no auto irrigation); best-start-time selection (avoid 11:00–16:00, prefer night on heat days); Arabic reasons in `features.reasons`; water-saved metric vs fixed schedule and vs FAO-without-weather.
- Retrain (`training_jobs`) + activate from the admin dashboard; SHA-256 verified before load; models are local files.
- Benchmarks reworked to **BPI-M5 vs laptop** (`inference_benchmarks.location` keeps `edge`/`cloud`; UI label "جهاز مرجعي (Laptop)").

### §9 API and clients (step 8)
- New endpoints: `GET /farms/{id}/weather`, `GET /lines/{id}/decision/latest` (replaces `/recommendation`), `/lines/{id}/decisions`, `POST /lines/{id}/planting-check`, `GET /farms/{id}/water-saved`, `GET /system/status`, `/admin/weather/settings`, `/admin/lines`. IDOR tests re-run on `/lines/*`.
- **Flutter:** farms list with "add farm", add line (crop, planting date, soil, area, emitters + planting-check dialog), decision badges (incl. "مؤجل — مطر متوقع"), start time / litres / reasons, weather card, heat/frost/rain notifications with deep links, connection indicator. Tank card removed from Home. Layout, colours and components unchanged.
- **Admin dashboard:** lines, new «الطقس» page, AI page (class metrics, feature importance, retrain/activate, fallback rate), water-saved report, field-controller page (relay test with confirmation, live relays, flow), system status (tunnel, disk, backups). Tank card and `water_level` readings removed from Overview/Readings.
- **Security dashboard:** one field controller per farm, new-topic ACL view, relay traffic labelled; IDS rules: `cmd` for a line the device does not own → `unauthorized_access`; `leak_detected`/`no_flow` storms → `sensor_tampering`.

### §10 Docs and tests (step 9)
Rewrite `README.md`, `docs/ARCHITECTURE.md` (new), `docs/hardware/wiring.md`, `docs/deploy/bpi-m5.md` (new), update `docs/API.md`, `docs/db.md`, `docs/ASSUMPTIONS.md` (incl. "no tank-level sensor in v3"), `docs/security/mqtt.md`, `CLAUDE.md` (stack, layout, "line" wording). Tests: the 10 groups in the v3 file; `make demo` runs the scripted scenario *rain tomorrow → postpone → rain didn't come → irrigate at 05:30*.

## E. Risks

| Risk | Mitigation |
|---|---|
| The schema file may differ from our current models in ways that touch many files. | Step 2 first; run the full suite right after. |
| Migration + schema-equality tests need Postgres 16 (not just SQLite). | Check Docker/Postgres availability at step 2; if not available here, tests are written and marked skipped with the reason, and reported as "not run". |
| Porting the edge to Postgres can change timing/behaviour. | Port its 69 tests first and keep them green. |
| Mechanical rename may hit unrelated words ("zone" in timezone libs, Arabic words). | Scripted rename with an allow-list, then a manual grep review. |
| Firmware cannot be compiled or flashed here. | Compiled only if PlatformIO is available; otherwise reported as "not compiled"; the Python simulator mirrors the failsafes and is what is tested. |
| Relay/VPS/FCM/real sensors cannot be exercised here. | Delivered as config + docs, reported as "mock / configured, not run". |

## F. Order and checkpoints

1. Plan (this file) → **review** · 2. DB + migration + seed · 3. Rename everywhere · 4. Infra (one compose, no sync/SQLite, backup, relay, `/system/status`) · 5. Firmware + MQTT + simulator · 6. Weather · 7. AI · 8. Clients (Flutter → admin → security) · 9. Docs, tests, `make demo`, benchmarks, final report.

Each step ends with: tests run, README/ASSUMPTIONS updated, a short report (works / mocked), then I wait for your go.
