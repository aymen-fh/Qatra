"""Gateway-side client for the pump-controller ESP32: commands, ACKs, heartbeat, interlock."""
import asyncio
import secrets
import time
import uuid
from collections.abc import Callable

from qatra_edge.bus import Bus
from qatra_edge.config import EdgeConfig
from qatra_edge.db import EdgeDB
from qatra_edge.valves import InterlockError, ValveBank


class PumpClient:
    def __init__(self, cfg: EdgeConfig, db: EdgeDB, bus: Bus, valves: ValveBank, device_id: str, clock: Callable[[], float] = time.time):
        self.cfg, self.db, self.bus, self.valves, self.device_id, self.now = cfg, db, bus, valves, device_id, clock
        self.state = "off"
        self._waiting: dict[str, asyncio.Future] = {}
        self._hb: asyncio.Task | None = None
        valves.pump_is_on = lambda: self.state != "off"  # "unknown" counts as on (conservative)

    async def start(self) -> None:
        await self.bus.subscribe(self.cfg.topic("pump", self.device_id, "ack"), self._on_ack)
        self._hb = asyncio.create_task(self._heartbeat())

    async def stop(self) -> None:
        if self._hb:
            self._hb.cancel()

    async def _heartbeat(self) -> None:
        while True:
            await self.bus.publish(self.cfg.topic("gw", "heartbeat"), {"ts": self.now()})
            await asyncio.sleep(self.cfg.timings.heartbeat_interval_s)

    async def _on_ack(self, topic: str, raw: bytes) -> None:
        import json
        try:
            ack = json.loads(raw)
            cmd_id, result, state = ack["cmd_id"], ack["result"], ack["state"]
        except (ValueError, KeyError):
            self.db.security_event("invalid_payload", "medium", self.device_id, topic=topic)
            return
        if abs(self.now() - float(ack.get("ts", 0))) > self.cfg.timings.max_clock_skew_s:
            self.db.security_event("stale_or_future_timestamp", "medium", self.device_id, topic=topic)
            return
        fut = self._waiting.pop(cmd_id, None)
        if fut is None:
            if result == "failsafe":  # the controller shut the pump off by itself
                self.state = state
                self.db.alert("pump_fault", "high", "⚠️ أوقف متحكم المضخة التشغيل تلقائياً (حماية).", "Pump controller failsafe tripped.", None, self.device_id)
                self.db.log_command(self.device_id, "failsafe", {}, "pump_off")
            return
        if result == "ok":
            self.state = state
        fut.set_result(ack)

    async def _send(self, action: str, max_runtime_s: int) -> dict | None:
        cmd_id = uuid.uuid4().hex
        fut = asyncio.get_running_loop().create_future()
        self._waiting[cmd_id] = fut
        await self.bus.publish(self.cfg.topic("pump", self.device_id, "cmd"),
                               {"cmd_id": cmd_id, "action": action, "max_runtime_s": max_runtime_s, "ts": self.now(), "nonce": secrets.token_hex(8)})
        try:
            ack = await asyncio.wait_for(fut, self.cfg.timings.pump_ack_timeout_s)
        except asyncio.TimeoutError:
            self._waiting.pop(cmd_id, None)
            ack = None
        self.db.log_command(self.device_id, f"pump_{action}", {"max_runtime_s": max_runtime_s, "cmd_id": cmd_id}, ack["result"] if ack else "no_ack")
        return ack

    async def on(self, max_runtime_s: int) -> bool:
        if not self.valves.any_open():
            self.db.log_command(self.device_id, "pump_on", {}, "REFUSED_no_open_valve")
            raise InterlockError("pump must not start while all valves are closed")
        ack = await self._send("on", max_runtime_s)
        ok = bool(ack and ack["result"] == "ok")
        if not ok:
            self.state = "unknown"  # the command may still have reached the pump: treat as running until an OFF is acknowledged
        return ok

    async def off(self) -> bool:
        for _ in range(self.cfg.timings.pump_off_retries):
            ack = await self._send("off", 0)
            if ack and ack["result"] == "ok":
                return True
        self.state = "unknown"
        return False
