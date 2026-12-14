"""Admin (agronomy operations) API, spec section 8 / 9.1. Admin only: no security, evidence, IDS, audit or device-credential endpoints here.
Every write under /admin is audit-logged by the middleware. Lists answer {"total", "items"}."""
import csv
import io
import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import farms as farm_api
from app.api.deps import Principal, get_db, require_role
from app.core.phone import normalize_phone
from app.core.security import hash_password, password_policy_errors
from app.db.base import utcnow
from app.models import (Alert, Crop, Device, EdgeGateway, Farm, InferenceBenchmark, IrrigationEvent, IrrigationSchedule, MLModel, Notification,
                        Prediction, Pump, Sensor, SensorReading, SoilType, TrainingJob, Valve, Zone)
from app.models.identity import User
from app.services.push import send_push

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_role("admin"))])
admin = require_role("admin")


async def _count(db: AsyncSession, q) -> int:
    return (await db.execute(q)).scalar_one()


def _page(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> tuple[int, int]:
    return limit, offset


def _aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


@router.get("/stats/overview")
async def overview(db: AsyncSession = Depends(get_db)):
    now = utcnow()
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    online = now - timedelta(minutes=10)
    water = (await db.execute(select(func.coalesce(func.sum(func.coalesce(IrrigationEvent.actual_volume_l, IrrigationEvent.planned_volume_l)), 0.0))
                              .where(IrrigationEvent.status.in_(("completed", "aborted")), IrrigationEvent.started_at >= day))).scalar_one()
    farms = (await db.execute(select(Farm).where(Farm.deleted_at.is_(None)))).scalars().all()
    return {
        "farmers": await _count(db, select(func.count()).select_from(User).where(User.role == "farmer", User.deleted_at.is_(None))),
        "farms": len(farms),
        "zones": await _count(db, select(func.count()).select_from(Zone).where(Zone.deleted_at.is_(None))),
        "devices": await _count(db, select(func.count()).select_from(Device)),
        "devices_online": await _count(db, select(func.count()).select_from(Device).where(Device.last_seen_at >= online)),
        "devices_pending": await _count(db, select(func.count()).select_from(Device).where(Device.trust_status == "pending")),
        "crops": await _count(db, select(func.count()).select_from(Crop).where(Crop.is_active.is_(True))),
        "water_today_l": round(water, 1),
        "irrigation_events_today": await _count(db, select(func.count()).select_from(IrrigationEvent).where(func.coalesce(IrrigationEvent.started_at, IrrigationEvent.planned_start) >= day)),
        "running_now": await _count(db, select(func.count()).select_from(IrrigationEvent).where(IrrigationEvent.status.in_(("queued", "running")))),
        "open_alerts": await _count(db, select(func.count()).select_from(Alert).where(Alert.acknowledged_at.is_(None), Alert.kind != "security")),
        "farm_map": [{"id": f.id, "name": f.name, "lat": f.lat, "lng": f.lng} for f in farms if f.lat is not None and f.lng is not None],
        "self_signups_7d": await _count(db, select(func.count()).select_from(User).where(User.role == "farmer", User.created_by.is_(None), User.email.is_(None),
                                                                                        User.created_at >= now - timedelta(days=7))),
        "tanks": [await _tank(db, f) for f in farms],
    }


async def _tank(db: AsyncSession, f: Farm) -> dict:
    """Latest water-tank level of a farm (same rules as the farmer app's GET /farms/{id}/tank)."""
    row = (await db.execute(select(SensorReading.value, SensorReading.recorded_at).join(Sensor, Sensor.id == SensorReading.sensor_id).join(Device, Device.id == Sensor.device_id)
                            .where(Device.farm_id == f.id, Sensor.kind == "water_level", SensorReading.quality != "invalid").order_by(SensorReading.recorded_at.desc()).limit(1))).first()
    if row is None:
        return {"farm_id": f.id, "farm_name": f.name, "level_pct": None, "updated_at": None, "status": "unknown"}
    at = row.recorded_at if row.recorded_at.tzinfo else row.recorded_at.replace(tzinfo=timezone.utc)
    st = "stale" if utcnow() - at > farm_api.TANK_STALE else "empty" if row.value < farm_api.TANK_EMPTY_PCT else "low" if row.value < farm_api.TANK_LOW_PCT else "ok"
    return {"farm_id": f.id, "farm_name": f.name, "level_pct": round(row.value, 1), "updated_at": at, "status": st}


class FarmerIn(BaseModel):
    """A farmer signs in to the app with the phone number; the email is optional (kept for farmers who have one)."""
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = None
    password: str = Field(max_length=256)


@router.get("/users")
async def list_farmers(q: str | None = None, pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = [User.role == "farmer", User.deleted_at.is_(None)]
    if q:
        like = f"%{q.lower()}%"
        digits = "".join(ch for ch in q if ch.isdigit()).lstrip("0")  # 0915... finds +218915... (phones are stored in E.164)
        cond.append(func.lower(User.full_name).like(like) | func.lower(User.email).like(like) | User.phone.like(f"%{digits or q}%"))
    total = await _count(db, select(func.count()).select_from(User).where(*cond))
    rows = (await db.execute(select(User).where(*cond).order_by(User.created_at).limit(limit).offset(offset))).scalars().all()
    farm_counts = dict((await db.execute(select(Farm.owner_id, func.count()).where(Farm.deleted_at.is_(None)).group_by(Farm.owner_id))).all())
    return {"total": total, "items": [{"id": u.id, "full_name": u.full_name, "email": u.email, "phone": u.phone, "status": u.status, "created_at": u.created_at,
                                       "self_signup": u.created_by is None and u.email is None,
                                       "last_login_at": u.last_login_at, "farms": farm_counts.get(u.id, 0)} for u in rows]}


@router.post("/users", status_code=201)
async def create_farmer(body: FarmerIn, p: Principal = Depends(require_role("admin")), db: AsyncSession = Depends(get_db)):
    """Admins manage farmers only: the role is fixed server-side (never taken from the request)."""
    if password_policy_errors(body.password):
        raise HTTPException(422, {"error": "weak_password", "rules": password_policy_errors(body.password)})
    if not body.email and not body.phone:
        raise HTTPException(422, "phone_required")
    email = body.email.lower() if body.email else None
    if email and (await db.execute(select(User.id).where(func.lower(User.email) == email))).first():
        raise HTTPException(409, "email_exists")
    phone = None
    if body.phone:
        phone = normalize_phone(body.phone)
        if phone is None:
            raise HTTPException(422, "invalid_phone")
        if (await db.execute(select(User.id).where(User.phone == phone))).first():
            raise HTTPException(409, "phone_exists")
    u = User(full_name=body.full_name, email=email, phone=phone, role="farmer", password_hash=hash_password(body.password), created_by=p.user.id)
    db.add(u)
    await db.commit()
    return {"id": u.id, "email": u.email, "role": u.role}


class FarmerPatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = Field(default=None, max_length=40)


@router.patch("/users/{user_id}")
async def patch_farmer(user_id: uuid.UUID, body: FarmerPatch, db: AsyncSession = Depends(get_db)):
    """Profile only. Locking/unlocking/disabling accounts is a security action (super admin)."""
    u = await db.get(User, user_id)
    if u is None or u.role != "farmer" or u.deleted_at is not None:
        raise HTTPException(404, "not_found")
    data = body.model_dump(exclude_unset=True)
    if data.get("phone"):
        data["phone"] = normalize_phone(data["phone"])
        if data["phone"] is None:
            raise HTTPException(422, "invalid_phone")
        if (await db.execute(select(User.id).where(User.phone == data["phone"], User.id != u.id))).first():
            raise HTTPException(409, "phone_exists")
    for k, v in data.items():
        setattr(u, k, v)
    await db.commit()
    return {"id": u.id, "full_name": u.full_name, "phone": u.phone}


# ---------------------------------------------------------------- farms & zones
class AdminFarmIn(farm_api.FarmIn):
    owner_id: uuid.UUID


async def _farmer(db: AsyncSession, user_id: uuid.UUID) -> User:
    u = await db.get(User, user_id)
    if u is None or u.role != "farmer" or u.deleted_at is not None:
        raise HTTPException(422, "unknown_owner")
    return u


@router.get("/farms")
async def list_farms(owner_id: uuid.UUID | None = None, q: str | None = None, pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = [Farm.deleted_at.is_(None)]
    if owner_id:
        cond.append(Farm.owner_id == owner_id)
    if q:
        cond.append(func.lower(Farm.name).like(f"%{q.lower()}%"))
    total = await _count(db, select(func.count()).select_from(Farm).where(*cond))
    rows = (await db.execute(select(Farm, User.full_name).join(User, User.id == Farm.owner_id).where(*cond).order_by(Farm.created_at).limit(limit).offset(offset))).all()
    zc = dict((await db.execute(select(Zone.farm_id, func.count()).where(Zone.deleted_at.is_(None)).group_by(Zone.farm_id))).all())
    return {"total": total, "items": [{**farm_api._farm(f), "owner_id": f.owner_id, "owner_name": name, "zones": zc.get(f.id, 0)} for f, name in rows]}


@router.post("/farms", status_code=201)
async def create_farm(body: AdminFarmIn, db: AsyncSession = Depends(get_db)):
    await _farmer(db, body.owner_id)
    await farm_api._check_soil(db, body.default_soil_type)
    f = Farm(**body.model_dump())
    db.add(f)
    await db.commit()
    return {**farm_api._farm(f), "owner_id": f.owner_id}


@router.get("/farms/{farm_id}")
async def get_farm(farm_id: uuid.UUID, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    f = await farm_api.own_farm(farm_id, p, db)
    zones = (await db.execute(select(Zone).where(Zone.farm_id == f.id, Zone.deleted_at.is_(None)).order_by(Zone.created_at))).scalars().all()
    owner = await db.get(User, f.owner_id)
    return {**farm_api._farm(f), "owner_id": f.owner_id, "owner_name": owner.full_name if owner else None, "zones": [await farm_api.zone_summary(db, z) for z in zones]}


@router.patch("/farms/{farm_id}")
async def patch_farm(farm_id: uuid.UUID, body: farm_api.FarmPatch, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.patch_farm(farm_id, body, p, db)


@router.delete("/farms/{farm_id}", status_code=204)
async def delete_farm(farm_id: uuid.UUID, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    await farm_api.delete_farm(farm_id, p, db)


@router.get("/zones")
async def list_zones(farm_id: uuid.UUID | None = None, pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = [Zone.deleted_at.is_(None)] + ([Zone.farm_id == farm_id] if farm_id else [])
    total = await _count(db, select(func.count()).select_from(Zone).where(*cond))
    rows = (await db.execute(select(Zone).where(*cond).order_by(Zone.created_at).limit(limit).offset(offset))).scalars().all()
    return {"total": total, "items": [await farm_api.zone_summary(db, z) for z in rows]}


@router.post("/farms/{farm_id}/zones", status_code=201)
async def create_zone(farm_id: uuid.UUID, body: farm_api.ZoneIn, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.create_zone(farm_id, body, p, db)


@router.get("/zones/{zone_id}")
async def get_zone(zone_id: uuid.UUID, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.zone_summary(db, await farm_api.own_zone(zone_id, p, db))


@router.patch("/zones/{zone_id}")
async def patch_zone(zone_id: uuid.UUID, body: farm_api.ZonePatch, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.patch_zone(zone_id, body, p, db)


@router.delete("/zones/{zone_id}", status_code=204)
async def delete_zone(zone_id: uuid.UUID, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    await farm_api.delete_zone(zone_id, p, db)


@router.patch("/zones/{zone_id}/mode")
async def zone_mode(zone_id: uuid.UUID, body: farm_api.ModeIn, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.set_mode(zone_id, body, p, db)


@router.post("/zones/{zone_id}/irrigate", status_code=202)
async def zone_irrigate(zone_id: uuid.UUID, body: farm_api.IrrigateIn, request: Request, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.irrigate(zone_id, body, request, p, db)


@router.post("/zones/{zone_id}/stop", status_code=202)
async def zone_stop(zone_id: uuid.UUID, request: Request, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    return await farm_api.stop(zone_id, request, p, db)


# ---------------------------------------------------------------- crop catalogue (FAO-24 parameters)
CROP_FIELDS = ("name_ar", "name_en", "category", "is_perennial", "stage_ini_days", "stage_dev_days", "stage_mid_days", "stage_late_days", "kc_ini",
               "kc_mid_humid", "kc_mid_arid", "kc_end_humid", "kc_end_arid", "root_depth_min_m", "root_depth_max_m", "p_fraction", "raw_fine",
               "raw_medium", "raw_coarse", "notes", "source", "is_active")


def _crop(c: Crop) -> dict:
    return {"id": c.id, "code": c.code, **{k: getattr(c, k) for k in CROP_FIELDS}}


class CropPatch(BaseModel):
    name_ar: str | None = Field(default=None, min_length=1, max_length=100)
    name_en: str | None = Field(default=None, min_length=1, max_length=100)
    category: str | None = Field(default=None, max_length=40)
    stage_ini_days: int | None = Field(default=None, ge=0, le=400)
    stage_dev_days: int | None = Field(default=None, ge=0, le=400)
    stage_mid_days: int | None = Field(default=None, ge=0, le=400)
    stage_late_days: int | None = Field(default=None, ge=0, le=400)
    kc_ini: float | None = Field(default=None, ge=0, le=2)
    kc_mid_humid: float | None = Field(default=None, ge=0, le=2)
    kc_mid_arid: float | None = Field(default=None, ge=0, le=2)
    kc_end_humid: float | None = Field(default=None, ge=0, le=2)
    kc_end_arid: float | None = Field(default=None, ge=0, le=2)
    root_depth_min_m: float | None = Field(default=None, gt=0, le=6)
    root_depth_max_m: float | None = Field(default=None, gt=0, le=6)
    p_fraction: float | None = Field(default=None, gt=0, lt=1)
    raw_fine: float | None = Field(default=None, ge=0, le=500)
    raw_medium: float | None = Field(default=None, ge=0, le=500)
    raw_coarse: float | None = Field(default=None, ge=0, le=500)
    notes: str | None = Field(default=None, max_length=2000)
    source: str | None = Field(default=None, max_length=2000)
    is_active: bool | None = None


@router.get("/crops")
async def list_crops(include_inactive: bool = True, db: AsyncSession = Depends(get_db)):
    q = select(Crop).order_by(Crop.is_active.desc(), Crop.name_en)
    if not include_inactive:
        q = q.where(Crop.is_active.is_(True))
    return {"items": [_crop(c) for c in (await db.execute(q)).scalars()]}


@router.patch("/crops/{crop_id}")
async def patch_crop(crop_id: uuid.UUID, body: CropPatch, db: AsyncSession = Depends(get_db)):
    c = await db.get(Crop, crop_id)
    if c is None:
        raise HTTPException(404, "not_found")
    data = body.model_dump(exclude_unset=True)
    lo, hi = data.get("root_depth_min_m", c.root_depth_min_m), data.get("root_depth_max_m", c.root_depth_max_m)
    if lo > hi:
        raise HTTPException(422, "root_depth_range")
    if data.get("is_active") is False:  # a crop that zones still use cannot be switched off
        used = await _count(db, select(func.count()).select_from(Zone).where(Zone.crop_id == c.id, Zone.deleted_at.is_(None)))
        if used:
            raise HTTPException(409, "crop_in_use")
    for k, v in data.items():
        setattr(c, k, v)
    await db.commit()
    return _crop(c)


@router.get("/soil-types")
async def soil_types(db: AsyncSession = Depends(get_db)):
    return {"items": [{"code": s.code, "name_ar": s.name_ar, "name_en": s.name_en, "sa_mm_per_m": s.sa_mm_per_m} for s in (await db.execute(select(SoilType))).scalars()]}


# ---------------------------------------------------------------- devices, gateways, valves, pumps
def _device(d: Device) -> dict:
    return {"id": d.id, "farm_id": d.farm_id, "gateway_id": d.gateway_id, "zone_id": d.zone_id, "type": d.type, "hardware_model": d.hardware_model, "mac": d.mac,
            "serial": d.serial, "firmware_version": d.firmware_version, "mqtt_client_id": d.mqtt_client_id, "trust_status": d.trust_status,
            "last_seen_at": d.last_seen_at, "rssi": d.rssi, "approved_at": d.approved_at}


class DeviceIn(BaseModel):
    farm_id: uuid.UUID
    gateway_id: uuid.UUID | None = None
    zone_id: uuid.UUID | None = None
    type: str = Field(pattern="^(sensor_node|pump_controller)$")
    hardware_model: str | None = Field(default=None, max_length=100)
    mac: str = Field(pattern=r"^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")
    serial: str | None = Field(default=None, max_length=100)
    firmware_version: str | None = Field(default=None, max_length=50)
    mqtt_client_id: str = Field(min_length=3, max_length=100, pattern=r"^[A-Za-z0-9_.-]+$")


@router.get("/devices")
async def list_devices(farm_id: uuid.UUID | None = None, trust_status: str | None = None, pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = ([Device.farm_id == farm_id] if farm_id else []) + ([Device.trust_status == trust_status] if trust_status else [])
    total = await _count(db, select(func.count()).select_from(Device).where(*cond))
    rows = (await db.execute(select(Device).where(*cond).order_by(Device.mqtt_client_id).limit(limit).offset(offset))).scalars()
    return {"total": total, "items": [_device(d) for d in rows]}


@router.post("/devices", status_code=201)
async def register_device(body: DeviceIn, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    """Registers a device as `pending`. Only the super admin can approve it and issue its credentials (device-trust workflow)."""
    if await db.get(Farm, body.farm_id) is None:
        raise HTTPException(422, "unknown_farm")
    if body.zone_id and (await db.get(Zone, body.zone_id) is None or (await db.get(Zone, body.zone_id)).farm_id != body.farm_id):
        raise HTTPException(422, "unknown_zone")
    mac = body.mac.upper()
    if await _count(db, select(func.count()).select_from(Device).where((Device.mac == mac) | (Device.mqtt_client_id == body.mqtt_client_id))):
        raise HTTPException(409, "device_exists")
    d = Device(**{**body.model_dump(), "mac": mac}, trust_status="pending", registered_by=p.user.id)
    db.add(d)
    await db.commit()
    return _device(d)


@router.get("/gateways")
async def list_gateways(db: AsyncSession = Depends(get_db)):
    now = utcnow()
    rows = (await db.execute(select(EdgeGateway).order_by(EdgeGateway.name))).scalars()
    return {"items": [{"id": g.id, "farm_id": g.farm_id, "name": g.name, "hardware_model": g.hardware_model, "os_version": g.os_version, "agent_version": g.agent_version,
                       "last_seen_at": g.last_seen_at, "status": "online" if g.last_seen_at and now - _aware(g.last_seen_at) < timedelta(minutes=5) else "offline"} for g in rows]}


class GatewayIn(BaseModel):
    farm_id: uuid.UUID
    name: str = Field(min_length=1, max_length=100)
    hardware_model: str | None = Field(default="Banana Pi BPI-M5", max_length=100)
    serial: str | None = Field(default=None, max_length=100)


@router.post("/gateways", status_code=201)
async def create_gateway(body: GatewayIn, db: AsyncSession = Depends(get_db)):
    if await db.get(Farm, body.farm_id) is None:
        raise HTTPException(422, "unknown_farm")
    g = EdgeGateway(**body.model_dump(), status="offline")
    db.add(g)
    await db.commit()
    return {"id": g.id, "name": g.name}


@router.get("/valves")
async def list_valves(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Valve, Zone.name).join(Zone, Zone.id == Valve.zone_id).order_by(Zone.name))).all()
    return {"items": [{"id": v.id, "zone_id": v.zone_id, "zone_name": n, "driver": v.driver, "relay_channel": v.relay_channel, "gpio_line": v.gpio_line,
                       "normally_closed": v.normally_closed, "state": v.state, "last_changed_at": v.last_changed_at} for v, n in rows]}


@router.get("/pumps")
async def list_pumps(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Pump))).scalars()
    return {"items": [{"id": x.id, "farm_id": x.farm_id, "device_id": x.device_id, "flow_rate_lpm": x.flow_rate_lpm, "power_w": x.power_w,
                       "max_runtime_min": x.max_runtime_min, "state": x.state, "last_changed_at": x.last_changed_at} for x in rows]}


class ValveTestIn(BaseModel):
    confirm: bool = False
    duration_min: float = Field(default=1, gt=0, le=5)


@router.post("/valves/{valve_id}/test", status_code=202)
async def test_valve(valve_id: uuid.UUID, body: ValveTestIn, request: Request, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    """Manual valve test = a short manual irrigation of the valve's zone through the normal command queue (same interlocks, 5 min max)."""
    v = await db.get(Valve, valve_id)
    if v is None:
        raise HTTPException(404, "not_found")
    return await farm_api.irrigate(v.zone_id, farm_api.IrrigateIn(duration_min=body.duration_min, confirm=body.confirm), request, p, db)


# ---------------------------------------------------------------- schedules
class ScheduleIn(BaseModel):
    zone_id: uuid.UUID
    kind: str = Field(pattern="^(ai|fixed|threshold)$")
    days_of_week: list[int] | None = None
    start_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    duration_min: int | None = Field(default=None, gt=0, le=600)
    volume_l: float | None = Field(default=None, gt=0, le=1e6)
    enabled: bool = True


class SchedulePatch(BaseModel):
    days_of_week: list[int] | None = None
    start_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    duration_min: int | None = Field(default=None, gt=0, le=600)
    volume_l: float | None = Field(default=None, gt=0, le=1e6)
    enabled: bool | None = None


def _sched(x: IrrigationSchedule) -> dict:
    return {"id": x.id, "zone_id": x.zone_id, "kind": x.kind, "days_of_week": x.days_of_week, "start_time": x.start_time, "duration_min": x.duration_min,
            "volume_l": x.volume_l, "enabled": x.enabled}


def _check_sched(kind: str, days, start, dur, vol) -> None:
    if days is not None and (not days or any(not isinstance(d, int) or d < 0 or d > 6 for d in days)):
        raise HTTPException(422, "invalid_days")
    if kind == "fixed" and (start is None or days is None or (dur is None) == (vol is None)):
        raise HTTPException(422, "fixed_schedule_needs_days_start_and_duration_or_volume")


@router.get("/schedules")
async def list_schedules(zone_id: uuid.UUID | None = None, db: AsyncSession = Depends(get_db)):
    q = select(IrrigationSchedule)
    if zone_id:
        q = q.where(IrrigationSchedule.zone_id == zone_id)
    return {"items": [_sched(x) for x in (await db.execute(q)).scalars()]}


@router.post("/schedules", status_code=201)
async def create_schedule(body: ScheduleIn, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    z = await db.get(Zone, body.zone_id)
    if z is None or z.deleted_at is not None:
        raise HTTPException(422, "unknown_zone")
    _check_sched(body.kind, body.days_of_week, body.start_time, body.duration_min, body.volume_l)
    x = IrrigationSchedule(**body.model_dump(), created_by=p.user.id)
    db.add(x)
    await db.commit()
    return _sched(x)


@router.patch("/schedules/{sid}")
async def patch_schedule(sid: uuid.UUID, body: SchedulePatch, db: AsyncSession = Depends(get_db)):
    x = await db.get(IrrigationSchedule, sid)
    if x is None:
        raise HTTPException(404, "not_found")
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(x, k, v)
    _check_sched(x.kind, x.days_of_week, x.start_time, x.duration_min, x.volume_l)
    await db.commit()
    return _sched(x)


@router.delete("/schedules/{sid}", status_code=204)
async def delete_schedule(sid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    x = await db.get(IrrigationSchedule, sid)
    if x is None:
        raise HTTPException(404, "not_found")
    await db.delete(x)
    await db.commit()


# ---------------------------------------------------------------- irrigation log, readings, alerts
@router.get("/irrigation-events")
async def irrigation_events(zone_id: uuid.UUID | None = None, status: str | None = None, trigger: str | None = None,
                            pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = [c for c, on in ((IrrigationEvent.zone_id == zone_id, zone_id), (IrrigationEvent.status == status, status), (IrrigationEvent.trigger == trigger, trigger)) if on]
    total = await _count(db, select(func.count()).select_from(IrrigationEvent).where(*cond))
    t = func.coalesce(IrrigationEvent.started_at, IrrigationEvent.planned_start)
    rows = (await db.execute(select(IrrigationEvent, Zone.name).join(Zone, Zone.id == IrrigationEvent.zone_id).where(*cond).order_by(t.desc()).limit(limit).offset(offset))).all()
    return {"total": total, "items": [{"id": e.id, "zone_id": e.zone_id, "zone_name": n, "trigger": e.trigger, "status": e.status, "started_at": e.started_at,
                                       "ended_at": e.ended_at, "planned_start": e.planned_start, "duration_s": e.duration_s, "planned_volume_l": e.planned_volume_l,
                                       "actual_volume_l": e.actual_volume_l, "moisture_before": e.moisture_before, "moisture_after": e.moisture_after,
                                       "abort_reason": e.abort_reason} for e, n in rows]}


@router.get("/readings")
async def readings(zone_id: uuid.UUID | None = None, farm_id: uuid.UUID | None = None, from_: datetime | None = Query(default=None, alias="from"), to: datetime | None = None,
                   interval: str = Query(default="1h", pattern="^(raw|5m|1h|1d)$"), kind: str = Query(default="soil_moisture", pattern="^(soil_moisture|air_temperature|air_humidity|water_level)$"),
                   format: str = Query(default="json", pattern="^(json|csv)$"), p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    if kind == "water_level":  # the tank belongs to the farm (pump controller), not to a zone
        if farm_id is None:
            raise HTTPException(422, "farm_id_required")
        data = await _tank_series(db, farm_id, from_, to, interval)
    elif zone_id is None:
        raise HTTPException(422, "zone_id_required")
    else:
        data = await farm_api.zone_readings(zone_id, from_, to, interval, kind, p, db)
    if format == "json":
        return data
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["time_utc", kind, "min", "max"])
    for pt in data["points"]:
        w.writerow([pt["t"].isoformat(), pt["v"], pt.get("min", ""), pt.get("max", "")])
    return StreamingResponse(iter([out.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="readings-{kind}.csv"'})


async def _tank_series(db: AsyncSession, farm_id: uuid.UUID, from_: datetime | None, to: datetime | None, interval: str) -> dict:
    to = to or utcnow()
    from_ = from_ or to - timedelta(hours=24)
    from_, to = (x if x.tzinfo else x.replace(tzinfo=timezone.utc) for x in (from_, to))
    if from_ >= to or to - from_ > timedelta(days=92):
        raise HTTPException(422, "invalid_range")
    rows = (await db.execute(select(SensorReading.recorded_at, SensorReading.value).join(Sensor, Sensor.id == SensorReading.sensor_id).join(Device, Device.id == Sensor.device_id)
                             .where(Device.farm_id == farm_id, Sensor.kind == "water_level", SensorReading.quality != "invalid", SensorReading.recorded_at >= from_,
                                    SensorReading.recorded_at <= to).order_by(SensorReading.recorded_at).limit(200_000))).all()
    step = farm_api.BUCKETS[interval]
    if step == 0:
        points = [{"t": r.recorded_at, "v": r.value} for r in rows[-5000:]]
    else:
        acc: dict[int, list[float]] = {}
        for r in rows:
            at = r.recorded_at if r.recorded_at.tzinfo else r.recorded_at.replace(tzinfo=timezone.utc)
            acc.setdefault(int(at.timestamp()) // step * step, []).append(r.value)
        points = [{"t": datetime.fromtimestamp(k, timezone.utc), "v": round(sum(v) / len(v), 2), "min": min(v), "max": max(v)} for k, v in sorted(acc.items())]
    return {"farm_id": farm_id, "kind": "water_level", "interval": interval, "from": from_, "to": to, "points": points}


@router.get("/alerts")
async def alerts(farm_id: uuid.UUID | None = None, open_only: bool = False, severity: str | None = None, pg: tuple[int, int] = Depends(_page), db: AsyncSession = Depends(get_db)):
    limit, offset = pg
    cond = [Alert.kind != "security"]  # security alerts belong to the security dashboard
    if farm_id:
        cond.append(Alert.farm_id == farm_id)
    if open_only:
        cond.append(Alert.acknowledged_at.is_(None))
    if severity:
        cond.append(Alert.severity == severity)
    total = await _count(db, select(func.count()).select_from(Alert).where(*cond))
    rows = (await db.execute(select(Alert).where(*cond).order_by(Alert.created_at.desc()).limit(limit).offset(offset))).scalars()
    return {"total": total, "items": [{**farm_api._alert(a), "farm_id": a.farm_id, "acknowledged_at": a.acknowledged_at} for a in rows]}


@router.post("/alerts/{alert_id}/ack", status_code=204)
async def ack_alert(alert_id: uuid.UUID, p: Principal = Depends(admin), db: AsyncSession = Depends(get_db)):
    a = await db.get(Alert, alert_id)
    if a is None or a.kind == "security":
        raise HTTPException(404, "not_found")
    if a.acknowledged_at is None:
        a.acknowledged_by, a.acknowledged_at = p.user.id, utcnow()
        await db.commit()


# ---------------------------------------------------------------- AI model
def _model(m: MLModel) -> dict:
    return {"id": m.id, "algorithm": m.algorithm, "version": m.version, "sha256": m.sha256, "metrics": m.metrics, "training_data_info": m.training_data_info,
            "trained_at": m.trained_at, "is_active": m.is_active, "deployed_targets": m.deployed_targets}


@router.get("/models/irrigation")
async def irrigation_models(db: AsyncSession = Depends(get_db)):
    ms = (await db.execute(select(MLModel).where(MLModel.purpose == "irrigation").order_by(MLModel.trained_at.desc().nullslast()))).scalars().all()
    jobs = (await db.execute(select(TrainingJob).where(TrainingJob.purpose == "irrigation").order_by(TrainingJob.started_at.desc().nullslast()).limit(10))).scalars().all()
    return {"models": [_model(m) for m in ms], "jobs": [{"id": j.id, "status": j.status, "started_at": j.started_at, "finished_at": j.finished_at, "params": j.params} for j in jobs]}


@router.post("/models/irrigation/{model_id}/activate")
async def activate_model(model_id: uuid.UUID, db: AsyncSession = Depends(get_db)):
    m = await db.get(MLModel, model_id)
    if m is None or m.purpose != "irrigation":
        raise HTTPException(404, "not_found")
    if not m.sha256 or not m.file_path:
        raise HTTPException(422, "model_has_no_file")  # the edge only accepts hash-verified model files
    for o in (await db.execute(select(MLModel).where(MLModel.purpose == "irrigation", MLModel.is_active.is_(True)))).scalars():
        o.is_active = False
    m.is_active = True
    await db.commit()
    return _model(m)


@router.post("/models/irrigation/retrain", status_code=202)
async def retrain(db: AsyncSession = Depends(get_db)):
    """Queues a training job. Training itself runs outside the API process (`make train-irrigation` / a worker), so the job stays `queued` until one picks it up."""
    if await _count(db, select(func.count()).select_from(TrainingJob).where(TrainingJob.purpose == "irrigation", TrainingJob.status.in_(("queued", "running")))):
        raise HTTPException(409, "training_already_queued")
    j = TrainingJob(purpose="irrigation", status="queued", params={"requested_via": "admin"})
    db.add(j)
    await db.commit()
    return {"id": j.id, "status": j.status}


@router.get("/benchmarks")
async def benchmarks(purpose: str = Query(default="irrigation", pattern="^irrigation$"), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(InferenceBenchmark, MLModel.algorithm, MLModel.version).join(MLModel, MLModel.id == InferenceBenchmark.model_id)
                             .where(MLModel.purpose == "irrigation").order_by(InferenceBenchmark.run_at.desc()).limit(100))).all()
    return {"items": [{"id": b.id, "model": f"{alg} {ver}", "location": b.location, "samples": b.samples, "latency_ms_p50": b.latency_ms_p50, "latency_ms_p95": b.latency_ms_p95,
                       "accuracy": b.accuracy, "f1_macro": b.f1_macro, "cpu_pct": b.cpu_pct, "ram_mb": b.ram_mb, "run_at": b.run_at, "notes": b.notes} for b, alg, ver in rows]}


# ---------------------------------------------------------------- reports & broadcast
@router.get("/reports/water-usage")
async def water_report(from_: date | None = Query(default=None, alias="from"), to: date | None = None, farm_id: uuid.UUID | None = None,
                       format: str = Query(default="json", pattern="^(json|csv)$"), db: AsyncSession = Depends(get_db)):
    to = to or utcnow().date()
    from_ = from_ or to - timedelta(days=29)
    if from_ > to or (to - from_).days > 366:
        raise HTTPException(422, "invalid_range")
    start = datetime.combine(from_, datetime.min.time(), tzinfo=timezone.utc)
    end = datetime.combine(to + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
    zq = select(Zone, Farm.name, Crop.name_ar).join(Farm, Farm.id == Zone.farm_id).outerjoin(Crop, Crop.id == Zone.crop_id).where(Zone.deleted_at.is_(None))
    if farm_id:
        zq = zq.where(Zone.farm_id == farm_id)
    zones = (await db.execute(zq)).all()
    days = (to - from_).days + 1
    items = []
    for z, fname, cname in zones:
        evs = (await db.execute(select(IrrigationEvent).where(IrrigationEvent.zone_id == z.id, IrrigationEvent.status.in_(("completed", "aborted")),
                                                              IrrigationEvent.started_at >= start, IrrigationEvent.started_at < end))).scalars().all()
        used = sum(e.actual_volume_l if e.actual_volume_l is not None else (e.planned_volume_l or 0.0) for e in evs)
        etc = (await db.execute(select(func.avg(Prediction.etc_mm)).where(Prediction.zone_id == z.id, Prediction.created_at >= start, Prediction.created_at < end, Prediction.etc_mm.is_not(None)))).scalar_one()
        baseline = round(etc * z.area_m2 / (z.efficiency or 0.9) * days, 1) if etc is not None else None
        items.append({"zone_id": z.id, "zone": z.name, "farm": fname, "crop": cname, "events": len(evs), "used_l": round(used, 1), "baseline_l": baseline,
                      "saved_l": round(max(0.0, baseline - used), 1) if baseline is not None else None})
    if format == "json":
        return {"from": from_, "to": to, "items": items, "total_used_l": round(sum(i["used_l"] for i in items), 1),
                "total_saved_l": round(sum(i["saved_l"] or 0 for i in items), 1)}
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["farm", "zone", "crop", "events", "used_l", "baseline_l", "saved_l"])
    for i in items:
        w.writerow([i["farm"], i["zone"], i["crop"], i["events"], i["used_l"], "" if i["baseline_l"] is None else i["baseline_l"], "" if i["saved_l"] is None else i["saved_l"]])
    return StreamingResponse(iter(["\ufeff" + out.getvalue()]), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="water-usage-{from_}-{to}.csv"'})


class BroadcastIn(BaseModel):
    title_ar: str = Field(min_length=1, max_length=300)
    body_ar: str = Field(min_length=1, max_length=2000)
    title_en: str | None = Field(default=None, max_length=300)
    body_en: str | None = Field(default=None, max_length=2000)
    farm_id: uuid.UUID | None = None  # none = every farmer


@router.post("/notifications/broadcast", status_code=201)
async def broadcast(body: BroadcastIn, request: Request, db: AsyncSession = Depends(get_db)):
    if body.farm_id:
        f = await db.get(Farm, body.farm_id)
        if f is None or f.deleted_at is not None:
            raise HTTPException(422, "unknown_farm")
        ids = [f.owner_id]
    else:
        ids = list((await db.execute(select(User.id).where(User.role == "farmer", User.status == "active", User.deleted_at.is_(None)))).scalars())
    now = utcnow()
    for uid in ids:
        db.add(Notification(user_id=uid, title_ar=body.title_ar, body_ar=body.body_ar, title_en=body.title_en, body_en=body.body_en, data={"type": "broadcast"}, channel="in_app", sent_at=now))
    await db.commit()
    for uid in ids:
        await send_push(db, request.app.state.settings, uid, body.title_ar, body.body_ar, {"type": "broadcast"})
    return {"recipients": len(ids)}
