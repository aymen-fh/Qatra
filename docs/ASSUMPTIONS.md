# Assumptions & decisions

1. **Gateway = Banana Pi BPI-M5** (not Raspberry Pi as in the original project document); GPIO via libgpiod.
2. **Auth = own JWT (EdDSA)** so every login attempt is visible to the security system. Firebase is used only for FCM push. The original doc said Firebase Auth.
3. **Mobile app = Flutter** (spec). The existing React/Vite code is a design prototype only and lives in `mobile/_prototype/`. Flutter is built in Phase 4.
4. **Admin/security dashboard screens come from Figma Make** (link given by the owner). The Figma MCP server is registered but authentication is done by the owner, so the screen-to-app mapping (`docs/screens/MAPPING.md`) is still pending. The split rule is in CLAUDE.md.
5. **No self-registration.** Farmers are created by an admin (`POST /admin/users`); admins by the super admin. The prototype's "sign up" screen will be removed in Flutter.
6. **Phase 1 tests run on SQLite** (Docker/Postgres not installed). Postgres-only features (triggers, Timescale, partitions) are covered by an offline check of the generated PG DDL; one test marked `postgres` runs the migration on a real server when `POSTGRES_TEST_URL` is set. SQLite gets equivalent append-only triggers so the behaviour is tested here too.
7. **Migration 0001 is a frozen PG DDL snapshot** (`alembic/versions/0001_initial.sql`, regenerated with `tools/gen_initial_sql.py`), later migrations are normal Alembic revisions. Enums are VARCHAR + CHECK (no native PG enums) so they are easy to evolve. UUIDs are generated in Python (not `gen_random_uuid()`).
8. **sensor_readings** has a composite PK (id, recorded_at) as Timescale requires; ingestion (Phase 2) assigns ids. TimescaleDB is optional at migration time (falls back to a plain table).
9. **Python**: local machine has 3.15, Docker image uses 3.12 as in the spec. Dependencies installed fine on both.
10. **Hardware (from the photos, see docs/hardware/hardware.md):** DHT11 (not DHT22), a *resistive-looking* soil sensor (spec assumed capacitive: corrosion + per-sensor calibration needed), single-channel 5V relays (one per valve + one for the pump), YF-S401 flow sensor (0.3–6 L/min, smaller than the YF-S201 in the spec), 12 V NC solenoid valves 10–12 mm. The pump model is unknown.
11. Seed e-mail addresses use `example.com` because the API validates e-mails (`.local` is rejected).
12. Refresh token: JSON body for mobile; for dashboards (`X-Client: web`) it is an httpOnly, Secure, SameSite=Strict cookie scoped to `/api/v1/auth`.
13. TOTP codes are accepted with ±1 step; replay of the same code inside the window is not blocked yet (hardening phase).
14. Audit chain appends are serialised per process with an asyncio lock; with several workers, switch to a PG advisory lock (hardening phase).
15. **Demo-scale hardware (owner decision):** everything 5 V where possible, one relay available now (more can be bought), pump not bought yet. The valves bought are 12 V NC, so they need a separate 12 V supply. Valve count/relay channels are configuration, and the simulator covers missing parts.
16. **Phase 2 testing:** Mosquitto and PlatformIO are not installed on the dev machine, so the broker config, ACLs, firmware and Docker files are written but **not run/compiled**. The edge logic (ingest, interlocks, irrigation, pump protocol incl. failsafes) is tested end-to-end on an in-memory bus with simulated nodes; `MqttBus` (aiomqtt/TLS) and `GatewayGpioValveDriver` (tested with a fake `gpiod` module for libgpiod 1.x and 2.x) have not touched real hardware.
17. **Edge farm config** comes from `edge/config/farm.json` until the cloud sync (Phase 3) supplies it. MQTT device id == username == client id == `devices.mqtt_client_id`.
18. **Replay rule:** telemetry timestamps must advance (seq resets at reboot); pump commands use `ts` skew ≤ 60 s + a nonce ring buffer.
19. **Pump on without a valve is refused; the last open valve cannot close while the pump runs** (forced close only after OFF is not acknowledged). The pump's physical button is a deliberate maintenance override (30 s) that bypasses the gateway rules.
20. **BPI-M5 GPIO line offsets are not hard-coded**: they depend on the OS image, found with `gpioinfo` and supplied through `VALVE_GPIO_LINES`.
21. Sensor "configurable publish interval from the gateway" (spec 6.2) is not implemented yet: interval is set over serial (`set interval`).
