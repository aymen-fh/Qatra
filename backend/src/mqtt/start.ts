import type { FastifyInstance } from "fastify";
import { Device, Sensor, SensorReading, Valve } from "../models/index.js";
import { InMemoryBus, MqttBus, type Bus } from "./bus.js";
import { MqttWorker } from "./worker.js";
import { SimFieldController } from "../sim/controller.js";

/** Starts the MQTT worker next to the API: a real broker when MQTT_URL is set, else (SIMULATE_HARDWARE=true) an in-process bus with a fake ESP32. */
export async function startMqtt(app: FastifyInstance): Promise<{ worker: MqttWorker; bus: Bus; sim?: SimFieldController; stop: () => Promise<void> } | null> {
  const cfg = app.config;
  let bus: Bus;
  if (cfg.MQTT_URL) bus = new MqttBus({ url: cfg.MQTT_URL, username: cfg.MQTT_USERNAME, password: cfg.MQTT_PASSWORD, caPath: cfg.MQTT_CA_PATH, clientId: "qatra-server" });
  else if (cfg.SIMULATE_HARDWARE) bus = new InMemoryBus();
  else return null;
  const worker = new MqttWorker({ bus, hub: app.hub, log: app.log, security: app.security, maxSkewS: cfg.MQTT_MAX_SKEW_S, heartbeatS: cfg.HEARTBEAT_INTERVAL_S });
  await worker.start();
  let sim: SimFieldController | undefined;
  if (!cfg.MQTT_URL && cfg.SIMULATE_HARDWARE) {   // demo only: the fake controller is auto-approved so the simulated farm works out of the box
    const dev = await Device.findOne({ type: "field_controller" });
    if (dev) {
      if (dev.trust_status === "pending") { dev.trust_status = "approved"; dev.approved_at = new Date(); await dev.save(); }
      const valves = await Valve.find({ device_id: dev.id });
      // continue from the last stored soil reading (so demo history and the live simulation join up); a fresh DB starts at 40/45 %
      const start = async (v: { line_id: string; relay_channel: number }): Promise<number> => {
        const s = await Sensor.findOne({ line_id: v.line_id, kind: "soil_moisture" });
        const last = s ? await SensorReading.findOne({ "meta.sensor_id": s.id, quality: "ok" }).sort({ recorded_at: -1 }).lean() : null;
        return last ? last.value : 35 + v.relay_channel * 5;
      };
      sim = new SimFieldController(bus, { farm: dev.farm_id, id: dev.mqtt_client_id, lines: await Promise.all(valves.map(async (v) => ({ ch: v.relay_channel, moisture: await start(v) }))) });
      await sim.start();
      sim.runRealtime(1000, 10);
      app.log.warn("SIMULATE_HARDWARE: fake ESP32 field controller running in-process (demo only)");
    }
  }
  return { worker, bus, sim, stop: async () => { await worker.stop(); await sim?.stop(); await bus.close(); } };
}
