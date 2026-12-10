"""Edge <-> cloud roundtrip: the real edge SyncAgent/EdgeDB talk to the real FastAPI app through simulated nginx mTLS headers."""
import sys
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select

EDGE = Path(__file__).resolve().parents[2] / "edge"
sys.path.insert(0, str(EDGE))
from qatra_edge.db import EdgeDB  # noqa: E402
from qatra_edge.sync import SyncAgent  # noqa: E402

from app.cli_models import register  # noqa: E402
from app.models import Alert, EdgeGateway, IrrigationEvent, MLModel, Notification, Prediction, SecurityEvent, SensorReading  # noqa: E402

SECRET = "proxy-secret-for-tests-0123456789"


@pytest_asyncio.fixture
async def gw(app, tmp_path):
    app.state.settings.edge_proxy_secret = SECRET
    app.state.settings.models_dir = str(tmp_path / "cloud_models")
    async with app.state.session_factory() as db:
        return (await db.execute(select(EdgeGateway))).scalar_one()


def headers(gw, verify="SUCCESS", secret=SECRET):
    return {"X-Client-Verify": verify, "X-Client-DN": f"CN={gw.id},O=Qatra", "X-Proxy-Secret": secret}


def make_agent(app, gw, tmp_path, **hk):
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1", headers=headers(gw, **hk))
    cfg = SimpleNamespace(dht_type="DHT11", models_dir=str(tmp_path / "edge_models"), cloud_url="http://test", sync_interval_s=1)
    db = EdgeDB(str(tmp_path / "edge.db"))
    models = []
    return SyncAgent(cfg, db, client=client, on_model=models.append), db, models


async def count(app, model):
    async with app.state.session_factory() as db:
        return (await db.execute(select(func.count()).select_from(model))).scalar_one()


async def test_pull_config_is_idempotent_and_follows_cloud_changes(app, gw, tmp_path):
    agent, db, _ = make_agent(app, gw, tmp_path)
    assert await agent.pull_config() is True
    assert len(db.q("SELECT * FROM zones")) == 3 and len(db.q("SELECT * FROM crops")) == 2
    assert db.one("SELECT value FROM config WHERE key='lat'")["value"] == "32.887"
    assert {d["trust_status"] for d in db.q("SELECT * FROM devices")} == {"pending"}
    assert len(db.q("SELECT * FROM valves")) == 3 and db.one("SELECT * FROM pumps") is not None
    assert await agent.pull_config() is False  # same version -> nothing to do
    # admin approves a device in the cloud -> the next pull brings the new trust status
    from app.models import Device
    async with app.state.session_factory() as s:
        d = (await s.execute(select(Device).where(Device.mqtt_client_id == "qatra-sn-1"))).scalar_one()
        d.trust_status = "approved"
        await s.commit()
    assert await agent.pull_config() is True
    assert db.one("SELECT trust_status FROM devices WHERE id='qatra-sn-1'")["trust_status"] == "approved"


async def test_push_roundtrip_and_idempotency(app, gw, tmp_path):
    agent, db, _ = make_agent(app, gw, tmp_path)
    await agent.pull_config()
    z = db.q("SELECT * FROM zones ORDER BY name")[0]
    now = time.time()
    db.outbox("sensor_readings", uuid.uuid4().hex, "insert", {"sensor_id": "qatra-sn-1:soil_moisture", "zone_id": z["id"], "value": 55.5, "raw_value": 2000, "quality": "ok", "recorded_at": now})
    ev = str(uuid.uuid4())
    db.x("INSERT INTO irrigation_events(id,zone_id,trigger,planned_start,planned_volume_l,status) VALUES(?,?,?,?,?,'queued')", (ev, z["id"], "manual", now, 10))
    db.outbox("irrigation_events", ev, "upsert", db.event_payload(ev))
    db.x("UPDATE irrigation_events SET status='completed', started_at=?, ended_at=?, duration_s=120, actual_volume_l=10 WHERE id=?", (now, now + 120, ev))
    db.outbox("irrigation_events", ev, "upsert", db.event_payload(ev))
    db.outbox("predictions", str(uuid.uuid4()), "insert", {"zone_id": z["id"], "decision": "within_hours", "theta_now": 63.0, "theta_1h": 62.0, "confidence": 0.8, "used_fallback": False, "features": {"a": 1}})
    db.outbox("notifications", uuid.uuid4().hex, "insert", {"zone_id": z["id"], "kind": "irrigation_soon", "title_ar": "قطرة", "body_ar": "تحتاج ري"})
    db.alert("low_moisture", "info", "رسالة", "msg", zone_id=z["id"])
    db.security_event("sensor_tampering", "medium", "qatra-sn-1", kind="soil_moisture")
    n = db.one("SELECT COUNT(*) n FROM sync_outbox")["n"]
    assert await agent.push() == n and agent.pending() == 0
    assert await count(app, SensorReading) == 1 and await count(app, Prediction) == 1 and await count(app, Notification) == 1
    assert await count(app, IrrigationEvent) == 1 and await count(app, SecurityEvent) == 1
    async with app.state.session_factory() as s:
        assert (await s.execute(select(IrrigationEvent.status))).scalar_one() == "completed"  # second upsert updated the same row
        assert (await s.execute(select(func.count()).select_from(Alert).where(Alert.kind == "sensor_tampering"))).scalar_one() == 0
    # replay everything (e.g. the ack got lost): no new rows
    db.x("UPDATE sync_outbox SET sent_at=NULL")
    await agent.push()
    assert await count(app, SensorReading) == 1 and await count(app, Prediction) == 1 and await count(app, Notification) == 1 and await count(app, IrrigationEvent) == 1


async def test_cloud_down_keeps_queue_then_recovers(app, gw, tmp_path):
    agent, db, _ = make_agent(app, gw, tmp_path)
    db.alert("low_moisture", "info", "a", "b")
    good = agent.client
    agent.client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: (_ for _ in ()).throw(httpx.ConnectError("down"))), base_url="http://x")
    out = await agent.sync_once()
    assert out["online"] is False and agent.pending() == 1 and db.one("SELECT attempts FROM sync_outbox")["attempts"] == 1
    agent.client = good
    await agent.pull_config()
    db.x("DELETE FROM sync_outbox")
    db.alert("low_moisture", "info", "a", "b")
    assert await agent.push() == 1 and agent.pending() == 0


async def test_rows_for_other_farms_or_unknown_things_are_rejected(app, gw, tmp_path):
    agent, db, _ = make_agent(app, gw, tmp_path)
    foreign = str(uuid.uuid4())
    db.outbox("predictions", str(uuid.uuid4()), "insert", {"zone_id": foreign, "decision": "no_need"})
    db.outbox("sensor_readings", uuid.uuid4().hex, "insert", {"sensor_id": "other-device:soil_moisture", "zone_id": foreign, "value": 1, "recorded_at": time.time()})
    db.outbox("users", "x", "insert", {"email": "evil@example.com"})
    db.outbox("irrigation_events", str(uuid.uuid4()), "upsert", {"zone_id": foreign, "trigger": "manual", "status": "queued"})
    await agent.push()
    assert await count(app, Prediction) == 0 and await count(app, SensorReading) == 0 and await count(app, IrrigationEvent) == 0
    assert agent.pending() == 0  # rejected rows are not retried forever


async def test_bad_enum_value_is_rejected_not_a_500(app, gw, tmp_path):
    agent, db, _ = make_agent(app, gw, tmp_path)
    await agent.pull_config()
    z = db.q("SELECT id FROM zones")[0]["id"]
    db.outbox("irrigation_events", str(uuid.uuid4()), "upsert", {"zone_id": z, "trigger": "bogus", "status": "queued"})
    db.outbox("alerts", str(uuid.uuid4()), "insert", {"kind": "low_moisture", "severity": "info", "message_ar": "ok", "zone_id": z})
    await agent.push()
    assert await count(app, IrrigationEvent) == 0 and await count(app, Alert) == 2  # seed alert + the valid one


@pytest.mark.parametrize("kw,code", [({"verify": "NONE"}, 401), ({"secret": "wrong"}, 401)])
async def test_gateway_auth_is_enforced(app, gw, tmp_path, kw, code):
    agent, _, _ = make_agent(app, gw, tmp_path, **kw)
    r = await agent.client.get("/edge/sync/pull")
    assert r.status_code == code


async def test_no_headers_unknown_cn_and_disabled(app, gw, tmp_path, client):
    assert (await client.get("/edge/sync/pull")).status_code == 401
    r = await client.get("/edge/sync/pull", headers={"X-Client-Verify": "SUCCESS", "X-Client-DN": f"CN={uuid.uuid4()}", "X-Proxy-Secret": SECRET})
    assert r.status_code == 401
    app.state.settings.edge_proxy_secret = ""
    assert (await client.get("/edge/sync/pull", headers=headers(gw))).status_code == 503


async def test_revoked_gateway_is_refused_and_logged(app, gw, tmp_path):
    async with app.state.session_factory() as s:
        g = await s.get(EdgeGateway, gw.id)
        g.status = "revoked"
        await s.commit()
    agent, _, _ = make_agent(app, gw, tmp_path)
    assert (await agent.client.get("/edge/sync/pull")).status_code == 403
    async with app.state.session_factory() as s:
        types = (await s.execute(select(SecurityEvent.event_type))).scalars().all()
        assert "revoked_gateway_attempt" in types and "ids_unauthorized_access" in types  # the rule engine raised a detection too


async def _register_model(app, tmp_path, payload=b"model-bytes"):
    f = tmp_path / "m.joblib"
    f.write_bytes(payload)
    async with app.state.session_factory() as s:
        return await register(s, app.state.settings, f, "irrigation", "v1", "random_forest", {"mae": 1}, True)


async def test_model_download_verifies_hash(app, gw, tmp_path):
    m = await _register_model(app, tmp_path)
    agent, db, loaded = make_agent(app, gw, tmp_path)
    r = await agent.client.get("/edge/models/active/irrigation")
    assert r.json()["sha256"] == m.sha256
    # payload is not a real joblib bundle: hash matches but loading fails -> not activated, medium alert, nothing swapped in
    assert await agent.pull_model() is False and loaded == []
    assert not (tmp_path / "edge_models/active.json").exists()
    assert db.one("SELECT * FROM alerts WHERE kind='abnormal_value'") is not None


async def test_tampered_cloud_file_is_never_served(app, gw, tmp_path):
    m = await _register_model(app, tmp_path)
    Path(m.file_path).write_bytes(b"evil")
    agent, _, _ = make_agent(app, gw, tmp_path)
    assert (await agent.client.get(f"/edge/models/{m.id}/file")).status_code == 500


async def test_download_with_wrong_hash_is_discarded(app, gw, tmp_path):
    await _register_model(app, tmp_path)
    agent, db, loaded = make_agent(app, gw, tmp_path)
    orig = agent.client

    class Tamper(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request):
            resp = await orig._transport.handle_async_request(request)
            if request.url.path.endswith("/file"):
                await resp.aread()
                return httpx.Response(200, content=b"tampered", request=request)
            return resp
    agent.client = httpx.AsyncClient(transport=Tamper(), base_url=str(orig.base_url), headers=orig.headers)
    assert await agent.pull_model() is False
    assert not list((tmp_path / "edge_models").glob("*")) or not (tmp_path / "edge_models/active.json").exists()
    assert db.one("SELECT * FROM security_events WHERE event_type='model_integrity_failure'") is not None


async def test_real_trained_model_roundtrip(app, gw, tmp_path):
    """Uses a real bundle if `make train-irrigation` produced one; skipped otherwise."""
    pytest.importorskip("sklearn", reason="scikit-learn is an edge/ml dependency, not a backend one (covered by edge/tests/test_sync.py)")
    bundles = sorted((EDGE.parent / "ml/irrigation/models").glob("*.joblib"))
    if not bundles:
        pytest.skip("no trained model present")
    async with app.state.session_factory() as s:
        await register(s, app.state.settings, bundles[-1], "irrigation", "v1", "random_forest", None, True)
    agent, db, loaded = make_agent(app, gw, tmp_path)
    assert await agent.pull_model() is True and len(loaded) == 1
    assert await agent.pull_model() is False  # already active
