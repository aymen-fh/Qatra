"""Local SQLite (WAL) mirror of the subset the edge needs (spec 7.5) + sync_outbox / sync_state."""
import json
import sqlite3
import time
import uuid

SCHEMA = """
CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS crops(code TEXT PRIMARY KEY, name_ar TEXT, name_en TEXT, p_fraction REAL, data TEXT);
CREATE TABLE IF NOT EXISTS zones(id TEXT PRIMARY KEY, name TEXT, crop_code TEXT, area_m2 REAL, soil_type TEXT, flow_rate_lpm REAL,
  max_runtime_min INTEGER, mode TEXT DEFAULT 'auto', moisture_target REAL DEFAULT 90,
  planting_date TEXT, irrigation_method TEXT DEFAULT 'drip', efficiency REAL, moisture_min_override REAL);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, type TEXT, zone_id TEXT, trust_status TEXT DEFAULT 'pending',
  state TEXT DEFAULT 'unknown', last_seen_at REAL, last_seq INTEGER, last_ts REAL, rssi INTEGER, fw TEXT, last_ip TEXT);
CREATE TABLE IF NOT EXISTS sensors(id TEXT PRIMARY KEY, device_id TEXT, zone_id TEXT, kind TEXT, model TEXT, unit TEXT,
  calib_dry_raw REAL, calib_wet_raw REAL, min_valid REAL, max_valid REAL, is_active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS valves(zone_id TEXT PRIMARY KEY, driver TEXT, relay_channel INTEGER, gpio_line INTEGER,
  active_low INTEGER DEFAULT 1, state TEXT DEFAULT 'closed', last_changed_at REAL);
CREATE TABLE IF NOT EXISTS pumps(device_id TEXT PRIMARY KEY, flow_rate_lpm REAL, max_runtime_min INTEGER, state TEXT DEFAULT 'off', last_changed_at REAL);
CREATE TABLE IF NOT EXISTS sensor_readings(id INTEGER PRIMARY KEY AUTOINCREMENT, sensor_id TEXT, zone_id TEXT, device_id TEXT, kind TEXT,
  value REAL, raw_value REAL, quality TEXT DEFAULT 'ok', recorded_at REAL, received_at REAL);
CREATE INDEX IF NOT EXISTS ix_readings_zone_time ON sensor_readings(zone_id, kind, recorded_at);
CREATE TABLE IF NOT EXISTS predictions(id TEXT PRIMARY KEY, zone_id TEXT, created_at REAL, decision TEXT, data TEXT);
CREATE TABLE IF NOT EXISTS irrigation_events(id TEXT PRIMARY KEY, zone_id TEXT, trigger TEXT, triggered_by TEXT, planned_start REAL, started_at REAL,
  ended_at REAL, planned_volume_l REAL, actual_volume_l REAL, duration_s REAL, moisture_before REAL, moisture_after REAL,
  status TEXT DEFAULT 'queued', abort_reason TEXT);
CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, zone_id TEXT, device_id TEXT, kind TEXT, severity TEXT, message_ar TEXT, message_en TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS security_events(id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, event_type TEXT, severity TEXT, device_id TEXT,
  detail TEXT, created_at REAL);
CREATE TABLE IF NOT EXISTS ml_models(id TEXT PRIMARY KEY, purpose TEXT, version TEXT, sha256 TEXT, file_path TEXT, is_active INTEGER);
CREATE TABLE IF NOT EXISTS device_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT, level TEXT, msg TEXT, device_ts REAL, received_at REAL);
CREATE TABLE IF NOT EXISTS command_log(id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, target TEXT, command TEXT, params TEXT, result TEXT, actor TEXT);
CREATE TABLE IF NOT EXISTS sync_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT, row_id TEXT, op TEXT, payload TEXT, created_at REAL, sent_at REAL, attempts INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sync_state(key TEXT PRIMARY KEY, value TEXT);
"""


class EdgeDB:
    def __init__(self, path: str):
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.executescript(SCHEMA)
        self._add_missing_columns()

    # columns added after Phase 2: a gateway upgraded in place keeps its database (CREATE IF NOT EXISTS does not alter tables)
    ADDED = {"zones": (("planting_date", "TEXT"), ("irrigation_method", "TEXT DEFAULT 'drip'"), ("efficiency", "REAL"), ("moisture_min_override", "REAL"))}

    def _add_missing_columns(self) -> None:
        for table, cols in self.ADDED.items():
            have = {r["name"] for r in self.conn.execute(f"PRAGMA table_info({table})")}
            for name, decl in cols:
                if name not in have:
                    self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {decl}")

    def q(self, sql: str, args: tuple = ()) -> list[sqlite3.Row]:
        return self.conn.execute(sql, args).fetchall()

    def one(self, sql: str, args: tuple = ()) -> sqlite3.Row | None:
        return self.conn.execute(sql, args).fetchone()

    def x(self, sql: str, args: tuple = ()) -> None:
        self.conn.execute(sql, args)

    def outbox(self, table: str, row_id: str, op: str, payload: dict) -> None:
        """Queue a change for the cloud sync agent (idempotent upsert by UUID on the cloud side)."""
        self.x("INSERT INTO sync_outbox(tbl,row_id,op,payload,created_at) VALUES(?,?,?,?,?)",
               (table, str(row_id), op, json.dumps(payload, ensure_ascii=False), time.time()))

    def event_payload(self, ev_id: str) -> dict:
        """Full irrigation_events row as a sync payload (the cloud upserts it by id, so every update carries the whole row)."""
        r = self.one("SELECT * FROM irrigation_events WHERE id=?", (ev_id,))
        return {k: r[k] for k in ("zone_id", "trigger", "planned_start", "started_at", "ended_at", "planned_volume_l", "actual_volume_l", "duration_s",
                                  "moisture_before", "moisture_after", "status", "abort_reason")}

    def log_command(self, target: str, command: str, params: dict, result: str, actor: str = "system") -> None:
        self.x("INSERT INTO command_log(ts,target,command,params,result,actor) VALUES(?,?,?,?,?,?)",
               (time.time(), target, command, json.dumps(params), result, actor))

    def security_event(self, event_type: str, severity: str, device_id: str | None = None, source: str = "mqtt", **detail) -> None:
        self.x("INSERT INTO security_events(source,event_type,severity,device_id,detail,created_at) VALUES(?,?,?,?,?,?)",
               (source, event_type, severity, device_id, json.dumps(detail, default=str), time.time()))
        self.outbox("security_events", uuid.uuid4().hex, "insert", {"event_type": event_type, "severity": severity, "device_id": device_id, **detail})

    def alert(self, kind: str, severity: str, ar: str, en: str, zone_id: str | None = None, device_id: str | None = None) -> None:
        aid = str(uuid.uuid4())
        self.x("INSERT INTO alerts VALUES(?,?,?,?,?,?,?,?)", (aid, zone_id, device_id, kind, severity, ar, en, time.time()))
        self.outbox("alerts", aid, "insert", {"kind": kind, "severity": severity, "message_ar": ar, "message_en": en, "zone_id": zone_id})

    def upsert_crop(self, c: dict) -> None:
        self.x("INSERT INTO crops(code,name_ar,name_en,p_fraction,data) VALUES(?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET "
               "name_ar=excluded.name_ar,name_en=excluded.name_en,p_fraction=excluded.p_fraction,data=excluded.data",
               (c["code"], c.get("name_ar"), c.get("name_en"), c["p_fraction"], json.dumps(c, ensure_ascii=False)))

    def load_crops_file(self, path: str) -> int:
        crops = json.load(open(path, encoding="utf-8"))["crops"]
        for c in crops:
            self.upsert_crop(c)
        return len(crops)

    def cfg(self, key: str, default: str | None = None) -> str | None:
        r = self.one("SELECT value FROM config WHERE key=?", (key,))
        return r["value"] if r else default

    def purge_old_readings(self, days: int = 7) -> int:
        cur = self.conn.execute("DELETE FROM sensor_readings WHERE recorded_at < ?", (time.time() - days * 86400,))
        return cur.rowcount

    def load_farm(self, cfg_file: dict, dht_type: str) -> None:
        """Upsert zones/devices/sensors/valves/pump from the farm JSON (cloud sync will replace this source in Phase 3)."""
        for z in cfg_file["zones"]:
            self.x("INSERT INTO zones(id,name,crop_code,area_m2,soil_type,flow_rate_lpm,max_runtime_min,mode,moisture_target,planting_date,irrigation_method,efficiency,moisture_min_override) "
                   "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) "
                   "ON CONFLICT(id) DO UPDATE SET name=excluded.name,crop_code=excluded.crop_code,area_m2=excluded.area_m2,soil_type=excluded.soil_type,"
                   "flow_rate_lpm=excluded.flow_rate_lpm,max_runtime_min=excluded.max_runtime_min,mode=excluded.mode,moisture_target=excluded.moisture_target,"
                   "planting_date=excluded.planting_date,irrigation_method=excluded.irrigation_method,efficiency=excluded.efficiency,moisture_min_override=excluded.moisture_min_override",
                   (z["id"], z["name"], z.get("crop_code"), z["area_m2"], z.get("soil_type", "medium"), z.get("flow_rate_lpm"),
                    z.get("max_runtime_min", 10), z.get("mode", "auto"), z.get("moisture_target", 90), z.get("planting_date"),
                    z.get("irrigation_method", "drip"), z.get("efficiency"), z.get("moisture_min_override")))
        for d in cfg_file["devices"]:
            self.x("INSERT INTO devices(id,type,zone_id,trust_status) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,"
                   "zone_id=excluded.zone_id,trust_status=excluded.trust_status", (d["id"], d["type"], d.get("zone_id"), d.get("trust_status", "pending")))
            if d["type"] == "sensor_node":
                calib = d.get("soil_calib", {})
                for kind, model, unit, lo, hi in (("soil_moisture", "Soil Humidity Sensor", "%", 0, 100),
                                                   ("air_temperature", dht_type, "C", 0 if dht_type == "DHT11" else -40, 50 if dht_type == "DHT11" else 80),
                                                   ("air_humidity", dht_type, "%", 20 if dht_type == "DHT11" else 0, 90 if dht_type == "DHT11" else 100)):
                    self.x("INSERT INTO sensors(id,device_id,zone_id,kind,model,unit,calib_dry_raw,calib_wet_raw,min_valid,max_valid) VALUES(?,?,?,?,?,?,?,?,?,?) "
                           "ON CONFLICT(id) DO UPDATE SET calib_dry_raw=excluded.calib_dry_raw,calib_wet_raw=excluded.calib_wet_raw,model=excluded.model,"
                           "min_valid=excluded.min_valid,max_valid=excluded.max_valid",
                           (f"{d['id']}:{kind}", d["id"], d.get("zone_id"), kind, model, unit,
                            calib.get("dry_raw") if kind == "soil_moisture" else None, calib.get("wet_raw") if kind == "soil_moisture" else None, lo, hi))
            if d["type"] == "pump_controller":  # tank level sensor rides on the pump controller (next to the tank); dry_raw = empty, wet_raw = full
                tc = (cfg_file.get("pump") or {}).get("tank_calib") or {}
                self.x("INSERT INTO sensors(id,device_id,zone_id,kind,model,unit,calib_dry_raw,calib_wet_raw,min_valid,max_valid) VALUES(?,?,?,?,?,?,?,?,?,?) "
                       "ON CONFLICT(id) DO UPDATE SET calib_dry_raw=excluded.calib_dry_raw,calib_wet_raw=excluded.calib_wet_raw",
                       (f"{d['id']}:water_level", d["id"], None, "water_level", "Water Level Sensor", "%", tc.get("empty_raw"), tc.get("full_raw"), 0, 100))
        for v in cfg_file["valves"]:
            self.x("INSERT INTO valves(zone_id,driver,relay_channel,gpio_line,active_low) VALUES(?,?,?,?,?) ON CONFLICT(zone_id) DO UPDATE SET "
                   "driver=excluded.driver,relay_channel=excluded.relay_channel,gpio_line=excluded.gpio_line,active_low=excluded.active_low",
                   (v["zone_id"], v.get("driver", "gateway_gpio"), v.get("relay_channel"), v.get("gpio_line"), 1 if v.get("active_low", True) else 0))
        for key in ("lat", "lng", "timezone"):
            if key in cfg_file:
                self.x("INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(cfg_file[key])))
        for c in cfg_file.get("crops", []):
            self.upsert_crop(c)
        p = cfg_file.get("pump")
        if p:
            self.x("INSERT INTO pumps(device_id,flow_rate_lpm,max_runtime_min) VALUES(?,?,?) ON CONFLICT(device_id) DO UPDATE SET "
                   "flow_rate_lpm=excluded.flow_rate_lpm,max_runtime_min=excluded.max_runtime_min",
                   (p["device_id"], p.get("flow_rate_lpm"), p.get("max_runtime_min", 10)))
