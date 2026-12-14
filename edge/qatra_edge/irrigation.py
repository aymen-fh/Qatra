"""Irrigation executor with the hardware interlocks of spec 6.4.
Sequence per zone: open valve -> wait valve_open_delay -> pump ON (max_runtime) -> run -> pump OFF (ack) -> wait -> close valve."""
import asyncio
import time
import uuid
from collections.abc import Callable

from qatra_edge.config import EdgeConfig
from qatra_edge.db import EdgeDB
from qatra_edge.pump import PumpClient
from qatra_edge.valves import InterlockError, ValveBank

RUN_MARGIN_S = 10  # pump max_runtime = requested duration + margin (the pump firmware cuts it off even if we crash)


class IrrigationRefused(Exception):
    pass


class IrrigationController:
    def __init__(self, cfg: EdgeConfig, db: EdgeDB, valves: ValveBank, pump: PumpClient, clock: Callable[[], float] = time.time):
        self.cfg, self.db, self.valves, self.pump, self.now = cfg, db, valves, pump, clock
        self.sem = asyncio.Semaphore(cfg.max_parallel_zones)
        self.pump_lock = asyncio.Lock()
        self.pump_users = 0
        self.tasks: dict[str, asyncio.Task] = {}
        self.stop_reasons: dict[str, str] = {}
        self.estopped = False
        self.tank_level: Callable[[], float | None] = lambda: None  # wired to Ingest.tank_level by the app

    # ---------- public ----------
    def start_irrigation(self, zone_id: str, duration_s: float, trigger: str = "manual", actor: str = "system", event_id: str | None = None) -> tuple[str, asyncio.Task]:
        """`event_id` lets a cloud command reuse the id of the event the farmer app already shows (one event, two places)."""
        zone = self.db.one("SELECT * FROM zones WHERE id=?", (zone_id,))
        if zone is None:
            raise IrrigationRefused("unknown_zone")
        if self.estopped:
            raise IrrigationRefused("emergency_stop_active")
        if zone["mode"] == "off" or (trigger == "ai" and zone["mode"] != "auto"):
            raise IrrigationRefused(f"zone_mode_{zone['mode']}")
        if zone_id in self.tasks:
            raise IrrigationRefused("zone_already_running")
        level = self.tank_level()
        if level is not None and level < self.cfg.tank_min_pct:
            raise IrrigationRefused("tank_empty")  # never run the pump dry
        cap = min(float(zone["max_runtime_min"] or 10) * 60, float(self.db.one("SELECT max_runtime_min FROM pumps LIMIT 1")["max_runtime_min"] or 10) * 60)
        duration_s = max(0.0, min(duration_s, cap))
        ev = event_id or str(uuid.uuid4())
        flow = zone["flow_rate_lpm"] or 0
        self.db.x("INSERT INTO irrigation_events(id,zone_id,trigger,triggered_by,planned_start,planned_volume_l,status) VALUES(?,?,?,?,?,?,'queued')",
                  (ev, zone_id, trigger, actor, self.now(), round(flow * duration_s / 60, 2)))
        self.db.outbox("irrigation_events", ev, "upsert", self.db.event_payload(ev))
        self.db.log_command(zone_id, "irrigate", {"duration_s": duration_s, "trigger": trigger}, "queued", actor)
        task = asyncio.create_task(self._run(ev, zone_id, duration_s, flow))
        self.tasks[zone_id] = task
        task.add_done_callback(lambda _t, z=zone_id: self.tasks.pop(z, None))
        return ev, task

    async def irrigate(self, zone_id: str, duration_s: float, trigger: str = "manual", actor: str = "system") -> str:
        ev, task = self.start_irrigation(zone_id, duration_s, trigger, actor)
        await task
        return ev

    async def emergency_stop(self, actor: str = "system") -> None:
        """Global stop: cancel all runs, pump off, force-close every valve. Latched until reset_emergency()."""
        self.estopped = True
        self.db.log_command("farm", "emergency_stop", {}, "started", actor)
        for t in list(self.tasks.values()):
            t.cancel()
        await asyncio.gather(*self.tasks.values(), return_exceptions=True)
        await self.pump.off()
        for z in list(self.valves.open):
            self.valves.close_valve(z, force=True)
        self.db.alert("pump_fault", "critical", "🛑 تم تنفيذ الإيقاف الطارئ للري.", "Emergency stop executed.")
        self.db.log_command("farm", "emergency_stop", {}, "done", actor)

    def stop_zone(self, zone_id: str, reason: str = "stopped_by_user") -> bool:
        t = self.tasks.get(zone_id)
        if t:
            self.stop_reasons[zone_id] = reason
            t.cancel()
        return t is not None

    def reset_emergency(self, actor: str = "system") -> None:
        self.estopped = False
        self.db.log_command("farm", "emergency_reset", {}, "ok", actor)

    # ---------- internals ----------
    def _moisture(self, zone_id: str) -> float | None:
        r = self.db.one("SELECT value FROM sensor_readings WHERE zone_id=? AND kind='soil_moisture' AND quality!='invalid' ORDER BY recorded_at DESC LIMIT 1", (zone_id,))
        return r["value"] if r else None

    def _finish(self, ev: str, zone_id: str, status: str, started: float | None, reason: str | None, flow: float) -> None:
        dur = (self.now() - started) if started else 0.0
        self.db.x("UPDATE irrigation_events SET status=?, ended_at=?, duration_s=?, actual_volume_l=?, moisture_after=?, abort_reason=? WHERE id=?",
                  (status, self.now(), round(dur, 2), round(flow * dur / 60, 2), self._moisture(zone_id), reason, ev))
        self.db.outbox("irrigation_events", ev, "upsert", self.db.event_payload(ev))

    async def _run(self, ev: str, zone_id: str, duration_s: float, flow: float) -> None:
        t = self.cfg.timings
        status, reason, started, opened, pump_counted = "completed", None, None, False, False
        async with self.sem:
            try:
                if self.estopped:
                    raise asyncio.CancelledError
                self.db.x("UPDATE irrigation_events SET status='running', started_at=?, moisture_before=? WHERE id=?", (self.now(), self._moisture(zone_id), ev))
                started = self.now()
                self.valves.open_valve(zone_id)
                opened = True
                await asyncio.sleep(t.valve_open_delay_s)
                async with self.pump_lock:
                    if not await self.pump.on(int(duration_s + RUN_MARGIN_S)):  # re-sent for every zone: refreshes the pump deadline
                        raise RuntimeError("pump_on_not_acknowledged")
                    self.pump_users += 1
                    pump_counted = True
                await asyncio.sleep(duration_s)
            except asyncio.CancelledError:
                status, reason = "aborted", self.stop_reasons.pop(zone_id, "emergency_stop")
            except InterlockError as e:
                status, reason = "failed", f"interlock: {e}"
            except Exception as e:  # noqa: BLE001 - any failure must still reach the safe shutdown below
                status, reason = "failed", str(e)
                self.db.alert("irrigation_failed", "high", "⚠️ فشل تشغيل الري (لم تؤكد المضخة الأمر).", f"Irrigation failed: {e}", zone_id)
            finally:
                # safe shutdown runs even when cancelled: shield it so a second cancel cannot skip it
                await asyncio.shield(self._shutdown(zone_id, opened, pump_counted, ev, status, reason, started, flow))

    async def _shutdown(self, zone_id, opened, pump_counted, ev, status, reason, started, flow) -> None:
        t = self.cfg.timings
        pump_ok = True
        async with self.pump_lock:
            if pump_counted:
                self.pump_users -= 1
            if self.pump_users == 0 and (pump_counted or self.pump.state != "off"):
                pump_ok = await self.pump.off()
        if opened:
            if pump_ok:
                await asyncio.sleep(t.valve_close_delay_s)
            if not pump_ok:  # spec: close valves only after pump-off ack, or after timeout + force
                reason = (reason + "; " if reason else "") + "pump_off_no_ack_forced_close"
                status = "failed" if status == "completed" else status
                self.db.alert("pump_fault", "critical", "🛑 المضخة لم تؤكد الإيقاف، تم إغلاق الصمام قسراً.", "Pump did not ACK OFF; valve force-closed.", zone_id)
            self.valves.close_valve(zone_id, force=not pump_ok)
        self._finish(ev, zone_id, status, started, reason, flow)
