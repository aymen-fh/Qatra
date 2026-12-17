"""Seed: soil types + FAO-24 crops (data/crops_seed.json) + potato planting windows, one user per role, and one demo farm with 2 irrigation lines,
one ESP32 field controller (pump on relay CH1, valves on CH2/CH3) and its sensors.
Passwords come from env (SEED_*_PASSWORD); nothing is hard-coded. Idempotent.
    python -m app.seed [--create-tables]     (--create-tables is for local SQLite dev only; Postgres uses Alembic)
"""
import asyncio
import json
import sys
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.security import hash_password, password_policy_errors
from app.db.session import make_engine, make_session_factory
from app.models import Alert, Base, Crop, CropPlantingWindow, CropSoilSuitability, Device, EdgeGateway, Farm, IrrigationLine, Pump, Sensor, SoilType, User, Valve

CROPS_JSON = Path(__file__).resolve().parents[2] / "data" / "crops_seed.json"
SOIL_EN = {"fine": "Heavy (clay)", "medium": "Medium (loam)", "coarse": "Light (sandy)"}


async def seed(db: AsyncSession, s: Settings, crops_json: Path = CROPS_JSON) -> dict:
    data = json.loads(crops_json.read_text(encoding="utf-8"))
    for st in data["soil_types"]:
        if await db.get(SoilType, st["code"]) is None:
            db.add(SoilType(code=st["code"], name_ar=st["name_ar"], name_en=SOIL_EN[st["code"]], sa_mm_per_m=st["sa_mm_per_m"]))
    existing = set((await db.execute(select(Crop.code))).scalars())
    for c in data["crops"]:
        if c["code"] in existing:
            continue
        sd = c.get("stage_days") or {}
        db.add(Crop(code=c["code"], name_ar=c["name_ar"], name_en=c["name_en"], category=c.get("category") or "vegetable",
                    is_perennial=c["is_perennial"], stage_ini_days=sd.get("initial"), stage_dev_days=sd.get("development"),
                    stage_mid_days=sd.get("mid_season"), stage_late_days=sd.get("late_season"), kc_ini=c.get("kc_initial_default"),
                    kc_mid_humid=c.get("kc_mid_humid"), kc_mid_arid=c.get("kc_mid_arid"), kc_end_humid=c.get("kc_end_humid"),
                    kc_end_arid=c.get("kc_end_arid"), root_depth_min_m=c["root_depth_min_m"], root_depth_max_m=c["root_depth_max_m"],
                    p_fraction=c["p_fraction"], notes=c.get("notes"), source=(c.get("source") or "FAO-24")[:40], is_active=True))  # v3: the SQL schema file seeds all 28 FAO-24 crops as active
    await db.commit()
    await _potato_calendar(db)

    users = {}
    for role, email, name, pw in (("farmer", "farmer@example.com", "الوجدي (مزارع تجريبي)", s.seed_farmer_password),
                                  ("admin", "admin@example.com", "مدير النظام (تجريبي)", s.seed_admin_password),
                                  ("super_admin", "security@example.com", "مسؤول الأمن (تجريبي)", s.seed_super_admin_password)):
        u = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if u is None:
            if password_policy_errors(pw):
                raise SystemExit(f"SEED_{role.upper()}_PASSWORD missing or too weak (need >=10 chars, upper+lower+digit)")
            u = User(full_name=name, email=email, role=role, password_hash=hash_password(pw))
            db.add(u)
        if role == "farmer" and u.phone is None:
            u.phone = "+218910000000"  # demo number (not real): the farmer app signs in with 0910000000
        users[role] = u
    await db.commit()

    if (await db.execute(select(Farm.id).limit(1))).first() is None:
        farm = Farm(owner_id=users["farmer"].id, name="مزرعة النور", location_text="طرابلس، المنطقة الشمالية", lat=32.887, lng=13.191,
                    area_m2=5000, default_soil_type="medium")
        db.add(farm)
        await db.flush()
        gw = EdgeGateway(farm_id=farm.id, name="Qatra Server 1", hardware_model="BPI-M5", status="offline")
        db.add(gw)
        await db.flush()
        # one ESP32 field controller: reads every sensor, switches the pump (CH1) and both valves (CH2, CH3). It serves both lines, so line_id is NULL.
        ctl = Device(farm_id=farm.id, gateway_id=gw.id, type="field_controller", hardware_model="ESP32",
                     mac="AA:BB:CC:00:00:01", mqtt_client_id="qatra-fc-1", trust_status="pending", registered_by=users["admin"].id)
        db.add(ctl)
        await db.flush()
        lines = []
        for i, (code, name, area, gpio) in enumerate((("potato", "خط 1 — بطاطا", 800, 26), ("tomato", "خط 2 — طماطم", 1200, 33)), start=1):
            crop = (await db.execute(select(Crop).where(Crop.code == code))).scalar_one()
            z = IrrigationLine(farm_id=farm.id, name=name, crop_id=crop.id, area_m2=area, soil_type="medium", irrigation_method="drip",
                               efficiency=0.9, flow_rate_lpm=5.0)
            db.add(z)
            await db.flush()
            lines.append(z)
            db.add(Sensor(device_id=ctl.id, line_id=z.id, kind="soil_moisture", model="Capacitive Soil Moisture v1.2", unit="%", min_valid=0, max_valid=100,
                          calib_dry_raw=3200, calib_wet_raw=1400))
            db.add(Valve(farm_id=farm.id, line_id=z.id, device_id=ctl.id, relay_channel=i + 1, gpio_pin=gpio, active_low=True, normally_closed=True))
        # the DHT22 and the flow sensor are shared by both lines; they are attached to line 1 (sensors.line_id is mandatory)
        db.add_all([Sensor(device_id=ctl.id, line_id=lines[0].id, kind="air_temperature", model="DHT22", unit="°C", min_valid=-10, max_valid=60),
                    Sensor(device_id=ctl.id, line_id=lines[0].id, kind="air_humidity", model="DHT22", unit="%", min_valid=0, max_valid=100)])
        flow = Sensor(device_id=ctl.id, line_id=lines[0].id, kind="flow", model="YF-S201", unit="L/min", min_valid=0, max_valid=30, pulses_per_litre=450)
        db.add(flow)
        await db.flush()
        db.add(Pump(farm_id=farm.id, device_id=ctl.id, flow_sensor_id=flow.id, no_flow_timeout_s=10, flow_rate_lpm=10.0, max_runtime_min=60))
        db.add(Alert(farm_id=farm.id, kind="low_moisture", severity="info", message_ar="🌱 تنبيه تجريبي: خط الري \"خط 2 — طماطم\" يحتاج ري خلال 4 ساعات."))
        await db.commit()
    n = (await db.execute(select(Crop.id))).scalars().all()
    return {"crops": len(n), "users": len(users)}


POTATO_WINDOWS = (("spring", 1, 15, 2, 28, "FAO-24 Table 22 (late winter planting, arid/semi-arid); local practice", "العروة الربيعية"),
                  ("autumn", 8, 15, 9, 30, "Local practice (Libyan coast)", "العروة الخريفية"))
POTATO_SOILS = (("coarse", "suitable", "تربة خفيفة جيدة الصرف مناسبة للبطاطا، مع ري أكثر تكراراً (RAW = 15 مم/م)"),
                ("medium", "suitable", "تربة متوسطة مناسبة جداً للبطاطا (RAW = 30 مم/م)"),
                ("fine", "conditional", "تربة ثقيلة: مناسبة بشرط تحسين الصرف لتجنب تعفن الدرنات (RAW = 50 مم/م)"))


async def _potato_calendar(db: AsyncSession) -> None:
    """Case-study crop: planting windows on the Libyan coast, soil suitability and temperature ranges (same rows as the SQL file's seed section)."""
    potato = (await db.execute(select(Crop).where(Crop.code == "potato"))).scalar_one_or_none()
    if potato is None or (await db.execute(select(CropPlantingWindow.id).where(CropPlantingWindow.crop_id == potato.id).limit(1))).first():
        return
    potato.t_min_c, potato.t_opt_min_c, potato.t_opt_max_c, potato.t_max_c = 10, 18, 20, 30
    for season, sm, sd, em, ed, src, note in POTATO_WINDOWS:
        db.add(CropPlantingWindow(crop_id=potato.id, region="libya_coast", season=season, start_month=sm, start_day=sd, end_month=em, end_day=ed, source=src, notes=note))
    for soil, verdict, note in POTATO_SOILS:
        db.add(CropSoilSuitability(crop_id=potato.id, soil_type=soil, suitability=verdict, note_ar=note))
    await db.commit()


async def _main() -> None:
    s = get_settings()
    engine = make_engine(s.database_url)
    if "--create-tables" in sys.argv:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    async with make_session_factory(engine)() as db:
        print(await seed(db, s))
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(_main())
