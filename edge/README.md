# Edge gateway (Banana Pi BPI-M5)

```bash
cd edge && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp config/farm.example.json config/farm.json     # your zones / devices / valves
SIMULATE_HARDWARE=true EDGE_FARM_FILE=config/farm.json EDGE_API_TOKEN=$(openssl rand -hex 16) .venv/bin/python -m qatra_edge
.venv/bin/python -m pytest -q
```
Simulator mode (default) runs fake ESP32 nodes + a fake pump controller on an in-memory bus: no hardware, no broker. API (LAN, `X-Edge-Token`): `GET /health`, `GET /status`, `POST /zones/{id}/irrigate {"duration_min"}`, `POST /zones/{id}/stop`, `POST /emergency-stop`, `POST /emergency-reset`.

Real hardware: `SIMULATE_HARDWARE=false`, MQTT_* env vars, `VALVE_GPIO_CHIP` / `VALVE_GPIO_LINES` (see `docs/hardware/wiring.md`). Needs `python3-libgpiod` from apt.
Modules: `ingest` (validation), `valves` (drivers + interlock), `pump` (commands/ACK/heartbeat), `irrigation` (executor), `sim`, `db` (SQLite WAL + `sync_outbox`), `app` (wiring + API).
Not in Phase 2: decision engine / AI (Phase 3), cloud sync agent (Phase 3), IDS sensor (Phase 6).
