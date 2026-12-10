import json
import time

from tests.conftest import events, settle


async def send(edge, device="qatra-sn-1", kind="telemetry", payload=None, raw=None):
    body = raw if raw is not None else json.dumps(payload).encode()
    await edge.bus.publish(edge.cfg.topic("dev", device, kind), body)
    await settle()


def tele(seq=1, ts=None, **kw):
    p = {"seq": seq, "ts": ts or time.time(), "zone_id": "zone-1", "soil_raw": 2300, "soil_pct": 49.0, "air_temp_c": 27.0, "air_hum_pct": 55.0, "rssi": -60, "fw": "t"}
    p.update(kw)
    return p


async def test_valid_telemetry_is_calibrated_stored_and_queued_for_sync(edge):
    await send(edge, payload=tele())
    rows = {r["kind"]: r for r in edge.db.q("SELECT * FROM sensor_readings")}
    assert set(rows) == {"soil_moisture", "air_temperature", "air_humidity"}
    assert abs(rows["soil_moisture"]["value"] - 50.0) < 0.01  # raw 2300 with dry 3200 / wet 1400 -> 50 %
    assert rows["soil_moisture"]["raw_value"] == 2300 and rows["soil_moisture"]["quality"] == "ok"
    assert len(edge.db.q("SELECT 1 FROM sync_outbox WHERE tbl='sensor_readings'")) == 3
    assert edge.db.one("SELECT state FROM devices WHERE id='qatra-sn-1'")["state"] == "online"


async def test_unknown_and_unapproved_devices_are_rejected_with_security_event(edge):
    await send(edge, device="rogue-1", payload=tele())
    edge.db.x("UPDATE devices SET trust_status='quarantined' WHERE id='qatra-sn-2'")
    await send(edge, device="qatra-sn-2", payload=tele(zone_id="zone-2"))
    ev = events(edge, where="event_type='unauthorized_access'")
    assert {e["device_id"] for e in ev} == {"rogue-1", "qatra-sn-2"} and all(e["severity"] == "high" for e in ev)
    assert edge.db.q("SELECT 1 FROM sensor_readings") == []


async def test_invalid_payloads_become_security_events(edge):
    await send(edge, raw=b"not json")
    await send(edge, payload={"seq": "x"})
    assert len(events(edge, where="event_type='invalid_payload'")) == 2
    assert edge.db.q("SELECT 1 FROM sensor_readings") == []


async def test_stale_timestamp_rejected(edge):
    await send(edge, payload=tele(ts=time.time() - 300))
    await send(edge, payload=tele(seq=2, ts=time.time() + 300))
    assert len(events(edge, where="event_type='stale_or_future_timestamp'")) == 2
    assert edge.db.q("SELECT 1 FROM sensor_readings") == []


async def test_replay_is_detected_but_reboot_is_not_a_replay(edge):
    t0 = time.time() - 5
    await send(edge, payload=tele(seq=10, ts=t0))
    await send(edge, payload=tele(seq=10, ts=t0))            # exact duplicate
    await send(edge, payload=tele(seq=11, ts=t0 - 2))         # older timestamp re-sent
    assert len(events(edge, where="event_type='replay_detected'")) == 2
    await send(edge, payload=tele(seq=1, ts=t0 + 3))          # device rebooted: seq restarts but time moves on
    assert len(edge.db.q("SELECT 1 FROM sensor_readings WHERE kind='soil_moisture'")) == 2


async def test_physically_impossible_and_jumping_values_are_flagged(edge):
    now = time.time()
    await send(edge, payload=tele(seq=1, ts=now - 30, soil_raw=2300))
    await send(edge, payload=tele(seq=2, ts=now - 10, soil_raw=1500, air_temp_c=120.0))  # soil 50 -> 94 % in 20 s, 120 C in air
    q = {(r["kind"], r["quality"]) for r in edge.db.q("SELECT kind, quality FROM sensor_readings WHERE recorded_at > ?", (now - 20,))}
    assert ("soil_moisture", "suspect") in q and ("air_temperature", "invalid") in q
    assert len(events(edge, where="event_type='sensor_tampering'")) >= 2


async def test_dht11_rated_range_marks_suspect(edge):
    await send(edge, payload=tele(air_temp_c=60.0))  # physical but outside DHT11's 0-50 C rating
    assert edge.db.one("SELECT quality FROM sensor_readings WHERE kind='air_temperature'")["quality"] == "suspect"


async def test_zone_mismatch_and_logs_and_status(edge):
    await send(edge, payload=tele(zone_id="zone-2"))
    assert len(events(edge, where="event_type='zone_mismatch'")) == 1
    await send(edge, kind="log", payload={"ts": time.time(), "level": "warn", "msg": "wifi reconnect"})
    assert edge.db.one("SELECT msg FROM device_logs")["msg"] == "wifi reconnect"
    await send(edge, kind="status", payload={"state": "offline"})
    assert edge.db.one("SELECT state FROM devices WHERE id='qatra-sn-1'")["state"] == "offline"


async def test_simulated_node_publishes_valid_telemetry(edge):
    await edge.sim_nodes[0].publish_once()
    await settle()
    assert edge.db.one("SELECT quality FROM sensor_readings WHERE kind='soil_moisture'")["quality"] == "ok"


def test_purge_keeps_only_recent_readings(edge):
    edge.db.x("INSERT INTO sensor_readings(sensor_id,zone_id,kind,value,recorded_at) VALUES('s','z','soil_moisture',1,?)", (time.time() - 9 * 86400,))
    edge.db.x("INSERT INTO sensor_readings(sensor_id,zone_id,kind,value,recorded_at) VALUES('s','z','soil_moisture',2,?)", (time.time(),))
    assert edge.db.purge_old_readings(7) == 1
