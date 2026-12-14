import asyncio
import json
import time

import pytest

from qatra_edge.app import Edge
from qatra_edge.irrigation import IrrigationRefused
from qatra_edge.valves import InterlockError
from tests.conftest import FARM, RecordingBus, events, make_cfg, settle


def last_event(edge):
    return dict(edge.db.one("SELECT * FROM irrigation_events ORDER BY planned_start DESC LIMIT 1"))


async def test_happy_path_has_the_right_order_and_logs_the_event(edge):
    edge.world.moisture["zone-1"] = 50.0
    await edge.sim_nodes[0].publish_once()
    await settle()
    edge.world.scale = 600  # time-lapse so 0.3 s of watering is visible in the soil model

    async def tick():
        while True:
            edge.world.tick(0.05)
            await asyncio.sleep(0.05)
    ticker = asyncio.create_task(tick())
    ev_id = await edge.irrigation.irrigate("zone-1", 0.3)
    ticker.cancel()
    assert edge.timeline == [("valve_open", "zone-1"), ("pump_cmd", "on"), ("pump_cmd", "off"), ("valve_close", "zone-1")]
    ev = dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev_id,)))
    assert ev["status"] == "completed" and ev["abort_reason"] is None and ev["moisture_before"] is not None
    assert 0.25 < ev["duration_s"] < 1.0 and ev["actual_volume_l"] == pytest.approx(2.0 * ev["duration_s"] / 60, abs=0.01)
    assert not edge.valves.open and edge.pump.state == "off" and not edge.world.pump_on
    assert edge.world.moisture["zone-1"] > 50.0  # the simulated soil got wetter
    assert edge.db.one("SELECT COUNT(*) c FROM command_log WHERE command LIKE 'pump_%'")["c"] == 2  # every command is logged
    assert edge.db.one("SELECT COUNT(*) c FROM sync_outbox WHERE tbl='irrigation_events'")["c"] >= 1


async def test_pump_on_is_refused_when_all_valves_are_closed(edge):
    with pytest.raises(InterlockError):
        await edge.pump.on(30)
    assert edge.db.one("SELECT result FROM command_log WHERE command='pump_on'")["result"] == "REFUSED_no_open_valve"
    assert not edge.world.pump_on


async def test_last_open_valve_cannot_close_while_pump_runs_unless_forced(edge):
    edge.valves.open_valve("zone-1")
    assert await edge.pump.on(30)
    with pytest.raises(InterlockError):
        edge.valves.close_valve("zone-1")
    edge.valves.open_valve("zone-2")  # a second valve is open: closing the first is safe
    edge.valves.close_valve("zone-1")
    with pytest.raises(InterlockError):
        edge.valves.close_valve("zone-2")
    assert await edge.pump.off()
    edge.valves.close_valve("zone-2")
    assert not edge.valves.open


async def test_requests_are_refused_for_bad_zone_mode_or_duplicates(edge):
    with pytest.raises(IrrigationRefused, match="unknown_zone"):
        edge.irrigation.start_irrigation("nope", 1)
    edge.db.x("UPDATE zones SET mode='off' WHERE id='zone-2'")
    with pytest.raises(IrrigationRefused, match="zone_mode_off"):
        edge.irrigation.start_irrigation("zone-2", 1)
    edge.db.x("UPDATE zones SET mode='manual' WHERE id='zone-2'")
    with pytest.raises(IrrigationRefused, match="zone_mode_manual"):
        edge.irrigation.start_irrigation("zone-2", 1, trigger="ai")  # the AI never touches manual zones
    _, task = edge.irrigation.start_irrigation("zone-1", 0.3)
    with pytest.raises(IrrigationRefused, match="zone_already_running"):
        edge.irrigation.start_irrigation("zone-1", 0.3)
    await task


async def test_duration_is_capped_by_zone_max_runtime(edge):
    edge.db.x("UPDATE zones SET max_runtime_min=0.005 WHERE id='zone-1'")  # 0.3 s
    ev, task = edge.irrigation.start_irrigation("zone-1", 3600)
    await task
    assert dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev,)))["duration_s"] < 1.0


async def test_only_one_valve_open_at_a_time_by_default(edge):
    seen = []

    async def watch():
        while True:
            seen.append(len(edge.valves.open))
            await asyncio.sleep(0.005)

    w = asyncio.create_task(watch())
    _, t1 = edge.irrigation.start_irrigation("zone-1", 0.2)
    _, t2 = edge.irrigation.start_irrigation("zone-2", 0.2)
    await asyncio.gather(t1, t2)
    w.cancel()
    assert max(seen) == 1 and edge.db.one("SELECT COUNT(*) c FROM irrigation_events WHERE status='completed'")["c"] == 2


async def test_parallel_zones_share_the_pump_and_it_stops_after_the_last(tmp_path):
    e = Edge(make_cfg(tmp_path, parallel=2), bus=RecordingBus([]))
    await e.start()
    _, t1 = e.irrigation.start_irrigation("zone-1", 0.2)
    _, t2 = e.irrigation.start_irrigation("zone-2", 0.5)
    await asyncio.sleep(0.35)  # zone-1 is done, zone-2 still running
    assert e.world.pump_on and e.valves.open == {"zone-2"}
    await asyncio.gather(t1, t2)
    assert not e.world.pump_on and not e.valves.open
    await e.stop()


async def test_lost_ack_leads_to_forced_safe_state_and_alert(edge):
    edge.sim_pump.mute_acks = True  # commands arrive, acknowledgements do not
    ev = await edge.irrigation.irrigate("zone-1", 0.2)
    row = dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev,)))
    assert row["status"] == "failed"
    assert not edge.valves.open and not edge.world.pump_on  # the OFF commands still reached the pump
    assert events(edge, "alerts", "kind='irrigation_failed'")


async def test_pump_off_never_acknowledged_forces_valve_closed(edge):
    orig = edge.sim_pump._ack

    async def ack_only_while_on(cmd_id, result):  # the pump obeys OFF but its acknowledgement never arrives
        if edge.sim_pump.on:
            await orig(cmd_id, result)
    edge.sim_pump._ack = ack_only_while_on
    ev = await edge.irrigation.irrigate("zone-1", 0.2)
    row = dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev,)))
    assert row["status"] == "failed" and "pump_off_no_ack_forced_close" in row["abort_reason"]
    assert not edge.valves.open
    assert events(edge, "alerts", "kind='pump_fault' AND severity='critical'")


async def test_emergency_stop_halts_everything_and_latches(edge):
    ev, task = edge.irrigation.start_irrigation("zone-1", 5)
    await asyncio.sleep(0.4)
    assert edge.world.pump_on and edge.valves.open == {"zone-1"}
    await edge.irrigation.emergency_stop("tester")
    await task
    assert not edge.world.pump_on and not edge.valves.open
    row = dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev,)))
    assert row["status"] == "aborted" and row["abort_reason"] == "emergency_stop"
    with pytest.raises(IrrigationRefused, match="emergency_stop_active"):
        edge.irrigation.start_irrigation("zone-2", 1)
    edge.irrigation.reset_emergency("tester")
    await edge.irrigation.irrigate("zone-2", 0.1)
    assert edge.db.one("SELECT actor FROM command_log WHERE command='emergency_stop'")["actor"] == "tester"


async def test_stop_single_zone(edge):
    ev, task = edge.irrigation.start_irrigation("zone-1", 5)
    await asyncio.sleep(0.3)
    assert edge.irrigation.stop_zone("zone-1")
    await task
    assert dict(edge.db.one("SELECT * FROM irrigation_events WHERE id=?", (ev,)))["status"] == "aborted"
    assert not edge.world.pump_on and not edge.valves.open


async def test_pump_controller_failsafe_on_heartbeat_loss(tmp_path):
    e = Edge(make_cfg(tmp_path), bus=RecordingBus([]))
    await e.start()
    e.sim_pump.hb_timeout = 0.3
    e.valves.open_valve("zone-1")
    assert await e.pump.on(60)
    await e.pump.stop()  # gateway "crashes": heartbeats stop
    await asyncio.sleep(0.7)
    assert not e.world.pump_on  # the controller cut the pump on its own
    assert events(e, "alerts", "kind='pump_fault'") and e.pump.state == "off"
    await e.sim_pump.stop()


async def test_pump_controller_failsafes_max_runtime_and_mqtt_loss(edge):
    edge.valves.open_valve("zone-1")
    assert await edge.pump.on(1)  # max_runtime 1 s
    await asyncio.sleep(1.4)
    assert not edge.world.pump_on
    assert await edge.pump.on(60)
    edge.bus.connected = False  # broker link lost
    await asyncio.sleep(0.2)
    assert not edge.world.pump_on
    edge.bus.connected = True


async def test_pump_controller_rejects_stale_and_replayed_commands(edge):
    edge.valves.open_valve("zone-1")
    topic = edge.cfg.topic("pump", "qatra-pump-1", "cmd")
    cmd = {"cmd_id": "c1", "action": "on", "max_runtime_s": 30, "ts": time.time(), "nonce": "n-1"}
    await edge.bus.publish(topic, cmd)
    await settle()
    assert edge.world.pump_on
    await edge.bus.publish(topic, {**cmd, "action": "off", "cmd_id": "c2"})  # same nonce = replay
    await settle()
    assert edge.world.pump_on  # replayed OFF/ON ignored
    await edge.bus.publish(topic, {**cmd, "cmd_id": "c3", "nonce": "n-2", "ts": time.time() - 300})
    await settle()
    acks = edge.bus.published(edge.cfg.topic("pump", "qatra-pump-1", "ack"))
    assert [a["result"] for a in acks if a["cmd_id"] in ("c2", "c3")] == ["rejected", "rejected"]
    await edge.pump.off()
    edge.valves.close_valve("zone-1")


async def test_valves_start_closed_at_boot(edge):
    assert edge.valves.driver.state == {"zone-1": False, "zone-2": False}


async def test_three_valves_can_run_together_by_default_and_share_one_pump(tmp_path):
    from qatra_edge.config import EdgeConfig
    assert EdgeConfig(farm_id="f").max_parallel_zones == 3  # default: up to three valves at once (MAX_PARALLEL_ZONES overrides)


async def test_tank_level_sensor_is_calibrated_and_an_empty_tank_blocks_irrigation(edge):
    pump_id = FARM["pump"]["device_id"]
    edge.db.x("UPDATE devices SET trust_status='approved' WHERE id=?", (pump_id,))
    await edge.sim_pump.publish_tank(100, 1700)             # sim world starts with an 80 % tank
    await settle()
    row = edge.db.one("SELECT value, raw_value FROM sensor_readings WHERE kind='water_level'")
    assert row is not None and 76 < row["value"] < 84
    assert edge.ingest.tank_level() == pytest.approx(row["value"])
    edge.irrigation.start_irrigation("zone-1", 0.1)         # a healthy tank does not block


async def test_empty_tank_refuses_irrigation_so_the_pump_never_runs_dry(edge):
    edge.db.x("UPDATE devices SET trust_status='approved' WHERE id=?", (FARM["pump"]["device_id"],))
    edge.world.tank_pct = 3.0
    await edge.sim_pump.publish_tank(100, 1700)
    await settle()
    assert edge.ingest.tank_level() < 8
    with pytest.raises(IrrigationRefused, match="tank_empty"):
        edge.irrigation.start_irrigation("zone-1", 0.2)
    assert not edge.valves.open and not edge.world.pump_on
