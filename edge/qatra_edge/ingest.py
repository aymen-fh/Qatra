"""edge-ingest: validates every MQTT message from the field devices before it touches the DB."""
import json
import time
import uuid
from collections.abc import Callable

from pydantic import BaseModel, ValidationError

from qatra_edge.bus import Bus
from qatra_edge.config import EdgeConfig
from qatra_edge.db import EdgeDB

MAX_SOIL_JUMP_PCT = 40.0   # per < 120 s; irrigation changes moisture slowly, so more than this is suspicious
MAX_TEMP_JUMP_C = 15.0


class Telemetry(BaseModel):
    seq: int
    ts: float
    zone_id: str | None = None
    soil_raw: int | None = None
    soil_pct: float | None = None
    air_temp_c: float | None = None
    air_hum_pct: float | None = None
    tank_raw: int | None = None   # water level sensor (on the pump controller): raw ADC
    tank_pct: float | None = None  # the node's own estimate when the tank is not calibrated yet
    rssi: int | None = None
    fw: str | None = None


class Status(BaseModel):
    state: str
    uptime_s: int | None = None
    heap: int | None = None
    ip: str | None = None


class LogMsg(BaseModel):
    ts: float
    level: str
    msg: str


def calibrated_soil_pct(raw: int, dry: float | None, wet: float | None) -> float | None:
    """Capacitive/resistive sensors read LOWER (or higher) when wet depending on the module; the formula works both ways.
    0 % = wilting point (dry_raw), 100 % = field capacity (wet_raw)."""
    if dry is None or wet is None or dry == wet:
        return None
    return max(0.0, min(100.0, (raw - dry) / (wet - dry) * 100.0))


class Ingest:
    def __init__(self, cfg: EdgeConfig, db: EdgeDB, bus: Bus, clock: Callable[[], float] = time.time):
        self.cfg, self.db, self.bus, self.now = cfg, db, bus, clock

    async def start(self) -> None:
        await self.bus.subscribe(self.cfg.topic("dev", "+", "telemetry"), self.on_message)
        await self.bus.subscribe(self.cfg.topic("dev", "+", "status"), self.on_message)
        await self.bus.subscribe(self.cfg.topic("dev", "+", "log"), self.on_message)

    async def on_message(self, topic: str, raw: bytes) -> None:
        parts = topic.split("/")
        device_id, kind = parts[-2], parts[-1]
        dev = self.db.one("SELECT * FROM devices WHERE id=?", (device_id,))
        if dev is None:
            self.db.security_event("unauthorized_access", "high", device_id, reason="unknown_device_id", topic=topic)
            return
        if dev["trust_status"] != "approved":
            self.db.security_event("unauthorized_access", "high", device_id, reason=f"device_{dev['trust_status']}", topic=topic)
            return
        try:
            data = json.loads(raw)
            model = {"telemetry": Telemetry, "status": Status, "log": LogMsg}[kind].model_validate(data)
        except (ValueError, ValidationError, KeyError) as e:
            self.db.security_event("invalid_payload", "medium", device_id, topic=topic, error=str(e)[:200])
            return
        if kind == "telemetry":
            self._telemetry(dev, model)
        elif kind == "status":
            self.db.x("UPDATE devices SET state=?, last_seen_at=?, last_ip=? WHERE id=?", (model.state, self.now(), model.ip, device_id))
        else:
            self.db.x("INSERT INTO device_logs(device_id,level,msg,device_ts,received_at) VALUES(?,?,?,?,?)",
                      (device_id, model.level, model.msg[:500], model.ts, self.now()))

    # ---------- telemetry ----------
    def _telemetry(self, dev, m: Telemetry) -> None:
        now, did = self.now(), dev["id"]
        if abs(now - m.ts) > self.cfg.timings.max_clock_skew_s:
            self.db.security_event("stale_or_future_timestamp", "medium", did, skew_s=round(now - m.ts, 1))
            return
        last_ts, last_seq = dev["last_ts"], dev["last_seq"]
        # replay protection: timestamps must advance (seq alone resets on reboot); exact duplicates are rejected too
        if last_ts is not None and (m.ts < last_ts or (m.ts == last_ts and m.seq == last_seq)):
            self.db.security_event("replay_detected", "high", did, seq=m.seq, ts=m.ts, last_seq=last_seq, last_ts=last_ts)
            return
        self.db.x("UPDATE devices SET last_seq=?, last_ts=?, last_seen_at=?, rssi=?, fw=?, state='online' WHERE id=?", (m.seq, m.ts, now, m.rssi, m.fw, did))
        zone = dev["zone_id"]
        if m.zone_id and m.zone_id != zone:
            self.db.security_event("zone_mismatch", "medium", did, claimed=m.zone_id, assigned=zone)
            return
        for sensor in self.db.q("SELECT * FROM sensors WHERE device_id=? AND is_active=1", (did,)):
            value, raw = None, None
            if sensor["kind"] == "soil_moisture":
                raw = m.soil_raw
                value = calibrated_soil_pct(m.soil_raw, sensor["calib_dry_raw"], sensor["calib_wet_raw"]) if m.soil_raw is not None else None
                if value is None:
                    value = m.soil_pct  # uncalibrated: trust the node's own estimate
            elif sensor["kind"] == "air_temperature":
                value = m.air_temp_c
            elif sensor["kind"] == "air_humidity":
                value = m.air_hum_pct
            elif sensor["kind"] == "water_level":
                raw = m.tank_raw
                value = calibrated_soil_pct(m.tank_raw, sensor["calib_dry_raw"], sensor["calib_wet_raw"]) if m.tank_raw is not None else None  # dry_raw = empty, wet_raw = full
                if value is None:
                    value = m.tank_pct
            if value is None:
                continue
            quality = self._quality(sensor, value, m.ts)
            self.db.x("INSERT INTO sensor_readings(sensor_id,zone_id,device_id,kind,value,raw_value,quality,recorded_at,received_at) VALUES(?,?,?,?,?,?,?,?,?)",
                      (sensor["id"], zone, did, sensor["kind"], value, raw, quality, m.ts, now))
            self.db.outbox("sensor_readings", uuid.uuid4().hex, "insert",
                           {"sensor_id": sensor["id"], "zone_id": zone, "value": value, "raw_value": raw, "quality": quality, "recorded_at": m.ts})
            if quality != "ok":
                self.db.security_event("sensor_tampering", "medium", did, kind=sensor["kind"], value=value, quality=quality)

    def _quality(self, sensor, value: float, ts: float) -> str:
        kind, lo, hi = sensor["kind"], sensor["min_valid"], sensor["max_valid"]
        physical = {"soil_moisture": (0, 100), "air_temperature": (-40, 80), "air_humidity": (0, 100), "water_level": (0, 100)}[kind]
        if value != value or not (physical[0] <= value <= physical[1]):
            return "invalid"
        if lo is not None and hi is not None and not (lo <= value <= hi):
            return "suspect"  # inside physics but outside the sensor's rated range
        prev = self.db.one("SELECT value, recorded_at FROM sensor_readings WHERE sensor_id=? AND quality!='invalid' ORDER BY recorded_at DESC LIMIT 1", (sensor["id"],))
        if prev and 0 < ts - prev["recorded_at"] < 120:
            limit = MAX_SOIL_JUMP_PCT if kind == "soil_moisture" else MAX_TEMP_JUMP_C if kind == "air_temperature" else 60.0
            if abs(value - prev["value"]) > limit:
                return "suspect"
        return "ok"

    # ---------- helpers used by the decision engine / API ----------
    def latest(self, zone_id: str, kind: str = "soil_moisture"):
        return self.db.one("SELECT * FROM sensor_readings WHERE zone_id=? AND kind=? ORDER BY recorded_at DESC LIMIT 1", (zone_id, kind))

    def tank_level(self, max_age_s: float = 900) -> float | None:
        """Latest fresh tank level in percent, or None when there is no sensor / no recent reading (then nothing is blocked)."""
        r = self.db.one("SELECT value, recorded_at FROM sensor_readings WHERE kind='water_level' AND quality='ok' ORDER BY recorded_at DESC LIMIT 1")
        return r["value"] if r and self.now() - r["recorded_at"] <= max_age_s else None

    def stale_devices(self) -> list[str]:
        """Sensor nodes silent for more than stale_sensor_s: raises one alert each."""
        out = []
        for d in self.db.q("SELECT * FROM devices WHERE type='sensor_node' AND trust_status='approved' AND state!='offline_alerted'"):
            if d["last_seen_at"] is not None and self.now() - d["last_seen_at"] > self.cfg.timings.stale_sensor_s:
                self.db.alert("sensor_offline", "medium", "⚠️ حساس المنطقة لا يرسل بيانات منذ فترة.", "Sensor stopped reporting.", d["zone_id"], d["id"])
                self.db.x("UPDATE devices SET state='offline_alerted' WHERE id=?", (d["id"],))
                out.append(d["id"])
        return out
