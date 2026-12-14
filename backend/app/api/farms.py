"""Farmer (mobile app) API, spec section 8. Every query is scoped to the caller's own farms (404 instead of 403 so ids cannot be probed)."""
import uuid
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import Principal, get_db, get_principal, require_role
from app.db.base import utcnow
from app.services import explain as explain_svc, season
from app.models import (Alert, Crop, Device, Farm, IrrigationCommand, IrrigationEvent, Notification, Prediction, PushToken, Sensor, SensorReading,
                        SoilType, Valve, Zone)

router = APIRouter(tags=["farmer"])
farmer = require_role("farmer")
ACTIVE_EVENT = ("queued", "running")
COMMAND_TTL = timedelta(minutes=5)
COOLDOWN = timedelta(seconds=30)
MAX_COMMANDS_PER_HOUR = 20


def _farm(f: Farm) -> dict:
    return {"id": f.id, "name": f.name, "location_text": f.location_text, "lat": f.lat, "lng": f.lng, "area_m2": f.area_m2,
            "default_soil_type": f.default_soil_type, "timezone": f.timezone, "water_source": f.water_source}


async def own_farm(farm_id: uuid.UUID, p: Principal, db: AsyncSession) -> Farm:
    f = await db.get(Farm, farm_id)
    # admins (reached only through the /admin router, which re-uses these handlers) may see every farm; farmers only their own
    if f is None or f.deleted_at is not None or (f.owner_id != p.user.id and p.user.role != "admin"):
        raise HTTPException(404, "not_found")
    return f


async def own_zone(zone_id: uuid.UUID, p: Principal, db: AsyncSession) -> Zone:
    z = await db.get(Zone, zone_id)
    if z is None or z.deleted_at is not None:
        raise HTTPException(404, "not_found")
    await own_farm(z.farm_id, p, db)
    return z


# ---------------------------------------------------------------- farms
class FarmIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    location_text: str | None = Field(default=None, max_length=300)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    area_m2: float | None = Field(default=None, gt=0, le=1e8)
    default_soil_type: str | None = Field(default=None, max_length=20)
    water_source: str | None = Field(default=None, max_length=100)


class FarmPatch(FarmIn):
    name: str | None = Field(default=None, min_length=1, max_length=200)


async def _check_soil(db: AsyncSession, code: str | None) -> None:
    if code is not None and await db.get(SoilType, code) is None:
        raise HTTPException(422, "unknown_soil_type")


@router.get("/farms")
async def list_farms(p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Farm).where(Farm.owner_id == p.user.id, Farm.deleted_at.is_(None)).order_by(Farm.created_at))).scalars()
    return [_farm(f) for f in rows]


@router.post("/farms", status_code=201)
async def create_farm(body: FarmIn, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    await _check_soil(db, body.default_soil_type)
    f = Farm(owner_id=p.user.id, **body.model_dump())
    db.add(f)
    await db.commit()
    return _farm(f)


@router.get("/farms/{farm_id}")
async def get_farm(farm_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    return _farm(await own_farm(farm_id, p, db))


@router.patch("/farms/{farm_id}")
async def patch_farm(farm_id: uuid.UUID, body: FarmPatch, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    data = body.model_dump(exclude_unset=True)
    await _check_soil(db, data.get("default_soil_type"))
    for k, v in data.items():
        setattr(f, k, v)
    await db.commit()
    return _farm(f)


@router.delete("/farms/{farm_id}", status_code=204)
async def delete_farm(farm_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    running = (await db.execute(select(IrrigationEvent.id).join(Zone, Zone.id == IrrigationEvent.zone_id).where(
        Zone.farm_id == f.id, IrrigationEvent.status.in_(ACTIVE_EVENT)).limit(1))).first()
    if running:
        raise HTTPException(409, "irrigation_in_progress")
    now = utcnow()
    f.deleted_at = now
    for z in (await db.execute(select(Zone).where(Zone.farm_id == f.id, Zone.deleted_at.is_(None)))).scalars():
        z.deleted_at = now
    await db.commit()


# ---------------------------------------------------------------- zones
class ZoneIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    crop_id: uuid.UUID
    planting_date: date | None = None
    area_m2: float = Field(gt=0, le=1e7)
    soil_type: str = Field(max_length=20)
    irrigation_method: str = Field(default="drip", pattern="^(drip|sprinkler|surface)$")
    emitters_count: int | None = Field(default=None, gt=0, le=100000)
    emitter_lph: float | None = Field(default=None, gt=0, le=1000)
    flow_rate_lpm: float | None = Field(default=None, gt=0, le=10000)
    moisture_target: float = Field(default=90.0, ge=30, le=100)
    max_runtime_min: int = Field(default=60, ge=1, le=600)

    @model_validator(mode="after")
    def _flow(self):
        if self.flow_rate_lpm is None and self.emitters_count and self.emitter_lph:
            self.flow_rate_lpm = round(self.emitters_count * self.emitter_lph / 60, 3)  # emitters x L/h -> L/min
        return self


class ZonePatch(ZoneIn):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    crop_id: uuid.UUID | None = None
    area_m2: float | None = Field(default=None, gt=0, le=1e7)
    soil_type: str | None = Field(default=None, max_length=20)
    irrigation_method: str | None = Field(default=None, pattern="^(drip|sprinkler|surface)$")
    moisture_target: float | None = Field(default=None, ge=30, le=100)
    max_runtime_min: int | None = Field(default=None, ge=1, le=600)


EFFICIENCY = {"drip": 0.90, "sprinkler": 0.75, "surface": 0.60}


async def _check_crop(db: AsyncSession, crop_id) -> None:
    c = await db.get(Crop, crop_id) if crop_id else None
    if crop_id and (c is None or not c.is_active):
        raise HTTPException(422, "unknown_crop")


async def zone_summary(db: AsyncSession, z: Zone) -> dict:
    """Zone + crop name + latest readings + latest decision + valve/irrigation state: everything a zone card needs."""
    crop = await db.get(Crop, z.crop_id) if z.crop_id else None
    latest = await latest_readings(db, z.id)
    pred = (await db.execute(select(Prediction).where(Prediction.zone_id == z.id).order_by(Prediction.created_at.desc()).limit(1))).scalar_one_or_none()
    valve = (await db.execute(select(Valve).where(Valve.zone_id == z.id))).scalar_one_or_none()
    running = (await db.execute(select(IrrigationEvent).where(IrrigationEvent.zone_id == z.id, IrrigationEvent.status.in_(ACTIVE_EVENT))
                                .order_by(IrrigationEvent.started_at.desc().nullslast()).limit(1))).scalar_one_or_none()
    theta_crit = pred.theta_crit if pred and pred.theta_crit is not None else (
        z.moisture_min_override if z.moisture_min_override is not None else ((1 - crop.p_fraction) * 100 if crop else None))
    return {
        "id": z.id, "farm_id": z.farm_id, "name": z.name, "mode": z.mode, "status": z.status, "area_m2": z.area_m2, "soil_type": z.soil_type,
        "irrigation_method": z.irrigation_method, "planting_date": z.planting_date, "moisture_target": z.moisture_target, "flow_rate_lpm": z.flow_rate_lpm,
        "emitters_count": z.emitters_count, "emitter_lph": z.emitter_lph, "max_runtime_min": z.max_runtime_min,
        "crop": {"id": crop.id, "code": crop.code, "name_ar": crop.name_ar, "name_en": crop.name_en} if crop else None,
        "theta_crit": theta_crit, "latest": latest,
        "decision": _prediction_json(pred) if pred else None,
        "valve_state": valve.state if valve else None,
        "irrigation": ({"event_id": running.id, "status": running.status, "started_at": running.started_at, "planned_volume_l": running.planned_volume_l,
                        "trigger": running.trigger} if running else None),
    }


@router.get("/farms/{farm_id}/zones")
async def list_zones(farm_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    rows = (await db.execute(select(Zone).where(Zone.farm_id == f.id, Zone.deleted_at.is_(None)).order_by(Zone.created_at, Zone.name))).scalars().all()
    return [await zone_summary(db, z) for z in rows]


@router.post("/farms/{farm_id}/zones", status_code=201)
async def create_zone(farm_id: uuid.UUID, body: ZoneIn, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    await _check_crop(db, body.crop_id)
    await _check_soil(db, body.soil_type)
    if await db.get(SoilType, body.soil_type) is None:
        raise HTTPException(422, "unknown_soil_type")
    z = Zone(farm_id=f.id, efficiency=EFFICIENCY[body.irrigation_method], mode="manual", **body.model_dump())  # new zones start manual until a device is approved
    db.add(z)
    await db.commit()
    return await zone_summary(db, z)


@router.get("/zones/{zone_id}")
async def get_zone(zone_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    return await zone_summary(db, await own_zone(zone_id, p, db))


@router.patch("/zones/{zone_id}")
async def patch_zone(zone_id: uuid.UUID, body: ZonePatch, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    data = body.model_dump(exclude_unset=True)
    if "crop_id" in data:
        await _check_crop(db, data["crop_id"])
    if "soil_type" in data:
        await _check_soil(db, data["soil_type"])
    if {"emitters_count", "emitter_lph"} & data.keys() and "flow_rate_lpm" not in data:
        n, lph = data.get("emitters_count", z.emitters_count), data.get("emitter_lph", z.emitter_lph)
        if n and lph:
            data["flow_rate_lpm"] = round(n * lph / 60, 3)
    for k, v in data.items():
        setattr(z, k, v)
    if "irrigation_method" in data:
        z.efficiency = EFFICIENCY[data["irrigation_method"]]
    await db.commit()
    return await zone_summary(db, z)


@router.delete("/zones/{zone_id}", status_code=204)
async def delete_zone(zone_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    if await _active_event(db, z.id):
        raise HTTPException(409, "irrigation_in_progress")
    z.deleted_at = utcnow()
    await db.commit()


class ModeIn(BaseModel):
    mode: str = Field(pattern="^(auto|manual|off)$")


@router.patch("/zones/{zone_id}/mode")
async def set_mode(zone_id: uuid.UUID, body: ModeIn, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    z.mode = body.mode  # reaches the gateway with the next config pull (the version hash covers zone.mode)
    await db.commit()
    return {"id": z.id, "mode": z.mode}


# ---------------------------------------------------------------- readings & predictions
async def latest_readings(db: AsyncSession, zone_id: uuid.UUID) -> dict:
    out: dict = {}
    for kind, key in (("soil_moisture", "soil_moisture_pct"), ("air_temperature", "air_temp_c"), ("air_humidity", "air_humidity_pct")):
        row = (await db.execute(select(SensorReading.value, SensorReading.recorded_at, SensorReading.quality).join(Sensor, Sensor.id == SensorReading.sensor_id)
                                .where(SensorReading.zone_id == zone_id, Sensor.kind == kind).order_by(SensorReading.recorded_at.desc()).limit(1))).first()
        out[key] = row.value if row else None
        out[key + "_at"] = row.recorded_at if row else None
        if kind == "soil_moisture":
            out["soil_quality"] = row.quality if row else None
    stamps = [out[k] for k in ("soil_moisture_pct_at", "air_temp_c_at", "air_humidity_pct_at") if out[k]]
    out["updated_at"] = max(stamps) if stamps else None
    return out


TANK_LOW_PCT, TANK_EMPTY_PCT, TANK_STALE = 25.0, 10.0, timedelta(minutes=15)


@router.get("/farms/{farm_id}/tank")
async def tank(farm_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    """Water-tank level from the level sensor on the pump controller. status: ok | low | empty | stale (no recent reading) | unknown (no sensor/reading)."""
    f = await own_farm(farm_id, p, db)
    row = (await db.execute(select(SensorReading.value, SensorReading.raw_value, SensorReading.recorded_at, SensorReading.quality).join(Sensor, Sensor.id == SensorReading.sensor_id)
                            .join(Device, Device.id == Sensor.device_id).where(Device.farm_id == f.id, Sensor.kind == "water_level", SensorReading.quality != "invalid")
                            .order_by(SensorReading.recorded_at.desc()).limit(1))).first()
    if row is None:
        return {"level_pct": None, "raw": None, "updated_at": None, "status": "unknown"}
    at = row.recorded_at if row.recorded_at.tzinfo else row.recorded_at.replace(tzinfo=timezone.utc)
    status = "stale" if utcnow() - at > TANK_STALE else "empty" if row.value < TANK_EMPTY_PCT else "low" if row.value < TANK_LOW_PCT else "ok"
    return {"level_pct": round(row.value, 1), "raw": row.raw_value, "updated_at": at, "status": status, "quality": row.quality}


@router.get("/zones/{zone_id}/latest")
async def zone_latest(zone_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    return await latest_readings(db, z.id)


BUCKETS = {"raw": 0, "5m": 300, "1h": 3600, "1d": 86400}


@router.get("/zones/{zone_id}/readings")
async def zone_readings(zone_id: uuid.UUID, from_: datetime | None = Query(default=None, alias="from"), to: datetime | None = None,
                        interval: str = Query(default="1h", pattern="^(raw|5m|1h|1d)$"), kind: str = Query(default="soil_moisture", pattern="^(soil_moisture|air_temperature|air_humidity)$"),
                        p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    to = to or utcnow()
    from_ = from_ or to - timedelta(hours=24)
    if from_.tzinfo is None:
        from_ = from_.replace(tzinfo=timezone.utc)
    if to.tzinfo is None:
        to = to.replace(tzinfo=timezone.utc)
    if from_ >= to or to - from_ > timedelta(days=92):
        raise HTTPException(422, "invalid_range")
    rows = (await db.execute(select(SensorReading.recorded_at, SensorReading.value).join(Sensor, Sensor.id == SensorReading.sensor_id).where(
        SensorReading.zone_id == z.id, Sensor.kind == kind, SensorReading.quality != "invalid", SensorReading.recorded_at >= from_, SensorReading.recorded_at <= to)
        .order_by(SensorReading.recorded_at).limit(200_000))).all()
    step = BUCKETS[interval]
    if step == 0:
        points = [{"t": r.recorded_at, "v": r.value} for r in rows[-5000:]]
    else:
        acc: dict[int, list[float]] = {}
        for r in rows:
            acc.setdefault(int(r.recorded_at.timestamp()) // step * step, []).append(r.value)
        points = [{"t": datetime.fromtimestamp(k, timezone.utc), "v": round(sum(v) / len(v), 2), "min": min(v), "max": max(v)} for k, v in sorted(acc.items())]
    return {"zone_id": z.id, "kind": kind, "interval": interval, "from": from_, "to": to, "points": points}


def _prediction_json(pr: Prediction) -> dict:
    return {"id": pr.id, "created_at": pr.created_at, "decision": pr.decision, "theta_now": pr.theta_now, "theta_1h": pr.theta_1h, "theta_3h": pr.theta_3h,
            "theta_6h": pr.theta_6h, "theta_12h": pr.theta_12h, "theta_crit": pr.theta_crit, "hours_to_threshold": pr.hours_to_threshold,
            "water_need_pct": pr.water_need_pct, "et0_mm": pr.et0_mm, "kc": pr.kc, "etc_mm": pr.etc_mm, "recommended_start_at": pr.recommended_start_at,
            "recommended_volume_l": pr.recommended_volume_l, "recommended_duration_min": pr.recommended_duration_min, "confidence": pr.confidence,
            "used_fallback": pr.used_fallback}


def explain(pr: Prediction) -> dict:
    """Plain-language reason for the decision (the app's "why this recommendation?")."""
    h = pr.hours_to_threshold
    if pr.decision == "immediate":
        ar = "رطوبة التربة وصلت إلى الحد الحرج لهذا المحصول، ويُنصح بالري الآن."
        en = "Soil moisture has reached this crop's critical level; irrigate now."
    elif pr.decision == "within_hours":
        hh = f"{h:.0f}" if h is not None else "عدة"
        ar = f"تنخفض رطوبة التربة ومن المتوقع أن تصل إلى الحد الحرج خلال {hh} ساعات تقريباً."
        en = f"Soil moisture is falling and is expected to reach the critical level in about {hh if h is not None else 'a few'} hours."
    else:
        ar = "رطوبة التربة كافية ولا يُتوقع الوصول إلى الحد الحرج خلال 12 ساعة القادمة."
        en = "Soil moisture is sufficient and is not expected to reach the critical level within 12 hours."
    return {"explanation_ar": ar, "explanation_en": en}


@router.get("/zones/{zone_id}/predictions/latest")
async def latest_prediction(zone_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    pr = (await db.execute(select(Prediction).where(Prediction.zone_id == z.id).order_by(Prediction.created_at.desc()).limit(1))).scalar_one_or_none()
    if pr is None:
        raise HTTPException(404, "no_prediction")
    return _prediction_json(pr)


@router.get("/zones/{zone_id}/recommendation")
async def recommendation(zone_id: uuid.UUID, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    pr = (await db.execute(select(Prediction).where(Prediction.zone_id == z.id).order_by(Prediction.created_at.desc()).limit(1))).scalar_one_or_none()
    if pr is None:
        raise HTTPException(404, "no_prediction")
    source = "rule_fallback" if pr.used_fallback else "ai_model"
    return {**_prediction_json(pr), **explain(pr), "source": source}


# ---------------------------------------------------------------- manual irrigation (cloud -> edge command queue)
class IrrigateIn(BaseModel):
    duration_min: float | None = Field(default=None, gt=0, le=600)
    volume_l: float | None = Field(default=None, gt=0, le=1e6)
    confirm: bool = False

    @model_validator(mode="after")
    def _one(self):
        if (self.duration_min is None) == (self.volume_l is None):
            raise ValueError("give exactly one of duration_min or volume_l")
        return self


async def _active_event(db: AsyncSession, zone_id) -> IrrigationEvent | None:
    return (await db.execute(select(IrrigationEvent).where(IrrigationEvent.zone_id == zone_id, IrrigationEvent.status.in_(ACTIVE_EVENT)).limit(1))).scalar_one_or_none()


async def _publish(request: Request, z: Zone, event: dict) -> None:
    hub = request.app.state.hub
    hub.publish(f"zone:{z.id}", event)
    hub.publish(f"farm:{z.farm_id}", event)


@router.post("/zones/{zone_id}/irrigate", status_code=202)
async def irrigate(zone_id: uuid.UUID, body: IrrigateIn, request: Request, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    if not body.confirm:
        raise HTTPException(422, "confirmation_required")
    if z.mode == "off":
        raise HTTPException(409, "zone_off")
    if not z.flow_rate_lpm:
        raise HTTPException(422, "flow_rate_unknown")
    minutes = body.duration_min if body.duration_min is not None else body.volume_l / z.flow_rate_lpm
    if minutes > z.max_runtime_min:
        raise HTTPException(422, "exceeds_max_runtime")
    now = utcnow()
    hour_ago = (await db.execute(select(func.count()).select_from(IrrigationCommand).where(IrrigationCommand.requested_by == p.user.id, IrrigationCommand.created_at >= now - timedelta(hours=1)))).scalar_one()
    if hour_ago >= MAX_COMMANDS_PER_HOUR:
        raise HTTPException(429, "too_many_commands")
    last = (await db.execute(select(func.max(IrrigationCommand.created_at)).where(IrrigationCommand.zone_id == z.id))).scalar_one()
    if last is not None and now - last < COOLDOWN:
        raise HTTPException(429, "too_soon")
    if await _active_event(db, z.id):
        raise HTTPException(409, "already_irrigating")
    ev = IrrigationEvent(zone_id=z.id, trigger="manual", triggered_by_user=p.user.id, planned_start=now, planned_volume_l=round(minutes * z.flow_rate_lpm, 1), status="queued")
    db.add(ev)
    await db.flush()
    cmd = IrrigationCommand(zone_id=z.id, event_id=ev.id, action="start", duration_min=round(minutes, 2), requested_by=p.user.id, expires_at=now + COMMAND_TTL)
    db.add(cmd)
    await db.commit()
    await _publish(request, z, {"type": "irrigation", "zone_id": str(z.id), "event_id": str(ev.id), "status": "queued"})
    return {"command_id": cmd.id, "event_id": ev.id, "status": "queued", "duration_min": cmd.duration_min, "planned_volume_l": ev.planned_volume_l}


@router.post("/zones/{zone_id}/stop", status_code=202)
async def stop(zone_id: uuid.UUID, request: Request, p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    now = utcnow()
    ev = await _active_event(db, z.id)
    if ev is None:
        raise HTTPException(409, "not_irrigating")
    pending = (await db.execute(select(IrrigationCommand).where(IrrigationCommand.zone_id == z.id, IrrigationCommand.action == "start", IrrigationCommand.status == "pending"))).scalars().all()
    for c in pending:  # a start that never left the cloud is simply cancelled
        c.status = "expired"
    if pending and ev.status == "queued":
        ev.status, ev.abort_reason = "aborted", "cancelled_by_user"
    else:
        db.add(IrrigationCommand(zone_id=z.id, event_id=ev.id, action="stop", requested_by=p.user.id, expires_at=now + COMMAND_TTL))
    await db.commit()
    await _publish(request, z, {"type": "irrigation", "zone_id": str(z.id), "event_id": str(ev.id), "status": "stopping"})
    return {"event_id": ev.id, "status": "stopping"}


@router.get("/zones/{zone_id}/irrigation-events")
async def irrigation_events(zone_id: uuid.UUID, limit: int = Query(default=30, ge=1, le=200), offset: int = Query(default=0, ge=0),
                            p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    z = await own_zone(zone_id, p, db)
    rows = (await db.execute(select(IrrigationEvent).where(IrrigationEvent.zone_id == z.id).order_by(func.coalesce(IrrigationEvent.started_at, IrrigationEvent.planned_start).desc())
                             .limit(limit).offset(offset))).scalars()
    return [{"id": e.id, "trigger": e.trigger, "status": e.status, "started_at": e.started_at, "ended_at": e.ended_at, "planned_start": e.planned_start,
             "duration_s": e.duration_s, "planned_volume_l": e.planned_volume_l, "actual_volume_l": e.actual_volume_l, "moisture_before": e.moisture_before,
             "moisture_after": e.moisture_after, "abort_reason": e.abort_reason} for e in rows]


# ---------------------------------------------------------------- water usage
@router.get("/farms/{farm_id}/water-usage")
async def water_usage(farm_id: uuid.UUID, period: str = Query(default="week", pattern="^(day|week|month)$"), p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    tz = ZoneInfo(f.timezone or "Africa/Tripoli")
    now = utcnow().astimezone(tz)
    if period == "day":
        start, n, hourly = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=23), 24, True
    else:
        n = 7 if period == "week" else 30
        start, hourly = (now - timedelta(days=n - 1)).replace(hour=0, minute=0, second=0, microsecond=0), False
    zones = {z.id: z for z in (await db.execute(select(Zone).where(Zone.farm_id == f.id, Zone.deleted_at.is_(None)))).scalars()}
    evs = (await db.execute(select(IrrigationEvent).where(IrrigationEvent.zone_id.in_(zones), IrrigationEvent.status.in_(("completed", "aborted")), IrrigationEvent.started_at >= start.astimezone(timezone.utc)))).scalars().all()
    buckets = [start + (timedelta(hours=i) if hourly else timedelta(days=i)) for i in range(n)]
    series = {b: 0.0 for b in buckets}
    per_zone: dict[uuid.UUID, float] = {}
    for e in evs:
        vol = e.actual_volume_l if e.actual_volume_l is not None else ((e.planned_volume_l or 0.0) if e.status == "completed" else 0.0)
        t = e.started_at.astimezone(tz)
        key = t.replace(minute=0, second=0, microsecond=0) if hourly else t.replace(hour=0, minute=0, second=0, microsecond=0)
        if key in series:
            series[key] += vol
        per_zone[e.zone_id] = per_zone.get(e.zone_id, 0.0) + vol
    total = sum(series.values())
    # Baseline = a fixed daily schedule that replaces each day's crop water use (ETc / efficiency x area) -- see docs/ASSUMPTIONS.md #29
    baseline = None
    if period != "day":
        etc = {r.zone_id: r.avg for r in (await db.execute(select(Prediction.zone_id, func.avg(Prediction.etc_mm).label("avg")).where(
            Prediction.zone_id.in_(zones), Prediction.created_at >= start.astimezone(timezone.utc), Prediction.etc_mm.is_not(None)).group_by(Prediction.zone_id))).all()}
        if etc:
            baseline = round(sum(v * zones[z].area_m2 / (zones[z].efficiency or 0.9) * n for z, v in etc.items()), 1)
    return {"period": period, "unit": "L", "total_l": round(total, 1), "events": len(evs), "baseline_l": baseline,
            "saved_l": round(max(0.0, baseline - total), 1) if baseline is not None else None,
            "series": [{"t": b.isoformat(), "liters": round(v, 1)} for b, v in series.items()],
            "by_zone": [{"zone_id": zid, "name": zones[zid].name, "liters": round(v, 1)} for zid, v in sorted(per_zone.items(), key=lambda kv: -kv[1])]}


# ---------------------------------------------------------------- alerts, notifications, push tokens
def _alert(a: Alert) -> dict:
    return {"id": a.id, "zone_id": a.zone_id, "kind": a.kind, "severity": a.severity, "message_ar": a.message_ar, "message_en": a.message_en,
            "created_at": a.created_at, "acknowledged_at": a.acknowledged_at}


@router.get("/farms/{farm_id}/alerts")
async def farm_alerts(farm_id: uuid.UUID, limit: int = Query(default=50, ge=1, le=200), p: Principal = Depends(farmer), db: AsyncSession = Depends(get_db)):
    f = await own_farm(farm_id, p, db)
    rows = (await db.execute(select(Alert).where(Alert.farm_id == f.id, Alert.kind != "help_request").order_by(Alert.created_at.desc()).limit(limit))).scalars()
    return [_alert(a) for a in rows]


def _notification(n: Notification) -> dict:
    return {"id": n.id, "alert_id": n.alert_id, "title_ar": n.title_ar, "body_ar": n.body_ar, "title_en": n.title_en, "body_en": n.body_en,
            "data": n.data, "created_at": n.sent_at, "read_at": n.read_at}


@router.get("/notifications")
async def notifications(unread_only: bool = False, limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0),
                        p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    q = select(Notification).where(Notification.user_id == p.user.id)
    if unread_only:
        q = q.where(Notification.read_at.is_(None))
    rows = (await db.execute(q.order_by(Notification.sent_at.desc().nullslast(), Notification.id).limit(limit).offset(offset))).scalars().all()
    unread = (await db.execute(select(func.count()).select_from(Notification).where(Notification.user_id == p.user.id, Notification.read_at.is_(None)))).scalar_one()
    return {"items": [_notification(n) for n in rows], "unread": unread}


class ReadIn(BaseModel):
    read: bool = True


@router.patch("/notifications/{notification_id}")
async def mark_notification(notification_id: uuid.UUID, body: ReadIn, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    n = await db.get(Notification, notification_id)
    if n is None or n.user_id != p.user.id:
        raise HTTPException(404, "not_found")
    n.read_at = utcnow() if body.read else None
    await db.commit()
    return _notification(n)


@router.post("/notifications/read-all", status_code=204)
async def read_all(p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    for n in (await db.execute(select(Notification).where(Notification.user_id == p.user.id, Notification.read_at.is_(None)))).scalars():
        n.read_at = utcnow()
    await db.commit()


class _Subject:
    """A notification row, or an alert shown in the app's notification list (ids look like `alert:<uuid>`)."""

    def __init__(self, id_: str, title: str, body: str, data: dict | None, zone_id: uuid.UUID | None):
        self.id, self.title, self.body, self.data, self.zone_id = id_, title, body, data, zone_id


async def _subject(db: AsyncSession, p: Principal, raw_id: str) -> _Subject:
    try:
        if raw_id.startswith("alert:"):
            a = await db.get(Alert, uuid.UUID(raw_id[6:]))
            farm = await db.get(Farm, a.farm_id) if a and a.farm_id else None
            if a is None or farm is None or farm.owner_id != p.user.id:
                raise HTTPException(404, "not_found")
            return _Subject(raw_id, "قطرة", a.message_ar, {"kind": a.kind, "zone_id": str(a.zone_id) if a.zone_id else None}, a.zone_id)
        n = await db.get(Notification, uuid.UUID(raw_id))
    except ValueError:
        raise HTTPException(404, "not_found")
    if n is None or n.user_id != p.user.id:
        raise HTTPException(404, "not_found")
    zid = (n.data or {}).get("zone_id")
    return _Subject(raw_id, n.title_ar, n.body_ar, n.data, uuid.UUID(zid) if zid else None)


@router.get("/notifications/{notification_id}/explain")
async def explain_notification(notification_id: str, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    """Step 1: what this notification means and what to do, in plain words (built-in guide, no AI, nothing leaves the server)."""
    n = await _subject(db, p, notification_id)
    return explain_svc.explain(n.title, n.body, n.data)


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=300)


_asks: dict[uuid.UUID, list[float]] = {}
ASKS_PER_HOUR = 20


@router.post("/notifications/{notification_id}/ask")
async def ask_about_notification(notification_id: str, body: AskIn, request: Request, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    """Step 2: the farmer asks in their own words. Answer from the AI when configured, else from the guide. `resolved=false` means: offer 'contact the admin'."""
    import time
    n = await _subject(db, p, notification_id)
    now = time.time()
    hist = [t for t in _asks.get(p.user.id, []) if now - t < 3600]
    if len(hist) >= ASKS_PER_HOUR:
        raise HTTPException(429, "too_many_requests")
    _asks[p.user.id] = hist + [now]
    s = request.app.state.settings
    answer, source = None, "guide"
    if s.ai_api_key:
        answer, source = await explain_svc.ask_ai(s.ai_api_key, s.ai_model, n.title, n.body, body.question), "ai"
    else:
        answer = explain_svc.guide_answer(body.question, n.data)
    return {"answer": answer, "source": source if answer else None, "resolved": answer is not None}


@router.post("/notifications/{notification_id}/contact-admin", status_code=201)
async def contact_admin(notification_id: str, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    """Step 3: the farmer still does not understand: tell the admin (an alert in the admin dashboard)."""
    n = await _subject(db, p, notification_id)
    zone = await db.get(Zone, n.zone_id) if n.zone_id else None
    db.add(Alert(farm_id=zone.farm_id if zone else None, zone_id=zone.id if zone else None, kind="help_request", severity="medium",
                 message_ar=f"المزارع {p.user.full_name} لم يفهم هذا الإشعار ويطلب مساعدة: «{n.body[:300]}»", message_en=f"Farmer {p.user.full_name} did not understand a notification and asks for help.",
                 data={"notification_id": n.id, "user_id": str(p.user.id), "kind": explain_svc.kind_of(n.data)}))
    await db.commit()
    return {"sent": True}


class PushTokenIn(BaseModel):
    fcm_token: str = Field(min_length=20, max_length=400)
    platform: str = Field(pattern="^(android|ios|web)$")


@router.post("/push-tokens", status_code=204)
async def register_push_token(body: PushTokenIn, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    row = (await db.execute(select(PushToken).where(PushToken.fcm_token == body.fcm_token))).scalar_one_or_none()
    if row is None:
        db.add(PushToken(user_id=p.user.id, fcm_token=body.fcm_token, platform=body.platform, last_seen_at=utcnow()))
    else:  # same device, new owner (logout/login on a shared phone): the token follows the current user
        row.user_id, row.platform, row.last_seen_at = p.user.id, body.platform, utcnow()
    await db.commit()


@router.delete("/push-tokens", status_code=204)
async def delete_push_token(body: PushTokenIn, p: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    row = (await db.execute(select(PushToken).where(PushToken.fcm_token == body.fcm_token, PushToken.user_id == p.user.id))).scalar_one_or_none()
    if row is not None:
        await db.delete(row)
        await db.commit()


# ---------------------------------------------------------------- catalogue
@router.get("/crops")
async def crops(all: bool = False, _: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    """Catalogue crops. Default: only the ones the admin enabled; `all=true` lists the whole FAO catalogue (disabled ones can be shown but not chosen)."""
    q = select(Crop).order_by(Crop.name_en)
    if not all:
        q = q.where(Crop.is_active.is_(True))
    rows = (await db.execute(q)).scalars()
    return [{"id": c.id, "code": c.code, "is_active": c.is_active, "name_ar": c.name_ar, "name_en": c.name_en, "category": c.category,
             "is_perennial": c.is_perennial, "p_fraction": c.p_fraction, "root_depth_min_m": c.root_depth_min_m,
             "root_depth_max_m": c.root_depth_max_m} for c in rows]


@router.get("/crops/{crop_id}/planting-check")
async def planting_check(crop_id: uuid.UUID, on: date | None = None, _: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    """Is the given day (default: today, Africa/Tripoli) a good time to plant this crop? Drives the warning when a farmer adds a crop."""
    crop = await db.get(Crop, crop_id)
    if crop is None or not crop.is_active:
        raise HTTPException(404, "crop_not_found")
    day = on or datetime.now(ZoneInfo("Africa/Tripoli")).date()
    return {"crop_id": crop.id, "date": day.isoformat(), **season.check(crop.code, crop.name_ar, day)}


@router.get("/soil-types")
async def soil_types(_: Principal = Depends(get_principal), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(SoilType).order_by(SoilType.sa_mm_per_m.desc()))).scalars()
    return [{"code": s.code, "name_ar": s.name_ar, "name_en": s.name_en, "sa_mm_per_m": s.sa_mm_per_m} for s in rows]
