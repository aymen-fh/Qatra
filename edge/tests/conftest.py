import asyncio
import copy
import json
import time
from pathlib import Path

import pytest
import pytest_asyncio

from qatra_edge.app import Edge
from qatra_edge.bus import InMemoryBus
from qatra_edge.config import EdgeConfig, Timings

ROOT = Path(__file__).resolve().parents[2]
FARM = json.loads((Path(__file__).resolve().parents[1] / "config/farm.example.json").read_text())


class RecordingBus(InMemoryBus):
    def __init__(self, timeline: list):
        super().__init__()
        self.timeline = timeline

    async def publish(self, topic, payload, retain=False):
        if topic.endswith("/cmd") and isinstance(payload, dict):
            self.timeline.append(("pump_cmd", payload["action"]))
        await super().publish(topic, payload, retain)


def make_cfg(tmp_path, parallel: int = 1, farm: dict | None = None) -> EdgeConfig:
    return EdgeConfig(farm_id="farm-demo", db_path=str(tmp_path / "edge.db"), max_parallel_zones=parallel, farm_file=copy.deepcopy(farm or FARM),
                      api_token="test-token-" + str(time.time_ns()), crops_file=str(ROOT / "data/crops_seed.json"), models_dir=str(tmp_path / "models"),
                      timings=Timings(valve_open_delay_s=0.05, valve_close_delay_s=0.05, pump_ack_timeout_s=0.3, pump_off_retries=2, heartbeat_interval_s=0.1))


@pytest_asyncio.fixture
async def edge(tmp_path):
    timeline: list = []
    e = Edge(make_cfg(tmp_path), bus=RecordingBus(timeline))
    e.timeline = timeline
    orig = e.valves.driver.on_change
    e.valves.driver.on_change = lambda z, o: (timeline.append(("valve_open" if o else "valve_close", z)), orig(z, o))
    e.max_open_seen = 0
    await e.start()
    yield e
    await e.stop()


async def settle(t: float = 0.05):
    await asyncio.sleep(t)


def events(edge, table="security_events", where="1=1"):
    return [dict(r) for r in edge.db.q(f"SELECT * FROM {table} WHERE {where}")]
