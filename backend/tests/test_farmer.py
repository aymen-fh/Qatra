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
from app.models import (Crop, Farm, IrrigationCommand, IrrigationEvent, Notification, Prediction, Sensor, SensorReading, User, Zone)


@pytest.fixture
async def tokens(client, creds, helpers):
    return await helpers.login(client, creds.farmer)


@pytest.fixture
def h(tokens, helpers):
    return helpers.auth(tokens)


async def first_zone(app, name="طماطم 1"):
    async with app.state.session_factory() as db:
        return (await db.execute(select(Zone).where(Zone.name == name))).scalar_one()


async def add_reading(app, zone, kind, value, age_s=0, quality="ok"):
    async with app.state.session_factory() as db:
        s = (await db.execute(select(Sensor).where(Sensor.zone_id == zone.id, Sensor.kind == kind))).scalar_one()
        db.add(SensorReading(id=time.time_ns() % (2**62), recorded_at=utcnow() - timedelta(seconds=age_s), sensor_id=s.id, zone_id=zone.id, value=value, quality=quality))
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
    zones = (await client.get(f"/farms/{farms[0]['id']}/zones", headers=h)).json()
    assert len(zones) == 3 and zones[0]["crop"]["name_ar"] and "latest" in zones[0]


async def test_idor_every_object_route_returns_404_for_another_farmer(app, settings, client, h):
    other = await other_farmer(app, settings, client)
    z = await first_zone(app)
    farm_id = str(z.farm_id)
    gets = [f"/farms/{farm_id}", f"/farms/{farm_id}/zones", f"/farms/{farm_id}/alerts", f"/farms/{farm_id}/water-usage", f"/zones/{z.id}", f"/zones/{z.id}/latest",
            f"/zones/{z.id}/readings", f"/zones/{z.id}/predictions/latest", f"/zones/{z.id}/recommendation", f"/zones/{z.id}/irrigation-events"]
    for path in gets:
        assert (await client.get(path, headers=other)).status_code == 404, path
        assert (await client.get(path, headers=h)).status_code in (200, 404), path  # owner is never denied (404 only for "no prediction yet")
    for method, path, body in (("PATCH", f"/farms/{farm_id}", {"name": "x"}), ("DELETE", f"/farms/{farm_id}", None), ("PATCH", f"/zones/{z.id}", {"name": "x"}),
                               ("PATCH", f"/zones/{z.id}/mode", {"mode": "off"}), ("POST", f"/zones/{z.id}/irrigate", {"duration_min": 5, "confirm": True}), ("POST", f"/zones/{z.id}/stop", None)):
        r = await client.request(method, path, headers=other, json=body)
        assert r.status_code == 404, (method, path)
    assert (await client.get("/farms", headers=other)).json() == []


async def test_farm_and_zone_crud_validation(client, h):
    r = await client.post("/farms", headers=h, json={"name": "مزرعة جديدة", "lat": 32.5, "lng": 13.0, "area_m2": 1000, "default_soil_type": "coarse"})
    assert r.status_code == 201
    fid = r.json()["id"]
    assert (await client.post("/farms", headers=h, json={"name": "x", "default_soil_type": "nope"})).status_code == 422
    assert (await client.post("/farms", headers=h, json={"name": "x", "lat": 120})).status_code == 422
    crop = (await client.get("/crops", headers=h)).json()[0]
    body = {"name": "منطقة 1", "crop_id": crop["id"], "area_m2": 200, "soil_type": "fine", "emitters_count": 100, "emitter_lph": 2}
    z = await client.post(f"/farms/{fid}/zones", headers=h, json=body)
    assert z.status_code == 201 and z.json()["flow_rate_lpm"] == pytest.approx(3.333, abs=0.001) and z.json()["mode"] == "manual"
    assert (await client.post(f"/farms/{fid}/zones", headers=h, json={**body, "crop_id": str(uuid.uuid4())})).status_code == 422
    assert (await client.post(f"/farms/{fid}/zones", headers=h, json={**body, "soil_type": "rock"})).status_code == 422
    assert (await client.post(f"/farms/{fid}/zones", headers=h, json={**body, "area_m2": -1})).status_code == 422
    zid = z.json()["id"]
    assert (await client.patch(f"/zones/{zid}", headers=h, json={"emitters_count": 50})).json()["flow_rate_lpm"] == pytest.approx(1.667, abs=0.001)
    assert (await client.patch(f"/zones/{zid}/mode", headers=h, json={"mode": "auto"})).json()["mode"] == "auto"
    assert (await client.patch(f"/zones/{zid}/mode", headers=h, json={"mode": "hack"})).status_code == 422
    assert (await client.delete(f"/farms/{fid}", headers=h)).status_code == 204
    assert (await client.get(f"/farms/{fid}", headers=h)).status_code == 404 and (await client.get(f"/zones/{zid}", headers=h)).status_code == 404


async def test_latest_readings_and_history_aggregation(app, client, h):
    z = await first_zone(app)
    for i, v in enumerate((60, 62, 64)):
        await add_reading(app, z, "soil_moisture", v, age_s=(3 - i) * 60)
    await add_reading(app, z, "air_temperature", 27.5)
    await add_reading(app, z, "air_humidity", 48)
    latest = (await client.get(f"/zones/{z.id}/latest", headers=h)).json()
    assert latest["soil_moisture_pct"] == 64 and latest["air_temp_c"] == 27.5 and latest["air_humidity_pct"] == 48 and latest["updated_at"]
    raw = (await client.get(f"/zones/{z.id}/readings", headers=h, params={"interval": "raw"})).json()
    assert [p["v"] for p in raw["points"]] == [60, 62, 64]
    hourly = (await client.get(f"/zones/{z.id}/readings", headers=h, params={"interval": "1h"})).json()
    assert hourly["points"] and all(60 <= p["min"] <= p["v"] <= p["max"] <= 64 for p in hourly["points"])
    assert (await client.get(f"/zones/{z.id}/readings", headers=h, params={"interval": "weekly"})).status_code == 422
    assert (await client.get(f"/zones/{z.id}/readings", headers=h, params={"from": "2030-01-02T00:00:00Z", "to": "2030-01-01T00:00:00Z"})).status_code == 422
    # invalid-quality readings never reach the chart
    await add_reading(app, z, "soil_moisture", 999, quality="invalid")
    raw = (await client.get(f"/zones/{z.id}/readings", headers=h, params={"interval": "raw"})).json()
    assert 999 not in [p["v"] for p in raw["points"]]


async def test_recommendation_explains_the_decision(app, client, h):
    z = await first_zone(app)
    assert (await client.get(f"/zones/{z.id}/recommendation", headers=h)).status_code == 404
    async with app.state.session_factory() as db:
        db.add(Prediction(zone_id=z.id, decision="within_hours", theta_now=63, theta_6h=55, theta_crit=60, hours_to_threshold=3.2, recommended_volume_l=120, recommended_duration_min=24, confidence=0.82, used_fallback=False))
        await db.commit()
    r = (await client.get(f"/zones/{z.id}/recommendation", headers=h)).json()
    assert r["decision"] == "within_hours" and "3" in r["explanation_ar"] and r["source"] == "ai_model" and r["recommended_volume_l"] == 120
    summary = (await client.get(f"/zones/{z.id}", headers=h)).json()
    assert summary["decision"]["decision"] == "within_hours" and summary["theta_crit"] == 60


async def test_manual_irrigation_queue_start_stop_and_rules(app, client, h):
    z = await first_zone(app)
    p = f"/zones/{z.id}"
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 10})).status_code == 422          # confirmation required
    assert (await client.post(f"{p}/irrigate", headers=h, json={"confirm": True})).status_code == 422             # neither duration nor volume
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "volume_l": 20, "confirm": True})).status_code == 422
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 500, "confirm": True})).status_code == 422   # exceeds zone max_runtime (60)
    r = await client.post(f"{p}/irrigate", headers=h, json={"volume_l": 50, "confirm": True})
    assert r.status_code == 202 and r.json()["duration_min"] == pytest.approx(10.0)                                # 50 L / 5 L/min
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 429   # cooldown
    async with app.state.session_factory() as db:
        for c in (await db.execute(select(IrrigationCommand))).scalars():
            c.created_at = utcnow() - timedelta(minutes=2)
        await db.commit()
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 409   # already irrigating
    assert (await client.get(p, headers=h)).json()["irrigation"]["status"] == "queued"
    # stop before the edge ever received it: the start is cancelled in the cloud, no stop command needed
    assert (await client.post(f"{p}/stop", headers=h)).status_code == 202
    async with app.state.session_factory() as db:
        assert (await db.execute(select(IrrigationEvent.status))).scalar_one() == "aborted"
        assert {c.status for c in (await db.execute(select(IrrigationCommand))).scalars()} == {"expired"}
    assert (await client.post(f"{p}/stop", headers=h)).status_code == 409                                         # nothing running
    # mode off blocks manual irrigation
    await client.patch(f"{p}/mode", headers=h, json={"mode": "off"})
    assert (await client.post(f"{p}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})).status_code == 409


async def test_command_reaches_the_edge_once_and_closes_when_the_event_finishes(app, client, h, tmp_path):
    from tests.test_edge_sync import SECRET, gw as _gw, headers as gw_headers, make_agent  # noqa: F401
    app.state.settings.edge_proxy_secret = SECRET
    async with app.state.session_factory() as db:
        from app.models import EdgeGateway
        gateway = (await db.execute(select(EdgeGateway))).scalar_one()
    z = await first_zone(app)
    r = await client.post(f"/zones/{z.id}/irrigate", headers=h, json={"duration_min": 12, "confirm": True})
    ev_id = r.json()["event_id"]
    agent, db_edge, _ = make_agent(app, gateway, tmp_path)
    got = []
    agent.on_command = got.append
    await agent.pull_config()
    assert len(got) == 1 and got[0]["action"] == "start" and got[0]["event_id"] == ev_id and got[0]["duration_min"] == 12 and got[0]["zone_id"] == str(z.id)
    await agent.pull_config()
    assert len(got) == 1                                                                                           # handed out once
    db_edge.outbox("irrigation_events", ev_id, "upsert", {"zone_id": str(z.id), "trigger": "manual", "status": "completed", "started_at": time.time() - 700, "ended_at": time.time(), "duration_s": 700, "actual_volume_l": 58})
    await agent.push()
    async with app.state.session_factory() as db:
        assert (await db.execute(select(IrrigationCommand.status))).scalar_one() == "done"
        ev = (await db.execute(select(IrrigationEvent))).scalar_one()
        assert ev.status == "completed" and ev.triggered_by_user is not None and ev.actual_volume_l == 58           # same event row, farmer attribution kept
    usage = (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "week"})).json()
    assert usage["total_l"] == 58 and usage["events"] == 1 and len(usage["series"]) == 7 and usage["by_zone"][0]["name"] == "طماطم 1"
    assert (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "day"})).json()["series"].__len__() == 24
    assert (await client.get(f"/farms/{z.farm_id}/water-usage", headers=h, params={"period": "year"})).status_code == 422


async def test_expired_command_is_never_delivered(app, client, h, tmp_path):
    from tests.test_edge_sync import SECRET, make_agent
    app.state.settings.edge_proxy_secret = SECRET
    z = await first_zone(app)
    await client.post(f"/zones/{z.id}/irrigate", headers=h, json={"duration_min": 5, "confirm": True})
    async with app.state.session_factory() as db:
        from app.models import EdgeGateway
        gateway = (await db.execute(select(EdgeGateway))).scalar_one()
        (await db.execute(select(IrrigationCommand))).scalar_one().expires_at = utcnow() - timedelta(seconds=1)
        await db.commit()
    agent, _, _ = make_agent(app, gateway, tmp_path)
    got = []
    agent.on_command = got.append
    await agent.pull_config()
    assert got == []
    async with app.state.session_factory() as db:
        assert (await db.execute(select(IrrigationEvent))).scalar_one().status == "failed"
    assert (await client.get(f"/zones/{z.id}", headers=h)).json()["irrigation"] is None                           # farmer can irrigate again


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
        zones = tc.get("/api/v1/farms", headers={"Authorization": f"Bearer {farmer['access_token']}"}).json()
        farm_id = zones[0]["id"]
        zone_id = tc.get(f"/api/v1/farms/{farm_id}/zones", headers={"Authorization": f"Bearer {farmer['access_token']}"}).json()[0]["id"]
        from starlette.websockets import WebSocketDisconnect
        with pytest.raises(WebSocketDisconnect) as bad:  # accepted then closed with 4401, so browsers see the code and refresh their token
            with tc.websocket_connect("/ws?token=garbage") as ws:
                ws.receive_json()
        assert bad.value.code == 4401
        with tc.websocket_connect(f"/ws?token={farmer['access_token']}") as ws:
            ws.send_text(json.dumps({"subscribe": [f"zone:{zone_id}", f"farm:{uuid.uuid4()}", "security", "zone:not-a-uuid"]}))
            msgs = [ws.receive_json() for _ in range(4)]
            assert {m["channel"]: m["type"] for m in msgs} == {f"zone:{zone_id}": "subscribed", msgs[1]["channel"]: "denied", "security": "denied", "zone:not-a-uuid": "denied"}
            app.state.hub.publish(f"zone:{zone_id}", {"type": "reading", "kind": "soil_moisture", "value": 58.2})
            m = ws.receive_json()
            assert m == {"channel": f"zone:{zone_id}", "type": "reading", "kind": "soil_moisture", "value": 58.2}
            ws.send_text(json.dumps({"type": "ping"}))
            assert ws.receive_json() == {"type": "pong"}
        # the stream is gone after disconnect: publishing must not blow up or leak subscribers
        app.state.hub.publish(f"zone:{zone_id}", {"type": "reading"})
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


async def _notif(app, creds_email, kind="sensor_offline", zone=None, owner=None):
    async with app.state.session_factory() as db:
        uid = owner or (await db.execute(select(User.id).where(User.email == creds_email))).scalar_one()
        n = Notification(user_id=uid, title_ar="قطرة", body_ar="⚠️ حساس الرطوبة لا يرسل بيانات منذ 15 دقيقة.", sent_at=utcnow(), data={"kind": kind, "zone_id": str(zone.id) if zone else None})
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
    z = await first_zone(app)
    nid = await _notif(app, creds.farmer[0], zone=z)
    assert (await client.post(f"/notifications/{nid}/contact-admin", headers=h)).json() == {"sent": True}
    admin = helpers.auth(await helpers.login(client, creds.admin))
    alerts = (await client.get("/admin/alerts?open_only=true", headers=admin)).json()["items"]
    assert any(a["kind"] == "help_request" and str(z.id) == str(a["zone_id"]) for a in alerts)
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
async def test_tank_level_from_water_level_sensor(app, client, h, helpers, creds):
    farm = (await client.get("/farms", headers=h)).json()[0]
    assert (await client.get(f"/farms/{farm['id']}/tank", headers=h)).json()["status"] == "unknown"
    async with app.state.session_factory() as db:
        sensor = (await db.execute(select(Sensor).where(Sensor.kind == "water_level"))).scalar_one()  # seeded on the pump controller
        for i, (v, age) in enumerate(((80.0, 60), (18.0, 0))):
            db.add(SensorReading(id=time.time_ns() % (2**62) + i, recorded_at=utcnow() - timedelta(seconds=age), sensor_id=sensor.id, zone_id=None, value=v, raw_value=1234))
        await db.commit()
    r = (await client.get(f"/farms/{farm['id']}/tank", headers=h)).json()
    assert r["level_pct"] == 18.0 and r["status"] == "low" and r["raw"] == 1234
    other = await other_farmer(app, app.state.settings, client)
    assert (await client.get(f"/farms/{farm['id']}/tank", headers=other)).status_code == 404  # not the owner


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
    assert out["zones"] == 3 and out["readings"] > 3000 and out["unread"] == 7
    from tests.conftest import auth, login
    h = auth(await login(client, creds.farmer))
    farm = (await client.get("/farms", headers=h)).json()[0]
    zones = (await client.get(f"/farms/{farm['id']}/zones", headers=h)).json()
    assert sorted(z["decision"]["decision"] for z in zones) == ["immediate", "no_need", "within_hours"]
    assert (await client.get(f"/farms/{farm['id']}/tank", headers=h)).json()["status"] in ("ok", "low")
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
    assert o["devices_online"] == o["devices"] - 1 and o["devices_pending"] == 1 and o["water_today_l"] > 0 and o["tanks"][0]["status"] in ("ok", "low")
    async with app.state.session_factory() as db:
        from sqlalchemy import func, select
        from app.models import BlockedIP, IdsDetection, SecurityCase
        cases = (await db.execute(select(SecurityCase.status).where(SecurityCase.case_number.like("QTR-%-09%")))).scalars().all()
        assert sorted(cases) == ["closed", "contained", "investigating", "open"]
        assert (await db.execute(select(func.count()).select_from(BlockedIP))).scalar_one() == 3
        assert (await db.execute(select(func.count()).select_from(IdsDetection))).scalar_one() == 13
