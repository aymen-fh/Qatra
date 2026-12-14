"""Edge configuration. Secrets (MQTT password, API token) come from the environment only."""
import json
import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Timings:
    """All in seconds. Defaults are the production values from the spec; tests shrink them."""
    valve_open_delay_s: float = 2.0
    valve_close_delay_s: float = 1.0   # after pump-off ack, before closing the valve
    pump_ack_timeout_s: float = 5.0
    pump_off_retries: int = 3
    heartbeat_interval_s: float = 5.0
    max_clock_skew_s: float = 60.0
    stale_sensor_s: float = 600.0


@dataclass
class EdgeConfig:
    farm_id: str
    gateway_id: str = "gw-1"
    db_path: str = "edge.db"
    simulate_hardware: bool = True
    max_parallel_zones: int = 3   # valves that may run at the same time (one pump feeds them all: its flow is shared)
    tank_min_pct: float = 8.0     # below this fresh tank level irrigation is refused (pump dry-run protection)
    dht_type: str = "DHT11"
    timings: Timings = field(default_factory=Timings)
    farm_file: dict = field(default_factory=dict)  # parsed farm json (zones, devices, valves, pump)
    mqtt_host: str = "localhost"
    mqtt_port: int = 8883
    mqtt_username: str = ""
    mqtt_password: str = ""
    mqtt_ca_file: str = "pki/ca.crt"
    gpio_chip: str = "/dev/gpiochip0"
    gpio_lines: dict[int, int] = field(default_factory=dict)  # relay_channel -> gpio line offset on the chip
    api_token: str = ""
    crops_file: str = "../data/crops_seed.json"
    models_dir: str = "models"
    decision_interval_s: float = 300.0     # spec 4.5: every 5 minutes
    min_confidence: float = 0.6            # below this the FAO rule-based forecast is used instead of the model
    cloud_url: str = ""                    # e.g. https://cloud.example/api/v1 ; empty = fully offline
    cloud_cert: str = "pki/gateway.crt"    # gateway client certificate (mTLS)
    cloud_key: str = "pki/gateway.key"
    cloud_ca: str = "pki/ca.crt"
    sync_interval_s: float = 30.0
    weather_enabled: bool = False           # Open-Meteo rain forecast (needs internet); on by default via env WEATHER_ENABLED
    rain_horizon_h: float = 6.0            # hold automatic irrigation if rain is expected within this many hours
    rain_min_mm: float = 1.0
    irrigation_cooldown_s: float = 7200.0  # no new automatic run within 2 h of the last one (sensor needs time to react)

    @classmethod
    def from_env(cls, farm_json: str | None = None) -> "EdgeConfig":
        path = farm_json or os.getenv("EDGE_FARM_FILE", "config/farm.example.json")
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        gpio = json.loads(os.getenv("VALVE_GPIO_LINES", "{}"))
        return cls(
            farm_id=data["farm_id"], gateway_id=data.get("gateway_id", "gw-1"), db_path=os.getenv("EDGE_DB_PATH", "edge.db"),
            simulate_hardware=os.getenv("SIMULATE_HARDWARE", "true").lower() == "true",
            max_parallel_zones=int(os.getenv("MAX_PARALLEL_ZONES", data.get("max_parallel_zones", 3))), tank_min_pct=float(data.get("tank_min_pct", 8.0)), dht_type=os.getenv("DHT_TYPE", data.get("dht_type", "DHT11")),
            timings=Timings(valve_open_delay_s=float(data.get("valve_open_delay_s", 2.0))), farm_file=data,
            mqtt_host=os.getenv("MQTT_HOST", "localhost"), mqtt_port=int(os.getenv("MQTT_PORT", "8883")),
            mqtt_username=os.getenv("MQTT_USERNAME", ""), mqtt_password=os.getenv("MQTT_PASSWORD", ""),
            mqtt_ca_file=os.getenv("MQTT_CA_FILE", "pki/ca.crt"), gpio_chip=os.getenv("VALVE_GPIO_CHIP", "/dev/gpiochip0"),
            gpio_lines={int(k): int(v) for k, v in gpio.items()}, api_token=os.getenv("EDGE_API_TOKEN", ""),
            cloud_url=os.getenv("CLOUD_URL", ""), cloud_cert=os.getenv("CLOUD_CLIENT_CERT", "pki/gateway.crt"), cloud_key=os.getenv("CLOUD_CLIENT_KEY", "pki/gateway.key"),
            cloud_ca=os.getenv("CLOUD_CA_FILE", "pki/ca.crt"), sync_interval_s=float(os.getenv("SYNC_INTERVAL_S", "30")),
            weather_enabled=os.getenv("WEATHER_ENABLED", "true").lower() == "true", rain_horizon_h=float(os.getenv("RAIN_HORIZON_H", "6")), rain_min_mm=float(os.getenv("RAIN_MIN_MM", "1")),
        )

    def topic(self, *parts: str) -> str:
        return "/".join(("qatra", self.farm_id, *parts))
