"""DEMO DATA for presenting the app (NOT real measurements). Fills the demo farmer's first farm with:
  * 7 days of sensor readings every 30 min (soil moisture per zone with drying + irrigation, air temperature/humidity, tank level),
  * irrigation history (completed, one stopped by the farmer, one failed) + daily water usage,
  * the latest AI decision per zone (one "irrigate now", one "within hours", one "no need"),
  * alerts + notifications of every kind the farmer can receive (most unread), so the help flow (explain -> ask -> contact admin) can be shown,
  * for the two dashboards: devices approved and online (plus one new device waiting for security approval), an irrigation run today, and a day of
    security activity (login attempts, IDS detections, 4 cases at different stages, blocked IPs). Demo attackers use documentation-only IPs
    (RFC 5737), demo cases are numbered QTR-<year>-09xx; re-running replaces only those.

Usage (from backend/, with the same env as the API):
    .venv/bin/python -m app.demo_data --yes            # wipe this farm's readings/history/notifications, then fill demo data
    .venv/bin/python -m app.demo_data --yes --live     # same, then keep adding a fresh reading every 60 s (keeps "live" values fresh)
Run it right before the presentation: recommendations and "last reading" times are relative to now.
"""
import asyncio
import math
import random
import sys
import time
from datetime import datetime, timedelta

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.db.base import utcnow
from app.db.session import make_engine, make_session_factory
from app.models import (Alert, BlockedIP, CaseTimeline, DailyWaterUsage, Device, EdgeGateway, Farm, IdsDetection, IrrigationCommand, IrrigationEvent,
                        LoginAttempt, Notification, Prediction, ResponseAction, SecurityCase, SecurityEvent, Sensor, SensorReading, User, Zone)

DAYS, STEP_MIN = 7, 30
_seq = time.time_ns() // 1000


def _id() -> int:
    global _seq
    _seq += 1
    return _seq


def _temp(t: datetime) -> float:  # December, coastal Tripoli: ~13 °C at night, ~21 °C mid-afternoon
    h = (t.hour + 2 + t.minute / 60) % 24  # local time (UTC+2)
    return 17 + 4 * math.sin((h - 9) / 24 * 2 * math.pi) + random.uniform(-0.6, 0.6)


def _hum(temp: float) -> float:
    return max(40.0, min(88.0, 118 - 2.9 * temp + random.uniform(-3, 3)))


# per zone: (moisture now %, drying rate %/h by day, irrigation threshold %, target after irrigation %, final decision)
PROFILES = [
    dict(now=31.0, dry=0.55, low=30.0, high=52.0, decision="within_hours", hours=3.5),   # needs water soon
    dict(now=46.0, dry=0.40, low=28.0, high=50.0, decision="no_need", hours=None),       # fine
    dict(now=23.5, dry=0.60, low=26.0, high=50.0, decision="immediate", hours=0.0),      # dry now
]

NOTES = [  # (minutes ago, kind, zone index or None, title, body, read?, alert kind or None, severity)
    (6, "irrigation_soon", 0, "💧 {z} ستحتاج ري قريباً", "رطوبة التربة 31% وتنخفض. سيبدأ الري تلقائياً بعد حوالي 3 ساعات.", False, "low_moisture", "low"),
    (18, "low_moisture", 2, "⚠️ تربة {z} جافة", "رطوبة التربة 23% وهي أقل من الحد المناسب لهذا المحصول. يُنصح بالري الآن.", False, "low_moisture", "medium"),
    (45, "sensor_offline", 1, "📡 جهاز قياس {z} لا يرسل", "لم تصل قراءات من جهاز {z} منذ 40 دقيقة.", False, "sensor_offline", "medium"),
    (90, "irrigation_skipped_rain", 0, "🌧️ تأجيل الري بسبب المطر", "المطر متوقع خلال 6 ساعات (8 مم)، فأجّل النظام ري {z} لتوفير الماء.", False, None, "info"),
    (150, "abnormal_value", 2, "❗ قراءة غريبة في {z}", "وصلت قراءة رطوبة 99% فجأة. أوقف النظام الري التلقائي لهذه المنطقة احتياطياً.", False, "abnormal_value", "high"),
    (240, "pump_fault", None, "🛠️ المضخة لا تستجيب", "أرسل النظام أمر تشغيل للمضخة ولم يصل رد. تم إغلاق الصمامات للأمان.", False, "pump_fault", "high"),
    (60 * 7, "irrigation_failed", 1, "❌ لم يكتمل ري {z}", "بدأ الري ثم توقف بعد دقيقتين لأن الماء لم يصل بالكمية المتوقعة.", True, "irrigation_failed", "medium"),
    (60 * 10, "security", None, "🔒 محاولة دخول غريبة", "حاول شخص الدخول إلى حسابك بكلمة مرور خاطئة 5 مرات من جهاز غير معروف. تم حظره مؤقتاً.", False, "security", "high"),
    (60 * 20, "irrigation_started", 0, "🚿 بدأ ري {z}", "بدأ الري التلقائي: 12 دقيقة تقريباً (60 لتر).", True, None, "info"),
    (60 * 26, "valve_fault", 2, "🔧 صمام {z} لم يُغلق", "أرسل النظام أمر الإغلاق للصمام ولم يتأكد من إغلاقه. أُطفئت المضخة احتياطياً.", True, "valve_fault", "high"),
    (60 * 30, "broadcast", None, "📢 رسالة من الإدارة", "صيانة دورية لشبكة الري يوم الأحد القادم من 8 إلى 10 صباحاً.", True, None, "info"),
]


async def fill(db, *, live: bool = False) -> dict:
    farmer = (await db.execute(select(User).where(User.role == "farmer", User.deleted_at.is_(None)).order_by(User.created_at).limit(1))).scalar_one()
    farm = (await db.execute(select(Farm).where(Farm.owner_id == farmer.id, Farm.deleted_at.is_(None)).order_by(Farm.created_at).limit(1))).scalar_one()
    zones = (await db.execute(select(Zone).where(Zone.farm_id == farm.id, Zone.deleted_at.is_(None)).order_by(Zone.created_at))).scalars().all()
    devices = (await db.execute(select(Device.id).where(Device.farm_id == farm.id))).scalars().all()
    sensors = (await db.execute(select(Sensor).where(Sensor.device_id.in_(devices)))).scalars().all()
    zone_ids = [z.id for z in zones]

    # wipe this farm's measured/derived data (the farm, zones, devices stay)
    await db.execute(delete(SensorReading).where(SensorReading.sensor_id.in_([s.id for s in sensors])))
    await db.execute(delete(IrrigationCommand).where(IrrigationCommand.zone_id.in_(zone_ids)))
    await db.execute(delete(IrrigationEvent).where(IrrigationEvent.zone_id.in_(zone_ids)))
    await db.execute(delete(Prediction).where(Prediction.zone_id.in_(zone_ids)))
    await db.execute(delete(DailyWaterUsage).where(DailyWaterUsage.zone_id.in_(zone_ids)))
    await db.execute(delete(Notification).where(Notification.user_id == farmer.id))
    await db.execute(delete(Alert).where(Alert.farm_id == farm.id))
    await db.flush()

    now = utcnow().replace(second=0, microsecond=0)
    start = now - timedelta(days=DAYS)
    steps = DAYS * 24 * 60 // STEP_MIN
    by_zone = {zid: {s.kind: s for s in sensors if s.zone_id == zid} for zid in zone_ids}
    tank = next((s for s in sensors if s.kind == "water_level"), None)
    usage: dict[tuple, list] = {}
    rows: list[SensorReading] = []
    tank_level = 88.0
    failed_done = False

    for zi, z in enumerate(zones):
        prof = PROFILES[zi % len(PROFILES)]
        ss = by_zone.get(z.id, {})
        # walk backwards from "now" so the series ends exactly at the profile's current moisture
        m = prof["now"]
        series: list[tuple[datetime, float]] = []
        for k in range(steps + 1):
            t = now - timedelta(minutes=STEP_MIN * k)
            series.append((t, m))
            day_factor = 1.6 if 9 <= (t.hour + 2) % 24 <= 17 else 0.5
            m += prof["dry"] * day_factor * STEP_MIN / 60  # going back in time the soil was wetter
            if m > prof["high"] + random.uniform(-2, 2):  # ... until the previous irrigation, before which it was dry
                before = prof["low"] + random.uniform(-1.5, 1.0)
                after = m
                dur = int(random.uniform(9, 15) * 60)
                vol = round((z.flow_rate_lpm or 5.0) * dur / 60, 1)
                status, reason, trig = "completed", None, random.choice(["ai", "ai", "ai", "manual"])
                if zi == 1 and not failed_done and 6 <= (now - t).total_seconds() / 3600 <= 30:  # one failed run, matches the notification
                    status, reason, trig, vol, dur, after = "failed", "low_flow", "ai", 1.2, 140, before + 1
                    failed_done = True
                rows_ev = IrrigationEvent(zone_id=z.id, trigger=trig, triggered_by_user=farmer.id if trig == "manual" else None, planned_start=t,
                                          started_at=t, ended_at=t + timedelta(seconds=dur), planned_volume_l=vol if status == "completed" else 60.0,
                                          actual_volume_l=vol, duration_s=dur, moisture_before=round(before, 1), moisture_after=round(after, 1),
                                          status=status, abort_reason=reason)
                db.add(rows_ev)
                if status == "completed":
                    key = (z.id, (t + timedelta(hours=2)).date())
                    usage.setdefault(key, []).append(vol)
                m = before
        for t, v in reversed(series):
            if "soil_moisture" in ss:
                rows.append(SensorReading(id=_id(), recorded_at=t, sensor_id=ss["soil_moisture"].id, zone_id=z.id, value=round(v + random.uniform(-0.4, 0.4), 1),
                                          raw_value=round(3200 - v * 18), quality="ok", received_at=t))
            temp = _temp(t)
            if "air_temperature" in ss:
                rows.append(SensorReading(id=_id(), recorded_at=t, sensor_id=ss["air_temperature"].id, zone_id=z.id, value=round(temp, 1), quality="ok", received_at=t))
            if "air_humidity" in ss:
                rows.append(SensorReading(id=_id(), recorded_at=t, sensor_id=ss["air_humidity"].id, zone_id=z.id, value=round(_hum(temp)), quality="ok", received_at=t))
        # latest AI decision
        etc = round(random.uniform(1.6, 2.4), 2)
        hours = prof["hours"]
        drop = prof["dry"]
        db.add(Prediction(zone_id=z.id, created_at=now - timedelta(minutes=4), theta_now=prof["now"], theta_1h=round(prof["now"] - drop, 1),
                          theta_3h=round(prof["now"] - 3 * drop, 1), theta_6h=round(prof["now"] - 6 * drop * .8, 1), theta_12h=round(prof["now"] - 12 * drop * .6, 1),
                          theta_crit=prof["low"], hours_to_threshold=hours, decision=prof["decision"],
                          water_need_pct={"immediate": 100.0, "within_hours": 65.0, "no_need": 0.0}[prof["decision"]], et0_mm=round(etc / 1.05, 2), kc=1.05,
                          etc_mm=etc, recommended_start_at=None if hours is None else now + timedelta(hours=hours),
                          recommended_volume_l=None if hours is None else round(random.uniform(55, 70)),
                          recommended_duration_min=None if hours is None else round(random.uniform(11, 14)), confidence=round(random.uniform(.82, .93), 2),
                          used_fallback=False))

    # tank: refilled every morning (06:00 local), drains while zones irrigate
    if tank:
        for k in range(steps, -1, -1):
            t = now - timedelta(minutes=STEP_MIN * k)
            if (t.hour + 2) % 24 == 6 and t.minute < STEP_MIN:
                tank_level = random.uniform(90, 96)
            tank_level -= random.uniform(0.2, 0.9) if 7 <= (t.hour + 2) % 24 <= 19 else 0.05
            tank_level = max(18.0, tank_level)
            rows.append(SensorReading(id=_id(), recorded_at=t, sensor_id=tank.id, zone_id=None, value=round(tank_level, 1), raw_value=round(100 + tank_level * 16), quality="ok", received_at=t))
    db.add_all(rows)

    for mins, kind, zi, title, body, read, akind, sev in NOTES:
        z = zones[zi] if zi is not None and zi < len(zones) else None
        at = now - timedelta(minutes=mins)
        name = z.name if z else ""
        alert = None
        if akind:
            alert = Alert(farm_id=farm.id, zone_id=z.id if z else None, kind=akind, severity=sev, message_ar=body.format(z=name), data={"demo": True}, created_at=at)
            db.add(alert)
            await db.flush()
        db.add(Notification(user_id=farmer.id, alert_id=alert.id if alert else None, title_ar=title.format(z=name), body_ar=body.format(z=name),
                            data={"kind": kind, "zone_id": str(z.id) if z else None, "demo": True}, channel="in_app", sent_at=at, read_at=at + timedelta(minutes=30) if read else None))
    # an irrigation run this morning on the zone that needs nothing now (so "water today" on the admin overview is not empty)
    calm = next((z for zi, z in enumerate(zones) if PROFILES[zi % len(PROFILES)]["decision"] == "no_need"), None)
    if calm is not None:
        t = now - timedelta(hours=2, minutes=40)
        db.add(IrrigationEvent(zone_id=calm.id, trigger="ai", planned_start=t, started_at=t, ended_at=t + timedelta(minutes=11), planned_volume_l=56.0,
                               actual_volume_l=55.4, duration_s=660, moisture_before=29.2, moisture_after=49.0, status="completed"))
        key = (calm.id, (t + timedelta(hours=2)).date())
        usage.setdefault(key, []).append(55.4)

    for key, vols in usage.items():
        db.add(DailyWaterUsage(zone_id=key[0], date=key[1], volume_l=round(sum(vols), 1), events_count=len(vols)))

    await _devices_online(db, farm, now)
    cases = await _security(db, farmer, farm, now)
    await db.commit()
    return {"farm": farm.name, "zones": len(zones), "readings": len(rows), "notifications": len(NOTES), "unread": sum(1 for n in NOTES if not n[5]), "security_cases": cases}


async def _devices_online(db, farm: Farm, now: datetime) -> None:
    """The farm's gateway and devices look approved and connected; one new sensor node waits for the security officer's approval."""
    for i, gw in enumerate((await db.execute(select(EdgeGateway).where(EdgeGateway.farm_id == farm.id))).scalars()):
        gw.last_seen_at, gw.status, gw.agent_version, gw.os_version, gw.ip_local = now, "online", gw.agent_version or "qatra-edge 1.0.0", gw.os_version or "Armbian 24.5", gw.ip_local or f"192.168.10.{2 + i}"
    devs = (await db.execute(select(Device).where(Device.farm_id == farm.id).order_by(Device.mqtt_client_id))).scalars().all()
    for i, d in enumerate(devs):
        if d.mqtt_client_id == "qatra-sn-new":
            continue
        d.trust_status, d.approved_at = "approved", d.approved_at or now - timedelta(days=9)
        d.last_seen_at, d.firmware_version, d.rssi, d.last_ip = now - timedelta(seconds=20 + 7 * i), d.firmware_version or "1.2.0", -55 - 4 * i, d.last_ip or f"192.168.10.{10 + i}"
    if not any(d.mqtt_client_id == "qatra-sn-new" for d in devs) and devs:
        db.add(Device(farm_id=farm.id, gateway_id=devs[0].gateway_id, type="sensor_node", hardware_model="ESP32-WROOM-32", mac="AA:BB:CC:00:00:44",
                      mqtt_client_id="qatra-sn-new", firmware_version="1.2.0", trust_status="pending", last_ip="192.168.10.44"))
    await db.flush()


DEMO_IPS = {"brute": "203.0.113.45", "sqli": "198.51.100.23", "scan": "203.0.113.77", "api": "198.51.100.61", "farmer": "198.51.100.10", "admin": "198.51.100.11"}
CASE_NO = "QTR-{y}-09{n:02d}"


async def _security(db, farmer: User, farm: Farm, now: datetime) -> int:
    """A believable day for the security dashboard. Only demo rows are replaced (documentation IPs, case numbers 09xx)."""
    y = now.year
    ips = list(DEMO_IPS.values())
    old = (await db.execute(select(SecurityCase.id).where(SecurityCase.case_number.like(f"QTR-{y}-09%")))).scalars().all()
    await db.execute(delete(IdsDetection).where(IdsDetection.case_id.in_(old) | IdsDetection.src_ip.in_(ips)))
    for tbl in (CaseTimeline, ResponseAction):
        await db.execute(delete(tbl).where(tbl.case_id.in_(old)))
    await db.execute(delete(BlockedIP).where(BlockedIP.case_id.in_(old) | BlockedIP.ip.in_(ips)))
    await db.execute(delete(SecurityCase).where(SecurityCase.id.in_(old)))
    await db.execute(delete(SecurityEvent).where(SecurityEvent.src_ip.in_(ips)))
    await db.execute(delete(LoginAttempt).where(LoginAttempt.ip.in_(ips)))
    await db.flush()

    staff = {u.role: u for u in (await db.execute(select(User).where(User.role.in_(("admin", "super_admin"))).order_by(User.created_at))).scalars()}
    sec, adm = staff.get("super_admin"), staff.get("admin")
    sensor_dev = (await db.execute(select(Device).where(Device.farm_id == farm.id, Device.type == "sensor_node").order_by(Device.mqtt_client_id.desc()).limit(1))).scalar_one_or_none()
    phone = farmer.phone or farmer.email or "farmer"
    ago = lambda **kw: now - timedelta(**kw)  # noqa: E731

    # --- login attempts (normal day + a password-guessing burst against the farmer's phone)
    for h in (2, 9, 20, 31):
        db.add(LoginAttempt(email_tried=phone, user_id=farmer.id, ip=DEMO_IPS["farmer"], user_agent="Qatra app (iPhone)", success=True, created_at=ago(hours=h)))
    if adm:
        for h in (1, 26):
            db.add(LoginAttempt(email_tried=adm.email or "admin", user_id=adm.id, ip=DEMO_IPS["admin"], user_agent="Chrome / Windows", success=True, created_at=ago(hours=h)))
        db.add(LoginAttempt(email_tried=adm.email or "admin", user_id=adm.id, ip=DEMO_IPS["admin"], user_agent="Chrome / Windows", success=False, failure_reason="bad_password", created_at=ago(hours=1, minutes=2)))
    for k in range(7):
        db.add(LoginAttempt(email_tried=phone, user_id=farmer.id, ip=DEMO_IPS["brute"], user_agent="python-requests/2.31", success=False,
                            failure_reason="bad_password" if k < 6 else "locked", created_at=ago(minutes=10 * 60 + 9 - k)))
    for k, who in enumerate(("+218920000001", "+218930000002", "admin@qatra.ly")):
        db.add(LoginAttempt(email_tried=who, ip=DEMO_IPS["scan"], user_agent="curl/8.4", success=False, failure_reason="unknown_user", created_at=ago(hours=15, minutes=k)))

    # --- raw security events (what the detectors saw)
    ev = [("auth", "login_failed", "medium", "brute", "/api/v1/auth/login", "POST", 401, None, 10 * 60 + 5, 6),
          ("auth", "account_locked", "high", "brute", "/api/v1/auth/login", "POST", 423, None, 10 * 60 + 3, 1),
          ("api", "sql_injection_attempt", "high", "sqli", "/api/v1/admin/users", "GET", 400, "q=' OR 1=1 --", 3 * 60 + 10, 4),
          ("api", "rate_limited", "medium", "api", "/api/v1/farms", "GET", 429, None, 50, 5),
          ("network", "port_scan", "medium", "scan", None, None, None, "22,80,443,1883,8883,5432", 15 * 60, 3),
          ("mqtt", "mqtt_auth_failed", "medium", "scan", None, None, None, "client_id=esp32-unknown", 14 * 60 + 40, 2),
          ("api", "unauthorized", "low", "api", "/api/v1/security/overview", "GET", 403, None, 55, 2)]
    for src, typ, sev, who, ep, meth, code, payload, mins, n in ev:
        for k in range(n):
            db.add(SecurityEvent(source=src, event_type=typ, severity=sev, src_ip=DEMO_IPS[who], user_id=farmer.id if who == "brute" else None, endpoint=ep, http_method=meth,
                                 status_code=code, payload_excerpt=payload, raw={"demo": True}, created_at=ago(minutes=mins - k)))
    db.add(SecurityEvent(source="iot", event_type="abnormal_reading", severity="medium", device_id=sensor_dev.id if sensor_dev else None, raw={"demo": True, "value": 97.0, "expected": "20-55"},
                         payload_excerpt="soil_moisture=97% (jump from 41% in 30 s)", src_ip=None, created_at=ago(hours=2)))

    # --- cases with their detections, timeline, response actions
    def case(n, title, attack, sev, status, mins, src, target_kind, target_ref, conf, summary, closed=None, root=None, lessons=None):
        c = SecurityCase(case_number=CASE_NO.format(y=y, n=n), title=title, attack_type=attack, severity=sev, status=status, detected_at=ago(minutes=mins),
                         first_seen_at=ago(minutes=mins + 2), last_seen_at=ago(minutes=max(mins - 6, 1)), src_ips=[DEMO_IPS[src]] if src else None, target_kind=target_kind,
                         target_ref=target_ref, ai_confidence=conf, assigned_to=sec.id if sec and status != "open" else None, summary=summary, root_cause=root, lessons_learned=lessons,
                         created_at=ago(minutes=mins), closed_at=ago(minutes=closed) if closed is not None else None, closed_by=sec.id if sec and closed is not None else None)
        db.add(c)
        return c

    c1 = case(1, "تخمين كلمة مرور حساب مزارع", "brute_force", "high", "contained", 10 * 60, "brute", "account", phone, 0.97,
              "7 محاولات دخول فاشلة خلال دقيقتين على رقم المزارع من عنوان خارجي واحد. قُفل الحساب مؤقتاً وحُجب العنوان تلقائياً.")
    c2 = case(2, "محاولة حقن SQL في بحث المستخدمين", "sql_injection", "critical", "investigating", 3 * 60, "sqli", "endpoint", "GET /api/v1/admin/users", 0.94,
              "طلبات تحتوي على ' OR 1=1 في معامل البحث. رُفضت كلها (400) ولم يُقرأ أي بيان؛ التحقيق جارٍ في مصدرها.")
    c3 = case(3, "قراءة غير منطقية من حساس رطوبة", "sensor_tampering", "medium", "open", 2 * 60, None, "device", sensor_dev.mqtt_client_id if sensor_dev else "sensor", 0.71,
              "قفزت رطوبة التربة من 41% إلى 97% خلال 30 ثانية ثم عادت. قد يكون عبثاً بالحساس أو ماءً انسكب عليه؛ يحتاج فحصاً ميدانياً.")
    c4 = case(4, "مسح منافذ على بوابة المزرعة", "port_scan", "medium", "closed", 15 * 60, "scan", "service", "edge gateway", 0.89,
              "مسح للمنافذ 22 و1883 و8883 ثم محاولات MQTT بدون شهادة. رفضها الوسيط (TLS متبادل).", closed=13 * 60,
              root="خدمة SSH كانت مفتوحة على الشبكة الخارجية للبوابة.", lessons="أُغلق SSH من الخارج، والدخول الآن عبر VPN فقط.")
    await db.flush()

    for c, src, label, sev, conf, det, mins, n in ((c1, "brute", "brute_force", "high", 0.97, "rule", 10 * 60, 2), (c1, "brute", "brute_force", "high", 0.93, "http_model", 10 * 60 - 1, 1),
                                                   (c2, "sqli", "sql_injection", "critical", 0.94, "signature", 3 * 60, 3), (c2, "sqli", "sql_injection", "high", 0.88, "http_model", 3 * 60 - 2, 1),
                                                   (c3, None, "sensor_tampering", "medium", 0.71, "rule", 2 * 60, 1), (c4, "scan", "port_scan", "medium", 0.89, "flow_model", 15 * 60, 2),
                                                   (None, "api", "suspicious_api", "low", 0.62, "http_model", 50, 2), (None, "api", "dos", "medium", 0.58, "flow_model", 48, 1)):
        for k in range(n):
            db.add(IdsDetection(detector=det, label=label, confidence=conf, severity=sev, src_ip=DEMO_IPS[src] if src else None, case_id=c.id if c else None,
                                target_kind=c.target_kind if c else "endpoint", target_ref=c.target_ref if c else "/api/v1/farms", features={"demo": True}, created_at=ago(minutes=mins - k)))

    def tl(c, mins, kind, text):
        db.add(CaseTimeline(case_id=c.id, ts=ago(minutes=mins), kind=kind, description=text, actor_id=sec.id if sec and kind in ("note", "status_change") else None))

    tl(c1, 10 * 60, "detection", "كشف القاعدة: 6 محاولات فاشلة في دقيقتين على نفس الحساب.")
    tl(c1, 10 * 60 - 1, "action", "تلقائي: حجب العنوان 203.0.113.45 لمدة 24 ساعة وقفل الحساب 15 دقيقة.")
    tl(c1, 10 * 60 - 1, "action", "تلقائي: إشعار المزارع بمحاولة الدخول.")
    tl(c1, 9 * 60, "status_change", "مفتوحة ← تم الاحتواء. تواصلنا مع المزارع وأكد أنه لم يحاول الدخول.")
    tl(c2, 3 * 60, "detection", "توقيع SQLi + نموذج HTTP: 4 طلبات تحمل ' OR 1=1 --.")
    tl(c2, 3 * 60 - 5, "action", "تلقائي: حجب العنوان 198.51.100.23.")
    tl(c2, 2 * 60, "status_change", "مفتوحة ← قيد التحقيق.")
    tl(c2, 2 * 60 - 3, "note", "الطلبات رُفضت كلها بـ 400 (Pydantic + استعلامات مُعدّة). لا يوجد تسريب. نجمع الأدلة.")
    tl(c3, 2 * 60, "detection", "قاعدة القيم الشاذة: 97% بعد 41% خلال 30 ثانية.")
    tl(c4, 15 * 60, "detection", "نموذج الشبكة: مسح منافذ من عنوان خارجي.")
    tl(c4, 14 * 60, "action", "حجب العنوان على البوابة والسحابة.")
    tl(c4, 13 * 60, "status_change", "قيد التحقيق ← مغلقة. السبب: SSH مفتوح للخارج، وأُغلق.")
    for c, act, auto, params, mins in ((c1, "block_ip", True, {"ip": DEMO_IPS["brute"], "hours": 24}, 10 * 60 - 1), (c1, "lock_account", True, {"user": phone, "minutes": 15}, 10 * 60 - 1),
                                       (c1, "notify", True, {"to": "farmer"}, 10 * 60 - 1), (c2, "block_ip", True, {"ip": DEMO_IPS["sqli"], "hours": 24}, 3 * 60 - 5),
                                       (c4, "block_ip", False, {"ip": DEMO_IPS["scan"], "scope": "both"}, 14 * 60)):
        db.add(ResponseAction(case_id=c.id, action=act, automatic=auto, params=params, status="done", result="تم", executed_by=None if auto else (sec.id if sec else None), executed_at=ago(minutes=mins)))
    for c, who, hrs, scope in ((c1, "brute", 14, "cloud"), (c2, "sqli", 21, "cloud"), (c4, "scan", None, "both")):
        db.add(BlockedIP(ip=DEMO_IPS[who], reason=f"{c.case_number}: {c.title}", case_id=c.id, blocked_by=None if c is not c4 else (sec.id if sec else None),
                         expires_at=now + timedelta(hours=hrs) if hrs else None, scope=scope, created_at=c.detected_at))
    return 4


async def follow(factory) -> None:
    """Keeps the newest values fresh: every 60 s, one new reading per sensor near the previous value (the tank keeps its 15-min 'fresh' window)."""
    while True:
        async with factory() as db:
            now = utcnow()
            sensors = (await db.execute(select(Sensor))).scalars().all()
            for s in sensors:
                last = (await db.execute(select(SensorReading).where(SensorReading.sensor_id == s.id).order_by(SensorReading.recorded_at.desc()).limit(1))).scalar_one_or_none()
                if last is None:
                    continue
                v = last.value + {"soil_moisture": random.uniform(-0.15, 0.05), "air_temperature": random.uniform(-0.2, 0.2),
                                  "air_humidity": random.uniform(-1, 1), "water_level": random.uniform(-0.25, 0.0)}.get(s.kind, 0)
                db.add(SensorReading(id=_id(), recorded_at=now, sensor_id=s.id, zone_id=last.zone_id, value=round(v, 1), raw_value=last.raw_value, quality="ok", received_at=now))
            for d in (await db.execute(select(Device).where(Device.trust_status == "approved", Device.id.in_(list({s.device_id for s in sensors}))))).scalars():
                d.last_seen_at = now - timedelta(seconds=random.randint(5, 40))
            for gw in (await db.execute(select(EdgeGateway).where(EdgeGateway.status == "online"))).scalars():
                gw.last_seen_at = now
            await db.commit()
        await asyncio.sleep(60)


async def _main() -> None:
    if "--yes" not in sys.argv:
        raise SystemExit("This REPLACES the demo farmer's readings, irrigation history and notifications with demo data. Re-run with --yes.")
    s = get_settings()
    engine = make_engine(s.database_url)
    factory = make_session_factory(engine)
    async with factory() as db:
        print(await fill(db))
    if "--live" in sys.argv:
        print("live mode: adding a fresh reading every 60 s (Ctrl+C to stop)")
        await follow(factory)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(_main())
