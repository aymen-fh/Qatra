# MASTER PROMPT — "Qatra / قطرة" Secure Smart Irrigation Platform

> Paste this whole file into your AI coding agent (Claude Code, Cursor, etc.) together with the UI screenshots and `crops_seed.json`. Work phase by phase (section 14). Do not skip the clarifications in section 0.

---

## 0. Your role and how to work

You are a senior full-stack + IoT + security engineer. You will build **Qatra (قطرة)**, a graduation project for an IT faculty in Libya: a *Secure Smart Agriculture Platform for Irrigation Prediction using Edge Computing, IoT and AI*.

Rules for you (the agent):

1. **UI already exists.** I will attach screenshots/files of (a) the Flutter mobile app screens and (b) the web dashboard screens. **Keep the visual design** (colors, layout, components, Arabic texts). Your job is to build the database, backend, edge services, firmware and to **wire the existing screens to real data**. Where a screen I gave you is missing something the spec below needs, add it in the same visual style.
2. **The dashboard screens I give you mix Admin and Super-Admin features in one app. You must split them into two separate web apps** (section 9): `admin-dashboard` (agriculture/system operations) and `security-dashboard` (cybersecurity officer). Move every security page out of the admin app, adapt navigation/menus/routes on both, and enforce the split on the backend with RBAC — hiding a menu item is not enough.
3. Everything user-facing is **Arabic first, RTL**, with English as a secondary locale. Numbers in Western digits. Dates in `Africa/Tripoli` timezone.
4. Work in the phases of section 14. At the end of each phase: run it, write/run tests, update `README.md`, and give me a short report of what works and what is mocked.
5. Never hard-code secrets. Use `.env` files (with `.env.example` committed) and Docker secrets.
6. If something in this spec is ambiguous, state your assumption in `docs/ASSUMPTIONS.md` and continue; ask me only if a wrong guess would be expensive to redo.

---

## 1. Project summary

Sensors in the field measure **soil moisture, air temperature and air humidity**. An **ESP32** sensor node in each zone sends readings over **MQTT (TLS)** to an **edge gateway (Banana Pi BPI-M5)** inside the farm. The gateway stores data locally, runs the **irrigation-prediction AI model**, decides when and how much to irrigate **per crop zone**, opens the right **solenoid valve**, and tells the **ESP32 pump controller** to run the pump. It keeps working when the internet is down. Results sync to a **cloud backend**, which serves the **Flutter app** (farmer) and the two **web dashboards** (admin, cybersecurity super admin).

A second AI model performs **intrusion detection** (IDS) on logs and network traffic. Detections automatically open a **security case**, run **incident-response playbooks**, collect **digital-forensics evidence** (SHA-256 hashed, AES-256 encrypted, with chain of custody) and produce a **forensic report**.

### Roles

| Role | Where | Can do | Must NOT do |
|---|---|---|---|
| `farmer` | Flutter app | Own farms/zones/crops, live readings, AI recommendations, manual irrigation of own zones, water usage, notifications (incl. security alerts about own account/devices) | See other farmers' data, any admin/security page |
| `admin` | admin-dashboard | Manage farmers, farms, zones, crop catalog (FAO parameters), devices registration, valves/pumps, schedules, irrigation logs, AI irrigation model (metrics, retrain, activate), reports, notifications broadcast | Security cases, evidence, IDS, audit log, blocking IPs, issuing device credentials, managing admin accounts |
| `super_admin` (cybersecurity officer) | security-dashboard | Security overview, IDS detections, cases, incident response actions, evidence vault, chain of custody, forensic reports, audit log (read-only, verifiable), login attempts/sessions, lock/unlock any account, revoke sessions, create/disable **admin** accounts, approve/revoke/quarantine devices & MQTT credentials, blocked IPs, IDS model management, pentest reports, security settings | Edit agricultural data (farms, crops, irrigation) or trigger irrigation — least privilege / separation of duties |

`super_admin` login **requires TOTP MFA**. `admin` MFA is optional but supported.

---

## 2. Hardware (actual parts we use)

| Part | Role | Notes for you |
|---|---|---|
| **Banana Pi BPI-M5** (Amlogic S905X3, aarch64, 4 GB) running Armbian/Debian | Edge gateway: MQTT broker, local DB, AI inference, decision engine, valve control, IDS sensor | Replaces the "Raspberry Pi" mentioned in the original project document. Everything must build for `linux/arm64`. GPIO via **libgpiod** (`python3-libgpiod` / `gpiod`), not RPi.GPIO. It has no usable ADC on the header → analog sensors go on ESP32s. |
| **ESP32** (one per zone) — *sensor node* | Reads soil moisture + DHT, publishes telemetry | Use **ADC1 pins only (GPIO32–39)** for the soil sensor: ADC2 does not work while Wi-Fi is on. |
| **ESP32** — *pump controller* | Only switches the **water pump** ON/OFF through a relay | Must have a hardware/software failsafe (section 6.4). |
| **Capacitive soil-moisture sensor** (v1.2/v2.0) | Soil moisture | Raw ADC → % via per-sensor calibration (dry/wet raw values stored in DB). |
| **DHT11 / DHT22** | Air temperature + air humidity | The project doc says DHT22; we may use DHT11. Support both via config (`DHT_TYPE`). Note: DHT measures **air**, not soil. |
| **Solenoid valves** (one per crop zone, normally-closed, 12 V DC or 24 V AC — make it configurable) | Route water to the specific crop zone | Driven by a **relay board on the Banana Pi GPIO** (default). Each valve = one relay channel. Flyback diode for DC coils, separate PSU. |
| **Relay module(s)** (opto-isolated, 3.3 V-logic compatible) | Pump relay (on pump ESP32), valve relays (on gateway) | Active-LOW vs active-HIGH configurable. |
| Water pump | Pressurises the line | Pump must **never** run with all valves closed. |
| *(optional)* flow sensor YF-S201 | Actual litres delivered | If present, use it for `actual_volume_l`; otherwise estimate from flow rate × time. |

**Assumption (write it in ASSUMPTIONS.md):** valves are switched by the gateway's relay board; the pump is switched only by the pump ESP32. Make the valve driver pluggable (`GatewayGpioValveDriver`, `Esp32ValveDriver`) so we can move valves to an ESP32 later without changing the decision engine.

Provide in `docs/hardware/`: a wiring table (pin → component) for each board, a Mermaid/ASCII wiring diagram, power-supply notes, and a calibration procedure for the soil sensors (dry in air, wet in water/saturated soil).

---

## 3. Architecture and tech stack

```
[ESP32 sensor nodes] --MQTT/TLS 8883--> [Banana Pi edge gateway]
[ESP32 pump ctrl]   <--MQTT/TLS------->   ├─ Mosquitto (TLS, per-device creds, ACL)
                                          ├─ edge-ingest (validate, store, anomaly check)
                                          ├─ edge-brain (FAO water balance + AI prediction + decision engine + scheduler)
                                          ├─ valve-driver (libgpiod relays) + interlock with pump
                                          ├─ edge-api (local REST for LAN / health)
                                          ├─ ids-sensor (flow features + log shipping + IDS inference)
                                          ├─ SQLite (WAL) local DB + sync_outbox
                                          └─ sync-agent  --HTTPS mTLS--> [Cloud]
[Cloud] FastAPI backend + PostgreSQL 16 (+TimescaleDB) + Redis + worker
        ├─ /api/v1 REST (JWT)  ← Flutter app, admin-dashboard, security-dashboard
        ├─ WebSocket /ws (live readings, alerts)
        ├─ FCM push notifications
        └─ security pipeline (IDS cloud model, cases, IR playbooks, forensics, reports)
```

| Layer | Choice |
|---|---|
| Cloud backend | Python 3.12, **FastAPI**, SQLAlchemy 2 (async) + **Alembic**, Pydantic v2, **PostgreSQL 16** (+ TimescaleDB extension for `sensor_readings`; fall back to monthly native partitions if Timescale unavailable), **Redis** (rate limiting, cache, pub/sub), **ARQ or Celery** workers, WeasyPrint for PDF reports |
| Edge | Python 3.12, FastAPI (small), paho-mqtt / aiomqtt, SQLite (WAL), scikit-learn/joblib or ONNX Runtime, APScheduler, gpiod, nfstream (flow features), Docker Compose for arm64 |
| Broker | Eclipse Mosquitto 2.x, TLS 1.2+, password file or mTLS per device, ACL file |
| Firmware | PlatformIO + Arduino framework for ESP32, `PubSubClient` or `esp-mqtt`, `ArduinoJson`, `DHT sensor library` |
| Mobile | Flutter 3.x, **Riverpod** (or Bloc if the existing code uses it), **dio** (interceptors for token refresh), **go_router**, **flutter_secure_storage**, **fl_chart**, **firebase_messaging** (push only), `intl` + ARB l10n (ar, en) |
| Dashboards | React 18 + TypeScript + Vite, TailwindCSS (RTL), shadcn/ui, TanStack Query, React Router, Recharts, i18next; shared code in `dashboards/packages/ui` and `dashboards/packages/api-client` (generated from OpenAPI) |
| Auth | **Own JWT auth** in FastAPI (needed so the security system sees every login attempt). Firebase is used **only for FCM push**. (The original doc mentioned Firebase Auth; document this decision.) |
| Infra | Docker Compose (cloud + edge), Nginx reverse proxy with TLS, a `scripts/pki/` folder that creates a private CA + server + per-device certificates with `openssl` |

### Repository layout (monorepo)

```
qatra/
  backend/            # FastAPI cloud API, models, alembic, workers, security pipeline
  edge/               # gateway services (ingest, brain, valve-driver, ids-sensor, sync, edge-api)
  firmware/
    sensor-node/      # PlatformIO project
    pump-controller/  # PlatformIO project
  mobile/             # Flutter app (existing UI goes here)
  dashboards/
    admin/            # admin-dashboard
    security/         # security-dashboard (super admin)
    packages/ui, packages/api-client
  ml/
    irrigation/       # data simulator, training, evaluation, export
    ids/              # dataset prep (Edge-IIoTset, TON_IoT, CIC-IDS2017), training, export
  infra/              # docker-compose.cloud.yml, docker-compose.edge.yml, nginx, mosquitto, pki
  data/crops_seed.json
  docs/               # ASSUMPTIONS.md, API.md, hardware/, security/, thesis-figures/
```

---

## 4. Agronomy logic (FAO-24) — the brain of the irrigation system

Source: **FAO Irrigation & Drainage Paper No. 24 "Crop Water Requirements"** (Doorenbos & Pruitt). Seed the crop catalog from `data/crops_seed.json` (summary in section 4.6). All parameters stay editable by `admin`.

### 4.1 Soil water

- Soil type per zone: `fine` (heavy/clay), `medium` (loam), `coarse` (sandy). Total available water **Sa** = 200 / 140 / 60 mm per metre of soil (Table 39).
- Root depth **Zr** (m): grows from `root_depth_min` at planting to `root_depth_max` at the end of the development stage (linear interpolation); perennials use `root_depth_max`.
- **TAW** (mm) = Sa × Zr. **RAW** (mm) = p × TAW, where **p** = crop's allowable depletion fraction.
- p correction (Table 39 footnote): if ETc ≤ 3 mm/day → p × 1.3 (cap 0.8); if ETc ≥ 8 mm/day → p × 0.7.

### 4.2 Mapping the sensor to depletion

The soil sensor gives a calibrated **relative moisture θ% where 100% = field capacity and 0% = wilting point** (calibrate per zone; store `fc_raw` and `wp_raw` or dry/wet raw values).
- Depletion fraction **Dr = 1 − θ/100**; depletion in mm = Dr × TAW.
- **Critical threshold**: θ_crit = (1 − p) × 100. Irrigation is needed when θ ≤ θ_crit.
- Allow `admin` to override `moisture_min` / `moisture_target` per zone (default target 90%).

### 4.3 Crop water use

- **ET0** from **Hargreaves**: ET0 = 0.0023 × Ra × (Tmean + 17.8) × √(Tmax − Tmin), Ra computed from latitude (farm `lat`) and day of year (FAO-56 formula). Use the last 24 h of DHT temperature for Tmax/Tmin/Tmean.
- **Kc by growth stage** from `planting_date` and stage lengths (initial / development / mid / late): initial = `kc_initial_default`; development = linear from kc_ini to kc_mid; mid = kc_mid; late = linear from kc_mid to kc_end.
- kc_mid/kc_end depend on climate: the catalog stores a "humid" value (RHmin > 70%) and an "arid" value (RHmin < 20%) for wind 0–5 m/s. **Interpolate linearly on the daily minimum air humidity** from the DHT.
- Perennials (olive, date palm, citrus, alfalfa, grapes): use the constant / monthly kc given in the seed notes.
- **ETc** = Kc × ET0 (mm/day).

### 4.4 Irrigation amount and duration (per zone)

- Net depth (mm) = (θ_target − θ_now)/100 × TAW.
- Gross depth (mm) = net / Ea; Ea default 0.90 for drip, 0.75 sprinkler, 0.60 surface (zone field `irrigation_method`).
- **Volume (L) = gross depth (mm) × zone area (m²)** (1 mm on 1 m² = 1 L).
- **Duration (min) = volume / zone flow rate (L/min)**, where flow rate = emitters × emitter_lph / 60 or a measured value. Cap by `max_runtime_min` per zone and pump.
- Interval estimate (days) = RAW / ETc (shown in the app as "next irrigation in ~X days").

### 4.5 Decision engine (runs every 5 min on the edge, per zone)

1. Skip if zone `mode = manual` or disabled, or sensor stale (> 10 min) → raise "sensor offline" alert instead.
2. Get latest θ, ETc, and the AI forecast (section 5.1).
3. Classify: **`no_need`** (θ forecast stays above θ_crit for the next 12 h), **`within_hours`** (forecast crosses θ_crit in ≤ 12 h → schedule start time *before* crossing, preferring early morning 05:00–08:00 or evening to reduce evaporation), **`immediate`** (θ ≤ θ_crit now).
4. Compute volume/duration (4.4). Respect a per-farm queue: by default **only one valve open at a time** (configurable `max_parallel_zones`) because one pump feeds all zones.
5. Execute: open valve → wait `valve_open_delay_s` (2 s) → send pump ON (with `max_runtime_s`) → monitor → pump OFF → wait → close valve. Log an `irrigation_event` with θ before/after.
6. Write a `prediction` row and push a notification to the farmer (in Arabic).

### 4.6 Crop catalog seed (from FAO-24; full data + notes in `data/crops_seed.json`)

Soil Sa: fine 200, medium 140, coarse 60 mm/m. kc_initial_default 0.45 for annual crops (approximation of FAO-24 Fig. 7 — mark as editable).

| code | المحصول | stages ini/dev/mid/late (days) | kc_mid humid→arid | kc_end humid→arid | root depth m | p | RAW fine/med/coarse mm/m |
|---|---|---|---|---|---|---|---|
| tomato | طماطم | 30/40/45/30 (145) | 1.05→1.2 | 0.6→0.65 | 0.7–1.5 | 0.4 | 80/60/25 |
| potato | بطاطا | 25/30/45/30 (130) | 1.05→1.15 | 0.7→0.75 | 0.4–0.6 | 0.25 | 50/30/15 |
| onion_dry | بصل جاف | 15/25/70/40 (150) | 0.95→1.05 | 0.75→0.8 | 0.3–0.5 | 0.25 | 50/35/15 |
| onion_green | بصل أخضر | 25/30/10/5 (70) | 0.95→1 | 0.95→1 | 0.3–0.5 | 0.25 | 50/35/15 |
| pepper | فلفل | 30/35/40/20 (125) | 0.95→1.05 | 0.8→0.85 | 0.5–1 | 0.25 | 50/35/15 |
| cucumber | خيار | 25/35/50/20 (130) | 0.9→0.95 | 0.7→0.75 | 0.7–1.2 | 0.5 | 100/70/30 |
| melon | بطيخ / شمام | 25/35/40/20 (120) | 0.95→1 | 0.65→0.75 | 1–1.5 | 0.35 | 70/50/25 |
| eggplant | باذنجان | 30/45/40/25 (140) | 0.95→1.05 | 0.8→0.85 | 0.3–0.6 | 0.2 | 40/30/15 |
| beans_green | فاصوليا خضراء | 20/30/30/10 (90) | 0.95→1 | 0.85→0.9 | 0.5–0.7 | 0.45 | 90/65/30 |
| peas | بازلاء | 25/30/30/15 (100) | 1.05→1.15 | 0.95→1.05 | 0.6–1 | 0.35 | 70/50/25 |
| carrot | جزر | 25/35/40/20 (120) | 1→1.1 | 0.7→0.8 | 0.5–1 | 0.35 | 70/50/20 |
| cabbage | ملفوف / قرنبيط | 25/35/25/10 (95) | 0.95→1.05 | 0.8→0.9 | 0.4–0.5 | 0.45 | 90/65/30 |
| lettuce | خس | 20/30/15/10 (75) | 0.95→1 | 0.9→0.9 | 0.3–0.5 | 0.3 | 60/40/20 |
| spinach | سبانخ | 20/20/15/5 (60) | 0.95→1 | 0.9→0.95 | 0.3–0.5 | 0.2 | 40/30/15 |
| beet_table | بنجر المائدة | 15/25/20/10 (70) | 1→1.05 | 0.9→0.95 | 0.6–1 | 0.5 | 100/70/35 |
| wheat | قمح | 25/35/65/40 (165) | 1.05→1.15 | 0.25→0.2 | 1–1.5 | 0.55 | 105/70/35 |
| barley | شعير | 25/35/65/40 (165) | 1.05→1.15 | 0.25→0.2 | 1–1.5 | 0.55 | 110/75/35 |
| maize | ذرة حبوب | 30/40/50/30 (150) | 1.05→1.15 | 0.55→0.6 | 1–1.7 | 0.6 | 120/80/40 |
| sorghum | ذرة رفيعة | 20/35/40/30 (125) | 1→1.1 | 0.5→0.55 | 1–2 | 0.55 | 110/75/35 |
| sunflower | عباد الشمس | 25/35/45/25 (130) | 1.05→1.15 | 0.4→0.35 | 0.8–1.5 | 0.45 | 90/60/30 |
| groundnut | فول سوداني | 35/45/35/25 (140) | 0.95→1.05 | 0.55→0.6 | 0.5–1 | 0.4 | 80/55/25 |
| sugarbeet | بنجر سكري | 35/60/70/40 (205) | 1.05→1.15 | 0.9→1 | 0.7–1.2 | 0.5 | 100/70/30 |
| alfalfa | برسيم حجازي | perennial | 0.85→0.95 | 0.85→0.95 | 1–2 | 0.55 | 110/75/35 |
| olive | زيتون | perennial | 0.4→0.7 | 0.4→0.7 | 1.2–1.7 | 0.65 | 130/95/45 |
| date_palm | نخيل التمر | perennial | 0.8→1 | 0.8→1 | 1.5–2.5 | 0.5 | 100/70/30 |
| citrus | حمضيات | perennial | 0.65→0.75 | 0.65→0.75 | 1.2–1.5 | 0.5 | 100/70/30 |
| grapes | عنب | perennial | —→— | —→— | 1–2 | 0.35 | 70/50/20 |
| strawberry | فراولة | perennial | —→— | —→— | 0.2–0.3 | 0.15 | 30/20/10 |

---

## 5. AI models

### 5.1 Irrigation prediction model (runs on the edge)

- **Task A (regression):** predict θ at +1 h, +3 h, +6 h, +12 h. **Task B (classification):** `no_need` / `within_hours` / `immediate`. Also output `hours_to_threshold` and `water_need_pct` = Dr/p × 100.
- **Features:** θ now; θ deltas over 1/3/6 h; air temp, air humidity (now + 6 h means); hour-of-day as sin/cos; day-of-year sin/cos; crop Kc now; growth stage; soil type (one-hot); TAW; hours since last irrigation; last irrigation volume per m²; ETc.
- **Algorithms:** baseline **Linear Regression**, main **Random Forest Regressor/Classifier** (as in the project doc); optionally Gradient Boosting for comparison. Report MAE/RMSE/R² for regression and accuracy/F1/confusion matrix for classification.
- **Training data:** real readings are few at the start, so write `ml/irrigation/simulator.py` — a daily/hourly **soil water balance simulator** using the FAO formulas above, Libyan coastal climate profiles (e.g. Tripoli/Misrata temperature ranges by month) with noise, random irrigation events, and sensor noise. Train on simulated data, then fine-tune/retrain on real data collected in the DB (admin presses "Retrain" in the dashboard → background job).
- **Export:** joblib (and ONNX if feasible) with `sha256` of the file stored in `ml_models`; edge downloads the active model via the sync channel and **verifies the hash before loading**. Keep the FAO rule-based logic as a **fallback** if the model is missing or its confidence < threshold.

### 5.2 Intrusion detection model (IDS)

- **Datasets:** **Edge-IIoTset**, **TON_IoT**, **CIC-IDS2017**. Write loaders that map each dataset's labels to one unified label set: `normal, sql_injection, xss, brute_force, port_scan, dos, ddos, unauthorized_access, suspicious_api`.
- **Important:** the deployed model may only use features we can compute live. Build two detectors and combine them (hybrid):
  1. **Network-flow model** (port scan, DoS/DDoS, brute force at network level, MQTT abuse): flow features extracted with **nfstream** on the gateway (and on the cloud server) — select the subset of CIC-style features available in both the datasets and nfstream. Random Forest / LightGBM.
  2. **HTTP request model** (SQLi, XSS, suspicious API): character n-gram TF-IDF + Logistic Regression / Linear SVM over method + path + query + body excerpt; train using the web-attack rows of CIC-IDS2017 plus public SQLi/XSS payload lists, with normal traffic generated from our own API.
  3. **Rule engine** (deterministic, explainable): ≥ 5 failed logins / 5 min per account or IP → brute_force; JWT invalid/expired-reuse → unauthorized_access; unknown MQTT client id / ACL denial → unauthorized_access; sensor value out of physical range or impossible jump → `sensor_tampering` anomaly; rate > N req/s per IP → dos.
- Output per detection: label, **confidence**, severity (mapping table: e.g. SQLi/XSS → high, DDoS → critical, port scan → medium, brute force → high, suspicious_api → medium), source IP, target (service/device/endpoint), features snapshot.
- Report precision/recall/F1 per class and confusion matrix; store in `ml_models.metrics` so the security dashboard can show them.

### 5.3 Edge vs cloud comparison (research requirement)

Implement a benchmark job that runs the same models on the Banana Pi and on the cloud server over the same test set and records **latency (ms), detection accuracy/F1, CPU %, RAM MB, energy estimate (optional)** into `inference_benchmarks`. The security dashboard and admin dashboard each show the relevant comparison chart. Export CSV for the thesis.

---

## 6. IoT protocol and firmware

### 6.1 MQTT topics (prefix `qatra/{farm_id}`)

| Topic | Direction | Payload (JSON) |
|---|---|---|
| `.../dev/{device_id}/telemetry` | node → gw | `{seq, ts, zone_id, soil_raw, soil_pct, air_temp_c, air_hum_pct, rssi, fw}` |
| `.../dev/{device_id}/status` | node → gw (retained, LWT = offline) | `{state:"online"|"offline", uptime_s, heap, ip}` |
| `.../dev/{device_id}/log` | node → gw | `{ts, level, msg}` (feeds forensics "ESP32 logs") |
| `.../pump/{device_id}/cmd` | gw → pump | `{cmd_id, action:"on"|"off", max_runtime_s, ts, nonce}` |
| `.../pump/{device_id}/ack` | pump → gw | `{cmd_id, result:"ok"|"rejected"|"failsafe", state, ts}` |
| `.../gw/heartbeat` | gw → pump | every 5 s |

- TLS on 8883 only; port 1883 disabled. Each device has its own username/password (or client certificate) issued by the super admin; **ACL**: a device may publish only to its own topics and subscribe only to its own `cmd`.
- Reject messages with old `ts` (> 60 s skew) or repeated `seq`/`nonce` (replay protection). Validate payload schema on ingest; invalid → security event.

### 6.2 Sensor node firmware
Wi-Fi with reconnect/backoff, NTP time, read every 30 s, median-of-5 for soil ADC, publish every 60 s (configurable from gateway), deep-sleep option, credentials in NVS (not in source), CA cert pinned, watchdog. Document how to enable **flash encryption and secure boot** (optional for demo).

### 6.3 Pump controller firmware
Subscribes to `cmd`, switches relay, ACKs. **Failsafes:** pump OFF if (a) `max_runtime_s` elapsed, (b) no gateway heartbeat for 15 s, (c) MQTT disconnected, (d) on boot/reset. Physical manual override button + status LED.

### 6.4 Interlocks on the gateway
Pump ON only if ≥ 1 valve is confirmed open; close valves only after pump OFF ACK (or timeout + force); global emergency stop endpoint; daily water budget per farm (optional); all commands logged.

---

## 7. Database (PostgreSQL, cloud) — design and implement with Alembic

Use UUID primary keys (`gen_random_uuid()`), `created_at/updated_at timestamptz`, soft delete (`deleted_at`) where useful, PostgreSQL enums or check constraints, and indexes on every FK and on `(zone_id, recorded_at desc)`-style time queries. Provide an **ER diagram** (Mermaid in `docs/db.md`) and a seed script (crops, soil types, one demo farm with 3 zones, one user of each role, demo devices).

### 7.1 Identity & access
- `users` (id, full_name, email unique, phone, password_hash [Argon2id], role [farmer|admin|super_admin], status [active|locked|disabled], mfa_enabled, mfa_secret_encrypted, failed_login_count, locked_until, last_login_at, last_login_ip, preferred_lang, created_by)
- `sessions` (id, user_id, refresh_token_hash, family_id, user_agent, ip, created_at, expires_at, revoked_at, revoked_reason) — refresh-token rotation with **reuse detection** (reuse → revoke whole family + security event)
- `login_attempts` (id, email_tried, user_id null, ip, user_agent, success, failure_reason, created_at)
- `password_resets` (id, user_id, token_hash, expires_at, used_at)
- `push_tokens` (id, user_id, fcm_token, platform, last_seen_at)

### 7.2 Agriculture
- `soil_types` (code PK, name_ar, name_en, sa_mm_per_m)
- `crops` (id, code unique, name_ar, name_en, category, is_perennial, stage_ini_days, stage_dev_days, stage_mid_days, stage_late_days, kc_ini, kc_mid_humid, kc_mid_arid, kc_end_humid, kc_end_arid, kc_monthly jsonb null, root_depth_min_m, root_depth_max_m, p_fraction, raw_fine, raw_medium, raw_coarse, notes, source, is_active)
- `farms` (id, owner_id → users, name, location_text, lat, lng, area_m2, default_soil_type, timezone, water_source, created_at)
- `zones` (id, farm_id, name, crop_id, planting_date, area_m2, soil_type, irrigation_method [drip|sprinkler|surface], efficiency, emitters_count, emitter_lph, flow_rate_lpm, moisture_min_override, moisture_target, max_runtime_min, mode [auto|manual|off], status)
- `edge_gateways` (id, farm_id, name, hardware_model, serial, os_version, agent_version, ip_local, last_seen_at, status, cert_fingerprint)
- `devices` (id, farm_id, gateway_id, zone_id null, type [sensor_node|pump_controller], hardware_model, mac unique, serial, firmware_version, mqtt_client_id unique, trust_status [pending|approved|quarantined|revoked], last_seen_at, last_ip, rssi, registered_by, approved_by, approved_at)
- `device_credentials` (id, device_id, kind [password|certificate], mqtt_username, secret_hash or cert_fingerprint, issued_by, issued_at, expires_at, revoked_at)
- `sensors` (id, device_id, zone_id, kind [soil_moisture|air_temperature|air_humidity|flow], model, unit, calib_dry_raw, calib_wet_raw, min_valid, max_valid, is_active)
- `sensor_readings` (**hypertable**/partitioned: id bigint, sensor_id, zone_id, value, raw_value, quality [ok|suspect|invalid], recorded_at, received_at, gateway_id) — retention policy + continuous aggregates (hourly, daily)
- `valves` (id, farm_id, zone_id unique, driver [gateway_gpio|esp32], relay_channel / gpio_line, active_low, normally_closed, state [open|closed|fault], last_changed_at)
- `pumps` (id, farm_id, device_id, flow_rate_lpm, power_w, max_runtime_min, state, last_changed_at)
- `irrigation_schedules` (id, zone_id, kind [ai|fixed|threshold], days_of_week, start_time, duration_min, volume_l, enabled, created_by)
- `irrigation_events` (id, zone_id, valve_id, pump_id, trigger [ai|schedule|threshold|manual|emergency_stop], triggered_by_user null, prediction_id null, planned_start, started_at, ended_at, planned_volume_l, actual_volume_l, duration_s, moisture_before, moisture_after, status [queued|running|completed|aborted|failed], abort_reason)
- `predictions` (id, zone_id, model_id, created_at, theta_now, theta_1h, theta_3h, theta_6h, theta_12h, theta_crit, hours_to_threshold, decision [no_need|within_hours|immediate], water_need_pct, et0_mm, kc, etc_mm, recommended_start_at, recommended_volume_l, recommended_duration_min, confidence, used_fallback bool, features jsonb)
- `daily_water_usage` (zone_id, date, volume_l, events_count, et_c_mm) — materialized by worker
- `alerts` (id, farm_id, zone_id, device_id, kind [low_moisture|sensor_offline|abnormal_value|pump_fault|valve_fault|irrigation_failed|security], severity, message_ar, message_en, data jsonb, created_at, acknowledged_by, acknowledged_at)
- `notifications` (id, user_id, alert_id null, title_ar, body_ar, title_en, body_en, data jsonb, channel [push|in_app], sent_at, read_at)

### 7.3 AI / models
- `ml_models` (id, purpose [irrigation|ids_flow|ids_http], algorithm, version, file_path, sha256, metrics jsonb, training_data_info jsonb, trained_at, trained_by, is_active, deployed_targets [edge|cloud])
- `training_jobs` (id, purpose, status, params jsonb, started_at, finished_at, log_path, result_model_id)
- `inference_benchmarks` (id, model_id, location [edge|cloud], samples, latency_ms_p50, latency_ms_p95, accuracy, f1_macro, cpu_pct, ram_mb, run_at, notes)

### 7.4 Security, incident response & forensics
- `security_events` (id bigint, source [api|app|system|mqtt|iot|gateway|network|db|auth], event_type, severity [info|low|medium|high|critical], src_ip inet, user_id, device_id, gateway_id, endpoint, http_method, status_code, payload_excerpt (truncated, PII-masked), raw jsonb, created_at) — partitioned by month
- `api_request_logs` (id bigint, ts, ip, user_id, method, path, query, status, latency_ms, req_bytes, res_bytes, user_agent, request_id) — high volume, partitioned, short retention
- `ids_detections` (id, detector [flow_model|http_model|rule], label, confidence, severity, src_ip, target_kind [service|device|endpoint|account], target_ref, model_id, features jsonb, event_ids bigint[], case_id null, created_at)
- `security_cases` (id, case_number e.g. `QTR-2026-0001`, title, attack_type, severity, status [open|investigating|contained|eradicated|recovered|closed|false_positive], detected_at, first_seen_at, last_seen_at, src_ips inet[], target_kind, target_ref, ai_confidence, assigned_to → users(super_admin), summary, root_cause, lessons_learned, created_at, closed_at, closed_by)
- `case_timeline` (id, case_id, ts, kind [detection|action|evidence|note|status_change], description, ref_table, ref_id, actor_id null)
- `response_actions` (id, case_id, action [block_ip|unblock_ip|lock_account|unlock_account|revoke_sessions|quarantine_device|revoke_device_credentials|rate_limit_ip|disable_endpoint|notify], automatic bool, params jsonb, status [pending|done|failed|reverted], result, executed_by null, executed_at, expires_at, reverted_at, reverted_by)
- `blocked_ips` (ip inet PK, reason, case_id, blocked_by null(auto), created_at, expires_at, scope [cloud|edge|both])
- `evidence` (id, case_id, evidence_number, kind [system_log|app_log|api_log|esp32_log|gateway_log|mqtt_log|db_log|network_capture|user_info|device_info|timeline|other], description, time_from, time_to, storage_path (encrypted blob), size_bytes, sha256_plain, sha256_cipher, enc_alg ('AES-256-GCM'), key_id, nonce, collected_at, collected_by null(system))
- `chain_of_custody` (id, evidence_id, action [collected|sealed|viewed|downloaded|verified|exported|transferred|decrypted], actor_id null, actor_ip, ts, sha256_observed, integrity_ok bool, note, prev_entry_hash, entry_hash) — **append-only** (revoke UPDATE/DELETE from app role; trigger that rejects updates) and **hash-chained**
- `forensic_reports` (id, case_id, version, file_path, sha256, generated_by, generated_at, content jsonb)
- `audit_logs` (id bigint, actor_id, actor_role, action, entity, entity_id, before jsonb, after jsonb, ip, user_agent, ts, prev_hash, hash) — append-only, hash-chained, covers every write done through admin/security dashboards and every privileged action
- `pentest_reports` (id, title, scope, methodology, tools, performed_by, performed_at, findings jsonb [{title, severity, cvss, component, description, recommendation, status}], file_path, sha256)
- `security_settings` (key PK, value jsonb, updated_by, updated_at) — thresholds, playbook toggles, auto-block duration, MFA enforcement, IP allowlist for admins
- `encryption_keys` (key_id PK, purpose, created_at, rotated_at, status) — **metadata only**; key material lives in env/Docker secret or a file readable only by the forensics service (document a KMS-ready interface)

### 7.5 Edge local DB (SQLite)
Mirror the subset the edge needs: `zones, crops, sensors, devices, valves, pumps, sensor_readings (7-day rolling), predictions, irrigation_events, alerts, security_events (local), ml_models (active only), config`, plus `sync_outbox (id, table, row_id, op, payload, created_at, sent_at, attempts)` and `sync_state`. Sync: edge pushes outbox in batches (idempotent upserts by UUID), pulls config/model changes by version number. Works offline indefinitely; catches up when online.

---

## 8. Backend API (FastAPI) — `/api/v1`

Generate OpenAPI and keep `docs/API.md` updated. All list endpoints: pagination, filtering, sorting. Every endpoint has an explicit role dependency.

- **Auth:** `POST /auth/login` (email+password → if MFA required returns `mfa_token`), `POST /auth/mfa/verify`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/password/forgot|reset|change`, `GET /auth/me`, `POST /auth/mfa/setup|enable|disable`.
- **Farmer (mobile):** `GET/POST/PATCH/DELETE /farms`, `/farms/{id}/zones`, `GET /zones/{id}/readings?from&to&interval`, `GET /zones/{id}/latest`, `GET /zones/{id}/predictions/latest`, `GET /zones/{id}/recommendation`, `POST /zones/{id}/irrigate {duration_min|volume_l}` (manual, confirmed, rate-limited), `POST /zones/{id}/stop`, `PATCH /zones/{id}/mode`, `GET /zones/{id}/irrigation-events`, `GET /farms/{id}/water-usage?period=day|week|month`, `GET /crops` (catalog), `GET/PATCH /notifications`, `POST /push-tokens`, `GET /farms/{id}/alerts`.
- **Admin:** `/admin/users` (farmers only), `/admin/farms`, `/admin/zones`, `/admin/crops` (CRUD FAO params), `/admin/devices` (register → status pending), `/admin/gateways`, `/admin/valves`, `/admin/pumps`, `/admin/schedules`, `/admin/irrigation-events`, `/admin/readings`, `/admin/alerts`, `/admin/models/irrigation` (metrics, retrain, activate), `/admin/benchmarks?purpose=irrigation`, `/admin/reports/water-usage` (CSV/PDF), `/admin/notifications/broadcast`, `/admin/stats/overview`.
- **Super admin:** `/security/overview`, `/security/events`, `/security/detections`, `/security/cases` (+ `/{id}/timeline`, `/{id}/actions`, `/{id}/evidence`, `/{id}/report`), `POST /security/cases/{id}/actions` (manual IR action), `POST /security/actions/{id}/revert`, `/security/evidence/{id}/verify` (recompute SHA-256 + log custody), `/security/evidence/{id}/download` (logs custody), `/security/blocked-ips`, `/security/login-attempts`, `/security/sessions` (+ revoke), `/security/users` (lock/unlock any user; create/disable admins), `/security/devices` (approve, quarantine, revoke, issue credentials → returns one-time secret), `/security/audit-logs` (+ `/verify-chain`), `/security/models/ids` (metrics, retrain, activate), `/security/benchmarks?purpose=ids`, `/security/pentest-reports`, `/security/settings`.
- **Edge (mTLS, gateway identity):** `POST /edge/sync/push`, `GET /edge/sync/pull?since_version`, `GET /edge/models/active/{purpose}` (file + sha256), `POST /edge/security/events`.
- **WebSocket** `/ws?token=` channels: `zone:{id}` live readings, `farm:{id}` alerts/irrigation status, `security` live detections (super_admin only).

---

## 9. Web dashboards (split the provided screens into two apps)

Both: Arabic RTL, dark/light theme, responsive, login page with MFA step, session timeout, CSRF-safe token storage (access token in memory, refresh token in httpOnly secure SameSite=strict cookie), permission-aware routing, empty/loading/error states, Arabic date formatting.

### 9.1 `admin-dashboard` (Admin)
Overview (farms, zones, active devices, today's water usage, irrigation events, alerts, map of farms) · Farmers · Farms → Zones (crop, planting date, soil, area, flow, mode, live θ gauge vs θ_crit) · Crop catalog (FAO parameters table, editable, with source note) · Devices & gateways (register, see trust status set by security, last seen, firmware) · Valves & pumps (state, manual test with confirmation) · Schedules · Irrigation log · Sensor readings explorer (charts per zone, export CSV) · AI irrigation model (metrics, LR vs RF comparison, feature importance, retrain, activate, edge-vs-cloud chart) · Water usage reports (per farm/zone/crop, saved litres vs fixed-schedule baseline) · Alerts · Broadcast notifications · Settings (own profile, MFA).

### 9.2 `security-dashboard` (Super Admin / cybersecurity officer)
Security overview (live detections feed via WS, attacks by type/severity over time, top source IPs, open cases, MTTD/MTTR) · IDS detections (filter by label/confidence/source; "open case" / "mark false positive") · Security cases list + **case detail** (summary, severity, AI confidence, target, timeline, response actions with revert, evidence list, notes, status workflow, assign) · Evidence vault (hash, encrypted size, **Verify integrity** button showing ✓/✗, download with reason → custody entry, full chain-of-custody view) · Forensic reports (generate PDF from case: incident details, timeline, evidence table with SHA-256, actions taken, conclusions; versioned; hash shown) · Blocked IPs · Login attempts & active sessions (revoke) · User security (lock/unlock, force password reset, create/disable admin accounts) · Device trust (pending approvals, issue/revoke MQTT credentials, quarantine) · Audit log (read-only, search, **Verify chain** button) · IDS model (per-class metrics, confusion matrix, dataset info, retrain/activate, edge-vs-cloud benchmark) · Pentest reports (upload/record findings with CVSS, status tracking) · Security settings (thresholds, auto-response playbooks on/off, block durations, admin IP allowlist, MFA policy).

---

## 10. Flutter app (Farmer) — wire the existing screens

Keep the provided UI. Implement: splash/onboarding → login (+ forgot password) → home (farms summary, alerts) → farm detail (zones cards: crop icon, θ% gauge with θ_crit marker, temp, humidity, AI decision badge `لا تحتاج ري / تحتاج ري خلال X ساعات / تحتاج ري فوري`, next irrigation time and litres) → zone detail (live chart via WS, 24h/7d/30d history, predictions curve θ forecast, irrigation history, manual irrigate/stop with confirmation dialog, auto/manual toggle) → add/edit farm & zone (crop picker from catalog with Arabic names, planting date, soil type with simple explanation, area, emitters) → water usage (charts, litres saved) → notifications (irrigation + security alerts, deep links) → profile/settings (language, password, logout all devices, active sessions).
Technical: clean architecture (data/domain/presentation), dio with refresh-token interceptor and certificate pinning, secure storage, offline cache of last data (Hive/Isar or drift), FCM handling foreground/background, Arabic l10n ARB files, unit + widget tests for critical flows.

---

## 11. Security implementation checklist (backend + edge + IoT)

- Argon2id passwords, password policy, account lockout with exponential backoff, generic login errors.
- JWT access 15 min (EdDSA or RS256, `kid` rotation), refresh 7 days rotated, reuse detection, logout revokes.
- RBAC + object-level authorization (farmer can only touch own farms — test this explicitly against IDOR).
- Input validation with Pydantic, ORM parameterized queries only, output encoding in dashboards, strict CORS, security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy), request size limits.
- Rate limiting (Redis) per IP and per user; stricter on `/auth/*` and irrigation commands.
- Every request logged to `api_request_logs`; security-relevant ones to `security_events`; middleware feeds the HTTP IDS model asynchronously (do not block requests; but block IPs in `blocked_ips` at Nginx/middleware level).
- TLS everywhere (Nginx for cloud, Mosquitto 8883, mTLS edge↔cloud). Private CA scripts.
- Device onboarding: admin registers device → super admin approves → credentials issued once → unknown/unapproved client IDs are rejected by Mosquitto ACL and generate `unauthorized_access` events.
- Secrets via env/Docker secrets; DB app role without DDL rights; separate DB role for forensics tables.
- Backups (pg_dump cron) + restore doc.

### 11.1 Automatic incident-response playbooks (configurable in security settings)

| Detection | Automatic actions (all reversible, with expiry) |
|---|---|
| brute_force | lock account 15 min, block IP 1 h, notify user + super admin |
| sql_injection / xss | block IP 24 h, open case (high), collect API/app/DB logs |
| port_scan | block IP on gateway firewall (nftables) and Nginx 24 h, case (medium) |
| dos / ddos | rate-limit then block offending IPs, case (critical), notify |
| unauthorized_access (token reuse / ACL denial) | revoke session family or device credentials, quarantine device, case |
| suspicious_api | revoke user tokens, require re-login, case (medium) |
| sensor_tampering | mark readings `suspect`, switch zone to safe mode (no AI auto-irrigation, alert farmer), case |

Never auto-block IPs in the admin allowlist; never lock the last active super_admin.

### 11.2 Forensics pipeline (on case creation)
1. Determine time window (first_seen − 30 min … last_seen + 10 min).
2. Collect evidence: system logs (journald), app logs, API logs, ESP32 logs (MQTT `log` topic store), gateway logs, Mosquitto logs, PostgreSQL logs/audit rows, network flows/pcap ring buffer (gateway keeps a rolling `tcpdump` ring buffer of the last N MB), user & device info snapshot, generated timeline.
3. For each item: compute **SHA-256** of the plaintext → encrypt with **AES-256-GCM** (random 96-bit nonce, key from key store, `key_id` recorded) → compute SHA-256 of ciphertext → store → write `chain_of_custody` entry `collected` + `sealed`.
4. Any view/download/verify writes a custody entry with the observed hash and integrity result.
5. Report generator builds a PDF (Arabic + English headings) and stores its hash.

---

## 12. Notifications (Arabic texts, examples)
- `🌱 المنطقة "طماطم 1" تحتاج ري خلال 4 ساعات — الكمية المقترحة 120 لتر.`
- `💧 بدأ الري التلقائي للمنطقة "بطاطا" لمدة 18 دقيقة.`
- `⚠️ حساس الرطوبة في المنطقة "بصل" لا يرسل بيانات منذ 15 دقيقة.`
- `🛡️ تم رصد محاولات دخول متكررة على حسابك، تم قفل الحساب مؤقتاً.`
Super admin gets security pushes/emails for severity ≥ high.

---

## 13. Testing, quality and deliverables
- Backend: pytest (unit + API tests with a test Postgres via Docker), coverage ≥ 70% on services; explicit tests for RBAC/IDOR, token reuse, lockout, custody hash chain, audit chain verification, FAO calculations (compare with a worked example), decision engine.
- Edge: simulator mode **without hardware** (`SIMULATE_HARDWARE=true`) — fake ESP32 publishers + fake GPIO — so the whole system can be demoed on a laptop.
- Attack simulation scripts in `security/attack-sim/` for the demo (run only against our own lab environment): login brute force, SQLi/XSS payloads against the API, nmap port scan, hping3/slowloris-style flood at low rate, rogue MQTT client. Each must produce a detection → case → actions → evidence → report.
- Pentest checklist doc (OWASP ASVS / API Top 10 / MQTT) to be filled in by the security student.
- Docker Compose: `make up-cloud`, `make up-edge`, `make seed`, `make test`, `make demo`.
- Docs: README, ASSUMPTIONS, API, DB ER diagram, hardware wiring, deployment on Banana Pi, thesis figures (architecture, sequence diagrams for irrigation and incident response).

---

## 14. Phases (do them in this order)

1. **Foundation:** monorepo, Docker Compose, PostgreSQL schema + Alembic migrations + seed (crops from JSON), auth (JWT, MFA, RBAC), audit log middleware.
2. **IoT + edge core:** Mosquitto TLS/ACL, firmware (sensor + pump), edge ingest, SQLite, valve driver + interlocks, hardware simulator.
3. **Agronomy + AI irrigation:** FAO engine, simulator dataset, LR/RF training, edge inference + fallback, decision engine, irrigation events, sync to cloud.
4. **Farmer app:** wire existing Flutter screens, WebSocket live data, FCM.
5. **Admin dashboard:** split from provided screens, implement pages in 9.1.
6. **Security core:** request logging, rule engine, IDS models (flow + HTTP), detections, cases, playbooks, blocked IPs.
7. **Forensics:** evidence collection, AES-256-GCM, SHA-256, chain of custody, PDF reports.
8. **Security dashboard:** pages in 9.2.
9. **Benchmarks + attack simulation + hardening + docs.**

Start with Phase 1 now. First, list the screenshots I attached and map each one to: app (mobile/admin/security), route name, and the API endpoints it needs — and show me which existing dashboard screens you will move to the security dashboard.
