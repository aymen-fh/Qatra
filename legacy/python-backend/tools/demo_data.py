"""DEV ONLY: fills the seeded demo farm with 48 h of simulated readings, predictions, irrigation history and notifications so the apps have
something to show without hardware (`make demo-data`). Refuses to run when ENV=prod. Not part of the product: real data arrives from the gateway.
    DATABASE_URL=... python tools/demo_data.py
"""
import asyncio
import math
import random
import sys
import uuid
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import delete, select  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.db.base import utcnow  # noqa: E402
from app.db.session import make_engine, make_session_factory  # noqa: E402
from app.models import (Alert, Base, Farm, IrrigationEvent, Notification, Prediction, Sensor, SensorReading, User, Valve, IrrigationLine)  # noqa: E402

# (line name) -> (decision, moisture now, hours to threshold)
PLAN = {"طماطم 1": ("within_hours", 63.0, 3.5), "بطاطا": ("immediate", 51.0, 0.0), "بصل": ("no_need", 82.0, None)}


async def main() -> None:
    s = get_settings()
    if s.env == "prod":
        raise SystemExit("refusing to write demo data in prod")
    engine = make_engine(s.database_url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    rnd = random.Random(7)
    async with make_session_factory(engine)() as db:
        farm = (await db.execute(select(Farm))).scalars().first()
        user = (await db.execute(select(User).where(User.role == "farmer"))).scalars().first()
        if farm is None or user is None:
            raise SystemExit("run `make seed` first")
        lines = (await db.execute(select(IrrigationLine).where(IrrigationLine.farm_id == farm.id))).scalars().all()
        now = utcnow()
        await db.execute(delete(SensorReading))
        await db.execute(delete(Prediction))
        await db.execute(delete(IrrigationEvent))
        await db.execute(delete(Notification))
        rid = 1
        for z in lines:
            decision, theta_now, hours = PLAN.get(z.name, ("no_need", 75.0, None))
            sensors = {k.kind: k for k in (await db.execute(select(Sensor).where(Sensor.line_id == z.id))).scalars()}
            for i in range(48 * 12, -1, -1):  # every 5 minutes
                t = now - timedelta(minutes=5 * i)
                day = (t.hour + t.minute / 60) / 24
                temp = 24 + 7 * math.sin((day - 0.3) * 2 * math.pi) + rnd.uniform(-.3, .3)
                hum = 55 - 18 * math.sin((day - 0.3) * 2 * math.pi) + rnd.uniform(-1, 1)
                # moisture: slow drying with a refill step at an irrigation 20 h ago, ending at theta_now
                moist = theta_now + 0.35 * i / 12 * (1 if i < 20 * 12 else -3) * .1 + rnd.uniform(-.4, .4)
                for kind, v in (("soil_moisture", min(100, max(5, moist))), ("air_temperature", temp), ("air_humidity", hum)):
                    db.add(SensorReading(id=rid, recorded_at=t, sensor_id=sensors[kind].id, line_id=z.id, value=round(v, 2), quality="ok"))
                    rid += 1
            crit = 60.0
            db.add(Prediction(line_id=z.id, decision=decision, theta_now=theta_now, theta_1h=theta_now - 1.5, theta_3h=theta_now - 4.0, theta_6h=theta_now - 8.0, theta_12h=theta_now - 15.0,
                              theta_crit=crit, hours_to_threshold=hours, water_need_pct=max(0.0, (100 - theta_now) / 40 * 100), et0_mm=5.1, kc=1.05, etc_mm=5.4,
                              recommended_start_at=(now + timedelta(hours=hours or 0)) if decision != "no_need" else None,
                              recommended_volume_l=round(z.area_m2 * 0.1, 0) if decision != "no_need" else None, recommended_duration_min=24 if decision != "no_need" else None,
                              confidence=0.84, used_fallback=False))
            for d, vol in ((1, 120.0), (2, 110.0), (4, 130.0), (6, 95.0)):
                start = now - timedelta(days=d, hours=2)
                db.add(IrrigationEvent(line_id=z.id, trigger="ai" if d % 2 else "manual", started_at=start, ended_at=start + timedelta(minutes=22), duration_s=22 * 60, planned_volume_l=vol,
                                       actual_volume_l=vol - 4, moisture_before=52.0, moisture_after=88.0, status="completed", triggered_by_user=user.id if d % 2 == 0 else None))
        for title, body, kind, ago in (("🌱 تحتاج ري قريباً", "خط الري \"طماطم 1\" يحتاج ري خلال 4 ساعات — الكمية المقترحة 120 لتر.", "irrigation_soon", 20),
                                       ("💧 بدأ الري التلقائي", "بدأ الري التلقائي لخط الري \"بطاطا\" لمدة 18 دقيقة.", "irrigation_started", 180),
                                       ("🛡️ تنبيه أمني", "تم رصد محاولات دخول متكررة على حسابك، تم قفل الحساب مؤقتاً.", "security", 600)):
            db.add(Notification(user_id=user.id, title_ar=title, body_ar=body, title_en=None, data={"kind": kind}, channel="in_app", sent_at=now - timedelta(minutes=ago)))
        db.add(Alert(farm_id=farm.id, line_id=lines[2].id, kind="sensor_offline", severity="medium", message_ar="⚠️ حساس الرطوبة في خط الري \"بصل\" لا يرسل بيانات منذ 15 دقيقة.", message_en="Soil sensor in line onion has not reported for 15 minutes."))
        for v in (await db.execute(select(Valve))).scalars():
            v.state = "closed"
        await db.commit()
    await engine.dispose()
    print("demo data written")


if __name__ == "__main__":
    asyncio.run(main())
