# Firmware (PlatformIO, Arduino framework, ESP32 DevKitC 38-pin)

- `sensor-node/`: soil moisture + DHT, publishes telemetry. `pump-controller/`: switches the pump relay with failsafes.
- Build: `pio run -d firmware/sensor-node` (needs `certs/ca.pem` = `secrets/pki/ca.crt`, see `make firmware-ca`).
- **Status: written but NOT compiled or flashed yet** (PlatformIO and the boards were not available when this was written). The protocol and failsafe logic they implement are covered by the simulator tests in `edge/tests` (`SimPumpController` mirrors `pump-controller/src/main.cpp`).
- Wiring, provisioning (credentials go into NVS over serial, never into the source) and calibration: `docs/hardware/wiring.md`.
- Optional hardening (documented, not enabled for the demo): flash encryption + secure boot, see https://docs.espressif.com/projects/esp-idf/en/latest/esp32/security/
