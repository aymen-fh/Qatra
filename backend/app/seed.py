"""Seed: soil types + FAO-24 crops (data/crops_seed.json), one user per role, a demo farm with 3 zones and demo devices.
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
from app.models import Alert, Base, Crop, Device, EdgeGateway, Farm, Pump, Sensor, SoilType, User, Valve, Zone

# Only these crops have real devices/zones right now (owner decision, docs/ASSUMPTIONS.md #38). The other FAO-24 rows stay in the
# catalogue as reference data but are inactive: hidden from /crops, rejected for zones, not sent to the edge. An admin can enable more.
ENABLED_CROPS = ("tomato", "potato")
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
        raw = c["raw_mm_per_m"]
        db.add(Crop(code=c["code"], name_ar=c["name_ar"], name_en=c["name_en"], category=c.get("category"),
                    is_perennial=c["is_perennial"], stage_ini_days=sd.get("initial"), stage_dev_days=sd.get("development"),
                    stage_mid_days=sd.get("mid_season"), stage_late_days=sd.get("late_season"), kc_ini=c.get("kc_initial_default"),
                    kc_mid_humid=c.get("kc_mid_humid"), kc_mid_arid=c.get("kc_mid_arid"), kc_end_humid=c.get("kc_end_humid"),
                    kc_end_arid=c.get("kc_end_arid"), root_depth_min_m=c["root_depth_min_m"], root_depth_max_m=c["root_depth_max_m"],
                    p_fraction=c["p_fraction"], raw_fine=raw["fine"], raw_medium=raw["medium"], raw_coarse=raw["coarse"],
                    notes=c.get("notes"), source=c.get("source"), is_active=c["code"] in ENABLED_CROPS))
    await db.commit()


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
        gw = EdgeGateway(farm_id=farm.id, name="Gateway 1", hardware_model="Banana Pi BPI-M5", status="offline")
        db.add(gw)
        await db.flush()
        pump_dev = Device(farm_id=farm.id, gateway_id=gw.id, type="pump_controller", hardware_model="ESP32 DevKitC 32D", mac="AA:BB:CC:00:00:00",
                          mqtt_client_id="qatra-pump-1", trust_status="pending", registered_by=users["admin"].id)
        db.add(pump_dev)
        await db.flush()
        db.add(Pump(farm_id=farm.id, device_id=pump_dev.id))
        db.add(Sensor(device_id=pump_dev.id, kind="water_level", model="Water Level Sensor (analog)", unit="%", min_valid=0, max_valid=100))
        for i, (code, name, area) in enumerate((("tomato", "طماطم 1", 1200), ("potato", "بطاطا", 800), ("tomato", "طماطم 2", 600)), start=1):
            crop = (await db.execute(select(Crop).where(Crop.code == code))).scalar_one()
            z = Zone(farm_id=farm.id, name=name, crop_id=crop.id, area_m2=area, soil_type="medium", irrigation_method="drip",
                     efficiency=0.9, flow_rate_lpm=5.0)
            db.add(z)
            await db.flush()
            dev = Device(farm_id=farm.id, gateway_id=gw.id, zone_id=z.id, type="sensor_node", hardware_model="ESP32 DevKitC 32D",
                         mac=f"AA:BB:CC:00:00:{i:02d}", mqtt_client_id=f"qatra-sn-{i}", trust_status="pending", registered_by=users["admin"].id)
            db.add(dev)
            await db.flush()
            db.add_all([
                Sensor(device_id=dev.id, zone_id=z.id, kind="soil_moisture", model="Soil Humidity Sensor (resistive)", unit="%", min_valid=0, max_valid=100),
                Sensor(device_id=dev.id, zone_id=z.id, kind="air_temperature", model="DHT11", unit="°C", min_valid=0, max_valid=50),
                Sensor(device_id=dev.id, zone_id=z.id, kind="air_humidity", model="DHT11", unit="%", min_valid=20, max_valid=90),
            ])
            db.add(Valve(farm_id=farm.id, zone_id=z.id, driver="gateway_gpio", relay_channel=i, active_low=True, normally_closed=True))
        db.add(Alert(farm_id=farm.id, kind="low_moisture", severity="info", message_ar="🌱 تنبيه تجريبي: المنطقة \"طماطم 1\" تحتاج ري خلال 4 ساعات."))
        await db.commit()
    n = (await db.execute(select(Crop.id))).scalars().all()
    return {"crops": len(n), "users": len(users)}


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
