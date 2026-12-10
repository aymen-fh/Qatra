"""Valve drivers (pluggable) + ValveBank which owns valve state and the valve/pump interlock rules."""
from abc import ABC, abstractmethod


class InterlockError(RuntimeError):
    pass


class ValveDriver(ABC):
    @abstractmethod
    def set(self, zone_id: str, open_: bool) -> None: ...
    def close_all(self) -> None: ...


class SimValveDriver(ValveDriver):
    """Fake GPIO for SIMULATE_HARDWARE=true; optional world hook lets the simulator react to valve changes."""

    def __init__(self, on_change=None):
        self.state: dict[str, bool] = {}
        self.on_change = on_change

    def set(self, zone_id: str, open_: bool) -> None:
        self.state[zone_id] = open_
        if self.on_change:
            self.on_change(zone_id, open_)

    def close_all(self) -> None:
        for z in list(self.state):
            self.set(z, False)


class GatewayGpioValveDriver(ValveDriver):
    """Relay board on the Banana Pi header through libgpiod (never RPi.GPIO). Supports python3-gpiod 1.x (Debian 12) and 2.x.
    `lines` maps zone_id -> (line_offset, active_low). Find offsets on the board with `gpioinfo`; they depend on the OS image."""

    def __init__(self, chip_path: str, lines: dict[str, tuple[int, bool]]):
        import gpiod  # only exists on the gateway
        self.gpiod, self.lines, self._v1 = gpiod, lines, not hasattr(gpiod, "request_lines")
        if self._v1:
            chip = gpiod.Chip(chip_path)
            self._req = {}
            for zone, (off, active_low) in lines.items():
                ln = chip.get_line(off)
                ln.request(consumer="qatra-valve", type=gpiod.LINE_REQ_DIR_OUT, default_val=1 if active_low else 0)  # start CLOSED
                self._req[zone] = ln
        else:
            cfg = {off: gpiod.LineSettings(direction=gpiod.line.Direction.OUTPUT,
                                           output_value=gpiod.line.Value.ACTIVE if active_low else gpiod.line.Value.INACTIVE)
                   for off, active_low in lines.values()}
            self._req = gpiod.request_lines(chip_path, consumer="qatra-valve", config=cfg)

    def set(self, zone_id: str, open_: bool) -> None:
        off, active_low = self.lines[zone_id]
        level = (not open_) if active_low else open_  # active-low relay: logic 0 energises the coil
        if self._v1:
            self._req[zone_id].set_value(1 if level else 0)
        else:
            self._req.set_value(off, self.gpiod.line.Value.ACTIVE if level else self.gpiod.line.Value.INACTIVE)

    def close_all(self) -> None:
        for z in self.lines:
            self.set(z, False)


class Esp32ValveDriver(ValveDriver):
    """Placeholder so valves can move to an ESP32 later without touching the decision engine."""

    def set(self, zone_id: str, open_: bool) -> None:
        raise NotImplementedError("Esp32ValveDriver is not implemented yet (valves are on the gateway relay board)")


class ValveBank:
    """Single place that tracks valve state. Rule: a valve may only be closed after the pump is off (unless forced)."""

    def __init__(self, driver: ValveDriver, zone_ids: list[str], db=None):
        self.driver, self.db = driver, db
        self.open: set[str] = set()
        self.zone_ids = zone_ids
        self.pump_is_on = lambda: False  # wired by the controller
        for z in zone_ids:  # fail-safe: every valve is driven CLOSED at start-up, whatever state the relays were left in
            driver.set(z, False)

    def open_valve(self, zone_id: str) -> None:
        self.driver.set(zone_id, True)
        self.open.add(zone_id)
        self._persist(zone_id, "open")

    def close_valve(self, zone_id: str, force: bool = False) -> None:
        # invariant: the pump never runs against closed valves, so the LAST open valve may only close after pump-off
        if self.pump_is_on() and not force and self.open <= {zone_id}:
            raise InterlockError("refusing to close the last open valve while the pump is running")
        self.driver.set(zone_id, False)
        self.open.discard(zone_id)
        self._persist(zone_id, "closed")

    def any_open(self) -> bool:
        return bool(self.open)

    def _persist(self, zone_id: str, state: str) -> None:
        if self.db:
            import time
            self.db.x("UPDATE valves SET state=?, last_changed_at=? WHERE zone_id=?", (state, time.time(), zone_id))
