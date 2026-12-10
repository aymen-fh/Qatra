import sys
import types

import httpx
import pytest

from qatra_edge.app import create_api
from qatra_edge.valves import GatewayGpioValveDriver
from tests.conftest import settle


@pytest.fixture
def api(edge):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=create_api(edge)), base_url="http://edge")


async def test_health_is_open_but_control_needs_the_token(edge, api):
    assert (await api.get("/health")).json()["status"] == "ok"
    for method, path in (("get", "/status"), ("post", "/emergency-stop"), ("post", "/zones/zone-1/stop")):
        assert (await getattr(api, method)(path)).status_code == 401
        assert (await getattr(api, method)(path, headers={"X-Edge-Token": "wrong"})).status_code == 401


async def test_api_refuses_to_run_without_a_configured_token(edge, api):
    edge.cfg.api_token = ""
    assert (await api.get("/status", headers={"X-Edge-Token": ""})).status_code == 503


async def test_manual_irrigation_and_emergency_stop_via_api(edge, api):
    h = {"X-Edge-Token": edge.cfg.api_token}
    r = await api.post("/zones/zone-1/irrigate", json={"duration_min": 5}, headers=h)
    assert r.status_code == 202
    await settle(0.4)
    assert (await api.get("/status", headers=h)).json()["valves_open"] == ["zone-1"]
    assert (await api.post("/zones/zone-1/irrigate", json={"duration_min": 5}, headers=h)).status_code == 409
    assert (await api.post("/emergency-stop", headers=h)).json() == {"emergency_stop": True}
    s = (await api.get("/status", headers=h)).json()
    assert s["valves_open"] == [] and s["emergency_stop"] is True
    assert (await api.post("/zones/zone-1/irrigate", json={"duration_min": 5}, headers=h)).status_code == 409
    assert (await api.post("/emergency-reset", headers=h)).json() == {"emergency_stop": False}
    assert (await api.post("/zones/zone-1/irrigate", json={"duration_min": 0}, headers=h)).status_code == 422


def _fake_gpiod(v2: bool):
    log = []
    m = types.ModuleType("gpiod")
    if v2:
        m.line = types.SimpleNamespace(Direction=types.SimpleNamespace(OUTPUT="out"), Value=types.SimpleNamespace(ACTIVE=1, INACTIVE=0))
        m.LineSettings = lambda direction, output_value: ("settings", output_value)

        class Req:
            def set_value(self, off, v):
                log.append((off, v))
        m.request_lines = lambda path, consumer, config: (log.append(("init", {k: v[1] for k, v in config.items()})), Req())[1]
    else:
        m.LINE_REQ_DIR_OUT = "out"

        class Line:
            def __init__(self, off): self.off = off
            def request(self, consumer, type, default_val): log.append(("init", self.off, default_val))
            def set_value(self, v): log.append((self.off, v))
        m.Chip = lambda path: types.SimpleNamespace(get_line=lambda off: Line(off))
    return m, log


@pytest.mark.parametrize("v2", [True, False])
def test_gpio_driver_active_low_levels_for_libgpiod_v1_and_v2(monkeypatch, v2):
    mod, log = _fake_gpiod(v2)
    monkeypatch.setitem(sys.modules, "gpiod", mod)
    d = GatewayGpioValveDriver("/dev/gpiochip0", {"z1": (7, True), "z2": (9, False)})
    init = log[0] if v2 else None
    if v2:
        assert init[1] == {7: 1, 9: 0}  # start CLOSED: active-low line high, active-high line low
    else:
        assert ("init", 7, 1) in log and ("init", 9, 0) in log
    log.clear()
    d.set("z1", True)
    d.set("z2", True)
    d.set("z1", False)
    assert log == [(7, 0), (9, 1), (7, 1)]  # open an active-low relay = drive LOW
