"""Decision engine (spec 4.5): every 5 minutes, per zone: classify no_need / within_hours / immediate, plan volume + duration,
schedule inside the cool part of the day, record the prediction, notify the farmer (Arabic) and start the irrigation."""
import asyncio
import json
import math
import time
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from qatra_edge import fao
from qatra_edge.config import EdgeConfig
from qatra_edge.db import EdgeDB
from qatra_edge.features import CLIMATE, FEATURES, FeatureInput, build_features
from qatra_edge.forecast import IrrigationModel, decide, hours_to_threshold, rule_forecast
from qatra_edge.irrigation import IrrigationController, IrrigationRefused
from qatra_edge.weather import WeatherService

WINDOWS = ((5, 8), (18, 21))      # preferred local hours: early morning and evening (less evaporation)
LEAD_H = 0.25                      # start at least 15 min before the predicted crossing
RENOTIFY_S = 6 * 3600
RAIN_OVERRIDE_PTS = 5.0            # moisture this many points under the critical level: water anyway, even if rain is forecast


def ar_hours(h: float) -> str:
    n = max(1, round(h))
    return "ساعة" if n == 1 else "ساعتين" if n == 2 else f"{n} ساعات" if n <= 10 else f"{n} ساعة"


def pick_start(now: datetime, cross: datetime) -> datetime:
    """Latest start inside a preferred window that is still before the crossing (minus a lead). If none fits, start now."""
    best = None
    for day in range(0, 3):
        base = (now + timedelta(days=day)).replace(hour=0, minute=0, second=0, microsecond=0)
        for ws_h, we_h in WINDOWS:
            ws, we = base + timedelta(hours=ws_h), base + timedelta(hours=we_h)
            lo, hi = max(ws, now), min(we, cross - timedelta(hours=LEAD_H))
            if lo <= hi and (best is None or hi > best):
                best = hi
    return best or now


class DecisionEngine:
    def __init__(self, cfg: EdgeConfig, db: EdgeDB, irrigation: IrrigationController, model: IrrigationModel | None = None, clock=time.time):
        self.cfg, self.db, self.irr, self.model, self.now = cfg, db, irrigation, model, clock
        self.weather: WeatherService | None = WeatherService(clock=clock) if cfg.weather_enabled else None
        self._notified: dict[tuple[str, str], float] = {}
        self._alerted: dict[tuple[str, str], float] = {}

    # ---------- data access ----------
    def _tz(self) -> ZoneInfo:
        try:
            return ZoneInfo(self.db.cfg("timezone", "Africa/Tripoli"))
        except Exception:  # noqa: BLE001 - tzdata missing: Libya has been UTC+2 without DST since 2013
            return ZoneInfo("UTC")

    def _crop(self, code: str | None) -> fao.Crop | None:
        r = self.db.one("SELECT data FROM crops WHERE code=?", (code,)) if code else None
        return fao.Crop.from_seed(json.loads(r["data"])) if r else None

    def _readings(self, zone_id: str, kind: str, since: float, quality: str = "ok") -> list:
        return self.db.q("SELECT value, recorded_at FROM sensor_readings WHERE zone_id=? AND kind=? AND quality=? AND recorded_at>=? ORDER BY recorded_at", (zone_id, kind, quality, since))

    def _nearest(self, zone_id: str, kind: str, target: float, tol: float = 1200) -> float | None:
        rows = self._readings(zone_id, kind, target - tol)
        rows = [r for r in rows if abs(r["recorded_at"] - target) <= tol]
        return min(rows, key=lambda r: abs(r["recorded_at"] - target))["value"] if rows else None

    def _once(self, store: dict, zone_id: str, kind: str) -> bool:
        k, t = (zone_id, kind), self.now()
        if t - store.get(k, 0) < RENOTIFY_S:
            return False
        store[k] = t
        return True

    def _notify(self, zone, kind: str, body_ar: str, body_en: str) -> None:
        self.db.outbox("notifications", uuid.uuid4().hex, "insert", {"zone_id": zone["id"], "zone_name": zone["name"], "kind": kind, "title_ar": "قطرة", "title_en": "Qatra",
                                                                     "body_ar": body_ar, "body_en": body_en, "created_at": self.now()})

    # ---------- evaluation (no side effects) ----------
    def evaluate(self, z) -> dict:
        zid, now = z["id"], self.now()
        out = {"zone_id": zid, "zone_name": z["name"], "ts": now}
        skip = lambda reason: {**out, "action": "skip", "reason": reason}
        if z["mode"] != "auto":
            return skip(f"mode_{z['mode']}")
        if self.irr.estopped:
            return skip("emergency_stop")
        if zid in self.irr.tasks:
            return skip("running")
        crop = self._crop(z["crop_code"])
        if crop is None:
            return skip("unknown_crop")
        last = self.db.one("SELECT * FROM sensor_readings WHERE zone_id=? AND kind='soil_moisture' AND quality!='invalid' ORDER BY recorded_at DESC LIMIT 1", (zid,))
        if last is None:
            return skip("no_data")
        age = now - last["recorded_at"]
        if age > self.cfg.timings.stale_sensor_s:
            if self._once(self._alerted, zid, "sensor_offline"):
                m = int(age // 60)
                self.db.alert("sensor_offline", "medium", f"⚠️ حساس الرطوبة في المنطقة \"{z['name']}\" لا يرسل بيانات منذ {m} دقيقة.", f"Soil sensor of zone \"{z['name']}\" silent for {m} min.", zid)
                self._notify(z, "sensor_offline", f"⚠️ حساس الرطوبة في المنطقة \"{z['name']}\" لا يرسل بيانات منذ {m} دقيقة.", f"Soil sensor of \"{z['name']}\" has been silent for {m} min.")
            return skip("sensor_offline")
        if last["quality"] != "ok":  # suspect readings never drive automatic irrigation (spec 11.1: safe mode on tampering)
            if self._once(self._alerted, zid, "untrusted"):
                self.db.alert("abnormal_value", "high", f"⚠️ قراءات حساس المنطقة \"{z['name']}\" غير موثوقة، تم إيقاف الري التلقائي لها.", "Untrusted sensor values: automatic irrigation paused.", zid)
            return skip("sensor_untrusted")
        tz = self._tz()
        local = datetime.fromtimestamp(now, tz)
        th = last["value"]
        th1, th3, th6 = (self._nearest(zid, "soil_moisture", now - h * 3600) for h in (1, 3, 6))
        air_t, air_h = self._readings(zid, "air_temperature", now - 86400), self._readings(zid, "air_humidity", now - 86400)
        weather_fallback = len(air_t) < 6 or len(air_h) < 6
        if weather_fallback:
            tx, tn, rhm = CLIMATE[local.month]
            temp_now, hum_now, t6, h6 = (tx + tn) / 2, 60.0, (tx + tn) / 2, 60.0
        else:
            tail = lambda rows, n: [r["value"] for r in rows if r["recorded_at"] >= now - 6 * 3600] or [rows[-1]["value"]]
            tx, tn, rhm = max(r["value"] for r in air_t), min(r["value"] for r in air_t), min(r["value"] for r in air_h)
            temp_now, hum_now = air_t[-1]["value"], air_h[-1]["value"]
            t6, h6 = sum(tail(air_t, 6)) / len(tail(air_t, 6)), sum(tail(air_h, 6)) / len(tail(air_h, 6))
        ev = self.db.one("SELECT ended_at, actual_volume_l FROM irrigation_events WHERE zone_id=? AND ended_at IS NOT NULL AND status IN ('completed','aborted') ORDER BY ended_at DESC LIMIT 1", (zid,))
        fi = FeatureInput(now_local=local.replace(tzinfo=None), lat=float(self.db.cfg("lat", "32.9")), soil_type=z["soil_type"], crop=crop,
                          planting=date.fromisoformat(z["planting_date"]) if z["planting_date"] else None, theta_now=th, theta_1h_ago=th1, theta_3h_ago=th3,
                          theta_6h_ago=th6, temp_now=temp_now, hum_now=hum_now, temp_mean_6h=t6, hum_mean_6h=h6, tmax_24h=tx, tmin_24h=tn, rh_min_24h=rhm,
                          hours_since_irrigation=(now - ev["ended_at"]) / 3600 if ev else None,
                          last_irrigation_l_m2=(ev["actual_volume_l"] or 0) / z["area_m2"] if ev and z["area_m2"] else 0.0, moisture_min_override=z["moisture_min_override"])
        vec, ctx = build_features(fi)
        crit = ctx["theta_crit"]
        forecast, decision, conf, fallback, why = None, None, None, True, "no_model"
        if self.model is not None and th1 is not None and th3 is not None:
            try:
                pred = self.model.predict(vec)
                forecast = pred["theta"]
                decision = decide(th, crit, forecast)            # FAO threshold rule applied to the model's forecast (hybrid)
                conf = pred["proba"].get(decision, 0.0)           # how much the classifier agrees with that decision
                fallback, why = conf < self.cfg.min_confidence, "low_confidence" if conf < self.cfg.min_confidence else None
            except Exception as e:  # noqa: BLE001 - a broken model must never stop irrigation decisions
                why = f"model_error: {e}"[:120]
        elif self.model is not None:
            why = "not_enough_history"
        if fallback:
            forecast, decision, conf = rule_forecast(th, ctx), None, None
            decision = decide(th, crit, forecast)
        hours = hours_to_threshold(th, crit, forecast)
        area, flow = z["area_m2"] or 0, z["flow_rate_lpm"]
        pump_cap = self.db.one("SELECT max_runtime_min FROM pumps LIMIT 1")["max_runtime_min"]
        plan = fao.irrigation_plan(th, z["moisture_target"], ctx["taw"], area, flow, z["irrigation_method"] or "drip", z["efficiency"], min(z["max_runtime_min"] or 10, pump_cap or 10))
        start = None
        if decision == "immediate":
            start = now
        elif decision == "within_hours":
            start = pick_start(local, local + timedelta(hours=hours)).timestamp()
        res = {**out, "decision": decision, "theta_now": th, "theta_1h": forecast[0], "theta_3h": forecast[1], "theta_6h": forecast[2], "theta_12h": forecast[3],
               "theta_crit": crit, "hours_to_threshold": hours, "water_need_pct": fao.water_need_pct(th, ctx["p"]), "et0_mm": ctx["et0"], "kc": ctx["kc"],
               "etc_mm": ctx["etc"], "taw_mm": ctx["taw"], "interval_days": fao.next_irrigation_days(ctx["raw_mm"], ctx["etc"]), "confidence": conf,
               "used_fallback": fallback, "fallback_reason": why, "weather_fallback": weather_fallback, "kc_assumed": ctx["kc_assumed"],
               "recommended_start_at": start, "recommended_volume_l": plan["volume_l"], "recommended_duration_min": plan["duration_min"], "capped": plan["capped"],
               "model_version": getattr(self.model, "version", None), "features": dict(zip(FEATURES, vec))}
        res["action"], res["reason"] = "none", None
        if decision in ("immediate", "within_hours") and start is not None and start <= now + 1:
            if not flow:
                res["reason"] = "no_flow_rate"
            elif not plan["duration_min"] or plan["duration_min"] <= 0:
                res["reason"] = "nothing_to_apply"
            elif ev and now - ev["ended_at"] < self.cfg.irrigation_cooldown_s:
                res["reason"] = "cooldown"
            else:
                res["action"] = "irrigate"
        rain = self.weather.rain_expected(self.cfg.rain_horizon_h, self.cfg.rain_min_mm) if self.weather else None
        res["rain_expected"] = rain
        if res["action"] == "irrigate" and rain and th >= crit - RAIN_OVERRIDE_PTS:   # a critically dry zone is still watered
            res["action"], res["reason"] = "none", "rain_expected"
            if self._once(self._notified, zid, "rain_hold"):
                self._notify(z, "irrigation_skipped_rain", f"🌧️ تم تأجيل ري المنطقة \"{z['name']}\": يُتوقع مطر (~{rain['mm']} ملم) خلال {ar_hours(max(rain['starts_in_h'], 0.5))}.",
                             f"Irrigation of \"{z['name']}\" postponed: ~{rain['mm']} mm of rain expected within {rain['starts_in_h']} h.")
        return res

    # ---------- one decision cycle ----------
    async def tick(self) -> list[dict]:
        results = []
        if self.weather:
            await self.weather.refresh(float(self.db.cfg("lat", "32.9")), float(self.db.cfg("lng", "13.2")))
        for z in self.db.q("SELECT * FROM zones"):
            r = self.evaluate(z)
            results.append(r)
            if r.get("decision") is None:
                continue
            pid = str(uuid.uuid4())
            data = {k: v for k, v in r.items() if k not in ("features",)}
            self.db.x("INSERT INTO predictions(id,zone_id,created_at,decision,data) VALUES(?,?,?,?,?)", (pid, z["id"], r["ts"], r["decision"], json.dumps({**data, "features": r["features"]}, default=str)))
            self.db.outbox("predictions", pid, "insert", {**data, "zone_id": z["id"], "features": r["features"]})
            if r["decision"] == "within_hours" and self._once(self._notified, z["id"], "soon"):
                self._notify(z, "irrigation_soon", f"🌱 المنطقة \"{z['name']}\" تحتاج ري خلال {ar_hours(r['hours_to_threshold'])} — الكمية المقترحة {round(r['recommended_volume_l'])} لتر.",
                             f"Zone \"{z['name']}\" needs irrigation in ~{round(r['hours_to_threshold'])} h, suggested {round(r['recommended_volume_l'])} L.")
            if r["action"] == "irrigate":
                try:
                    self.irr.start_irrigation(z["id"], r["recommended_duration_min"] * 60, "ai", "decision-engine")
                except IrrigationRefused as e:
                    r["action"], r["reason"] = "none", str(e)
                    continue
                mins = math.ceil(min(r["recommended_duration_min"], 1e6))
                self._notify(z, "irrigation_started", f"💧 بدأ الري التلقائي للمنطقة \"{z['name']}\" لمدة {mins} دقيقة.", f"Automatic irrigation started for \"{z['name']}\" for {mins} min.")
                self.db.x("UPDATE irrigation_events SET planned_volume_l=? WHERE zone_id=? AND status='queued'", (round(r["recommended_volume_l"], 1), z["id"]))
        return results

    async def run_forever(self) -> None:
        while True:
            await asyncio.sleep(self.cfg.decision_interval_s)
            try:
                await self.tick()
            except Exception as e:  # noqa: BLE001 - the loop must survive any single bad cycle
                self.db.security_event("engine_error", "medium", None, source="gateway", error=str(e)[:200])
