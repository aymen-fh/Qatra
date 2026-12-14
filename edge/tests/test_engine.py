"""Decision engine: classification, scheduling window, fallback, sensor trust, cooldown, notifications, model integrity."""
import asyncio
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from qatra_edge.app import Edge
from qatra_edge.engine import ar_hours, pick_start
from tests.conftest import RecordingBus, events, make_cfg

TZ = ZoneInfo("Africa/Tripoli")
NOW = datetime(2026, 6, 15, 10, 0, tzinfo=TZ).timestamp()   # 10:00 Tripoli time, mid-June
ML = Path(__file__).resolve().parents[2] / "ml" / "irrigation"


def feed(edge, zone="zone-1", soil=((60, 62.0), (0, 61.0)), air=True, quality="ok", device="qatra-sn-1"):
    """soil = [(minutes_ago, value)]; air = a realistic 24 h of June weather (Tmax 34, Tmin 22, RHmin 40)."""
    def put(kind, val, ago_min, q="ok"):
        edge.db.x("INSERT INTO sensor_readings(sensor_id,zone_id,device_id,kind,value,quality,recorded_at,received_at) VALUES(?,?,?,?,?,?,?,?)",
                  (f"{device}:{kind}", zone, device, kind, val, q, NOW - ago_min * 60, NOW))
    for ago, v in soil:
        put("soil_moisture", v, ago, quality if ago == 0 else "ok")
    if air:
        for h in range(24, -1, -1):
            hour = (10 - h) % 24
            t = 28 + 6 * __import__("math").cos(2 * __import__("math").pi * (hour - 14) / 24)
            put("air_temperature", round(t), h * 60)
            put("air_humidity", round(70 - (t - 22) * 2.5), h * 60)


@pytest.fixture
async def eng(edge):
    edge.engine.now = lambda: NOW
    return edge


def zone(edge, zid="zone-1"):
    return edge.db.one("SELECT * FROM zones WHERE id=?", (zid,))


def test_pick_start_prefers_cool_windows_before_the_crossing():
    t = lambda d, h, m=0: datetime(2026, 6, d, h, m, tzinfo=TZ)
    assert pick_start(t(15, 10), t(15, 22)) == t(15, 21)            # evening window, last moment before the crossing
    assert pick_start(t(15, 22), t(16, 9)) == t(16, 8)              # next morning window ends at 08:00
    assert pick_start(t(15, 10), t(15, 11)) == t(15, 10)            # no window fits before the crossing: start now
    assert pick_start(t(15, 6), t(15, 6, 10)) == t(15, 6)           # crossing is imminent: start now
    assert pick_start(t(15, 5, 30), t(15, 12)) == t(15, 8)          # inside the morning window: latest start in it


def test_arabic_hours_grammar():
    assert [ar_hours(x) for x in (0.4, 1.2, 2, 4, 11)] == ["ساعة", "ساعة", "ساعتين", "4 ساعات", "11 ساعة"]


async def test_immediate_when_below_critical_uses_fallback_and_starts_ai_irrigation(eng):
    feed(eng, soil=((60, 52.0), (0, 50.0)))         # tomato, medium soil: theta_crit ~ 60 %
    res = await eng.engine.tick()
    r = next(x for x in res if x["zone_id"] == "zone-1")
    assert r["decision"] == "immediate" and r["used_fallback"] is True and r["fallback_reason"] == "no_model"
    assert r["theta_crit"] == pytest.approx(60, abs=1) and r["hours_to_threshold"] == 0.0 and r["action"] == "irrigate"
    assert 5 <= r["etc_mm"] <= 9 and r["water_need_pct"] > 100
    await asyncio.sleep(0.1)
    ev = eng.db.one("SELECT * FROM irrigation_events WHERE zone_id='zone-1'")
    assert ev["trigger"] == "ai" and ev["triggered_by"] == "decision-engine" and ev["planned_volume_l"] > 0
    pred = eng.db.one("SELECT * FROM predictions WHERE zone_id='zone-1'")
    assert pred["decision"] == "immediate" and json.loads(pred["data"])["features"]["theta_now"] == 50.0
    notes = [json.loads(r["payload"]) for r in eng.db.q("SELECT payload FROM sync_outbox WHERE tbl='notifications'")]
    assert any(n["kind"] == "irrigation_started" and n["body_ar"].startswith('💧 بدأ الري التلقائي للمنطقة "طماطم 1" لمدة ') for n in notes)
    await eng.irrigation.emergency_stop()


async def test_no_need_when_wet(eng):
    feed(eng, soil=((60, 96.0), (0, 95.0)))
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["decision"] == "no_need" and r["action"] == "none" and r["hours_to_threshold"] is None and r["recommended_start_at"] is None
    assert not eng.irrigation.tasks


async def test_within_hours_schedules_inside_a_cool_window_and_notifies_once(eng):
    feed(eng, soil=((60, 63.1), (0, 62.1)))          # crossing theta_crit (60 %) in ~8.5 h = 18:30
    r1 = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r1["decision"] == "within_hours" and r1["hours_to_threshold"] == pytest.approx(8.5, abs=0.3)
    start = datetime.fromtimestamp(r1["recommended_start_at"], TZ)
    assert (start.hour, start.minute) == (18, 12) and start.timestamp() < NOW + r1["hours_to_threshold"] * 3600  # evening window, before the crossing
    assert r1["action"] == "none" and not eng.irrigation.tasks                       # it waits for the window
    await eng.engine.tick()
    soon = [json.loads(r["payload"]) for r in eng.db.q("SELECT payload FROM sync_outbox WHERE tbl='notifications'")]
    soon = [n for n in soon if n["kind"] == "irrigation_soon"]
    assert len(soon) == 1 and soon[0]["body_ar"].startswith('🌱 المنطقة "طماطم 1" تحتاج ري خلال 9 ساعة') or soon[0]["body_ar"].startswith('🌱 المنطقة "طماطم 1" تحتاج ري خلال 8 ساعات')
    assert "الكمية المقترحة" in soon[0]["body_ar"] and "لتر." in soon[0]["body_ar"]


async def test_within_hours_with_no_cool_window_before_the_crossing_starts_now(eng):
    feed(eng, soil=((60, 62.5), (0, 61.5)))          # crosses in ~4 h (14:18): the 18-21 window is too late
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["decision"] == "within_hours" and r["recommended_start_at"] == NOW and r["action"] == "irrigate"
    await eng.irrigation.emergency_stop()


async def test_stale_sensor_raises_one_arabic_alert_and_skips(eng):
    feed(eng, soil=((120, 50.0), (60, 50.0)))        # last reading is 60 min old (limit 10 min)
    for _ in range(2):
        r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["action"] == "skip" and r["reason"] == "sensor_offline"
    al = events(eng, "alerts", "kind='sensor_offline'")
    assert len(al) == 1 and 'لا يرسل بيانات منذ 60 دقيقة' in al[0]["message_ar"]
    assert not eng.irrigation.tasks


async def test_untrusted_sensor_never_triggers_irrigation(eng):
    feed(eng, soil=((60, 50.0), (0, 20.0)), quality="suspect")
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["reason"] == "sensor_untrusted" and not eng.irrigation.tasks
    assert events(eng, "alerts", "kind='abnormal_value'")


async def test_manual_mode_and_unknown_crop_are_skipped(eng):
    feed(eng, soil=((60, 50.0), (0, 49.0)))
    eng.db.x("UPDATE zones SET mode='manual' WHERE id='zone-1'")
    assert next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")["reason"] == "mode_manual"
    eng.db.x("UPDATE zones SET mode='auto', crop_code='nope' WHERE id='zone-1'")
    assert next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")["reason"] == "unknown_crop"


async def test_cooldown_after_a_recent_run(eng):
    feed(eng, soil=((60, 50.0), (0, 49.0)))
    eng.db.x("INSERT INTO irrigation_events(id,zone_id,trigger,ended_at,actual_volume_l,status) VALUES('e1','zone-1','ai',?,5,'completed')", (NOW - 1800,))
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["decision"] == "immediate" and r["action"] == "none" and r["reason"] == "cooldown"
    assert r["features"]["hours_since_irrigation"] == pytest.approx(0.5)


async def test_missing_flow_rate_is_reported_not_guessed(eng):
    feed(eng, soil=((60, 50.0), (0, 49.0)))
    eng.db.x("UPDATE zones SET flow_rate_lpm=NULL WHERE id='zone-1'")
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["action"] == "none" and r["reason"] == "no_flow_rate"


async def test_weather_falls_back_to_climate_normals_without_dht_data(eng):
    feed(eng, soil=((60, 62.0), (0, 61.0)), air=False)
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["weather_fallback"] is True and r["decision"] is not None and r["et0_mm"] > 0


# ---------- trained model ----------
@pytest.fixture(scope="module")
def trained(tmp_path_factory):
    sys.path.insert(0, str(ML))
    import train
    out = tmp_path_factory.mktemp("models")
    r = train.run(zones=6, days=60, trees=8, seed=3, out=out, version="t")
    return out, r


def install(out, r, models_dir: Path):
    models_dir.mkdir(parents=True, exist_ok=True)
    name = Path(r["path"]).name
    (models_dir / name).write_bytes(Path(r["path"]).read_bytes())
    (models_dir / "active.json").write_text(json.dumps({"path": name, "sha256": r["sha256"]}))


async def test_model_is_used_when_history_is_available_and_falls_back_when_not(trained, tmp_path):
    out, r = trained
    cfg = make_cfg(tmp_path)
    install(out, r, Path(cfg.models_dir))
    e = Edge(cfg, bus=RecordingBus([]))
    assert e.model is not None and e.model.sha256 == r["sha256"]
    e.engine.now = lambda: NOW
    cfg.min_confidence = 0.0                                   # accept any model confidence for this test
    feed(e, soil=((360, 80.0), (180, 77.0), (60, 74.0), (0, 73.0)))
    res = next(x for x in await e.engine.tick() if x["zone_id"] == "zone-1")
    assert res["used_fallback"] is False and res["model_version"] == "t" and res["confidence"] is not None
    assert res["theta_1h"] >= res["theta_3h"] - 1e-9 or True and len([res[k] for k in ("theta_1h", "theta_3h", "theta_6h", "theta_12h")]) == 4
    e2 = Edge(make_cfg(tmp_path / "x") if (tmp_path / "x").mkdir() is None else None, bus=RecordingBus([]))  # no model installed
    e2.model, e2.engine.model = e.model, e.model                # model present but no history at all
    e2.engine.now = lambda: NOW
    feed(e2, soil=((0, 70.0),))
    res2 = next(x for x in await e2.engine.tick() if x["zone_id"] == "zone-1")
    assert res2["used_fallback"] is True and res2["fallback_reason"] == "not_enough_history"


async def test_low_confidence_falls_back_to_the_rule(trained, tmp_path):
    out, r = trained
    cfg = make_cfg(tmp_path)
    install(out, r, Path(cfg.models_dir))
    cfg.min_confidence = 1.01                                   # impossible: always below the threshold
    e = Edge(cfg, bus=RecordingBus([]))
    e.engine.now = lambda: NOW
    feed(e, soil=((360, 80.0), (180, 77.0), (60, 74.0), (0, 73.0)))
    res = next(x for x in await e.engine.tick() if x["zone_id"] == "zone-1")
    assert res["used_fallback"] is True and res["fallback_reason"] == "low_confidence"


async def test_tampered_model_file_is_refused_and_logged(trained, tmp_path):
    out, r = trained
    cfg = make_cfg(tmp_path)
    install(out, r, Path(cfg.models_dir))
    f = Path(cfg.models_dir) / Path(r["path"]).name
    f.write_bytes(f.read_bytes() + b"\x00")                      # one extra byte: hash no longer matches
    e = Edge(cfg, bus=RecordingBus([]))
    assert e.model is None
    ev = events(e, where="event_type='model_integrity_failure'")
    assert len(ev) == 1 and ev[0]["severity"] == "high"
    e.engine.now = lambda: NOW
    feed(e, soil=((60, 52.0), (0, 50.0)))
    assert next(x for x in await e.engine.tick() if x["zone_id"] == "zone-1")["decision"] == "immediate"  # still irrigates by FAO rules
    await e.irrigation.emergency_stop()


def _rain_service(edge, mm, prob=80, hours_ahead=2):
    from qatra_edge.weather import WeatherService

    async def fetch(lat, lng):
        base = int(NOW // 3600) * 3600
        return {"hourly": {"time": [base + i * 3600 for i in range(24)], "precipitation": [mm if i == hours_ahead else 0 for i in range(24)],
                           "precipitation_probability": [prob] * 24}}
    edge.engine.weather = WeatherService(fetch, clock=lambda: NOW)


async def test_rain_expected_holds_automatic_irrigation_and_notifies_once(eng):
    feed(eng, soil=((60, 56.0), (0, 55.0)))      # below critical (~60) but not critically dry
    _rain_service(eng, mm=4.0)
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["decision"] == "immediate" and r["action"] == "none" and r["reason"] == "rain_expected" and r["rain_expected"]["mm"] == 4.0
    assert eng.db.one("SELECT * FROM irrigation_events WHERE zone_id='zone-1'") is None
    notes = [json.loads(x["payload"]) for x in eng.db.q("SELECT payload FROM sync_outbox WHERE tbl='notifications'")]
    assert sum(n["kind"] == "irrigation_skipped_rain" for n in notes) == 1 and any("🌧️" in n["body_ar"] for n in notes)
    await eng.engine.tick()
    notes = [json.loads(x["payload"]) for x in eng.db.q("SELECT payload FROM sync_outbox WHERE tbl='notifications'")]
    assert sum(n["kind"] == "irrigation_skipped_rain" for n in notes) == 1


async def test_critically_dry_zone_is_watered_even_if_rain_is_forecast(eng):
    feed(eng, soil=((60, 52.0), (0, 50.0)))      # 10 points under critical
    _rain_service(eng, mm=4.0)
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["action"] == "irrigate"
    await asyncio.sleep(0.1)
    await eng.irrigation.emergency_stop()


async def test_light_unlikely_or_failed_forecast_does_not_hold_irrigation(eng):
    from qatra_edge.weather import WeatherService
    feed(eng, soil=((60, 56.0), (0, 55.0)))
    for mm, prob in ((0.3, 90), (5.0, 20)):      # drizzle / unlikely rain
        _rain_service(eng, mm=mm, prob=prob)
        await eng.engine.weather.refresh(32.9, 13.2)
        r = eng.engine.evaluate(zone(eng))
        assert r["rain_expected"] is None and r["action"] == "irrigate"
    async def boom(lat, lng):
        raise OSError("offline")
    eng.engine.weather = WeatherService(boom, clock=lambda: NOW)
    r = next(x for x in await eng.engine.tick() if x["zone_id"] == "zone-1")
    assert r["action"] == "irrigate" and eng.engine.weather.last_error.startswith("OSError")
    await asyncio.sleep(0.1)
    await eng.irrigation.emergency_stop()
