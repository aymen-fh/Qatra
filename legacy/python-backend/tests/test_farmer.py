"""Farmer app API: ownership (IDOR), readings, manual irrigation command queue, notifications, push tokens, WebSocket."""
import json
import time
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select
from starlette.testclient import TestClient

from app.core.security import hash_password
from app.db.base import utcnow
from app.models import (Crop, Device, Farm, IrrigationEvent, Notification, Prediction, Sensor, SensorReading, User, IrrigationLine)


@pytest.fixture
async def tokens(client, creds, helpers):
    return await helpers.login(client, creds.farmer)


@pytest.fixture
def h(tokens, helpers):
    return helpers.auth(tokens)


async def first_line(app, name="خط 2 — طماطم"):
    async with app.state.session_factory() as db:
        return (await db.execute(select(IrrigationLine).where(IrrigationLine.name == name))).scalar_one()


async def add_reading(app, line, kind, value, age_s=0, quality="ok"):
    async with app.state.session_factory() as db:
        q = select(Sensor).where(Sensor.kind == kind)
        s = (await db.execute(q.where(Sensor.line_id == line.id) if kind == "soil_moisture" else q.join(Device, Device.id == Sensor.device_id).where(Device.farm_id == line.farm_id))).scalar_one()
        db.add(SensorReading(id=time.time_ns() % (2**62), recorded_at=utcnow() - timedelta(seconds=age_s), sensor_id=s.id, line_id=line.id, value=value, quality=quality))
        await db.commit()


async def other_farmer(app, settings, client):
    async with app.state.session_factory() as db:
        db.add(User(full_name="Other", email="other@example.com", role="farmer", password_hash=hash_password(settings.seed_farmer_password)))
        await db.commit()
    r = await client.post("/auth/login", json={"email": "other@example.com", "password": settings.seed_farmer_password})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def test_farmer_only_and_listing(client, h, helpers, creds):
    assert (await client.get("/farms")).status_code == 401
    adm = helpers.auth(await helpers.login(client, creds.admin))
    assert (await client.get("/farms", headers=adm)).status_code == 403
    farms = (await client.get("/farms", headers=h)).json()
    assert len(farms) == 1
    lines = (await client.get(f"/farms/{farms[0]['id']}/lines", headers=h)).json()
    assert len(lines) == 2 and lines[0]["crop"]["name_ar"] and "latest" in lines[0]


async def test_idor_every_object_route_returns_404_for_another_farmer(app, settings, client, h):
    other = await other_farmer(app, settings, client)
    z = await first_line(app)
    farm_id = str(z.farm_id)
    gets = [f"/farms/{farm_id}", f"/farms/{farm_id}/lines", f"/farms/{farm_id}/alerts", f"/farms/{farm_id}/water-usage", f"/lines/{z.id}", f"/lines/{z.id}/latest",
            f"/lines/{z.id}/readings", f"/lines/{z.id}/predictions/latest", f"/lines/{z.id}/recommendation", f"/lines/{z.id}/irrigation-events"]
    for path in gets:
        assert (await client.get(path, headers=other)).status_code == 404, path
        assert (await client.get(path, headers=h)).status_code in (200, 404), path  # owner is never denied (404 only for "no prediction yet")
    for method, path, body in (("PATCH", f"/farms/{farm_id}", {"name": "x"}), ("DELETE", f"/farms/{farm_id}", None), ("PATCH", f"/lines/{z.id}", {"name": "x"}),
                               ("PATCH", f"/lines/{z.id}/mode", {"mode": "off"}), ("POST", f"/lines/{z.id}/irrigate", {"duration_min": 5, "confirm": True}), ("POST", f"/lines/{z.id}/stop", None)):
        r = await client.request(method, path, headers=other, json=body)
        assert r.status_code == 404, (method, path)
    assert (await client.get("/farms", headers=other)).json() == []


async def test_farm_and_line_crud_validation(client, h):
    r = await client.post("/farms", headers=h, json={"name": "مزرعة جديدة", "lat": 32.5, "lng": 13.0, "area_m2": 1000, "default_soil_type": "coarse"})
    assert r.status_code == 201
    fid = r.json()["id"]
    assert (await client.post("/farms", headers=h, json={"name": "x", "default_soil_type": "nope"})).status_code == 422
    assert (await client.post("/farms", headers=h, json={"name": "x", "lat": 120})).status_code == 422
    crop = (await client.get("/crops", headers=h)).json()[0]
    body = {"name": "خط ري 1", "crop_id": crop["id"], "area_m2": 200, "soil_type": "fine", "emitters_count": 100, "emitter_lph": 2}
    z = await client.post(f"/farms/{fid}/lines", headers=h, json=body)
    assert z.status_code == 201 and z.json()["flow_rate_lpm"] == pytest.approx(3.333, abs=0.001) and z.json()["mode"] == "manual"
    assert (await client.post(f"/farms/{fid}/lines", headers=h, json={**body, "crop_id": str(uuid.uuid4())})).status_code == 422
    assert (await client.post(f"/farms/{fid}/lines", headers=h, json={**body, "soil_type": "rock"})).status_code == 422
    assert (await client.post(f"/farms/{fid}/lines", headers=h, json={**body, "area_m2": -1})).status_code == 422
    zid = z.json()["id"]
    assert (await client.patch(f"/lines/{zid}", headers=h, json={"emitters_count": 50})).json()["flow_rate_lpm"] == pytest.approx(1.667, abs=0.001)
    assert (await client.patch(f"/lines/{zid}/mode", headers=h, json={"mode": "auto"})).json()["mode"] == "auto"
    assert (await client.patch(f"/lines/{zid}/mode", headers=h, json={"mode": "hack"})).status_code == 422
    assert (await client.delete(f"/farms/{fid}", headers=h)).status_code == 204
    assert (await client.get(f"/farms/{fid}", headers=h)).status_code == 404 and (await client.get(f"/lines/{zid}", headers=h)).status_code == 404


async def test_latest_readings_and_history_aggregation(app, client, h):
    z = await first_line(app)
    for i, v in enumerate((60, 62, 64)):
        await add_reading(app, z, "soil_moisture", v, age_s=(3 - i) * 60)
    await add_reading(app, z, "air_temperature", 27.5)
    await add_reading(app, z, "air_humidity", 48)
    latest = (await client.get(f"/lines/{z.id}/latest", headers=h)).json()
    assert latest["soil_moisture_pct"] == 64 and latest["air_temp_c"] == 27.5 and latest["air_humidity_pct"] == 48 and latest["updated_at"]
    raw = (await client.get(f"/lines/{z.id}/readings", headers=h, params={"interval": "raw"})).json()
    assert [p["v"] for p in raw["points"]] == [60, 62, 64]
    hourly = (await client.get(f"/lines/{z.id}/readings", headers=h, params={"interval": "1h"})).json()
    assert hourly["points"] and all(60 <= p["min"] <= p["v"] <= p["max"] <= 64 for p in hourly["points"])
    assert (await client.get(f"/lines/{z.id}/readings", headers=h, params={"interval": "weekly"})).status_code == 422
    assert (await client.get(f"/lines/{z.id}/readings", headers=h, params={"from": "2030-01-02T00:00:00Z", "to": "2030-01-01T00:00:00Z"})).status_code == 422
    # invalid-quality readings never reach the chart
    await add_reading(app, z, "soil_moisture", 999, quality="invalid")
    raw = (await client.get(f"/lines/{z.id}/readings", headers=h, params={"interval": "raw"})).json()
    assert 999 not in [p["v"] for p in raw["points"]]


async def test_recommendation_explains_the_decision(app, client, h):
    z = await first_line(app)
    assert (await client.get(f"/lines/{z.id}/recommendation", headers=h)).status_code == 404
    async with app.state.session_factory() as db:
        db.add(Prediction(line_id=z.id, decision="within_hours", theta_now=63, theta_6h=55, theta_crit=60, hours_to_threshold=3.2, recommended_volume_l=120, recommended_duration_min=24, confidence=0.82, used_fallback=False))
        await db.commit()
    r = (await client.get(f"/lines/{z.id}/recommendation", headers=h)).json()
    assert r["decision"] == "within_hours" and "3" in r["explanation_ar"] and r["source"] == "ai_model" and r["recommended_volume_l"] == 120
    summary = (await client.get(f"/lines/{z.id}", headers=h)).json()
    assert summary["decision"]["decision"] == "within_hours" and summary["theta_crit"] == 60


async def test_manual_irrigation_queue_start_stop_and_rules(app, client, h):
    z = await first_line(app)
    p = f"/lines/{z.id}"
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 10})).status_code == 422          # confirmation required
    assert (await client.post(f"{p}/irrigate", headers=h, json={"confirm": True})).status_code == 422             # neither duration nor volume
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "volume_l": 20, "confirm": True})).status_code == 422
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 500, "confirm": True})).status_code == 422   # exceeds line max_runtime (60)
    r = await client.post(f"{p}/irrigate", headers=h, json={"volume_l": 50, "confirm": True})
    assert r.status_code == 202 and r.json()["duration_min"] == pytest.approx(10.0)                                # 50 L / 5 L/min
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 429   # cooldown
    async with app.state.session_factory() as db:
        for e in (await db.execute(select(IrrigationEvent))).scalars():
            e.created_at = utcnow() - timedelta(minutes=2)
        await db.commit()
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 409   # already irrigating
    assert (await client.get(p, headers=h)).json()["irrigation"]["status"] == "queued"
    # stop before the field controller received it: the queued event is simply cancelled
    assert (await client.post(f"{p}/stop", headers=h)).status_code == 202
    async with app.state.session_factory() as db:
        assert (await db.execute(select(IrrigationEvent.status))).scalar_one() == "aborted"
    assert (await client.post(f"{p}/stop", headers=h)).status_code == 409                                         # nothing running
    # mode off blocks manual irrigation
    await client.patch(f"{p}/mode", headers=h, json={"mode": "off"})
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 409


async def test_running_event_stop_is_requested_and_usage_report_counts_finished_runs(app, client, h):
    z = await first_line(app)
    r = await client.post(f"/lines/{z.id}/irrigate", headers=h, json={"duration_min": 12, "confirm": True})
    assert r.status_code == 202
    ev_id = r.json()["event_id"]
    async with app.state.session_factory() as db:                       # the executor started it
        ev = (await db.execute(select(IrrigationEvent))).scalar_one()
        ev.status, ev.started_at = "running", utcnow() - timedelta(minutes=3)
        await db.commit()
    assert (await client.post(f"/lines/{z.id}/stop", headers=h)).status_code == 202
    async with app.state.session_factory() as db:                       # the executor sees `stop_requested`, sends `stop`, closes the event
        ev = (await db.execute(select(IrrigationEvent))).scalar_one()
        assert ev.status == "running" and ev.abort_reason == "stop_requested"
        ev.status, ev.abort_reason, ev.ended_at, ev.duration_s, ev.actual_volume_l = "completed", None, utcnow(), 700, 58
        await db.commit()
    assert str(ev.id) == ev_id and ev.triggered_by_user is not None
    usage = (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "week"})).json()
    assert usage["total_l"] == 58 and usage["events"] == 1 and len(usage["series"]) == 7 and usage["by_line"][0]["name"] == "خط 2 — طماطم"
    assert (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "day"})).json()["series"].__len__() == 24
    assert (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "year"})).status_code == 422


async def test_notifications_and_push_tokens(app, client, h, tokens):
    async with app.state.session_factory() as db:
        uid = (await db.execute(select(User.id).where(User.email == "farmer@example.com"))).scalar_one()
        for i in range(3):
            db.add(Notification(user_id=uid, title_ar=f"عنوان {i}", body_ar="نص", sent_at=utcnow() + timedelta(seconds=i)))
        await db.commit()
    r = (await client.get("/notifications", headers=h)).json()
    assert r["unread"] == 3 and [n["title_ar"] for n in r["items"]][0] == "عنوان 2"
    nid = r["items"][0]["id"]
    assert (await client.patch(f"/notifications/{nid}", headers=h, json={"read": True})).json()["read_at"]
    assert (await client.get("/notifications", headers=h, params={"unread_only": True})).json()["unread"] == 2
    assert (await client.post("/notifications/read-all", headers=h)).status_code == 204
    assert (await client.get("/notifications", headers=h)).json()["unread"] == 0
    assert (await client.patch(f"/notifications/{uuid.uuid4()}", headers=h, json={"read": True})).status_code == 404
    tok = "f" * 40
    assert (await client.post("/push-tokens", headers=h, json={"fcm_token": tok, "platform": "android"})).status_code == 204
    assert (await client.post("/push-tokens", headers=h, json={"fcm_token": tok, "platform": "android"})).status_code == 204  # idempotent
    assert (await client.post("/push-tokens", headers=h, json={"fcm_token": "short", "platform": "android"})).status_code == 422
    assert (await client.request("DELETE", "/push-tokens", headers=h, json={"fcm_token": tok, "platform": "android"})).status_code == 204


async def test_other_users_notification_is_not_readable(app, settings, client, h):
    other = await other_farmer(app, settings, client)
    async with app.state.session_factory() as db:
        uid = (await db.execute(select(User.id).where(User.email == "farmer@example.com"))).scalar_one()
        n = Notification(user_id=uid, title_ar="x", body_ar="y", sent_at=utcnow())
        db.add(n)
        await db.commit()
        nid = n.id
    assert (await client.patch(f"/notifications/{nid}", headers=other, json={"read": True})).status_code == 404
    assert (await client.get("/notifications", headers=other)).json() == {"items": [], "unread": 0}


# ---------------------------------------------------------------- WebSocket (sync TestClient: it owns the event loop)
def test_websocket_auth_channels_and_live_events(app, settings):
    with TestClient(app) as tc:
        farmer = tc.post("/api/v1/auth/login", json={"email": "farmer@example.com", "password": settings.seed_farmer_password}).json()
        lines = tc.get("/api/v1/farms", headers={"Authorization": f"Bearer {farmer['access_token']}"}).json()
        farm_id = lines[0]["id"]
        line_id = tc.get(f"/api/v1/farms/{farm_id}/lines", headers={"Authorization": f"Bearer {farmer['access_token']}"}).json()[0]["id"]
        from starlette.websockets import WebSocketDisconnect
        with pytest.raises(WebSocketDisconnect) as bad:  # accepted then closed with 4401, so browsers see the code and refresh their token
            with tc.websocket_connect("/ws?token=garbage") as ws:
                ws.receive_json()
        assert bad.value.code == 4401
        with tc.websocket_connect(f"/ws?token={farmer['access_token']}") as ws:
            ws.send_text(json.dumps({"subscribe": [f"line:{line_id}", f"farm:{uuid.uuid4()}", "security", "line:not-a-uuid"]}))
            msgs = [ws.receive_json() for _ in range(4)]
            assert {m["channel"]: m["type"] for m in msgs} == {f"line:{line_id}": "subscribed", msgs[1]["channel"]: "denied", "security": "denied", "line:not-a-uuid": "denied"}
            app.state.hub.publish(f"line:{line_id}", {"type": "reading", "kind": "soil_moisture", "value": 58.2})
            m = ws.receive_json()
            assert m == {"channel": f"line:{line_id}", "type": "reading", "kind": "soil_moisture", "value": 58.2}
            ws.send_text(json.dumps({"type": "ping"}))
            assert ws.receive_json() == {"type": "pong"}
        # the stream is gone after disconnect: publishing must not blow up or leak subscribers
        app.state.hub.publish(f"line:{line_id}", {"type": "reading"})
        assert not app.state.hub._subs


def test_websocket_cannot_subscribe_to_security_as_farmer_but_super_admin_can(app, settings):
    import pyotp
    with TestClient(app) as tc:
        first = tc.post("/api/v1/auth/login", json={"email": "security@example.com", "password": settings.seed_super_admin_password}).json()
        h = {"Authorization": f"Bearer {first['mfa_token']}"}
        secret = tc.post("/api/v1/auth/mfa/setup", headers=h).json()["secret"]
        tok = tc.post("/api/v1/auth/mfa/enable", headers=h, json={"code": pyotp.TOTP(secret).now()}).json()["access_token"]
        with tc.websocket_connect(f"/ws?token={tok}&channels=security") as ws:
            assert ws.receive_json() == {"type": "subscribed", "channel": "security"}


async def _notif(app, creds_email, kind="sensor_offline", line=None, owner=None):
    async with app.state.session_factory() as db:
        uid = owner or (await db.execute(select(User.id).where(User.email == creds_email))).scalar_one()
        n = Notification(user_id=uid, title_ar="قطرة", body_ar="⚠️ حساس الرطوبة لا يرسل بيانات منذ 15 دقيقة.", sent_at=utcnow(), data={"kind": kind, "line_id": str(line.id) if line else None})
        db.add(n)
        await db.commit()
        return n.id


async def test_explain_step_is_plain_arabic_from_the_guide(client, app, creds, h):
    nid = await _notif(app, creds.farmer[0])
    r = (await client.get(f"/notifications/{nid}/explain", headers=h)).json()
    assert "توقف عن إرسال" in r["what"] and r["do"] and r["kind"] == "sensor_offline"
    unknown = await _notif(app, creds.farmer[0], kind="something_new")
    assert (await client.get(f"/notifications/{unknown}/explain", headers=h)).json()["what"].startswith("هذا إشعار من النظام")


async def test_ask_answers_from_guide_without_ai_and_reports_unresolved_otherwise(client, app, creds, h):
    nid = await _notif(app, creds.farmer[0])
    a = (await client.post(f"/notifications/{nid}/ask", headers=h, json={"question": "هل في خطر؟"})).json()
    assert a["resolved"] is True and a["source"] == "guide"
    b = (await client.post(f"/notifications/{nid}/ask", headers=h, json={"question": "كم سعر الطماطم في السوق"})).json()
    assert b == {"answer": None, "source": None, "resolved": False}


async def test_ai_answer_is_used_when_configured_and_contact_admin_when_it_is_unsure(client, app, creds, h, monkeypatch):
    from app.services import explain as svc
    app.state.settings.ai_api_key = "test-key"
    seen = {}

    async def fake(key, model, title, body, question, client=None):
        seen.update(key=key, title=title, body=body, question=question)
        return None if "غريب" in question else "الجهاز متوقف، تأكد أنه مشغّل."
    monkeypatch.setattr(svc, "ask_ai", fake)
    nid = await _notif(app, creds.farmer[0])
    ok = (await client.post(f"/notifications/{nid}/ask", headers=h, json={"question": "شنو المشكلة"})).json()
    assert ok == {"answer": "الجهاز متوقف، تأكد أنه مشغّل.", "source": "ai", "resolved": True}
    assert "farmer@" not in json.dumps(seen, ensure_ascii=False)          # no account details are sent to the AI
    unsure = (await client.post(f"/notifications/{nid}/ask", headers=h, json={"question": "سؤال غريب"})).json()
    assert unsure["resolved"] is False


async def test_ai_client_parses_reply_and_treats_failures_and_contact_admin_as_unsure():
    import httpx
    from app.services.explain import ask_ai

    def mk(handler):
        return httpx.AsyncClient(transport=httpx.MockTransport(handler))
    ok = await ask_ai("k", "m", "t", "b", "q", mk(lambda r: httpx.Response(200, json={"content": [{"type": "text", "text": "تمام"}]})))
    assert ok == "تمام"
    assert await ask_ai("k", "m", "t", "b", "q", mk(lambda r: httpx.Response(200, json={"content": [{"type": "text", "text": "CONTACT_ADMIN"}]}))) is None
    assert await ask_ai("k", "m", "t", "b", "q", mk(lambda r: httpx.Response(500))) is None


async def test_contact_admin_creates_a_help_request_alert_and_notifications_are_private(client, app, creds, helpers, h):
    z = await first_line(app)
    nid = await _notif(app, creds.farmer[0], line=z)
    assert (await client.post(f"/notifications/{nid}/contact-admin", headers=h)).json() == {"sent": True}
    admin = helpers.auth(await helpers.login(client, creds.admin))
    alerts = (await client.get("/admin/alerts?open_only=true", headers=admin)).json()["items"]
    assert any(a["kind"] == "help_request" and str(z.id) == str(a["line_id"]) for a in alerts)
    farm_id = str(z.farm_id)
    assert not any(a["kind"] == "help_request" for a in (await client.get(f"/farms/{farm_id}/alerts", headers=h)).json())   # the farmer's own list never shows the admin's help queue
    other = helpers.auth(await helpers.login(client, creds.admin))
    for path in ("explain",):
        assert (await client.get(f"/notifications/{nid}/{path}", headers=other)).status_code in (403, 404)
    assert (await client.post(f"/notifications/{nid}/ask", headers=other, json={"question": "ماذا يعني"})).status_code in (403, 404)


@pytest.mark.asyncio
async def test_planting_check_good_and_bad_season(client, h):
    crop = next(c for c in (await client.get("/crops", headers=h)).json() if c["code"] == "tomato")
    good = (await client.get(f"/crops/{crop['id']}/planting-check", params={"on": "2026-03-10"}, headers=h)).json()
    assert good["status"] == "good" and good["suitable"] is True
    bad = (await client.get(f"/crops/{crop['id']}/planting-check", params={"on": "2026-12-12"}, headers=h)).json()
    assert bad["status"] == "bad" and bad["suitable"] is False and "فبراير" in bad["message_ar"]
    today = (await client.get(f"/crops/{crop['id']}/planting-check", headers=h)).json()
    assert today["status"] in {"good", "near", "bad"}
    assert (await client.get("/crops/00000000-0000-0000-0000-000000000000/planting-check", headers=h)).status_code == 404


@pytest.mark.asyncio
async def test_phone_signup_then_login_with_local_or_international_form(client):
    from app.core.phone import normalize_phone
    assert normalize_phone("091 234 5678") == normalize_phone("+218912345678") == normalize_phone("00218912345678") == "+218912345678"
    assert normalize_phone("٠٩١٢٣٤٥٦٧٨") == "+218912345678" and normalize_phone("abc") is None
    r = await client.post("/auth/register", json={"full_name": "مزارع جديد", "phone": "0912345678", "password": "Strong-Pass-123"})
    assert r.status_code == 201 and r.json()["access_token"]
    me = await client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["role"] == "farmer" and me.json()["phone"] == "+218912345678" and me.json()["email"] is None
    assert (await client.post("/auth/register", json={"full_name": "x y", "phone": "+218912345678", "password": "Strong-Pass-123"})).status_code == 409
    assert (await client.post("/auth/register", json={"full_name": "x y", "phone": "0919999999", "password": "weak"})).status_code == 422
    assert (await client.post("/auth/register", json={"full_name": "x y", "phone": "12", "password": "Strong-Pass-123"})).status_code == 422
    ok = await client.post("/auth/login", json={"phone": "218912345678", "password": "Strong-Pass-123"})
    assert ok.status_code == 200 and ok.json()["access_token"]
    assert (await client.post("/auth/login", json={"phone": "0912345678", "password": "Wrong-Pass-123"})).status_code == 401
    assert (await client.post("/auth/login", json={"password": "Strong-Pass-123"})).status_code == 422  # email or phone required


async def test_signup_cannot_choose_a_role(client):
    r = await client.post("/auth/register", json={"full_name": "مهاجم", "phone": "0923456789", "password": "Strong-Pass-123", "role": "super_admin"})
    assert r.status_code == 201
    me = await client.get("/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["role"] == "farmer"


async def test_demo_data_fills_every_screen_and_can_be_rerun(app, client, creds):
    from app.demo_data import fill
    for _ in range(2):  # re-running replaces, it does not duplicate
        async with app.state.session_factory() as db:
            out = await fill(db)
    assert out["lines"] == 2 and out["readings"] > 1000 and out["unread"] == 7
    from tests.conftest import auth, login
    h = auth(await login(client, creds.farmer))
    farm = (await client.get("/farms", headers=h)).json()[0]
    lines = (await client.get(f"/farms/{farm['id']}/lines", headers=h)).json()
    assert sorted(z["decision"]["decision"] for z in lines) == ["no_need", "within_hours"]
    n = (await client.get("/notifications", headers=h)).json()
    assert n["unread"] == 7 and len(n["items"]) == 11
    kinds = {i["data"]["kind"] for i in n["items"]}
    assert {"low_moisture", "sensor_offline", "pump_fault", "security", "irrigation_skipped_rain"} <= kinds
    for i in n["items"]:  # every demo notification has a plain-language explanation for the help sheet
        ex = (await client.get(f"/notifications/{i['id']}/explain", headers=h)).json()
        assert ex["what"] and ex["do"] and ex["what"] != "هذا إشعار من النظام عن مزرعتك."
    assert (await client.get(f"/farms/{farm['id']}/water-usage", headers=h, params={"period": "week"})).json()["total_l"] > 0
    # dashboards: devices online + one waiting for approval, water today, a day of security activity (re-run did not duplicate it)
    adm = auth(await login(client, creds.admin))
    o = (await client.get("/admin/stats/overview", headers=adm)).json()
    assert o["devices_online"] == o["devices"] - 1 and o["devices_pending"] == 1 and o["water_today_l"] > 0
    async with app.state.session_factory() as db:
        from sqlalchemy import func, select
        from app.models import BlockedIP, IdsDetection, SecurityCase
        cases = (await db.execute(select(SecurityCase.status).where(SecurityCase.case_number.like("QTR-%-09%")))).scalars().all()
        assert sorted(cases) == ["closed", "contained", "investigating", "open"]
        assert (await db.execute(select(func.count()).select_from(BlockedIP))).scalar_one() == 3
        assert (await db.execute(select(func.count()).select_from(IdsDetection))).scalar_one() == 13
