# QATRA (قطرة) — Blender Hardware Assembly Project Brief

> **Scope (fixed by the owner): exactly TWO irrigation lines · DHT11 temperature/humidity sensor · a 2-channel relay module.**
> Because a 2-channel relay can only switch the two valves, the **pump is switched by a logic-level MOSFET (Q1)** driven from GPIO25.
> Everything below already reflects this.

> Drop this file into a new project folder. It is the single source of truth for an AI agent that controls Blender
> (Blender MCP or `bpy` scripts) to build an **exploded 3D assembly + wiring diagram + animated explainer** of the Qatra
> smart-irrigation hardware. Follow it literally. Where a dimension is marked `≈`, it is approximate: keep the value as a
> named variable at the top of the script so the user can correct it after measuring the real part.

---

## 0. Mission

Produce, from one Blender file (`qatra_hardware.blend`) and one Python build script (`build_qatra.py`):

1. A **clean 3D model** of every component, at real scale (1 Blender unit = 1 m, parts modelled in mm × 0.001).
2. A **fully wired scene**: every wire is a real curve object, colour-coded, labelled, routed with sensible bends.
3. An **exploded-view animation** (parts fly in and snap onto the base plate, then wires draw themselves).
4. A **signal/power flow animation** (current pulses along wires, water flowing in pipes, relay LEDs clicking, data packets BPI ↔ ESP32).
5. **Still renders** (hero shot, top-down wiring plan, close-ups) and a **labelled schematic overlay** in Arabic + English.
6. A short **assembly guide** (`ASSEMBLY.md`) auto-generated from the same data, so the model and the guide never disagree.

Quality bar: this should look like a premium product explainer — dark studio look, soft rim lights, glossy PCB, neon
accent wires, crisp typography — **not** a flat diagram. Target: Cycles (preview with EEVEE), 4K stills, 1080p60 animation.

---

## 1. System in one paragraph

A **Banana Pi BPI-M5** (indoors, Ethernet only, no GPIO use) is the local server: database, MQTT broker, AI engine, dashboards.
It talks over Wi-Fi/MQTT-TLS to **one ESP32 "field controller"** in an outdoor box. The ESP32 reads two capacitive soil
sensors, a **DHT11** and a flow sensor, switches **two 12 V solenoid valves** through a **2-channel relay**, and switches the **pump** through a **MOSFET driver (Q1)**.
One pump feeds a main pipe → flow sensor → splits into two irrigation lines (line 1 potato, line 2 tomato), one valve per line.
The ESP32 enforces safety locally (no pump without an open valve, no-flow stop, leak detect, heartbeat loss, E-stop).

```
 Internet ⇄ relay VPS (optional)         Farm router (Ethernet)
                │                              │
                └──────────── tunnel ──────────┤
                                               │ RJ45
                                      ┌────────┴────────┐
                                      │  Banana Pi M5   │  server (indoors)
                                      └────────┬────────┘
                                               │ Wi-Fi · MQTT/TLS 8883
                                      ┌────────┴────────┐
                                      │ ESP32 field ctl │  outdoor box
                                      └─┬──┬──┬──┬──┬───┘
              soil1 · soil2 · DHT11 · flow · 2ch relay ──► valve1 + valve2 ;  MOSFET Q1 ──► pump
```

---

## 2. Bill of materials (model every item)

| ID | Part | Qty | Size ≈ (mm) L×W×H | Notes for modelling |
|---|---|---|---|---|
| BPI | Banana Pi BPI-M5 | 1 | 92 × 60 × 20 | Green/black PCB, S905X3 chip with small heatsink, RJ45 + 2 USB-A + HDMI on one edge, 40-pin header along one long edge, microSD slot on the underside. Indoors, on its own plate. |
| ESP | ESP32 DevKit V1 (ESP-WROOM-32, 30/38-pin) | 1 | 51 × 28 × 13 | Black PCB, silver metal-can module with antenna trace end, micro-USB (or USB-C) on the opposite end, EN + BOOT buttons, blue LED. Sits on a **breakout/screw-terminal shield** if you can (cleaner wiring). |
| REL | **2-channel** relay module, 5 V, opto-isolated | 1 | 50 × 38 × 19 | Blue relays ×2, green screw terminals (COM/NO/NC) along one edge, header (GND IN1 IN2 VCC) on the other, JD-VCC jumper, 2 red LEDs. |
| DHT | **DHT11** | 1 | 15.5 × 12 × 5.5 | Blue body with grille. 4 pins (3 used) — or the 3-pin module on a small PCB. Bare 4-pin version: 10 kΩ pull-up between DATA and VCC (the module version already has it). ±2 °C, ±5 %RH. |
| SOIL1, SOIL2 | Capacitive soil moisture sensor v1.2 | 2 | 98 × 23 × 5 | Long black PCB, tapered probe end, white JST cable, AOUT/VCC/GND. Probe end buried in the soil mesh/box. |
| FLOW | YF-S201 water-flow sensor | 1 | 62 × 36 × 31 | White body, red/yellow/black 3-wire lead, G½" threaded ports, arrow showing flow direction. ~450 pulses/L. |
| V1, V2 | 12 V DC solenoid valve, normally closed | 2 | 60 × 40 × 40 | Brass/black body with coil on top, two ½" ports, 2 spade terminals. One per line (**two lines only**). |
| PUMP | DC water pump (submersible or inline) | 1 | 70 × 40 × 40 | **Model is not decided yet** → generic 12 V DC diaphragm pump, `PUMP_GENERIC`, easy to swap. Switched by **Q1**, never powered from ESP32/BPI. Keep it ≤ ~5 A (MOSFET + PSU12 limit). |
| PSU12 | 12 V DC power supply (≥ 3 A) | 1 | 100 × 50 × 30 | Feeds the pump (through Q1) and both valves (through relay CH1/CH2). |
| PSU5 | 5 V USB power supply (≥ 2 A) | 1 | 60 × 30 × 25 | Feeds ESP32 (USB/VIN) and the relay-module VCC. Share GND with PSU12 negative. |
| PSU5B | 5 V / 3 A supply for the BPI-M5 | 1 | 60 × 30 × 25 | Barrel or USB-C as the board requires. Separate from the field box. |
| D1, D2, D3 | 1N4007 flyback diodes | 3 | 5 × 2.7 | Across each solenoid (D1, D2) **and the pump (D3)**: **cathode (band) to +12 V**. |
| Q1 | Logic-level N-MOSFET (IRLZ44N or similar, TO-220) | 1 | 10 × 15 × 4.5 | Low-side switch for the pump: gate ← GPIO25 via 100 Ω, 10 kΩ gate-to-GND pull-down, drain → pump −, source → GND12. Small heatsink tab. |
| RG, RGD | 100 Ω gate resistor + 10 kΩ gate pull-down | 2 | 6 × 2.4 | Part of Q1 driver. |
| R1, R2 | Divider resistors for flow signal | 2 | 6 × 2.4 | 1 kΩ + 2 kΩ (→ 3.33 V) from the 5 V pulse line to GPIO32. |
| RPU | 10 kΩ pull-up | 1 | 6 × 2.4 | DHT11 DATA → 3V3 (bare 4-pin sensor only). |
| ESTOP | Emergency-stop push button (mushroom, NC) | 1 | Ø30 | NC contact in series with the 5 V feed of the relay VCC **and** a second contact (or GPIO27 sense) forcing Q1's gate low, so E-stop kills pump and valves. |
| LED | Status LED + 220 Ω | 1 | Ø5 | Green = OK, red = fault/failsafe. |
| BOX | Outdoor enclosure (IP65) | 1 | 250 × 200 × 100 | Clear lid so the camera can see inside. Cable glands on the bottom face. |
| TANK | Water tank / source | 1 | Ø300 × 400 | Visual only (**no level sensor in this version**). |
| PIPES | ½" tubing / PVC | — | — | Tank → pump → flow sensor → tee → valve 1 / valve 2 → drip lines. |
| ROUTER | Farm router | 1 | 120 × 80 × 30 | Visual only, Ethernet to BPI. |
| SOILBED1/2 | Two soil beds with plants | 2 | 400 × 300 × 150 | Bed 1 potato, bed 2 tomato, each with a drip line and a buried sensor. |

---

## 3. Electrical truth (do not improvise)

### 3.1 Power rails

| Rail | Source | Feeds |
|---|---|---|
| **+12 V / GND12** | PSU12 | Relay COM terminals (V1, V2) and the pump + terminal; flyback diodes; Q1 source |
| **+5 V / GND5** | PSU5 | ESP32 (USB or VIN), relay-module VCC, YF-S201 VCC, status LED |
| **+3V3** | ESP32 on-board regulator | DHT11 VCC, both soil sensors VCC, DHT pull-up (bare 4-pin only) |
| **GND** | **All grounds are joined at one point** (PSU12 −, PSU5 −, ESP32 GND, relay GND, sensors) | |

Draw the common-ground bus as a thick black bar; draw the 12 V and 5 V rails as red bars of different shade. Mark the single star-ground point with a dot.

### 3.2 ESP32 pin map (final — put it in `PIN_MAP` at the top of the script)

| Signal | GPIO | Notes |
|---|---|---|
| Soil moisture — line 1 | **34** | ADC1, input-only |
| Soil moisture — line 2 | **35** | ADC1, input-only |
| DHT11 data | **4** | 10 kΩ pull-up to 3V3 (bare sensor) |
| Flow pulse (YF-S201) | **32** | interrupt; sensor powered at 5 V → **voltage divider** (1 kΩ top / 2 kΩ bottom) |
| **Pump** → MOSFET Q1 gate | **25** | via 100 Ω, 10 kΩ pull-down to GND (pump is OFF at boot/reset) |
| Relay CH1 → **valve line 1** | **26** | IN1 |
| Relay CH2 → **valve line 2** | **33** | IN2 |
| E-stop / status LED | **27 / 2** | optional: E-stop sense on 27 (INPUT_PULLUP), LED on 2 |

Relay logic is configurable active-LOW (default for these modules) / active-HIGH. ESP32 3.3 V logic drives the opto-isolated inputs;
module VCC stays 5 V. The pump MOSFET is **active-HIGH** (GPIO25 HIGH = pump ON). Software-wise the pump is still "relay channel 0" of the field controller; only the hardware driver differs.

### 3.3 Every wire (generate the wires from this table — it is the model's source of truth)

Wire colours: red = +power, black = GND, yellow = signal, green = analog signal, white = data, orange = 12 V switched,
blue = flow signal, purple = relay control, cyan = Ethernet.

| # | From | To | Colour | Gauge/Type |
|---|---|---|---|---|
| W1 | PSU5 +5 V | ESP32 VIN (or USB) | red | 22 AWG |
| W2 | PSU5 GND | ESP32 GND | black | 22 AWG |
| W3 | PSU5 +5 V (through E-stop NC) | REL VCC | red | 22 AWG |
| W4 | PSU5 GND | REL GND | black | 22 AWG |
| W5 | ESP32 GPIO26 | REL IN1 | purple | dupont |
| W6 | ESP32 GPIO33 | REL IN2 | purple | dupont |
| W7 | ESP32 GPIO25 | RG 100 Ω → Q1 gate | purple | dupont |
| W8 | Q1 gate | RGD 10 kΩ → GND | purple | resistor |
| W9 | ESP32 3V3 | SOIL1 VCC | red | dupont |
| W10 | ESP32 GND | SOIL1 GND | black | dupont |
| W11 | SOIL1 AOUT | ESP32 GPIO34 | green | dupont |
| W12 | ESP32 3V3 | SOIL2 VCC | red | dupont |
| W13 | ESP32 GND | SOIL2 GND | black | dupont |
| W14 | SOIL2 AOUT | ESP32 GPIO35 | green | dupont |
| W15 | ESP32 3V3 | DHT11 VCC | red | dupont |
| W16 | ESP32 GND | DHT11 GND | black | dupont |
| W17 | DHT11 DATA | ESP32 GPIO4 | white | dupont |
| W18 | DHT11 DATA ↔ 3V3 | via RPU 10 kΩ (bare sensor) | — | resistor |
| W19 | PSU5 +5 V | FLOW VCC (red lead) | red | 22 AWG |
| W20 | PSU5 GND | FLOW GND (black lead) | black | 22 AWG |
| W21 | FLOW pulse (yellow lead) | R1 1 kΩ → node N → ESP32 GPIO32 | blue | dupont |
| W22 | node N | R2 2 kΩ → GND | blue | resistor |
| W23 | PSU12 +12 V | REL CH1 COM | orange | 18 AWG |
| W24 | REL CH1 NO | V1 coil terminal A | orange | 18 AWG |
| W25 | PSU12 +12 V | REL CH2 COM | orange | 18 AWG |
| W26 | REL CH2 NO | V2 coil terminal A | orange | 18 AWG |
| W27 | PSU12 +12 V | PUMP + | orange | 18 AWG |
| W28 | PUMP − | Q1 drain | orange | 18 AWG |
| W29 | Q1 source | GND12 | black | 18 AWG |
| W30 | GND12 | V1 terminal B | black | 18 AWG |
| W31 | GND12 | V2 terminal B | black | 18 AWG |
| W32 | D1 across V1 (cathode → terminal A, anode → B) | | silver | component |
| W33 | D2 across V2 (same orientation) | | silver | component |
| W34 | D3 across PUMP (cathode → PUMP +, anode → PUMP −) | | silver | component |
| W35 | GND12 ↔ GND5 star point | | black | 18 AWG |
| W36 | E-stop NC contacts: in series with REL VCC feed (W3) and pulling Q1 gate to GND | | red | 22 AWG |
| W37 | BPI RJ45 | ROUTER LAN | cyan | Cat6 |
| W38 | ESP32 ↔ BPI | Wi-Fi + MQTT/TLS (dashed arc, animated packets) | white | wireless |

> Pump note: if the final pump is 5 V, move W27 to the 5 V rail and say so in the on-screen note. Keep the model parametric (`PUMP_VOLTAGE = 12`). The MOSFET must be logic-level (fully on at 3.3 V gate).

### 3.4 Water path (separate pipe objects, blue)

`TANK → PUMP inlet → PUMP outlet → FLOW sensor (arrow matches flow) → TEE → VALVE1 → drip line 1 → SOILBED1`
`                                                              └──────→ VALVE2 → drip line 2 → SOILBED2`  (two lines only)

Pipes are curves with a bevel (Ø12 mm), glossy translucent blue, with an animated "water" texture or particle flow that only plays while the corresponding relays are ON.

---

## 4. Scene layout (coordinates in mm, +X right, +Y away from camera, Z up)

```
Collection hierarchy
QATRA
├── 00_Stage          (floor, backdrop, lights, cameras)
├── 01_Server         BPI, PSU5B, ROUTER, RJ45 cable            at X −450…−250
├── 02_FieldBox       BOX, ESP, REL, PSU5, PSU12, DHT, ESTOP, LED, resistors, diodes   at X −120…+180
├── 03_Hydraulics     TANK, PUMP, FLOW, TEE, V1, V2, pipes      at X +220…+600
├── 04_Garden         SOILBED1, SOILBED2, plants, SOIL1, SOIL2  at X +400…+800, Y +350
├── 05_Wires          one child collection per colour
├── 06_Labels         text objects, leader lines, pin tags (billboards facing the camera)
└── 07_Animation      empties, drivers, helper curves
```

Base plate: a dark anodised aluminium plate `340 × 240 × 4` inside the BOX, with standoffs for ESP32 and relay; the exploded view lifts each part +Z by 120–260 mm in assembly order (§6).

---

## 5. Modelling rules

1. **Real-scale, low-poly + bevel + subdivision where needed.** No downloaded models are required; build from primitives (box, cylinder, bevel, boolean) and add pin headers, screw terminals, silkscreen text.
2. **Silkscreen text on PCBs** using text objects converted to mesh: "ESP-WROOM-32", "IN1/IN2", "COM/NO/NC", "DHT11", "AOUT", "GND/VCC".
3. **Materials (Principled BSDF):** PCB green `#0f5a3b` / black `#111`; solder-mask gloss 0.35; gold pads metallic 1.0 rough 0.25; brass; matte black plastic; clear acrylic lid (transmission 1, IOR 1.45); water = blue transmission 0.9, roughness 0.05.
4. **Wires are curves** (`bpy.data.curves`, type `CURVE`, `bevel_depth` = 0.6 mm signal, 1.1 mm power, `resolution_u=12`), with **Bezier handles auto-routed**: leave the pin vertically, run on 5 mm-spaced "lanes" in the harness channel, bend ≥ 10 mm radius. Never let two wires pass through a part.
5. **Every wire object is named from the table** (`W17_DHT_DATA_GPIO4`) and carries custom properties: `from`, `to`, `colour`, `signal`, `voltage`.
6. **Pin tags:** small rounded labels at every connection (`GPIO34`, `IN1`, `COM`, `NO`, `+12V`, `GATE`, `DRAIN`), always facing the active camera (Track-To constraint).
7. Use **collections + naming prefixes** (`P_` parts, `W_` wires, `L_` labels, `A_` animation helpers). No loose objects at scene root.
8. Keep **one Python build script** that can rebuild everything from scratch: `python build_qatra.py` → `.blend`. Data (BOM, pin map, wire table) lives in dictionaries at the top, not inside functions.

---

## 6. Animations (all at 60 fps; render each as its own scene/camera marker)

| Clip | Frames | What happens |
|---|---|---|
| **A. Exploded assembly** | 1–420 | Parts start floating high and scattered; in order: BOX → plate → ESP32 → relay → PSUs → DHT11 → resistors/MOSFET/diodes → hydraulics (tank, pump, flow, tee, valves) → garden. Each part eases in (`CUBIC`, slight overshoot) and "clicks" with a small camera shake. |
| **B. Wiring draw-on** | 421–780 | Wires appear in the order W1→W38 with a bevel-factor draw-on (`bevel_factor_end` 0→1), pin tags pop in. Power wires first, then signals, then loads. |
| **C. Power-up** | 781–900 | Rails glow: 5 V red pulse, 12 V orange pulse, ESP32 blue LED blinks, the two relay LEDs idle off. |
| **D. Sensor sampling** | 901–1080 | Soil analog waveform climbs along W11/W14 into the ESP32, DHT11 data bits flicker on W17, tiny numbers (`soil 34 %`, `24.3 °C`) float above sensors. |
| **E. Irrigation cycle (line 1)** | 1081–1500 | BPI sends a packet arc → ESP32 → CH1 relay clicks (LED on, contact animates) → V1 opens (plunger lifts) → 2 s later GPIO25 goes HIGH → Q1 turns on → pump spins → water flows in pipes → flow sensor impeller spins, pulses travel W21 → GPIO32 → counter ticks up litres → stop condition → pump OFF → 2 s → valve closes → ACK packet back to BPI. |
| **F. Failsafes** (three short vignettes) | 1501–1800 | (1) **No-flow**: pump on, impeller still, timer 10 s, red LED, all OFF, alert popup. (2) **Heartbeat lost**: heartbeat dots stop, Wi-Fi arc turns red, everything shuts. (3) **E-stop**: mushroom pressed, relay VCC rail goes dark and Q1's gate is pulled low (pump stops). |
| **G. Hero loop** | 1801–2160 | Slow orbit around the finished rig, all labels on, ambient pulses on the rails. |

Drivers/handlers: implement the relay/MOSFET → valve → pump → water chain as **drivers on one `relay_state` custom property per output (`valve1`, `valve2`, `pump`)**, so toggling a property (or keyframing it) animates the whole chain consistently.

---

## 7. Cameras, lighting, render

* **Stage:** dark charcoal infinity cove with a very subtle grid floor, reflective floor (roughness 0.25), vignette in the compositor.
* **Lights:** large soft area key (warm white 4500 K), cyan rim from the left, magenta-ish kicker from the right (low power), plus small emissive strips under the BOX for glow. Wires of the active circuit use emission (strength animated).
* **Cameras:** `CAM_Hero` (35 mm, 3/4 view), `CAM_Top` (orthographic top-down wiring plan), `CAM_Box` (close-up inside the field box), `CAM_Hydraulics`, `CAM_Server`, `CAM_Garden`. Add depth of field on close-ups (f/2.8, focus on the object named in the marker).
* **Render:** Cycles, 256 samples + OpenImageDenoise for stills; EEVEE Next for preview and animation passes. Filmic/AgX "High Contrast". Bloom/glare for emissive wires. Output `/renders/{still|clip}/..`.
* **Compositor:** subtle glare, chromatic aberration 0.002, film grain 0.02, vignette. Export PNG (stills) and H.264 MP4 (clips).

---

## 8. Labels and schematic overlay (bilingual)

* Every part gets a floating label: Arabic **and** English, e.g. `المضخة · Pump`, `صمام الخط 1 · Valve L1`, `حساس التدفق · Flow YF-S201`.
* Use an Arabic-capable font (Noto Sans Arabic / Cairo). Blender's text object needs the font loaded explicitly and **RTL shaping done before** (use `arabic_reshaper` + `python-bidi`, or pre-shape strings in an external step); verify visually.
* **Western digits** (0-9) everywhere.
* Add a legend card (wire colours, voltages) and a pin-map card (the §3.2 table) in the top-down still.
* Title card: **قطرة · Qatra — Secure Smart Irrigation**.

---

## 9. Deliverables (put under `/out`)

1. `qatra_hardware.blend` — the full scene, packed textures, collections as in §4.
2. `build_qatra.py` — rebuilds the scene headless: `blender -b -P build_qatra.py`.
3. `renders/stills/` — `hero.png`, `top_wiring_plan.png`, `field_box_closeup.png`, `hydraulics.png`, `server_corner.png` (4K).
4. `renders/clips/` — `A_assembly.mp4`, `B_wiring.mp4`, `E_irrigation_cycle.mp4`, `F_failsafes.mp4`, `G_hero_loop.mp4`.
5. `wiring_schematic.svg` (or `.png`) — a flat 2-D schematic generated from the same wire table.
6. `ASSEMBLY.md` — numbered build steps with the pin and terminal for each wire, generated from the data tables, plus a checklist: *polarity of flyback diodes, divider on flow signal, common ground, relay active-LOW, never power the pump from the ESP32*.
7. `BOM.csv` — from the BOM table.

## 10. Acceptance checklist (the agent must verify before saying "done")

- [ ] All 38 wires exist, are named per §3.3, and connect the correct two pins (script asserts it against the wire table).
- [ ] No wire intersects a part (raycast check or manual look from the top camera).
- [ ] Flyback diodes D1–D3 oriented cathode → +12 V; flow signal goes through the divider; DHT11 pull-up present (bare sensor); Q1 gate has 100 Ω in series and 10 kΩ pull-down.
- [ ] 12 V and 5 V rails never touch except at the common-ground star point.
- [ ] Relay CH1 = valve 1, CH2 = valve 2; the pump is driven by Q1 on GPIO25. There is no CH3/CH4 and no third line anywhere in the scene.
- [ ] Animation E shows the correct order: valve opens → 2 s → pump ON (Q1) → flow → pump OFF → 2 s → valve closes.
- [ ] Arabic labels are shaped correctly (letters joined, right-to-left) and digits are Western.
- [ ] Hero render is 4K, noise-free, text readable at 50 % zoom.
- [ ] `blender -b -P build_qatra.py` reproduces the file without errors.

---

## 11. How the agent should work

1. Create the data tables (BOM, `PIN_MAP`, `WIRES`, `PIPES`) first and print them as a table to confirm.
2. Build parts one collection at a time; after each, render a quick EEVEE preview and **look at it** before continuing.
3. Add wires only after all parts are placed; route with helper `route(from_pin, to_pin, lane, colour)`.
4. Add animation last; keep every timing in one dictionary (`TIMING = {"valve_open_delay_s": 2, "no_flow_timeout_s": 10, "heartbeat_loss_s": 15}`).
5. Save incrementally (`qatra_v01.blend`, `v02`, …). Never overwrite a good version.
6. If a dimension, pin or voltage here contradicts a real part in front of the user, **stop and ask**, then update the table — the tables are the truth, the model follows them.

### Starter skeleton

```python
import bpy, math
MM = 0.001
PIN_MAP = {"soil1": 34, "soil2": 35, "dht": 4, "flow": 32, "pump_mosfet": 25, "valve1": 26, "valve2": 33}
TIMING  = {"valve_open_delay_s": 2, "no_flow_timeout_s": 10, "heartbeat_loss_s": 15, "leak_s": 30}
COLORS  = {"red": (0.9,0.05,0.05,1), "black": (0.02,0.02,0.02,1), "yellow": (1,0.8,0,1), "green": (0.1,0.8,0.2,1),
           "white": (0.9,0.9,0.9,1), "orange": (1,0.45,0,1), "blue": (0.1,0.4,1,1), "purple": (0.6,0.2,0.9,1), "cyan": (0,0.8,0.9,1)}

def wire(name, pts, colour, radius_mm=0.6):
    cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = radius_mm * MM; cu.resolution_u = 12
    sp = cu.splines.new("BEZIER"); sp.bezier_points.add(len(pts) - 1)
    for p, c in zip(sp.bezier_points, pts):
        p.co = [v * MM for v in c]; p.handle_left_type = p.handle_right_type = "AUTO"
    ob = bpy.data.objects.new(name, cu); bpy.context.collection.objects.link(ob)
    m = bpy.data.materials.new(name + "_mat"); m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = COLORS[colour]
    ob.data.materials.append(m); ob["colour"] = colour
    return ob
```
