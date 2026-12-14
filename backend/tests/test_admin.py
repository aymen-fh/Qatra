"""Admin API: role separation, crop catalogue (only 2 active crops), farms/zones across owners, devices (pending), schedules, irrigation, reports, broadcast."""
import pytest
from sqlalchemy import select

from app.models import Crop, Device, Farm, Notification, User, Zone


@pytest.fixture
async def adm(client, creds, helpers):
    return helpers.auth(await helpers.login(client, creds.admin))


async def zone_of(app, name="طماطم 1"):
    async with app.state.session_factory() as db:
        return (await db.execute(select(Zone).where(Zone.name == name))).scalar_one()


async def test_role_separation(client, creds, helpers, adm):
    farmer = helpers.auth(await helpers.login(client, creds.farmer))
    assert (await client.get("/admin/farms", headers=farmer)).status_code == 403
    assert (await client.get("/admin/farms")).status_code == 401
    for path in ("/security/overview", "/security/audit-logs", "/security/login-attempts"):
        assert (await client.get(path, headers=adm)).status_code == 403
    assert (await client.get("/admin/farms", headers=adm)).status_code == 200


async def test_only_two_crops_are_active_and_catalogue_is_editable(client, adm, app):
    items = (await client.get("/admin/crops", headers=adm)).json()["items"]
    assert len(items) == 28 and {c["code"] for c in items if c["is_active"]} == {"tomato", "potato"}
    tomato = next(c for c in items if c["code"] == "tomato")
    r = await client.patch(f"/admin/crops/{tomato['id']}", headers=adm, json={"kc_mid_arid": 1.2, "source": "FAO-24 Table 18"})
    assert r.status_code == 200 and r.json()["kc_mid_arid"] == 1.2
    assert (await client.patch(f"/admin/crops/{tomato['id']}", headers=adm, json={"p_fraction": 1.5})).status_code == 422
    assert (await client.patch(f"/admin/crops/{tomato['id']}", headers=adm, json={"root_depth_min_m": 5, "root_depth_max_m": 1})).status_code == 422
    assert (await client.patch(f"/admin/crops/{tomato['id']}", headers=adm, json={"is_active": False})).json() == {"detail": "crop_in_use"}
    onion = next(c for c in items if c["code"] == "onion_dry")
    # an inactive crop cannot be used for a zone until an admin enables it
    farm = (await client.get("/admin/farms", headers=adm)).json()["items"][0]
    body = {"name": "بصل", "crop_id": onion["id"], "area_m2": 100, "soil_type": "medium"}
    assert (await client.post(f"/admin/farms/{farm['id']}/zones", headers=adm, json=body)).json() == {"detail": "unknown_crop"}
    assert (await client.patch(f"/admin/crops/{onion['id']}", headers=adm, json={"is_active": True})).status_code == 200
    assert (await client.post(f"/admin/farms/{farm['id']}/zones", headers=adm, json=body)).status_code == 201


async def test_farmers_farms_zones(client, adm, app):
    fr = (await client.get("/admin/users", headers=adm)).json()
    assert fr["total"] == 1 and fr["items"][0]["farms"] == 1
    owner = fr["items"][0]["id"]
    assert (await client.patch(f"/admin/users/{owner}", headers=adm, json={"phone": "0910000000"})).json()["phone"] == "+218910000000"
    r = await client.post("/admin/farms", headers=adm, json={"name": "مزرعة 2", "owner_id": owner, "lat": 32.9, "lng": 13.2})
    assert r.status_code == 201
    # the owner must be a farmer
    async with app.state.session_factory() as db:
        admin_id = (await db.execute(select(User.id).where(User.role == "admin"))).scalar_one()
    assert (await client.post("/admin/farms", headers=adm, json={"name": "x", "owner_id": str(admin_id)})).json() == {"detail": "unknown_owner"}
    farms = (await client.get("/admin/farms", headers=adm)).json()
    assert farms["total"] == 2 and all(f["owner_name"] for f in farms["items"])
    detail = (await client.get(f"/admin/farms/{farms['items'][0]['id']}", headers=adm)).json()
    assert len(detail["zones"]) == 3 and detail["zones"][0]["crop"]
    z = detail["zones"][0]
    assert (await client.patch(f"/admin/zones/{z['id']}/mode", headers=adm, json={"mode": "manual"})).status_code == 200
    assert (await client.get("/admin/zones", headers=adm)).json()["total"] == 3
    assert (await client.get("/admin/stats/overview", headers=adm)).json()["crops"] == 2


async def test_device_registration_is_pending_and_validated(client, adm, app):
    farm = (await client.get("/admin/farms", headers=adm)).json()["items"][0]
    body = {"farm_id": farm["id"], "type": "sensor_node", "mac": "aa:bb:cc:00:00:99", "mqtt_client_id": "qatra-node-9", "hardware_model": "ESP32"}
    r = await client.post("/admin/devices", headers=adm, json=body)
    assert r.status_code == 201 and r.json()["trust_status"] == "pending" and r.json()["mac"] == "AA:BB:CC:00:00:99"
    assert (await client.post("/admin/devices", headers=adm, json=body)).status_code == 409
    assert (await client.post("/admin/devices", headers=adm, json={**body, "mac": "nope", "mqtt_client_id": "z1"})).status_code == 422
    assert (await client.get("/admin/devices?trust_status=pending", headers=adm)).json()["total"] >= 2
    async with app.state.session_factory() as db:  # an admin can neither approve devices nor see credentials: no such routes exist
        assert (await db.execute(select(Device).where(Device.mqtt_client_id == "qatra-node-9"))).scalar_one().trust_status == "pending"
    assert (await client.post(f"/admin/devices/{r.json()['id']}/approve", headers=adm)).status_code in (404, 405)


async def test_schedules_validation(client, adm, app):
    z = await zone_of(app)
    ok = {"zone_id": str(z.id), "kind": "fixed", "days_of_week": [0, 2, 4], "start_time": "06:30", "duration_min": 20}
    r = await client.post("/admin/schedules", headers=adm, json=ok)
    assert r.status_code == 201
    assert (await client.post("/admin/schedules", headers=adm, json={**ok, "start_time": "25:00"})).status_code == 422
    assert (await client.post("/admin/schedules", headers=adm, json={**ok, "days_of_week": [9]})).status_code == 422
    assert (await client.post("/admin/schedules", headers=adm, json={**ok, "volume_l": 50})).status_code == 422
    sid = r.json()["id"]
    assert (await client.patch(f"/admin/schedules/{sid}", headers=adm, json={"enabled": False})).json()["enabled"] is False
    assert (await client.delete(f"/admin/schedules/{sid}", headers=adm)).status_code == 204
    assert (await client.get("/admin/schedules", headers=adm)).json()["items"] == []


async def test_valve_test_needs_confirmation_and_goes_through_the_command_queue(client, adm, app):
    valves = (await client.get("/admin/valves", headers=adm)).json()["items"]
    assert len(valves) == 3
    v = next(x for x in valves if x["zone_name"] == "طماطم 1")
    assert (await client.post(f"/admin/valves/{v['id']}/test", headers=adm, json={"duration_min": 1})).json() == {"detail": "confirmation_required"}
    assert (await client.post(f"/admin/valves/{v['id']}/test", headers=adm, json={"confirm": True, "duration_min": 30})).status_code == 422  # > 5 min
    r = await client.post(f"/admin/valves/{v['id']}/test", headers=adm, json={"confirm": True, "duration_min": 1})
    assert r.status_code == 202 and r.json()["status"] == "queued"
    ev = (await client.get("/admin/irrigation-events?status=queued", headers=adm)).json()
    assert ev["total"] == 1 and ev["items"][0]["zone_name"] == "طماطم 1" and ev["items"][0]["trigger"] == "manual"
    assert (await client.post(f"/admin/zones/{v['zone_id']}/stop", headers=adm)).status_code == 202


async def test_readings_export_alerts_models_reports_broadcast(client, adm, app):
    z = await zone_of(app)
    csv_r = await client.get(f"/admin/readings?zone_id={z.id}&format=csv", headers=adm)
    assert csv_r.status_code == 200 and csv_r.text.startswith("time_utc,soil_moisture")
    assert (await client.get(f"/admin/readings?zone_id={z.id}", headers=adm)).json()["points"] == []
    al = (await client.get("/admin/alerts", headers=adm)).json()
    assert all(a["kind"] != "security" for a in al["items"])
    if al["items"]:
        assert (await client.post(f"/admin/alerts/{al['items'][0]['id']}/ack", headers=adm)).status_code == 204
    m = (await client.get("/admin/models/irrigation", headers=adm)).json()
    assert m["models"] == [] and m["jobs"] == []
    assert (await client.post("/admin/models/irrigation/retrain", headers=adm)).status_code == 202
    assert (await client.post("/admin/models/irrigation/retrain", headers=adm)).json() == {"detail": "training_already_queued"}
    assert (await client.get("/admin/benchmarks?purpose=ids", headers=adm)).status_code == 422
    rep = (await client.get("/admin/reports/water-usage", headers=adm)).json()
    assert len(rep["items"]) == 3 and rep["total_used_l"] == 0
    assert (await client.get("/admin/reports/water-usage?from=2026-02-01&to=2026-01-01", headers=adm)).status_code == 422
    assert (await client.get("/admin/reports/water-usage?format=csv", headers=adm)).text.lstrip("﻿").startswith("farm,zone,crop")
    r = await client.post("/admin/notifications/broadcast", headers=adm, json={"title_ar": "صيانة", "body_ar": "صيانة الشبكة غداً"})
    assert r.json() == {"recipients": 1}
    async with app.state.session_factory() as db:
        assert (await db.execute(select(Notification).where(Notification.title_ar == "صيانة"))).scalar_one().data == {"type": "broadcast"}


async def test_admin_sees_tanks_self_signups_and_can_add_a_phone_only_farmer(client, creds):
    from tests.conftest import auth, login
    adm = auth(await login(client, creds.admin))
    assert (await client.post("/auth/register", json={"full_name": "مزارع من التطبيق", "phone": "0915555555", "password": "Strong-Pass-123"})).status_code == 201
    o = (await client.get("/admin/stats/overview", headers=adm)).json()
    assert o["self_signups_7d"] == 1 and o["tanks"] and o["tanks"][0]["status"] == "unknown"
    users = (await client.get("/admin/users", headers=adm, params={"q": "0915"})).json()["items"]
    assert len(users) == 1 and users[0]["self_signup"] is True and users[0]["email"] is None
    r = await client.post("/admin/users", headers=adm, json={"full_name": "مزارع بالهاتف", "phone": "0916666666", "password": "Strong-Pass-1234"})
    assert r.status_code == 201
    assert (await client.post("/admin/users", headers=adm, json={"full_name": "بلا معرّف", "password": "Strong-Pass-1234"})).status_code == 422
    assert (await client.post("/auth/login", json={"phone": "0916666666", "password": "Strong-Pass-1234"})).status_code == 200
    farm = (await client.get("/admin/farms", headers=adm)).json()["items"][0]
    tank = await client.get("/admin/readings", headers=adm, params={"kind": "water_level", "farm_id": farm["id"]})
    assert tank.status_code == 200 and tank.json()["points"] == []
    assert (await client.get("/admin/readings", headers=adm, params={"kind": "water_level"})).status_code == 422
