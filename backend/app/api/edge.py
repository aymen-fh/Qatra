"""Edge gateway API (spec section 8, "Edge (mTLS, gateway identity)").
Identity: nginx terminates mutual TLS against the private CA and forwards the verified client certificate subject
(`X-Client-Verify: SUCCESS`, `X-Client-DN: CN=<gateway uuid>,...`) plus a shared secret header. The backend must only be reachable
through that proxy; the shared secret protects against direct access to the backend port."""
import hashlib
import hmac
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.models import (Alert, BlockedIP, Crop, Device, EdgeGateway, EdgeSyncReceipt, Farm, IrrigationCommand, IrrigationEvent, MLModel, Notification, Prediction,
                        Pump, Sensor, SecurityEvent, SensorReading, Valve, Zone)
from app.db.base import utcnow
from app.services.events import log_event
from app.services.push import send_push

router = APIRouter(prefix="/edge", tags=["edge"])
MAX_ITEMS = 500


async def get_gateway(request: Request, db: AsyncSession = Depends(get_db)) -> EdgeGateway:
    s = request.app.state.settings
    if not s.edge_proxy_secret:
        raise HTTPException(503, "edge_api_disabled")
    if not hmac.compare_digest(request.headers.get("x-proxy-secret", ""), s.edge_proxy_secret):
        raise HTTPException(401, "invalid_proxy_secret")
    if request.headers.get("x-client-verify") != "SUCCESS":
        raise HTTPException(401, "client_certificate_required")
    m = re.search(r"CN=([0-9a-fA-F-]{36})", request.headers.get("x-client-dn", ""))
    gw = await db.get(EdgeGateway, uuid.UUID(m.group(1))) if m else None
    if gw is None:
        raise HTTPException(401, "unknown_gateway")
    if gw.status == "revoked":
        await log_event(db, source="gateway", event_type="revoked_gateway_attempt", severity="high", ip=request.client.host if request.client else None, raw={"gateway_id": str(gw.id)})
        raise HTTPException(403, "gateway_revoked")
    gw.last_seen_at = datetime.now(timezone.utc)
    gw.status = "online"
    await db.commit()
    return gw


def _valid_ip(v) -> str | None:
    import ipaddress
    try:
        return str(ipaddress.ip_address(str(v))) if v else None
    except ValueError:
        return None


def _dt(ts) -> datetime | None:
    return datetime.fromtimestamp(float(ts), timezone.utc) if ts is not None else None


def _id64(row_id: str) -> int:
    return int.from_bytes(hashlib.sha256(row_id.encode()).digest()[:8], "big") & 0x7FFFFFFFFFFFFFFF


class Item(BaseModel):
    tbl: str = Field(max_length=40)
    row_id: str = Field(max_length=64)
    op: str = "insert"
    payload: dict
    created_at: float | None = None


class PushIn(BaseModel):
    items: list[Item] = Field(max_length=MAX_ITEMS)


class Applier:
    """Applies one edge item. Every zone/sensor reference is checked against the gateway's own farm (a compromised gateway cannot touch other farms)."""

    def __init__(self, db: AsyncSession, gw: EdgeGateway, app=None):
        self.db, self.gw, self.app = db, gw, app
        self._last: dict = {}
        self.anomalies: dict[uuid.UUID, tuple[Sensor, float, str]] = {}   # one sensor_tampering detection per sensor per batch
        self.flows: list[dict] = []
        self.sec_events: list[dict] = []
        self._zones: dict[str, Zone | None] = {}
        self._sensors: dict[tuple[str, str], Sensor | None] = {}
        self._owner: uuid.UUID | None = None
        self.live: list[tuple[str, dict]] = []   # (channel, message) published to WebSocket clients after the commit
        self.pushes: list[tuple[str, str, dict]] = []

    async def zone(self, zone_id) -> Zone:
        key = str(zone_id)
        if key not in self._zones:
            try:
                z = await self.db.get(Zone, uuid.UUID(key))
            except ValueError:
                z = None
            self._zones[key] = z if z is not None and z.farm_id == self.gw.farm_id else None
        if self._zones[key] is None:
            raise ValueError("zone_not_in_farm")
        return self._zones[key]

    async def sensor(self, edge_sensor_id: str) -> Sensor:
        dev_id, _, kind = edge_sensor_id.partition(":")
        if (dev_id, kind) not in self._sensors:
            row = (await self.db.execute(select(Sensor).join(Device, Device.id == Sensor.device_id).where(
                Device.mqtt_client_id == dev_id, Device.farm_id == self.gw.farm_id, Sensor.kind == kind))).scalar_one_or_none()
            self._sensors[(dev_id, kind)] = row
        if self._sensors[(dev_id, kind)] is None:
            raise ValueError("unknown_sensor")
        return self._sensors[(dev_id, kind)]

    DEFAULT_RANGE = {"soil_moisture": (0.0, 100.0), "air_temperature": (-20.0, 70.0), "air_humidity": (0.0, 100.0), "flow": (0.0, 60.0), "water_level": (0.0, 100.0)}
    JUMP = {"soil_moisture": "sensor_jump_soil", "air_temperature": "sensor_jump_temp", "air_humidity": "sensor_jump_humidity"}

    async def check_reading(self, s: Sensor, value: float, ts: datetime) -> str | None:
        """Physical plausibility (spec 5.2 rule): outside the sensor's valid range, or an impossible jump inside the time window."""
        lo, hi = (s.min_valid if s.min_valid is not None else self.DEFAULT_RANGE[s.kind][0]), (s.max_valid if s.max_valid is not None else self.DEFAULT_RANGE[s.kind][1])
        if not (lo <= value <= hi):
            return "out_of_range"
        key = self.JUMP.get(s.kind)
        if key is None:
            return None
        if s.id not in self._last:
            row = (await self.db.execute(select(SensorReading.value, SensorReading.recorded_at).where(SensorReading.sensor_id == s.id).order_by(SensorReading.recorded_at.desc()).limit(1))).first()
            self._last[s.id] = (row.value, row.recorded_at) if row else None
        last = self._last[s.id]
        sec = getattr(self.app, "security", None)
        limit, window = (float(sec.cfg(key)), float(sec.cfg("sensor_jump_window_s"))) if sec else (30.0, 120.0)
        reason = None
        if last is not None:
            lts = last[1] if last[1].tzinfo else last[1].replace(tzinfo=timezone.utc)
            dt = (ts - lts).total_seconds()
            if 0 <= dt <= window and abs(value - last[0]) > limit:
                reason = "impossible_jump"
        self._last[s.id] = (value, ts)
        return reason

    async def owner_id(self) -> uuid.UUID:
        if self._owner is None:
            self._owner = (await self.db.get(Farm, self.gw.farm_id)).owner_id
        return self._owner

    async def apply(self, it: Item) -> None:
        p = it.payload
        if it.tbl == "sensor_readings":
            s = await self.sensor(p["sensor_id"])
            quality = p.get("quality", "ok") if p.get("quality") in ("ok", "suspect", "invalid") else "suspect"
            anomaly = await self.check_reading(s, float(p["value"]), _dt(p["recorded_at"]))
            if anomaly:  # tampering suspected: keep the row for forensics but mark it so the AI never trusts it
                quality = "suspect" if quality == "ok" else quality
                self.anomalies.setdefault(s.id, (s, float(p["value"]), anomaly))
            self.db.add(SensorReading(id=_id64(it.row_id), recorded_at=_dt(p["recorded_at"]), sensor_id=s.id, zone_id=s.zone_id, value=float(p["value"]),
                                      raw_value=p.get("raw_value"), quality=quality, gateway_id=self.gw.id))
            if s.kind == "water_level":  # tank level belongs to the farm, not to a zone
                self.live.append((f"farm:{self.gw.farm_id}", {"type": "tank", "level_pct": float(p["value"]), "t": _dt(p["recorded_at"]).isoformat()}))
            if s.zone_id is not None:
                self.live.append((f"zone:{s.zone_id}", {"type": "reading", "zone_id": str(s.zone_id), "kind": s.kind, "value": float(p["value"]), "t": _dt(p["recorded_at"]).isoformat()}))
        elif it.tbl == "predictions":
            z = await self.zone(p["zone_id"])
            cols = ("theta_now", "theta_1h", "theta_3h", "theta_6h", "theta_12h", "theta_crit", "hours_to_threshold", "water_need_pct", "et0_mm", "kc", "etc_mm", "confidence")
            self.db.add(Prediction(id=uuid.UUID(it.row_id), zone_id=z.id, decision=p["decision"], used_fallback=bool(p.get("used_fallback")), recommended_start_at=_dt(p.get("recommended_start_at")),
                                   recommended_volume_l=p.get("recommended_volume_l"), recommended_duration_min=p.get("recommended_duration_min"),
                                   features={"features": p.get("features"), "model_version": p.get("model_version"), "fallback_reason": p.get("fallback_reason"),
                                             "weather_fallback": p.get("weather_fallback"), "kc_assumed": p.get("kc_assumed")}, **{c: p.get(c) for c in cols}))
            self.live.append((f"zone:{z.id}", {"type": "prediction", "zone_id": str(z.id), "decision": p["decision"], "theta_now": p.get("theta_now"), "hours_to_threshold": p.get("hours_to_threshold")}))
        elif it.tbl == "irrigation_events":
            z = await self.zone(p["zone_id"])
            ev = await self.db.get(IrrigationEvent, uuid.UUID(it.row_id))
            vals = dict(zone_id=z.id, trigger=p["trigger"], planned_start=_dt(p.get("planned_start")), started_at=_dt(p.get("started_at")), ended_at=_dt(p.get("ended_at")),
                        planned_volume_l=p.get("planned_volume_l"), actual_volume_l=p.get("actual_volume_l"), duration_s=int(p["duration_s"]) if p.get("duration_s") is not None else None,
                        moisture_before=p.get("moisture_before"), moisture_after=p.get("moisture_after"), status=p["status"], abort_reason=p.get("abort_reason"))
            if ev is None:
                self.db.add(IrrigationEvent(id=uuid.UUID(it.row_id), **vals))
            else:
                for k, v in vals.items():
                    setattr(ev, k, v)
            self.live += [(ch, {"type": "irrigation", "zone_id": str(z.id), "event_id": it.row_id, "status": p["status"]}) for ch in (f"zone:{z.id}", f"farm:{self.gw.farm_id}")]
            if p["status"] in ("completed", "aborted", "failed"):  # close the matching cloud command
                for c in (await self.db.execute(select(IrrigationCommand).where(IrrigationCommand.event_id == uuid.UUID(it.row_id), IrrigationCommand.status.in_(("pending", "sent"))))).scalars():
                    c.status = "done" if p["status"] != "failed" else "failed"
        elif it.tbl == "alerts":
            zid = (await self.zone(p["zone_id"])).id if p.get("zone_id") else None
            self.db.add(Alert(id=uuid.UUID(it.row_id), farm_id=self.gw.farm_id, zone_id=zid, kind=p["kind"], severity=p["severity"], message_ar=p["message_ar"], message_en=p.get("message_en")))
            self.live.append((f"farm:{self.gw.farm_id}", {"type": "alert", "zone_id": str(zid) if zid else None, "kind": p["kind"], "severity": p["severity"], "message_ar": p["message_ar"]}))
        elif it.tbl == "security_events":
            if p.get("event_type") == "flow":  # network-flow record from the gateway: scored by the flow model, not stored one by one (volume)
                self.flows.append(p)
                return
            sev = p.get("severity") if p.get("severity") in ("info", "low", "medium", "high", "critical") else "medium"
            ip = _valid_ip(p.get("src_ip"))
            self.db.add(SecurityEvent(source="gateway", event_type=str(p.get("event_type", "unknown"))[:80], severity=sev, gateway_id=self.gw.id, src_ip=ip, raw=p))
            self.sec_events.append({**p, "src_ip": ip})
        elif it.tbl == "notifications":
            z = await self.zone(p["zone_id"]) if p.get("zone_id") else None
            self.db.add(Notification(id=uuid.UUID(it.row_id), user_id=await self.owner_id(), title_ar=p["title_ar"], body_ar=p["body_ar"], title_en=p.get("title_en"),
                                     body_en=p.get("body_en"), data={"zone_id": str(z.id) if z else None, "kind": p.get("kind")}, channel="in_app", sent_at=utcnow()))
            self.pushes.append((p["title_ar"], p["body_ar"], {"zone_id": str(z.id) if z else None, "kind": p.get("kind")}))
            self.live.append((f"farm:{self.gw.farm_id}", {"type": "notification", "title_ar": p["title_ar"], "body_ar": p["body_ar"]}))
        else:
            raise ValueError("unknown_table")


async def apply_items(db: AsyncSession, gw: EdgeGateway, items: list[Item], request: Request | None = None) -> dict:
    ap, accepted, dups, rejected = Applier(db, gw, request.app.state if request is not None else None), [], 0, []
    for it in items:
        # upserts (irrigation_events) are idempotent by id and the same row_id is legitimately sent again with newer state: no receipt for them
        if it.op != "upsert" and (await db.get(EdgeSyncReceipt, (gw.id, it.tbl, it.row_id))) is not None:
            dups += 1
            accepted.append(it.row_id)
            continue
        try:
            async with db.begin_nested():
                await ap.apply(it)
                if it.op != "upsert":
                    db.add(EdgeSyncReceipt(gateway_id=gw.id, tbl=it.tbl, row_id=it.row_id))
                await db.flush()
            accepted.append(it.row_id)
        except (ValueError, KeyError, TypeError, SQLAlchemyError) as e:
            rejected.append({"tbl": it.tbl, "row_id": it.row_id, "error": type(e).__name__ if isinstance(e, SQLAlchemyError) else str(e)[:100]})
    await db.commit()
    sec = getattr(request.app.state, "security", None) if request is not None else None
    if sec is not None:  # rule engine / flow model run in the background
        for s_, value, reason in ap.anomalies.values():
            zone = await db.get(Zone, s_.zone_id) if s_.zone_id else None
            await sec.run(sec.on_sensor_anomaly(zone_id=s_.zone_id, device_id=s_.device_id, kind=s_.kind, value=value, reason=reason, zone_name=zone.name if zone else None))
        for ev in ap.sec_events:
            await sec.run(sec.on_event(event_type=str(ev.get("event_type", "unknown")), ip=ev.get("src_ip"), raw=ev, source="gateway"))
        for fl in ap.flows:
            await sec.run(sec.on_flow(fl, _valid_ip(fl.get("src_ip")), gw.id))
    hub = getattr(request.app.state, "hub", None) if request is not None else None
    if hub is not None:
        for channel, msg in ap.live:
            hub.publish(channel, msg)
        for title, body, data in ap.pushes:
            try:
                await send_push(db, request.app.state.settings, await ap.owner_id(), title, body, data)
            except Exception:  # push is best effort: never fail a sync because FCM is down
                pass
    return {"accepted": accepted, "duplicates": dups, "rejected": rejected}


@router.post("/sync/push")
async def push(body: PushIn, request: Request, gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    return await apply_items(db, gw, body.items, request)


class SecEvents(BaseModel):
    events: list[dict] = Field(max_length=MAX_ITEMS)


@router.post("/security/events")
async def security_events(body: SecEvents, request: Request, gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    items = [Item(tbl="security_events", row_id=str(e.get("row_id") or uuid.uuid4().hex)[:64], payload=e) for e in body.events]
    return await apply_items(db, gw, items, request)


@router.get("/security/blocklist")
async def blocklist(gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    """Active IP blocks the gateway firewall (nftables) should enforce. Applying them on the gateway is a hardening-phase task."""
    now = utcnow()
    rows = (await db.execute(select(BlockedIP).where(BlockedIP.scope.in_(("edge", "both"))))).scalars()
    return {"ips": [{"ip": str(b.ip), "expires_at": b.expires_at} for b in rows if b.expires_at is None or b.expires_at > now]}


async def build_snapshot(db: AsyncSession, gw: EdgeGateway) -> dict:
    farm = await db.get(Farm, gw.farm_id)
    crops = {c.id: c for c in (await db.execute(select(Crop).where(Crop.is_active.is_(True)))).scalars()}
    zones = (await db.execute(select(Zone).where(Zone.farm_id == farm.id, Zone.deleted_at.is_(None)).order_by(Zone.id))).scalars().all()
    devices = (await db.execute(select(Device).where(Device.farm_id == farm.id).order_by(Device.mqtt_client_id))).scalars().all()
    soil = {s.device_id: s for s in (await db.execute(select(Sensor).where(Sensor.kind == "soil_moisture"))).scalars()}
    valves = (await db.execute(select(Valve).where(Valve.farm_id == farm.id).order_by(Valve.zone_id))).scalars().all()
    pump = (await db.execute(select(Pump).where(Pump.farm_id == farm.id).order_by(Pump.id).limit(1))).scalar_one_or_none()
    pump_dev = await db.get(Device, pump.device_id) if pump and pump.device_id else None

    def crop_json(c: Crop) -> dict:
        sd = None if c.stage_ini_days is None else {"initial": c.stage_ini_days, "development": c.stage_dev_days, "mid_season": c.stage_mid_days, "late_season": c.stage_late_days}
        return {"code": c.code, "name_ar": c.name_ar, "name_en": c.name_en, "is_perennial": c.is_perennial, "stage_days": sd, "kc_initial_default": c.kc_ini,
                "kc_mid_humid": c.kc_mid_humid, "kc_mid_arid": c.kc_mid_arid, "kc_end_humid": c.kc_end_humid, "kc_end_arid": c.kc_end_arid,
                "root_depth_min_m": c.root_depth_min_m, "root_depth_max_m": c.root_depth_max_m, "p_fraction": c.p_fraction}

    snap = {
        "farm_id": str(farm.id), "gateway_id": str(gw.id), "lat": farm.lat, "lng": farm.lng, "timezone": farm.timezone,
        "zones": [{"id": str(z.id), "name": z.name, "crop_code": crops[z.crop_id].code if z.crop_id in crops else None, "area_m2": z.area_m2, "soil_type": z.soil_type,
                   "flow_rate_lpm": z.flow_rate_lpm, "max_runtime_min": z.max_runtime_min, "mode": z.mode, "moisture_target": z.moisture_target,
                   "planting_date": z.planting_date.isoformat() if z.planting_date else None, "irrigation_method": z.irrigation_method, "efficiency": z.efficiency,
                   "moisture_min_override": z.moisture_min_override} for z in zones],
        "devices": [{"id": d.mqtt_client_id, "type": d.type, "zone_id": str(d.zone_id) if d.zone_id else None, "trust_status": d.trust_status,
                     **({"soil_calib": {"dry_raw": soil[d.id].calib_dry_raw, "wet_raw": soil[d.id].calib_wet_raw}} if d.id in soil and soil[d.id].calib_dry_raw is not None else {})}
                    for d in devices],
        "valves": [{"zone_id": str(v.zone_id), "driver": v.driver, "relay_channel": v.relay_channel, "active_low": v.active_low} for v in valves],
        "crops": [crop_json(c) for c in sorted(crops.values(), key=lambda c: c.code)],
    }
    if pump_dev:
        snap["pump"] = {"device_id": pump_dev.mqtt_client_id, "flow_rate_lpm": pump.flow_rate_lpm, "max_runtime_min": pump.max_runtime_min}
        tank = (await db.execute(select(Sensor).where(Sensor.device_id == pump_dev.id, Sensor.kind == "water_level"))).scalar_one_or_none()
        if tank is not None:  # tank level sensor on the pump controller: empty_raw / full_raw calibration
            snap["pump"]["tank_calib"] = {"empty_raw": tank.calib_dry_raw, "full_raw": tank.calib_wet_raw}
    return snap


def _version(snap: dict) -> int:
    import json
    return int(hashlib.sha256(json.dumps(snap, sort_keys=True, default=str).encode()).hexdigest()[:12], 16)


@router.get("/sync/pull")
async def pull(since_version: int = 0, gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    """`version` is a content hash of the whole farm configuration: it changes whenever any zone, device trust, valve or crop value changes."""
    snap = await build_snapshot(db, gw)
    v = _version(snap)
    return {"version": v, "changed": v != since_version, "config": snap if v != since_version else None, "commands": await _deliver_commands(db, gw)}


async def _deliver_commands(db: AsyncSession, gw: EdgeGateway) -> list[dict]:
    """Manual start/stop queued by the farmer app. A command is handed out once (pending -> sent); expired ones are never delivered."""
    now = utcnow()
    rows = (await db.execute(select(IrrigationCommand).join(Zone, Zone.id == IrrigationCommand.zone_id).where(
        Zone.farm_id == gw.farm_id, IrrigationCommand.status == "pending").order_by(IrrigationCommand.created_at))).scalars().all()
    out = []
    for c in rows:
        if c.expires_at <= now:
            c.status = "expired"
            ev = await db.get(IrrigationEvent, c.event_id) if c.event_id else None
            if ev is not None and ev.status == "queued":
                ev.status, ev.abort_reason = "failed", "edge_unreachable"
            continue
        c.status, c.sent_at = "sent", now
        out.append({"id": str(c.id), "zone_id": str(c.zone_id), "event_id": str(c.event_id) if c.event_id else None, "action": c.action,
                    "duration_min": c.duration_min, "expires_at": c.expires_at.timestamp()})
    await db.commit()
    return out


async def _active_edge_model(db: AsyncSession, purpose: str) -> MLModel:
    rows = (await db.execute(select(MLModel).where(MLModel.purpose == purpose, MLModel.is_active.is_(True)).order_by(MLModel.trained_at.desc()))).scalars()
    for m in rows:
        if "edge" in (m.deployed_targets or []):
            return m
    raise HTTPException(404, "no_active_model")


@router.get("/models/active/{purpose}")
async def active_model(purpose: str, gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    m = await _active_edge_model(db, purpose)
    size = Path(m.file_path).stat().st_size if m.file_path and Path(m.file_path).exists() else None
    return {"id": str(m.id), "purpose": m.purpose, "algorithm": m.algorithm, "version": m.version, "sha256": m.sha256, "metrics": m.metrics, "size_bytes": size,
            "download": f"/api/v1/edge/models/{m.id}/file"}


@router.get("/models/{model_id}/file")
async def model_file(model_id: uuid.UUID, request: Request, gw: EdgeGateway = Depends(get_gateway), db: AsyncSession = Depends(get_db)):
    m = await db.get(MLModel, model_id)
    root = Path(request.app.state.settings.models_dir).resolve()
    f = Path(m.file_path).resolve() if m and m.file_path else None
    if m is None or f is None or not f.is_file() or not f.is_relative_to(root) or "edge" not in (m.deployed_targets or []):
        raise HTTPException(404, "not_found")
    if hashlib.sha256(f.read_bytes()).hexdigest() != m.sha256:  # the stored file no longer matches its registered hash: never serve it
        await log_event(db, source="system", event_type="model_file_integrity_failure", severity="critical", raw={"model_id": str(m.id)})
        raise HTTPException(500, "model_integrity_failure")
    return FileResponse(f, media_type="application/octet-stream", headers={"X-Model-SHA256": m.sha256})
