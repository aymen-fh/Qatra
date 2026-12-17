import { MongoMemoryServer } from "mongodb-memory-server";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Alert, DailyWaterUsage, Device, IrrigationEvent, IrrigationLine, Pump, SecurityCase, SecurityEvent, SensorReading, Valve } from "../src/models/index.js";
import { InMemoryBus, topicMatches } from "../src/mqtt/bus.js";
import { devTopic } from "../src/mqtt/protocol.js";
import { MqttWorker } from "../src/mqtt/worker.js";
import { SimFieldController } from "../src/sim/controller.js";
import { bearer, call, login, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer, app: FastifyInstance, bus: InMemoryBus, worker: MqttWorker, sim: SimFieldController, farm: string, dev: any;
const clock = { t: Date.now() };
const now = () => clock.t;
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => {
  await resetDb();
  clock.t = Date.now();
  app = await seeded();
  dev = await Device.findOne();
  dev.trust_status = "approved"; await dev.save();
  farm = dev.farm_id;
  bus = new InMemoryBus();
  worker = new MqttWorker({ bus, hub: app.hub, log: app.log, security: app.security, now, ackTimeoutMs: 300, queueTtlS: 120 });
  await worker.ingest.start();
  sim = new SimFieldController(bus, { farm, id: dev.mqtt_client_id, lines: [{ ch: 1, moisture: 40 }, { ch: 2, moisture: 45 }], now });
  await sim.start();
  await bus.idle();
});
afterEach(async () => { await sim.stop(); await app.security.drain(); await app.close(); });

/** Advances the simulated clock in 5 s slices; the server heartbeat keeps flowing unless `hb` is false. */
async function run(sec: number, hb = true): Promise<void> {
  for (let left = sec; left > 0; left -= 5) {
    const dt = Math.min(5, left);
    clock.t += dt * 1000;
    if (hb) { await worker.heartbeat(); await bus.idle(); }
    await sim.advance(dt);
    await bus.idle();
  }
}
const tick = async () => { await worker.executor.tick(); await bus.idle(); };
const lineByCh = async (ch: number) => IrrigationLine.findById((await Valve.findOne({ device_id: dev.id, relay_channel: ch })).line_id);
async function queue(ch: number, litres = 5, extra: Record<string, unknown> = {}) {
  const line = await lineByCh(ch), valve = await Valve.findOne({ line_id: line.id }), pump = await Pump.findOne({ farm_id: farm });
  return IrrigationEvent.create({ line_id: line.id, valve_id: valve.id, pump_id: pump.id, trigger: "manual", planned_volume_l: litres, planned_start: new Date(), status: "queued", ...extra });
}
const ev = async (id: string) => IrrigationEvent.findById(id);

test("topic matching", () => {
  expect(topicMatches("qatra/+/dev/+/ack", "qatra/f1/dev/d1/ack")).toBe(true);
  expect(topicMatches("qatra/+/dev/+/ack", "qatra/f1/dev/d1/cmd")).toBe(false);
  expect(topicMatches("qatra/#", "qatra/a/b")).toBe(true);
});

test("boot gets the config command; telemetry is calibrated, stored and pushed live", async () => {
  expect(bus.published(devTopic(farm, dev.mqtt_client_id, "cmd")).some((c) => c.action === "config" && c.config.channels.length === 2)).toBe(true);
  const line = await lineByCh(1);
  const seen: any[] = [];
  app.hub.subscribe(`line:${line.id}`, (m) => seen.push(m));
  await sim.publishTelemetry(); await bus.idle();
  const rows = await SensorReading.find({ "meta.line_id": line.id });
  expect(rows.length).toBeGreaterThanOrEqual(3);   // soil + temperature + humidity + flow hang on line 1
  const soil = rows.find((r) => r.raw_value != null)!;
  expect(Math.abs(soil.value - 40)).toBeLessThan(0.2);
  expect(soil.quality).toBe("ok");
  expect(seen.some((m) => m.type === "reading" && m.kind === "soil_moisture")).toBe(true);
  expect((await Device.findById(dev.id)).last_seen_at).toBeTruthy();
});

test("untrusted, unknown, cross-farm, malformed, stale and replayed messages are refused and logged", async () => {
  const t = devTopic(farm, dev.mqtt_client_id, "telemetry");
  await bus.publish(devTopic(farm, "ghost-1", "telemetry"), { seq: 1, ts: now() / 1000 });
  await bus.publish(t, Buffer.from("not json"));
  await bus.publish(t, { seq: "x", ts: now() / 1000 });
  await bus.publish(t, { seq: 1, ts: now() / 1000 - 3600 });
  await sim.publishTelemetry(); await bus.idle();
  const n = await SensorReading.countDocuments();
  await bus.publish(t, { seq: 1, ts: now() / 1000 - 5, soil: [{ ch: 1, raw: 2000 }] });   // older than the last accepted ts: replay
  await bus.idle();
  expect(await SensorReading.countDocuments()).toBe(n);
  await bus.publish(devTopic("other-farm", dev.mqtt_client_id, "telemetry"), { seq: 1, ts: now() / 1000 });   // last: the playbook quarantines a device that touches another farm
  await bus.idle(); await app.security.drain();
  const types = (await SecurityEvent.find({ source: "mqtt" })).map((e) => e.event_type);
  expect(types).toEqual(expect.arrayContaining(["mqtt_unknown_client", "mqtt_acl_denied", "invalid_payload", "stale_or_future_timestamp", "replay_detected"]));
  expect((await Device.findById(dev.id)).trust_status).toBe("revoked");
  await Device.updateOne({ _id: dev.id }, { trust_status: "approved" });
  await Device.updateOne({ _id: dev.id }, { trust_status: "pending" });
  await bus.publish(t, { seq: 99, ts: now() / 1000 + 1 }); await bus.idle(); await app.security.drain();
  expect((await SecurityEvent.find({ event_type: "unauthorized_mqtt_client" })).length).toBe(1);
  expect(await SecurityCase.countDocuments({ attack_type: "unauthorized_access", target_ref: dev.id })).toBe(1);
  expect(await SecurityCase.countDocuments({ attack_type: "unauthorized_access", target_ref: "ghost-1" })).toBe(1);
});

test("an impossible sensor jump is stored as suspect and reported as tampering (line goes to safe mode)", async () => {
  await sim.publishTelemetry(); await bus.idle();
  clock.t += 10_000; sim.moisture.set(1, 98);
  await sim.publishTelemetry(); await bus.idle(); await app.security.drain();
  const line = await lineByCh(1);
  expect((await SensorReading.find({ "meta.line_id": line.id, raw_value: { $ne: null } }).sort({ recorded_at: -1 }))[0]?.quality).toBe("suspect");
  expect(await SecurityCase.countDocuments({ attack_type: "sensor_tampering" })).toBe(1);
  expect((await IrrigationLine.findById(line.id)).mode).toBe("manual");
});

test("manual irrigation end to end: API -> queued -> command -> running -> done -> completed, water usage booked", async () => {
  const line = await lineByCh(1);
  const farmer = bearer(await login(app, "farmer"));
  await sim.publishTelemetry(); await bus.idle();
  const r = await call(app, { method: "POST", url: `/lines/${line.id}/irrigate`, headers: farmer, json: { duration_min: 1, confirm: true } });
  expect(r.status).toBe(202);
  await tick();
  let e = await ev(r.body.event_id);
  expect(e.status).toBe("running");
  expect(sim.pumpOn && sim.open.has(1)).toBe(true);
  expect(e.moisture_before).toBeGreaterThan(35);
  expect((await Valve.findOne({ line_id: line.id })).state).toBe("open");
  await run(65); await sim.publishTelemetry(); await bus.idle();
  e = await ev(e.id);
  expect(e.status).toBe("completed");
  expect(e.actual_volume_l).toBeGreaterThan(5);
  expect(e.flow_verified).toBe(true);
  expect(sim.pumpOn).toBe(false);
  expect((await Valve.findOne({ line_id: line.id })).state).toBe("closed");
  expect((await Pump.findOne()).state).toBe("off");
  expect((await DailyWaterUsage.findOne({ line_id: line.id })).volume_l).toBeGreaterThan(5);
});

test("interlock: offline device waits then fails; unapproved device fails at once", async () => {
  await Device.updateOne({ _id: dev.id }, { $unset: { last_seen_at: 1 } });
  const e = await queue(1);
  await tick();
  expect((await ev(e.id)).status).toBe("queued");
  clock.t += 121_000; await tick();
  expect((await ev(e.id)).abort_reason).toBe("device_offline");
  expect(await Alert.countDocuments({ kind: "irrigation_failed" })).toBe(1);
  await Device.updateOne({ _id: dev.id }, { trust_status: "quarantined" });
  const e2 = await queue(2);
  await tick();
  expect((await ev(e2.id)).abort_reason).toBe("device_not_approved");
  expect(sim.pumpOn).toBe(false);
});

test("auto-triggered events do not run on a manual line; the controller refuses unknown channels and bad durations", async () => {
  await Device.updateOne({ _id: dev.id }, { last_seen_at: new Date(now()) });
  const line = await lineByCh(1);
  await IrrigationLine.updateOne({ _id: line.id }, { mode: "manual" });
  const e = await queue(1, 5, { trigger: "ai" });
  await tick();
  expect((await ev(e.id)).abort_reason).toBe("line_not_auto");
  expect(bus.published(devTopic(farm, dev.mqtt_client_id, "cmd")).filter((c) => c.action === "irrigate").length).toBe(0);
  const t = devTopic(farm, dev.mqtt_client_id, "cmd");
  await bus.publish(t, { cmd_id: "x1", action: "irrigate", ch: 9, duration_s: 30, ts: now() / 1000, nonce: "n1" });
  await bus.publish(t, { cmd_id: "x2", action: "irrigate", ch: 1, duration_s: 0, ts: now() / 1000, nonce: "n2" });
  await bus.idle();
  expect(sim.pumpOn).toBe(false);
  expect(bus.published(devTopic(farm, dev.mqtt_client_id, "ack")).filter((a) => a.result === "rejected").map((a) => a.reason)).toEqual(["unknown_channel", "bad_duration"]);
});

test("the controller rejects replayed and stale commands", async () => {
  const t = devTopic(farm, dev.mqtt_client_id, "cmd");
  const c = { cmd_id: "r1", action: "irrigate", ch: 1, duration_s: 30, max_runtime_s: 30, ts: now() / 1000, nonce: "same" };
  await bus.publish(t, c); await bus.idle();
  await bus.publish(t, { ...c, cmd_id: "r2" }); await bus.idle();
  await bus.publish(t, { ...c, cmd_id: "r3", nonce: "fresh", ts: now() / 1000 - 600 }); await bus.idle();
  const acks = bus.published(devTopic(farm, dev.mqtt_client_id, "ack"));
  expect(acks.find((a) => a.cmd_id === "r1")?.result).toBe("ok");
  expect(acks.find((a) => a.cmd_id === "r2")).toMatchObject({ result: "rejected", reason: "stale_or_replayed" });
  expect(acks.find((a) => a.cmd_id === "r3")).toMatchObject({ result: "rejected", reason: "stale_or_replayed" });
});

test("stop: a running event is stopped through the controller", async () => {
  const line = await lineByCh(2), farmer = bearer(await login(app, "farmer"));
  await sim.publishTelemetry(); await bus.idle();
  const r = await call(app, { method: "POST", url: `/lines/${line.id}/irrigate`, headers: farmer, json: { duration_min: 5, confirm: true } });
  await tick();
  expect((await ev(r.body.event_id)).status).toBe("running");
  await run(20);
  expect((await call(app, { method: "POST", url: `/lines/${line.id}/stop`, headers: farmer })).status).toBe(202);
  await tick();
  const e = await ev(r.body.event_id);
  expect(e.status).toBe("aborted");
  expect(e.abort_reason).toBe("stopped_by_user");
  expect(e.actual_volume_l).toBeGreaterThan(1);
  expect(sim.pumpOn).toBe(false);
});

test("a controller that never confirms the stop escalates to a critical alert", async () => {
  const line = await lineByCh(1), farmer = bearer(await login(app, "farmer"));
  await sim.publishTelemetry(); await bus.idle();
  const r = await call(app, { method: "POST", url: `/lines/${line.id}/irrigate`, headers: farmer, json: { duration_min: 5, confirm: true } });
  await tick();
  sim.faults.ignore_stop = true;
  await call(app, { method: "POST", url: `/lines/${line.id}/stop`, headers: farmer });
  for (let i = 0; i < 3; i++) await tick();
  expect((await ev(r.body.event_id)).abort_reason).toBe("stop_no_ack");
  expect(await Alert.findOne({ kind: "pump_fault", severity: "critical" })).toBeTruthy();
  expect((await Pump.findOne()).state).toBe("fault");
});

test("no ack for the command: the event fails and the valve is marked faulty", async () => {
  const e = await queue(1);
  await sim.publishTelemetry(); await bus.idle();
  sim.faults.mute_acks = true;
  await tick();
  expect((await ev(e.id)).abort_reason).toBe("no_ack");
  expect((await Valve.findOne({ relay_channel: 1 })).state).toBe("fault");
});

test("failsafe: no flow stops the pump, aborts the event, alerts; a storm is handed to the rule engine", async () => {
  await sim.publishTelemetry(); await bus.idle();
  sim.faults.no_flow = true;
  for (let i = 0; i < 3; i++) {
    const e = await queue(1, 10);
    await tick();
    expect((await ev(e.id)).status).toBe("running");
    await run(12);
    expect((await ev(e.id)).abort_reason).toBe("failsafe_no_flow");
    expect(sim.pumpOn).toBe(false);
  }
  expect(await Alert.countDocuments({ kind: "no_flow" })).toBe(3);
  await app.security.drain();
  expect((await Pump.findOne()).state).toBe("fault");
  expect(await SecurityCase.countDocuments({ attack_type: "sensor_tampering" })).toBe(1);
});

test("failsafe: heartbeat loss stops irrigation within 15 s of silence", async () => {
  const e = await queue(1, 20);
  await sim.publishTelemetry(); await bus.idle();
  await tick();
  await run(10, true);
  expect(sim.pumpOn).toBe(true);
  await run(20, false);   // the server stops sending heartbeats
  expect(sim.pumpOn).toBe(false);
  expect((await ev(e.id)).abort_reason).toBe("failsafe_heartbeat_lost");
});

test("failsafe: emergency stop aborts the run and blocks new ones; a leak raises a critical alert", async () => {
  await sim.publishTelemetry(); await bus.idle();
  const e = await queue(1, 20); await tick();
  await sim.pressEstop(); await bus.idle();
  expect((await ev(e.id)).abort_reason).toBe("failsafe_estop");
  const e2 = await queue(2);
  await tick();
  expect((await ev(e2.id)).abort_reason).toBe("controller_estop");
  sim.releaseEstop();
  sim.faults.leak = true;                         // water flows while everything is off
  await run(35);
  expect(await Alert.countDocuments({ kind: "leak_detected", severity: "critical" })).toBe(1);
});

test("two lines irrigate in parallel on one pump; the same line twice is refused; the pump stops with the last line", async () => {
  await sim.publishTelemetry(); await bus.idle();
  const a = await queue(1, 5), b = await queue(2, 5);
  await tick();
  expect((await ev(a.id)).status).toBe("running");
  expect((await ev(b.id)).status).toBe("running");
  expect(sim.open.size).toBe(2);
  const c = await queue(1, 5);
  await tick();
  expect((await ev(c.id)).abort_reason).toBe("already_irrigating");
  await run(70);
  expect((await ev(a.id)).status).toBe("completed");
  expect((await ev(b.id)).status).toBe("completed");
  expect(sim.pumpOn).toBe(false);
});

test("offline watchdog raises one alert per silent controller", async () => {
  await Device.updateOne({ _id: dev.id }, { last_seen_at: new Date(now() - 600_000) });
  expect(await worker.watchOffline()).toBe(1);
  expect(await worker.watchOffline()).toBe(0);
  expect(await Alert.countDocuments({ kind: "sensor_offline" })).toBe(1);
});
