"""Reading / security-event ingest (v3: runs on the BPI-M5 itself, fed by the MQTT worker; there is no cloud<->edge sync any more).

Every sensor or device reference is checked against the farm the gateway belongs to. A reading that is physically implausible (outside the
sensor's valid range, or an impossible jump inside the time window) is stored with quality `suspect` so the AI never trusts it, and the rule
engine is told (`sensor_tampering`). Flow records are scored by the flow model, not stored one by one (volume)."""
import ipaddress
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Device, EdgeGateway, IrrigationLine, Sensor, SensorReading, SecurityEvent

DEFAULT_RANGE = {"soil_moisture": (0.0, 100.0), "air_temperature": (-20.0, 70.0), "air_humidity": (0.0, 100.0), "flow": (0.0, 60.0)}
JUMP = {"soil_moisture": "sensor_jump_soil", "air_temperature": "sensor_jump_temp", "air_humidity": "sensor_jump_humidity"}


def valid_ip(v) -> str | None:
    try:
        return str(ipaddress.ip_address(str(v))) if v else None
    except ValueError:
        return None


def aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


class Ingestor:
    """One batch of readings/events from one gateway. Call `finish()` after the commit to run the detectors and push live updates."""

    def __init__(self, db: AsyncSession, gw: EdgeGateway, app_state=None):
        self.db, self.gw, self.state = db, gw, app_state
        self._last: dict = {}
        self._sensors: dict[tuple[str, str, str | None], Sensor | None] = {}
        self.anomalies: dict[uuid.UUID, tuple[Sensor, float, str]] = {}   # one sensor_tampering detection per sensor per batch
        self.flows: list[dict] = []
        self.sec_events: list[dict] = []
        self.live: list[tuple[str, dict]] = []

    async def sensor(self, device_client_id: str, kind: str, line_id: uuid.UUID | None = None) -> Sensor:
        key = (device_client_id, kind, str(line_id) if line_id else None)
        if key not in self._sensors:
            q = select(Sensor).join(Device, Device.id == Sensor.device_id).where(Device.mqtt_client_id == device_client_id, Device.farm_id == self.gw.farm_id, Sensor.kind == kind)
            if line_id:
                q = q.where(Sensor.line_id == line_id)
            self._sensors[key] = (await self.db.execute(q)).scalars().first()
        if self._sensors[key] is None:
            raise ValueError("unknown_sensor")
        return self._sensors[key]

    async def check_reading(self, s: Sensor, value: float, ts: datetime) -> str | None:
        lo = s.min_valid if s.min_valid is not None else DEFAULT_RANGE[s.kind][0]
        hi = s.max_valid if s.max_valid is not None else DEFAULT_RANGE[s.kind][1]
        if not (lo <= value <= hi):
            return "out_of_range"
        key = JUMP.get(s.kind)
        if key is None:
            return None
        if s.id not in self._last:
            row = (await self.db.execute(select(SensorReading.value, SensorReading.recorded_at).where(SensorReading.sensor_id == s.id).order_by(SensorReading.recorded_at.desc()).limit(1))).first()
            self._last[s.id] = (row.value, row.recorded_at) if row else None
        last = self._last[s.id]
        sec = getattr(self.state, "security", None)
        limit, window = (float(sec.cfg(key)), float(sec.cfg("sensor_jump_window_s"))) if sec else (30.0, 120.0)
        reason = None
        if last is not None:
            dt = (ts - aware(last[1])).total_seconds()
            if 0 <= dt <= window and abs(value - last[0]) > limit:
                reason = "impossible_jump"
        self._last[s.id] = (value, ts)
        return reason

    async def reading(self, device_client_id: str, kind: str, value: float, recorded_at: datetime, *, raw_value: int | None = None,
                      line_id: uuid.UUID | None = None, quality: str = "ok") -> SensorReading:
        s = await self.sensor(device_client_id, kind, line_id)
        quality = quality if quality in ("ok", "suspect", "invalid") else "suspect"
        anomaly = await self.check_reading(s, value, aware(recorded_at))
        if anomaly:  # tampering suspected: keep the row for forensics but mark it
            quality = "suspect" if quality == "ok" else quality
            self.anomalies.setdefault(s.id, (s, value, anomaly))
        row = SensorReading(recorded_at=recorded_at, sensor_id=s.id, line_id=s.line_id, value=value, raw_value=raw_value, quality=quality, gateway_id=self.gw.id)
        self.db.add(row)
        self.live.append((f"line:{s.line_id}", {"type": "reading", "line_id": str(s.line_id), "kind": s.kind, "value": value, "t": aware(recorded_at).isoformat()}))
        return row

    def security_event(self, p: dict) -> None:
        if p.get("event_type") == "flow":
            self.flows.append(p)
            return
        sev = p.get("severity") if p.get("severity") in ("info", "low", "medium", "high", "critical") else "medium"
        ip = valid_ip(p.get("src_ip"))
        self.db.add(SecurityEvent(source="gateway", event_type=str(p.get("event_type", "unknown"))[:80], severity=sev, gateway_id=self.gw.id, src_ip=ip, raw=p))
        self.sec_events.append({**p, "src_ip": ip})

    async def finish(self) -> None:
        """Commit, then run the detectors (background) and publish live messages."""
        await self.db.commit()
        sec = getattr(self.state, "security", None)
        if sec is not None:
            for s, value, reason in self.anomalies.values():
                line = await self.db.get(IrrigationLine, s.line_id)
                await sec.run(sec.on_sensor_anomaly(line_id=s.line_id, device_id=s.device_id, kind=s.kind, value=value, reason=reason, line_name=line.name if line else None))
            for ev in self.sec_events:
                await sec.run(sec.on_event(event_type=str(ev.get("event_type", "unknown")), ip=ev.get("src_ip"), raw=ev, source="gateway"))
            for fl in self.flows:
                await sec.run(sec.on_flow(fl, valid_ip(fl.get("src_ip")), self.gw.id))
        hub = getattr(self.state, "hub", None)
        if hub is not None:
            for channel, msg in self.live:
                hub.publish(channel, msg)
