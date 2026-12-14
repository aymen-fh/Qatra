"""Wires the edge services together. In simulate mode a fake farm runs on an in-memory bus."""
import asyncio
import hmac
import json
import time
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from qatra_edge.bus import Bus, InMemoryBus, MqttBus
from qatra_edge.config import EdgeConfig
from qatra_edge.engine import DecisionEngine
from qatra_edge.sync import SyncAgent
from qatra_edge.forecast import load_active_model
from qatra_edge.db import EdgeDB
from qatra_edge.ingest import Ingest
from qatra_edge.irrigation import IrrigationController, IrrigationRefused
from qatra_edge.pump import PumpClient
from qatra_edge.sim import SimPumpController, SimSensorNode, SimWorld
from qatra_edge.valves import GatewayGpioValveDriver, SimValveDriver, ValveBank


class Edge:
    def __init__(self, cfg: EdgeConfig, bus: Bus | None = None, world: SimWorld | None = None):
        self.cfg = cfg
        self.db = EdgeDB(cfg.db_path)
        self.db.load_farm(cfg.farm_file, cfg.dht_type)
        zones = [z["id"] for z in cfg.farm_file["zones"]]
        self.world = world or SimWorld({z["id"]: float(z.get("sim_start_moisture", 60)) for z in cfg.farm_file["zones"]})
        self.bus: Bus = bus or (InMemoryBus() if cfg.simulate_hardware else MqttBus(cfg.mqtt_host, cfg.mqtt_port, cfg.mqtt_username, cfg.mqtt_password, cfg.mqtt_ca_file, cfg.gateway_id))
        if cfg.simulate_hardware:
            driver = SimValveDriver(on_change=self.world.set_valve)
        else:
            lines = {}
            for v in cfg.farm_file["valves"]:
                lines[v["zone_id"]] = (cfg.gpio_lines[v["relay_channel"]], v.get("active_low", True))
            driver = GatewayGpioValveDriver(cfg.gpio_chip, lines)
        self.valves = ValveBank(driver, zones, self.db)
        pump_id = cfg.farm_file["pump"]["device_id"]
        self.pump = PumpClient(cfg, self.db, self.bus, self.valves, pump_id)
        self.ingest = Ingest(cfg, self.db, self.bus)
        self.irrigation = IrrigationController(cfg, self.db, self.valves, self.pump)
        self.irrigation.tank_level = self.ingest.tank_level
        if cfg.crops_file and Path(cfg.crops_file).exists():
            self.db.load_crops_file(cfg.crops_file)
        self.model = self._load_model()
        self.engine = DecisionEngine(cfg, self.db, self.irrigation, self.model)
        self.sync = SyncAgent(cfg, self.db, on_model=self._swap_model, on_command=self.handle_cloud_command) if cfg.cloud_url else None
        self.sim_nodes: list[SimSensorNode] = []
        self.sim_pump: SimPumpController | None = None
        self._tasks: list[asyncio.Task] = []

    def _load_model(self):
        """Hash-verified load. Any failure leaves the model unset and the engine runs on the FAO rule-based forecast."""
        try:
            return load_active_model(self.cfg.models_dir)
        except ValueError as e:
            self.db.security_event("model_integrity_failure", "high", None, source="gateway", error=str(e)[:200])
        except Exception as e:  # noqa: BLE001 - unreadable model / sklearn mismatch
            self.db.alert("abnormal_value", "medium", "⚠️ تعذر تحميل نموذج الذكاء الاصطناعي، يعمل النظام بالقواعد الزراعية.", f"AI model could not be loaded: {str(e)[:100]}")
        return None

    def handle_cloud_command(self, cmd: dict) -> None:
        """Executes a manual command from the farmer app through the SAME controller and interlocks as local requests. A refusal is reported
        back as a failed event (same id) so the app does not show a start that never happened."""
        zone, ev = cmd["zone_id"], cmd.get("event_id")
        if cmd["action"] == "stop":
            self.irrigation.stop_zone(zone, "stopped_by_user")
            return
        if cmd["action"] != "start" or not ev:
            return
        if cmd.get("expires_at") and float(cmd["expires_at"]) < self.irrigation.now():
            return  # too old to act on blindly (the cloud has already marked it failed)
        if self.db.one("SELECT 1 FROM irrigation_events WHERE id=?", (ev,)):
            return  # redelivered after a crash/retry: already handled
        try:
            self.irrigation.start_irrigation(zone, float(cmd["duration_min"]) * 60, "manual", "cloud", event_id=ev)
        except IrrigationRefused as e:
            self.db.x("INSERT INTO irrigation_events(id,zone_id,trigger,triggered_by,planned_start,status,abort_reason) VALUES(?,?,?,?,?,'failed',?)",
                      (ev, zone, "manual", "cloud", self.irrigation.now(), str(e)))
            self.db.outbox("irrigation_events", ev, "upsert", self.db.event_payload(ev))

    def _swap_model(self, model) -> None:
        self.model = self.engine.model = model

    async def start(self, run_sim_loops: bool = False) -> None:
        if isinstance(self.bus, MqttBus):
            await self.bus.start()
        await self.ingest.start()
        await self.pump.start()
        if self.sync:
            self.sync.start()
        if self.cfg.simulate_hardware:
            self.sim_pump = SimPumpController(self.cfg, self.bus, self.world, self.cfg.farm_file["pump"]["device_id"])
            await self.sim_pump.start()
            for d in self.cfg.farm_file["devices"]:
                if d["type"] == "sensor_node":
                    c = d.get("soil_calib", {})
                    self.sim_nodes.append(SimSensorNode(self.cfg, self.bus, self.world, d["id"], d["zone_id"], c.get("dry_raw", 3200), c.get("wet_raw", 1400), interval_s=5))
            if run_sim_loops:
                self._tasks.append(asyncio.create_task(self.engine.run_forever()))
                self._tasks += [asyncio.create_task(n.run()) for n in self.sim_nodes] + [asyncio.create_task(self._world_loop()), asyncio.create_task(self.sim_pump.run_tank())]

    async def _world_loop(self) -> None:
        while True:
            await asyncio.sleep(1)
            self.world.tick(1)

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        await self.pump.stop()
        if self.sync:
            await self.sync.stop()
        if self.sim_pump:
            await self.sim_pump.stop()


class IrrigateIn(BaseModel):
    duration_min: float = Field(gt=0, le=120)


def create_api(edge: Edge) -> FastAPI:
    """Local REST for the LAN (health + manual control). Needs EDGE_API_TOKEN; with no token configured it refuses protected calls."""
    app = FastAPI(title="Qatra Edge API", docs_url=None, redoc_url=None)

    def auth(x_edge_token: str | None = Header(default=None)) -> str:
        if not edge.cfg.api_token:
            raise HTTPException(503, "edge_api_token_not_configured")
        if not x_edge_token or not hmac.compare_digest(x_edge_token, edge.cfg.api_token):
            raise HTTPException(401, "invalid_token")
        return "lan-api"

    @app.get("/health")
    async def health():
        return {"status": "ok", "simulate": edge.cfg.simulate_hardware, "emergency_stop": edge.irrigation.estopped, "ts": time.time()}

    @app.get("/status")
    async def status(_: str = Depends(auth)):
        return {"valves_open": sorted(edge.valves.open), "pump": edge.pump.state, "running_zones": sorted(edge.irrigation.tasks),
                "emergency_stop": edge.irrigation.estopped,
                "devices": [dict(r) for r in edge.db.q("SELECT id,type,zone_id,trust_status,state,last_seen_at FROM devices")]}

    @app.get("/zones/{zone_id}/prediction")
    async def prediction(zone_id: str, _: str = Depends(auth)):
        r = edge.db.one("SELECT data FROM predictions WHERE zone_id=? ORDER BY created_at DESC LIMIT 1", (zone_id,))
        if r is None:
            raise HTTPException(404, "no_prediction_yet")
        return json.loads(r["data"])

    @app.post("/zones/{zone_id}/irrigate", status_code=202)
    async def irrigate(zone_id: str, body: IrrigateIn, actor: str = Depends(auth)):
        try:
            ev, _ = edge.irrigation.start_irrigation(zone_id, body.duration_min * 60, "manual", actor)
        except IrrigationRefused as e:
            raise HTTPException(409, str(e))
        return {"event_id": ev}

    @app.post("/zones/{zone_id}/stop")
    async def stop(zone_id: str, _: str = Depends(auth)):
        return {"stopped": edge.irrigation.stop_zone(zone_id)}

    @app.post("/emergency-stop")
    async def estop(actor: str = Depends(auth)):
        await edge.irrigation.emergency_stop(actor)
        return {"emergency_stop": True}

    @app.post("/emergency-reset")
    async def ereset(actor: str = Depends(auth)):
        edge.irrigation.reset_emergency(actor)
        return {"emergency_stop": False}

    return app
