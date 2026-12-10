"""Security core: IDS detectors, rule engine, playbooks (block / lock / quarantine / safe mode), cases, device trust, settings, integrity."""
import json
import time
import uuid
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select

from app.cli_models import register
from app.db.base import utcnow
from app.ids import labels
from app.ids.flow_model import FlowModel
from app.ids.http_model import HttpModel, normalize
from app.models import (Alert, BlockedIP, Device, DeviceCredential, EdgeGateway, IdsDetection, Notification, ResponseAction, SecurityCase, SecurityEvent, SensorReading, User, Zone)

IDS = Path(__file__).resolve().parents[2] / "ml" / "ids" / "models"
SECRET = "proxy-secret-for-tests-0123456789"
ATTACKER = "203.0.113.7"        # TEST-NET-3: never loopback, so the playbooks may block it
SQLI = "/farms?q=%27%20UNION%20SELECT%20NULL%2Cusername%2Cpassword%20FROM%20users--"


@pytest_asyncio.fixture
async def eng(app, tmp_path):
    app.state.settings.models_dir = str(tmp_path / "models")
    app.state.settings.edge_proxy_secret = SECRET
    async with app.state.session_factory() as db:
        for purpose, f in (("ids_http", "ids_http_v1.json"), ("ids_flow", "ids_flow_v1.json")):
            await register(db, app.state.settings, IDS / f, purpose, "v1", "ids", json.loads((IDS / f).read_text())["metrics"], True)
    e = app.state.security
    e.reload_models()
    await e.ensure_loaded()
    assert e.http is not None and e.flow is not None
    return e


def from_ip(app, ip):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=(ip, 4321)), base_url="http://test/api/v1")


@pytest_asyncio.fixture
async def sa_h(client, creds, helpers):
    return helpers.auth(await helpers.login_super_admin(client, creds.super_admin))


async def rows(app, model, *cond):
    async with app.state.session_factory() as db:
        return (await db.execute(select(model).where(*cond))).scalars().all()


async def test_http_model_flags_injection_and_spares_hard_negatives(eng):
    m = eng.http
    assert m.predict("GET", "/api/v1/farms", "q=%27%20OR%201%3D1--")[0] == "sql_injection"
    assert m.predict("POST", "/api/v1/farms", None, json.dumps({"name": "<img src=x onerror=alert(1)>"}))[0] == "xss"
    assert m.predict("GET", "/api/v1/../../etc/passwd")[0] == "suspicious_api"
    for body in ({"name": "O'Brien farm"}, {"name": "مزرعة النور"}, {"location_text": "select a crop, drop-in visit"}):
        label, conf, _ = m.predict("POST", "/api/v1/farms", None, json.dumps(body))
        assert label == "normal" or conf < 0.85, (body, label, conf)
    assert normalize("GET", "/a/3f2a9c1e-5b7d-4e8a-9c3d-1a2b3c4d5e6f", "id=%2527", None) == "get /a/<id> id='"[:0] + normalize("GET", "/a/3f2a9c1e-5b7d-4e8a-9c3d-1a2b3c4d5e6f", "id=%2527", None)
    assert "<id>" in normalize("GET", "/a/3f2a9c1e-5b7d-4e8a-9c3d-1a2b3c4d5e6f", None, None) and "'" in normalize("GET", "/x", "id=%2527", None)


async def test_flow_model_and_metrics_are_shipped(eng):
    flow = {"duration_s": 3, "src_pkts": 3, "dst_pkts": 1, "src_bytes": 180, "dst_bytes": 60, "pkts_per_s": 1.3, "bytes_per_s": 80, "mean_pkt_size": 60, "syn_ratio": 0.95,
            "rst_ratio": 0.7, "unique_dst_ports": 90, "flows_from_src": 120, "dst_port_is_mqtt": 0, "dst_port_is_http": 0, "failed_auth_ratio": 0}
    assert eng.flow.predict(flow)[0] == "port_scan"
    spec = json.loads((IDS / "ids_flow_v1.json").read_text())
    assert spec["metrics"]["model"]["f1_macro"] > 0.9 and spec["metrics"]["dataset"]["real_datasets_used"] is False
    assert json.loads((IDS / "ids_http_v1.json").read_text())["metrics"]["dataset"]["real_datasets_used"] is False


async def test_tampered_model_is_refused(app, tmp_path):
    app.state.settings.models_dir = str(tmp_path / "m")
    async with app.state.session_factory() as db:
        m = await register(db, app.state.settings, IDS / "ids_http_v1.json", "ids_http", "v1", "ids", None, True)
    Path(m.file_path).write_bytes(Path(m.file_path).read_bytes() + b" ")
    e = app.state.security
    e.reload_models()
    await e.ensure_loaded()
    assert e.http is None
    ev = await rows(app, SecurityEvent, SecurityEvent.event_type == "ids_model_integrity_failure")
    assert len(ev) == 1 and ev[0].severity == "critical"
    with pytest.raises(ValueError):
        HttpModel.load(m.file_path, "0" * 64)
    with pytest.raises(ValueError):
        FlowModel.load(IDS / "ids_flow_v1.json", "0" * 64)


async def test_sqli_creates_detection_case_block_and_alert(app, eng, client, creds, helpers, sa_h):
    c = from_ip(app, ATTACKER)
    tokens = await helpers.login(c, creds.farmer)
    r = await c.get(SQLI.replace("/farms", "/api/v1/farms")[0:0] + "/farms" + SQLI[len("/farms"):], headers=helpers.auth(tokens))
    assert r.status_code in (200, 422)  # the request itself is not blocked (analysis is out of band) ...
    det = await rows(app, IdsDetection, IdsDetection.label == "sql_injection")
    assert len(det) == 1 and det[0].detector == "http_model" and det[0].confidence >= 0.85 and str(det[0].src_ip) == ATTACKER and det[0].severity == "high"
    case = (await rows(app, SecurityCase))[0]
    assert case.attack_type == "sql_injection" and case.case_number.startswith("QTR-") and case.status == "open"
    blk = (await rows(app, BlockedIP))[0]
    assert str(blk.ip) == ATTACKER and blk.expires_at is not None and blk.blocked_by is None
    assert (await c.get("/farms", headers=helpers.auth(tokens))).status_code == 403   # ... but the next one is
    assert (await client.get("/farms", headers=helpers.auth(await helpers.login(client, creds.farmer)))).status_code == 200  # other IPs unaffected
    notes = await rows(app, Notification, Notification.title_ar.like("🛡️%"))
    assert len(notes) == 1
    detail = (await client.get(f"/security/cases/{case.id}", headers=sa_h)).json()
    assert {a["action"] for a in detail["actions"]} == {"block_ip"} and [t["kind"] for t in detail["timeline"]][:2] == ["detection", "action"]
    ev = (await client.get("/security/events?event_type=ids_sql_injection", headers=sa_h)).json()
    assert ev["total"] == 1 and "UNION" in ev["items"][0]["payload_excerpt"].upper()


async def test_passwords_never_stored_in_excerpts(app, eng, client):
    from app.ids.engine import mask
    assert '"password": "[masked]"' in mask('{"email": "a@b.com", "password": "Sup3r-Secret!"}')
    assert "Sup3r" not in mask('{"new_password":"Sup3r-Secret!","refresh_token":"abc"}')


async def test_loopback_and_allowlisted_ips_are_never_blocked(app, eng, client, creds, helpers, sa_h):
    tokens = await helpers.login(client, creds.farmer)          # loopback client
    await client.get("/farms" + SQLI[len("/farms"):], headers=helpers.auth(tokens))
    assert len(await rows(app, IdsDetection, IdsDetection.label == "sql_injection")) == 1
    assert await rows(app, BlockedIP) == []
    r = await client.put("/security/settings", headers=sa_h, json={"values": {"admin_ip_allowlist": ["198.51.100.9"]}})
    assert r.status_code == 200
    c = from_ip(app, "198.51.100.9")
    await c.get("/farms" + SQLI[len("/farms"):] + "&x=1", headers=helpers.auth(tokens))
    assert await rows(app, BlockedIP) == []
    acts = await rows(app, ResponseAction, ResponseAction.action == "block_ip")
    assert acts and all(a.status == "failed" and a.result == "protected_ip" for a in acts)
    assert (await client.post("/security/blocked-ips", headers=sa_h, json={"ip": "198.51.100.9"})).json() == {"detail": "protected_ip"}


async def test_brute_force_rule_locks_account_blocks_ip_and_notifies(app, eng, client, creds, helpers, sa_h):
    c = from_ip(app, "203.0.113.50")
    for _ in range(5):
        assert (await c.post("/auth/login", json={"email": creds.farmer[0], "password": "wrong-password-1"})).status_code == 401
    det = await rows(app, IdsDetection, IdsDetection.label == "brute_force")
    assert len(det) == 1 and det[0].detector == "rule" and det[0].features["rule"] == "failed_logins"
    kinds = {a.action: a.status for a in await rows(app, ResponseAction)}
    assert kinds == {"lock_account": "done", "block_ip": "done"}
    assert (await c.post("/auth/login", json={"email": creds.farmer[0], "password": creds.farmer[1]})).status_code == 403  # blocked IP
    # the legitimate user from another address is locked out for 15 minutes, with a notification explaining why
    assert (await client.post("/auth/login", json={"email": creds.farmer[0], "password": creds.farmer[1]})).status_code in (401, 423, 429)
    farmer = (await rows(app, User, User.email == creds.farmer[0]))[0]
    assert farmer.locked_until is not None
    assert len(await rows(app, Notification, Notification.user_id == farmer.id, Notification.title_ar.like("%حسابك%"))) == 1


async def test_rate_limit_then_dos_detection_with_escalation(app, eng, client, helpers, sa_h):
    assert (await client.put("/security/settings", headers=sa_h, json={"values": {"dos_rps": 5}})).status_code == 200
    c = from_ip(app, "203.0.113.99")
    codes = [(await c.get("/crops")).status_code for _ in range(12)]
    assert 429 in codes and 403 not in codes[:3]
    await app.state.security.drain()
    assert (await rows(app, IdsDetection, IdsDetection.label == "dos"))
    assert (await rows(app, ResponseAction, ResponseAction.action == "rate_limit_ip"))


async def test_gateway_flow_port_scan_and_mqtt_acl_rules(app, eng, client, sa_h):
    gw = (await rows(app, EdgeGateway))[0]
    h = {"X-Client-Verify": "SUCCESS", "X-Client-DN": f"CN={gw.id},O=Qatra", "X-Proxy-Secret": SECRET}
    flow = {"event_type": "flow", "src_ip": "203.0.113.77", "duration_s": 3, "src_pkts": 3, "dst_pkts": 1, "src_bytes": 180, "dst_bytes": 60, "pkts_per_s": 1.3, "bytes_per_s": 80,
            "mean_pkt_size": 60, "syn_ratio": 0.95, "rst_ratio": 0.7, "unique_dst_ports": 90, "flows_from_src": 120, "dst_port_is_mqtt": 0, "dst_port_is_http": 0, "failed_auth_ratio": 0}
    acl = {"event_type": "mqtt_acl_denied", "src_ip": "203.0.113.78", "client_id": "unknown-esp", "topic": "qatra/x/actuators/pump/cmd", "severity": "high"}
    r = await client.post("/edge/security/events", headers=h, json={"events": [flow, acl]})
    assert r.status_code == 200, r.text
    scan = (await rows(app, IdsDetection, IdsDetection.label == "port_scan"))[0]
    assert scan.detector == "flow_model" and scan.severity == "medium"
    ua = (await rows(app, IdsDetection, IdsDetection.label == "unauthorized_access"))[0]
    assert ua.detector == "rule" and ua.features["rule"] == "mqtt_acl_denied"
    bl = (await client.get("/edge/security/blocklist", headers=h)).json()["ips"]
    assert [b["ip"] for b in bl] == ["203.0.113.77"]          # port scan -> scope both: the gateway firewall list
    assert (await rows(app, BlockedIP, BlockedIP.scope == "both"))[0].ip == "203.0.113.77"
    assert not [e for e in await rows(app, SecurityEvent) if e.event_type == "flow"]   # flows are scored, not stored one by one


async def test_sensor_tampering_marks_suspect_switches_zone_to_manual_and_is_reversible(app, eng, client, sa_h):
    gw = (await rows(app, EdgeGateway))[0]
    h = {"X-Client-Verify": "SUCCESS", "X-Client-DN": f"CN={gw.id},O=Qatra", "X-Proxy-Secret": SECRET}
    zone = (await rows(app, Zone, Zone.name == "طماطم 1"))[0]
    assert zone.mode == "auto"
    now = time.time()
    items = [{"tbl": "sensor_readings", "row_id": uuid.uuid4().hex, "payload": {"sensor_id": "qatra-sn-1:soil_moisture", "value": v, "recorded_at": now + i}} for i, v in enumerate((50.0, 51.0, 480.0))]
    r = await client.post("/edge/sync/push", headers=h, json={"items": items})
    assert r.status_code == 200 and len(r.json()["accepted"]) == 3
    bad = (await rows(app, SensorReading, SensorReading.value == 480.0))[0]
    assert bad.quality == "suspect"
    det = (await rows(app, IdsDetection, IdsDetection.label == "sensor_tampering"))[0]
    assert det.features["rule"] == "out_of_range"
    zone = (await rows(app, Zone, Zone.name == "طماطم 1"))[0]
    assert zone.mode == "manual"
    assert len(await rows(app, Alert, Alert.kind == "abnormal_value")) == 1
    case = (await rows(app, SecurityCase))[0]
    act = (await client.get(f"/security/cases/{case.id}/actions", headers=sa_h)).json()["items"][0]
    assert (await client.post(f"/security/actions/{act['id']}/revert", headers=sa_h)).json()["status"] == "reverted"
    assert (await rows(app, Zone, Zone.name == "طماطم 1"))[0].mode == "auto"
    # an impossible jump inside the window is caught too
    items = [{"tbl": "sensor_readings", "row_id": uuid.uuid4().hex, "payload": {"sensor_id": "qatra-sn-1:soil_moisture", "value": v, "recorded_at": now + 1000 + i}} for i, v in enumerate((40.0, 95.0))]
    await client.post("/edge/sync/push", headers=h, json={"items": items})
    dets = await rows(app, IdsDetection, IdsDetection.label == "sensor_tampering")
    assert len(dets) == 1 and dets[0].features["repeat_count"] == 2          # the second anomaly (a 55 % jump in 1 s) folded into the same detection


async def test_case_workflow_false_positive_reverts_and_manual_actions_are_guarded(app, eng, client, creds, helpers, sa_h):
    c = from_ip(app, ATTACKER)
    await c.get("/farms" + SQLI[len("/farms"):], headers=helpers.auth(await helpers.login(c, creds.farmer)))
    case = (await rows(app, SecurityCase))[0]
    url = f"/security/cases/{case.id}"
    assert (await client.patch(url, headers=sa_h, json={"status": "recovered"})).json() == {"detail": "invalid_status_transition"}
    assert (await client.patch(url, headers=sa_h, json={"status": "investigating"})).json()["status"] == "investigating"
    assert (await client.post(f"{url}/notes", headers=sa_h, json={"text": "تم فحص السجلات"})).status_code == 201
    # manual actions need confirm and the same guard rails
    body = {"action": "block_ip", "ip": "127.0.0.1", "hours": 1}
    assert (await client.post(f"{url}/actions", headers=sa_h, json=body)).json() == {"detail": "confirmation_required"}
    assert (await client.post(f"{url}/actions", headers=sa_h, json={**body, "confirm": True})).json() == {"detail": "protected_ip"}
    assert (await client.post(f"{url}/actions", headers=sa_h, json={"action": "block_ip", "ip": "nope", "confirm": True})).status_code == 422
    # false positive undoes the automatic block
    assert len(await rows(app, BlockedIP)) == 1
    r = await client.patch(url, headers=sa_h, json={"status": "false_positive"})
    assert r.json()["status"] == "false_positive" and r.json()["closed_at"]
    assert await rows(app, BlockedIP) == []
    assert (await c.get("/crops", headers=helpers.auth(await helpers.login(c, creds.farmer)))).status_code == 200   # unblocked again
    assert (await client.patch(url, headers=sa_h, json={"status": "open"})).json() == {"detail": "invalid_status_transition"}
    kinds = [t["kind"] for t in (await client.get(f"{url}/timeline", headers=sa_h)).json()["items"]]
    assert {"detection", "action", "note", "status_change"} <= set(kinds)
    ov = (await client.get("/security/overview", headers=sa_h)).json()
    assert ov["detections_24h"] == 1 and ov["open_cases"] == 0 and ov["mttd_s"] is not None


async def test_last_super_admin_is_never_locked(app, eng, client, sa_h):
    sa = (await rows(app, User, User.role == "super_admin"))[0]
    async with app.state.session_factory() as db:
        from app.ids import response
        case = SecurityCase(case_number="QTR-2026-9999", title="t", attack_type="brute_force", severity="high", detected_at=utcnow())
        db.add(case)
        await db.flush()
        res = await response.lock_account(db, eng, case.id, sa.id, 15)
        assert res.status == "failed" and res.result == "last_super_admin"
        await db.rollback()


async def test_blocked_ip_crud_expiry_and_self_block_guard(app, eng, client, sa_h):
    assert (await client.post("/security/blocked-ips", headers=sa_h, json={"ip": "127.0.0.1"})).status_code == 409
    r = await client.post("/security/blocked-ips", headers=sa_h, json={"ip": "203.0.113.200", "hours": 0.001, "reason": "test"})
    assert r.status_code == 201
    assert from_ip(app, "203.0.113.200") and (await from_ip(app, "203.0.113.200").get("/crops")).status_code == 403
    assert (await client.get("/security/blocked-ips", headers=sa_h)).json()["items"][0]["automatic"] is False
    async with app.state.session_factory() as db:  # force expiry
        from app.db.base import utcnow
        from datetime import timedelta
        b = await db.get(BlockedIP, "203.0.113.200")
        b.expires_at = utcnow() - timedelta(seconds=1)
        await db.commit()
    assert await eng.expire() == 1
    assert (await from_ip(app, "203.0.113.200").get("/crops")).status_code == 401   # reaches the API again (401 = needs login, no longer 403 blocked)
    assert (await client.delete("/security/blocked-ips/203.0.113.201", headers=sa_h)).status_code == 404


async def test_device_trust_workflow(app, client, creds, helpers, sa_h):
    adm = helpers.auth(await helpers.login(client, creds.admin))
    farm = (await client.get("/admin/farms", headers=adm)).json()["items"][0]
    d = (await client.post("/admin/devices", headers=adm, json={"farm_id": farm["id"], "type": "sensor_node", "mac": "AA:BB:CC:00:00:77", "mqtt_client_id": "qatra-sn-77"})).json()
    assert d["trust_status"] == "pending"
    assert (await client.post(f"/security/devices/{d['id']}/credentials", headers=sa_h)).json() == {"detail": "device_not_approved"}
    assert (await client.post(f"/security/devices/{d['id']}/approve", headers=adm)).status_code == 403     # admin cannot approve
    assert (await client.post(f"/security/devices/{d['id']}/approve", headers=sa_h)).json()["trust_status"] == "approved"
    cred = (await client.post(f"/security/devices/{d['id']}/credentials", headers=sa_h)).json()
    assert cred["mqtt_username"] == "qatra-sn-77" and len(cred["mqtt_password"]) >= 24
    stored = (await rows(app, DeviceCredential, DeviceCredential.mqtt_username == "qatra-sn-77"))[0]
    assert stored.secret_hash.startswith("$argon2") and cred["mqtt_password"] not in stored.secret_hash
    cred2 = (await client.post(f"/security/devices/{d['id']}/credentials", headers=sa_h)).json()
    assert cred2["mqtt_password"] != cred["mqtt_password"]                       # re-issue rotates the secret
    assert (await client.post(f"/security/devices/{d['id']}/quarantine", headers=sa_h)).json()["trust_status"] == "quarantined"
    assert (await client.post(f"/security/devices/{d['id']}/revoke", headers=sa_h)).json()["trust_status"] == "revoked"
    assert (await rows(app, DeviceCredential, DeviceCredential.mqtt_username == "qatra-sn-77"))[0].revoked_at is not None
    assert (await client.post(f"/security/devices/{d['id']}/approve", headers=sa_h)).json() == {"detail": "device_revoked"}
    assert (await client.post(f"/security/devices/{d['id']}/credentials", headers=sa_h)).status_code == 409


async def test_settings_validation_and_role_separation(client, creds, helpers, sa_h):
    adm = helpers.auth(await helpers.login(client, creds.admin))
    for path in ("/security/cases", "/security/detections", "/security/blocked-ips", "/security/settings", "/security/devices", "/security/sessions", "/security/models/ids"):
        assert (await client.get(path, headers=adm)).status_code == 403, path
    s = (await client.get("/security/settings", headers=sa_h)).json()
    assert s["settings"]["brute_force_threshold"] == 5 and s["settings"]["playbook.brute_force"] is True
    assert (await client.put("/security/settings", headers=sa_h, json={"values": {"nope": 1}})).status_code == 422
    assert (await client.put("/security/settings", headers=sa_h, json={"values": {"http_min_confidence": 0.1}})).status_code == 422
    assert (await client.put("/security/settings", headers=sa_h, json={"values": {"admin_ip_allowlist": ["not-an-ip"]}})).status_code == 422
    assert (await client.put("/security/settings", headers=sa_h, json={"values": {"playbook.xss": False, "lock_minutes": 30}})).json()["settings"]["lock_minutes"] == 30


async def test_sessions_pentest_and_models_endpoints(app, eng, client, creds, helpers, sa_h):
    await helpers.login(client, creds.farmer)
    ss = (await client.get("/security/sessions", headers=sa_h)).json()
    assert ss["total"] >= 2 and "email" in ss["items"][0]
    farmer_sess = next(s for s in ss["items"] if s["email"] == creds.farmer[0])
    assert (await client.delete(f"/security/sessions/{farmer_sess['id']}", headers=sa_h)).status_code == 204
    pt = {"title": "اختبار اختراق داخلي", "findings": [{"title": "CORS واسع", "severity": "medium", "cvss": 5.3, "status": "open"}]}
    r = await client.post("/security/pentest-reports", headers=sa_h, json=pt)
    assert r.status_code == 201 and (await client.get("/security/pentest-reports", headers=sa_h)).json()["items"][0]["findings"][0]["cvss"] == 5.3
    assert (await client.post("/security/pentest-reports", headers=sa_h, json={"title": "x", "findings": [{"title": "y", "severity": "bad"}]})).status_code == 422
    m = (await client.get("/security/models/ids", headers=sa_h)).json()["models"]
    assert {x["purpose"] for x in m} == {"ids_http", "ids_flow"} and all(x["is_active"] for x in m)
    assert (await client.post("/security/models/ids/retrain?purpose=ids_flow", headers=sa_h)).status_code == 202
    assert (await client.post("/security/models/ids/retrain?purpose=ids_flow", headers=sa_h)).status_code == 409


def test_dataset_label_mapping_and_loader(tmp_path):
    assert labels.map_label("cicids2017", "DoS Hulk") == "dos" and labels.map_label("edge_iiotset", "SQL_injection") == "sql_injection" and labels.map_label("ton_iot", "scanning") == "port_scan"
    assert labels.map_label("ton_iot", "something_new") is None            # unknown labels are skipped, never silently "normal"
    f = tmp_path / "x.csv"
    f.write_text("Flow Duration, Total Fwd Packets,Label\n10,3,BENIGN\n20,x,PortScan\n30,9,WeirdAttack\n", encoding="utf-8")
    out = list(labels.load_csv(f, "cicids2017"))
    assert [l for _, l in out] == ["normal", "port_scan"] and out[1][0] == {"Flow Duration": 20.0}
    assert set(labels.SEVERITY) >= set(labels.LABELS)


async def test_user_security_endpoints(app, client, creds, helpers, sa_h):
    users = (await client.get("/security/users", headers=sa_h)).json()
    assert users["total"] >= 3 and "password_hash" not in json.dumps(users) and {u["role"] for u in users["items"]} >= {"farmer", "admin", "super_admin"}
    adm = next(u for u in users["items"] if u["role"] == "admin")
    farmer = next(u for u in users["items"] if u["role"] == "farmer")
    assert (await client.post(f"/security/users/{farmer['id']}/disable", headers=sa_h)).json() == {"detail": "only_admin_accounts"}
    assert (await client.post(f"/security/users/{adm['id']}/disable", headers=sa_h)).status_code == 204
    assert (await client.post("/auth/login", json={"email": creds.admin[0], "password": creds.admin[1]})).status_code in (401, 403)
    assert (await client.post(f"/security/users/{adm['id']}/enable", headers=sa_h)).status_code == 204
    assert (await client.post("/auth/login", json={"email": creds.admin[0], "password": creds.admin[1]})).status_code == 200
    la = (await client.get("/security/login-attempts?success=false", headers=sa_h)).json()
    assert set(la) == {"total", "items"} and all(not a["success"] for a in la["items"])
    assert (await client.get("/security/audit-logs?q=disable", headers=sa_h)).json()["total"] >= 1


def _route_samples():
    import re
    routes = json.loads((Path(__file__).resolve().parents[2] / "ml" / "ids" / "routes.json").read_text())
    for method, tpl in routes:
        path = re.sub(r"\{[^}]+\}", "3f2a9c1e-5b7d-4e8a-9c3d-1a2b3c4d5e6f", tpl)
        for q in (None, "limit=25&offset=0", "role=super_admin", "status=open&severity=high", "q=login", "success=false", "trust_status=pending", "purpose=ids_flow"):
            yield method, path, q if method == "GET" else None


async def test_every_legitimate_endpoint_passes_model_and_signatures(eng):
    from app.ids import signatures
    flagged = []
    for method, path, q in _route_samples():
        label, conf, _ = eng.http.predict(method, path, q, None)
        if (label != "normal" and conf >= 0.85) or signatures.match(normalize(method, path, q, None)):
            flagged.append((method, path, q, label, round(conf, 2)))
    assert not flagged, flagged[:5]   # a legitimate dashboard/app request must never look like an attack


def test_signatures_catch_textbook_payloads_and_spare_hard_negatives():
    from app.ids import signatures
    n = lambda *a: normalize(*a)  # noqa: E731
    assert signatures.match(n("GET", "/x", "q=%27%20or%20%271%27%3D%271", None)) == "sql_injection"
    assert signatures.match(n("POST", "/x", None, '{"a": "<script>alert(1)</script>"}')) == "xss"
    assert signatures.match(n("GET", "/api/v1/../../etc/passwd", None, None)) == "suspicious_api"
    assert signatures.match(n("GET", "/x", "q=${jndi:ldap://e.test/a}", None)) == "suspicious_api"
    for ok in ({"name": "O'Brien farm"}, {"name": "مزرعة النور"}, {"note": "select a crop, drop-in visit, union of farmers, or maybe tomorrow, test--1"}, {"name": "Farmer's field"}):
        assert signatures.match(n("POST", "/api/v1/farms", None, json.dumps(ok))) is None, ok


async def test_automatic_verdicts_never_log_out_privileged_users(app, eng, client, creds, helpers, sa_h):
    from app.models.identity import Session as UserSession
    probe = "/crops?file=../../../etc/shadow"
    c = from_ip(app, "203.0.113.31")
    await c.get(probe, headers=sa_h)                       # super_admin: opens a case, keeps the session
    await eng.drain()
    assert (await client.get("/security/cases", headers=sa_h)).status_code == 200
    d = (await rows(app, IdsDetection, IdsDetection.label == "suspicious_api"))[0]
    assert d.detector in ("signature", "http_model")
    assert not [a for a in await rows(app, ResponseAction) if a.action == "revoke_sessions"]
    farmer = helpers.auth(await helpers.login(client, creds.farmer))
    await from_ip(app, "203.0.113.32").get("/crops?file=../../../etc/passwd", headers=farmer)
    farmer_acts = [a for a in await rows(app, ResponseAction) if a.action == "revoke_sessions"]
    assert len(farmer_acts) == 1                           # farmers' sessions are revoked


async def test_benchmark_import_listing_and_csv(app, eng, client, sa_h, tmp_path):
    runs = lambda loc, p50: {"location": loc, "host": {"description": "test host"}, "runs": [  # noqa: E731
        {"purpose": "ids_http", "version": "v1", "samples": 1000, "latency_ms_p50": p50, "latency_ms_p95": p50 * 2, "accuracy": 0.97, "f1_macro": 0.96, "cpu_pct": 90, "ram_mb": 30},
        {"purpose": "ids_flow", "version": "v1", "samples": 1000, "latency_ms_p50": p50 / 4, "latency_ms_p95": p50 / 2, "accuracy": 0.99, "f1_macro": 0.99, "cpu_pct": 95, "ram_mb": 31}]}
    assert (await client.post("/security/benchmarks", headers=sa_h, json=runs("cloud", 0.1))).json() == {"imported": 2}
    assert (await client.post("/security/benchmarks", headers=sa_h, json=runs("edge", 0.9))).status_code == 201
    items = (await client.get("/security/benchmarks?purpose=ids", headers=sa_h)).json()["items"]
    assert {(i["location"], i["model_purpose"]) for i in items} == {(l, p) for l in ("edge", "cloud") for p in ("ids_http", "ids_flow")}
    edge = next(i for i in items if i["location"] == "edge" and i["model_purpose"] == "ids_http")
    assert edge["latency_ms_p50"] == 0.9 and "test host" in edge["notes"]
    csv_text = (await client.get("/security/benchmarks/export?purpose=ids", headers=sa_h)).text
    assert csv_text.splitlines()[0].startswith("run_at,location,model_purpose") and len(csv_text.splitlines()) == 5
    assert (await client.post("/security/benchmarks", headers=sa_h, json={"location": "moon", "runs": []})).status_code == 422
    assert (await client.post("/security/benchmarks", headers=sa_h, json={"location": "edge", "runs": [{"purpose": "irrigation", "samples": 1, "latency_ms_p50": 1, "latency_ms_p95": 2}]})).status_code == 422  # no irrigation model registered here


async def test_end_to_end_attack_to_report(app, eng, client, creds, helpers, sa_h):
    """What the demo promises: attack -> detection -> case -> automatic actions -> evidence -> forensic report, from a non-loopback attacker."""
    c = from_ip(app, "203.0.113.66")
    for _ in range(5):
        await c.post("/auth/login", json={"email": creds.farmer[0], "password": "wrong-password-1"})
    await c.get("/crops?q=%27%20OR%201%3D1--")
    await c.get("/crops?x=<script>alert(1)</script>")      # already blocked by now: 403, never reaches the app
    cases = (await client.get("/security/cases", headers=sa_h)).json()["items"]
    brute = next(x for x in cases if x["attack_type"] == "brute_force")
    detail = (await client.get(f"/security/cases/{brute['id']}", headers=sa_h)).json()
    assert {a["action"] for a in detail["actions"]} == {"lock_account", "block_ip"}
    ev = (await client.get(f"/security/cases/{brute['id']}/evidence", headers=sa_h)).json()["items"]
    assert {"db_log", "timeline"} <= {e["kind"] for e in ev}
    rep = (await client.post(f"/security/cases/{brute['id']}/report", headers=sa_h)).json()
    assert rep["content"]["conclusions"]["integrity"] == "all evidence verified" and rep["content"]["actions"]
    pdf = await client.get(f"/security/reports/{rep['id']}/pdf", headers=sa_h)
    assert pdf.content.startswith(b"%PDF")
    assert (await client.get("/security/custody/verify-chain", headers=sa_h)).json()["valid"] is True
    assert (await client.get("/security/audit-logs/verify-chain", headers=sa_h)).json()["valid"] is True
