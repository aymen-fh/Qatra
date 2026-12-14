"""Hardware simulator (SIMULATE_HARDWARE=true): fake ESP32 sensor nodes, a fake pump controller and a tiny soil-water world.
The pump simulator mirrors the firmware failsafes (firmware/pump-controller) so the protocol can be tested without hardware."""
import asyncio
import json
import math
import random
import time

from qatra_edge.bus import Bus
from qatra_edge.config import EdgeConfig


class SimWorld:
    """Soil moisture per zone: slow drying, rises while (zone valve open AND pump on)."""

    def __init__(self, zones: dict[str, float], decay_pct_per_hour: float = 2.5, gain_pct_per_min: float = 4.0, time_scale: float = 1.0):
        self.moisture = dict(zones)
        self.valve_open: dict[str, bool] = {z: False for z in zones}
        self.pump_on = False
        self.tank_pct = 80.0  # water tank level; drains while the pump runs
        self.decay, self.gain, self.scale = decay_pct_per_hour, gain_pct_per_min, time_scale
        self.t0 = time.time()

    def set_valve(self, zone_id: str, open_: bool) -> None:
        self.valve_open[zone_id] = open_

    def tick(self, dt_s: float) -> None:
        dt = dt_s * self.scale
        if self.pump_on:
            self.tank_pct = max(0.0, self.tank_pct - 0.8 * dt / 60)
        for z in self.moisture:
            m = self.moisture[z] - self.decay * dt / 3600
            if self.pump_on and self.valve_open.get(z):
                m += self.gain * dt / 60
            self.moisture[z] = max(0.0, min(100.0, m))

    def air(self) -> tuple[float, float]:
        h = ((time.time() - self.t0) * self.scale / 3600) % 24
        temp = 24 + 7 * math.sin((h - 9) / 24 * 2 * math.pi)
        return round(temp, 1), round(max(25.0, min(85.0, 60 - (temp - 24) * 2.5)), 1)


class SimSensorNode:
    def __init__(self, cfg: EdgeConfig, bus: Bus, world: SimWorld, device_id: str, zone_id: str, dry_raw: int = 3200, wet_raw: int = 1400, interval_s: float = 60):
        self.cfg, self.bus, self.world, self.id, self.zone, self.dry, self.wet, self.interval = cfg, bus, world, device_id, zone_id, dry_raw, wet_raw, interval_s
        self.seq = 0

    def payload(self, **over) -> dict:
        self.seq += 1
        pct = self.world.moisture[self.zone]
        temp, hum = self.world.air()
        p = {"seq": self.seq, "ts": time.time(), "zone_id": self.zone, "soil_raw": int(self.dry + (self.wet - self.dry) * pct / 100 + random.uniform(-8, 8)),
             "soil_pct": round(pct, 1), "air_temp_c": temp, "air_hum_pct": hum, "rssi": -60, "fw": "sim-0.1"}
        p.update(over)
        return p

    async def publish_once(self, **over) -> None:
        await self.bus.publish(self.cfg.topic("dev", self.id, "telemetry"), self.payload(**over))

    async def go_online(self) -> None:
        await self.bus.publish(self.cfg.topic("dev", self.id, "status"), {"state": "online", "uptime_s": 1, "heap": 200000, "ip": "192.168.1.50"}, retain=True)

    async def run(self) -> None:
        await self.go_online()
        while True:
            await self.publish_once()
            await asyncio.sleep(self.interval)


class SimPumpController:
    """Same rules as the ESP32 firmware: OFF at boot, off on max_runtime / heartbeat loss (15 s) / MQTT loss; rejects stale or replayed commands."""

    def __init__(self, cfg: EdgeConfig, bus: Bus, world: SimWorld, device_id: str, heartbeat_timeout_s: float = 15.0, tick_s: float = 0.05):
        self.cfg, self.bus, self.world, self.id = cfg, bus, world, device_id
        self.hb_timeout, self.tick = heartbeat_timeout_s, tick_s
        self.on = False  # boot state: OFF
        self.deadline = 0.0
        self.last_hb = time.time()
        self.seen_nonces: set[str] = set()
        self.mute_acks = False  # test hook: simulate a lost ACK
        self._wd: asyncio.Task | None = None

    async def publish_tank(self, empty_raw: int = 100, full_raw: int = 1700) -> None:
        """The water level sensor on the pump controller: raw ADC between the empty and full calibration points."""
        self.tank_seq = getattr(self, "tank_seq", 0) + 1
        raw = int(empty_raw + (full_raw - empty_raw) * self.world.tank_pct / 100 + random.uniform(-6, 6))
        await self.bus.publish(self.cfg.topic("dev", self.id, "telemetry"), {"seq": self.tank_seq, "ts": time.time(), "tank_raw": raw, "rssi": -58, "fw": "sim-0.1"})

    async def run_tank(self, interval_s: float = 5) -> None:
        tc = (self.cfg.farm_file.get("pump") or {}).get("tank_calib") or {}
        while True:
            await self.publish_tank(tc.get("empty_raw") or 100, tc.get("full_raw") or 1700)
            await asyncio.sleep(interval_s)

    async def start(self) -> None:
        await self.bus.subscribe(self.cfg.topic("pump", self.id, "cmd"), self._on_cmd)
        await self.bus.subscribe(self.cfg.topic("gw", "heartbeat"), self._on_hb)
        self._wd = asyncio.create_task(self._watchdog())

    async def stop(self) -> None:
        if self._wd:
            self._wd.cancel()

    def _set(self, on: bool) -> None:
        self.on = on
        self.world.pump_on = on

    async def _ack(self, cmd_id: str, result: str) -> None:
        if not self.mute_acks:
            await self.bus.publish(self.cfg.topic("pump", self.id, "ack"), {"cmd_id": cmd_id, "result": result, "state": "on" if self.on else "off", "ts": time.time()})

    async def _on_hb(self, _t: str, _raw: bytes) -> None:
        self.last_hb = time.time()

    async def _on_cmd(self, _t: str, raw: bytes) -> None:
        try:
            c = json.loads(raw)
            cmd_id, action, nonce, ts = c["cmd_id"], c["action"], c["nonce"], float(c["ts"])
        except (ValueError, KeyError):
            return
        if abs(time.time() - ts) > 60 or nonce in self.seen_nonces or action not in ("on", "off"):
            await self._ack(cmd_id, "rejected")
            return
        self.seen_nonces.add(nonce)
        if action == "on":
            run = int(c.get("max_runtime_s", 0))
            if run <= 0:
                await self._ack(cmd_id, "rejected")
                return
            self.deadline = time.time() + run
            self._set(True)
        else:
            self._set(False)
        await self._ack(cmd_id, "ok")

    async def _watchdog(self) -> None:
        while True:
            await asyncio.sleep(self.tick)
            if not self.on:
                continue
            why = ("max_runtime" if time.time() > self.deadline else "heartbeat_lost" if time.time() - self.last_hb > self.hb_timeout
                   else "mqtt_disconnected" if not self.bus.connected else None)
            if why:
                self._set(False)
                await self._ack(f"failsafe-{why}", "failsafe")
