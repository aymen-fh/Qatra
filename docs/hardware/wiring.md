# Wiring, power, provisioning and calibration (demo scale, 5 V)

> Written from the parts in `hardware.md`. **Nothing here has been wired or tested on real hardware yet.** Check every pin against your actual board before powering up.

## Architecture
```mermaid
flowchart LR
  subgraph Field
    SN1["ESP32 sensor node (zone 1)\nsoil probe + DHT11"] 
    SN2["ESP32 sensor node (zone 2)"]
    PC["ESP32 pump controller\n+ relay + button + LED"]
  end
  subgraph BPI["Banana Pi BPI-M5 (edge gateway)"]
    MQ["Mosquitto :8883 TLS"]
    ED["qatra_edge (ingest, irrigation, API)"]
    GP["GPIO header (libgpiod)"]
  end
  RB["Relay board 5 V\n(1 channel per valve)"]
  V1["Valve zone 1 (12 V NC)"]
  V2["Valve zone 2 (12 V NC)"]
  P["Pump 5 V"]
  SN1 -- "MQTT/TLS Wi-Fi" --> MQ
  SN2 -- "MQTT/TLS Wi-Fi" --> MQ
  MQ <--> ED
  PC <-- "cmd / ack / heartbeat" --> MQ
  ED --> GP --> RB --> V1 & V2
  PC -- relay --> P
```
Water path: tank → pump → manifold → valve per zone → drip lines (→ optional flow sensor on the common line).

## 1. Sensor node (ESP32 DevKitC 38-pin) — one per zone
| Pin | Goes to | Notes |
|---|---|---|
| GPIO34 | Soil probe analog out (AO) | **ADC1** (GPIO32–39 only; ADC2 is unusable with Wi-Fi). Input-only pin |
| GPIO25 | Soil probe VCC | Powered only while measuring (the probe looks resistive: constant DC corrodes it) |
| GPIO4 | DHT11 DATA | 10 k pull-up to 3V3 if the module has none |
| 3V3 | DHT11 VCC | |
| GND | Soil GND, DHT GND | |
| USB 5 V | power | 5 V adapter or power bank |

Use 3.3 V for the probe's signal side. If the probe is fed from 3V3 its AO swings 0–3.3 V, safe for the ADC. Never feed 5 V logic into an ESP32 pin.

## 2. Pump controller (ESP32)
| Pin | Goes to | Notes |
|---|---|---|
| GPIO26 | Relay IN | `RELAY_ACTIVE_LOW=1` (most modules). The pin is driven OFF first thing at boot |
| GPIO27 | Push button to GND | manual override: toggles the pump for 30 s max (priming/testing, no dry-run protection!) |
| GPIO2 | LED (onboard) | on = pump on, slow blink = offline |
| GPIO35 | Water level sensor signal (S) | **ADC1**, input-only. Analog level-sensor module in the tank; read every 10 s as `tank_raw` |
| GPIO32 | Water level sensor + (VCC) | Powered only while measuring (the exposed traces corrode under constant DC); `-` to GND. Calibrate: note the raw value with the sensor dry-in-air/empty tank (`empty_raw`) and fully submerged (`full_raw`) and set them as the pump's `tank_calib` |
| 5 V (VIN) | relay module VCC | |
| GND | relay GND | common ground |

Relay contacts: `COM` ← pump supply +5 V, `NO` → pump +. Pump − goes straight to the supply −. Use **normally open** so a dead controller means pump off.

## 3. Banana Pi BPI-M5 → valve relays
Pick free GPIO header pins (3.3 V logic), one per valve relay channel. The line numbers depend on the OS image: run `gpioinfo` on the board, note the chip (`/dev/gpiochipN`) and the line offset of each header pin, then:
```
VALVE_GPIO_CHIP=/dev/gpiochip0
VALVE_GPIO_LINES={"1": <offset for channel 1>, "2": <offset for channel 2>}
```
Relay VCC ← 5 V, GND ← GND (common). Valve contacts: 12 V supply + → relay COM, NO → valve +, valve − → supply −. Put a **flyback diode** across each valve coil (cathode to +). **The valves are 12 V**: they need their own 12 V adapter (the 5 V rail cannot open them). Never power a valve or pump from a GPIO pin or from the BPI's 5 V pin if you want it to survive.

Relay channels needed = zones + 0 on the gateway (the pump relay lives on the pump ESP32). With a single relay today: run **one zone** (set `max_parallel_zones` irrelevant) or buy a 4-channel board.

## 4. Optional flow sensor YF-S401 (0.3–6 L/min)
On the common line after the pump. Red → 5 V, black → GND, yellow (pulse) → a GPIO through a **voltage divider** (e.g. 10 k + 20 k: 5 V → 3.3 V). Not wired in firmware yet; until then the volume is estimated as flow rate × time (see `actual_volume_l`).

## 5. Power
| Rail | Supplies | Notes |
|---|---|---|
| 5 V / 2 A USB | each ESP32 (separate adapters or one hub) | |
| 5 V (≥1 A, separate) | pump + relay boards | pump inrush can reset an ESP32 sharing the rail |
| 12 V / 1 A | valves | up to 3 valves open together by default (`max_parallel_zones=3`, env `MAX_PARALLEL_ZONES`); one pump feeds them all, so its flow is shared between the open valves (each zone gets less than its rated flow). Set it to 1 for a weak pump |
| 5 V / 3 A USB-C | Banana Pi | |
All grounds joined at one point.

## 6. Provisioning (credentials never go in source)
Flash the firmware, open the serial monitor (115200) and type:
```
set ssid <wifi name>        set wpass <wifi password>
set host <gateway ip/host>  set port 8883
set dev qatra-sn-1          set mpass <password from scripts/mqtt/add_device.sh>
set farm farm-demo          set zone zone-1        (sensor node only)
reboot
```
The device id must equal the MQTT username (the broker uses it as the client id, which the ACL patterns rely on). Get the broker CA with `scripts/pki/make_ca.sh` and copy `secrets/pki/ca.crt` to `firmware/*/certs/ca.pem`.

## 7. Soil sensor calibration (per sensor, per soil)
Goal: 0 % = wilting point, 100 % = field capacity.
1. Serial: `read` prints the current raw value (do it ~20 times, take the median).
2. **Dry point (`dry`)**: probe in air-dry soil from the zone (a practical stand-in for the wilting point at demo scale).
3. **Wet point (`wet`)**: soak the soil, let it drain ~1 h (field capacity), insert the probe, median raw.
4. `set dry <raw>` and `set wet <raw>` on the node, and put the same numbers in `soil_calib` of the gateway's farm file (the gateway recomputes the % from the raw value, so the gateway numbers are the ones that count).
5. Re-check after a week: resistive probes drift as they corrode.
