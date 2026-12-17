/**
 * Demo data for a presentation (replaces the demo farm's readings, history, predictions and alerts; users, crops and the farm itself are kept).
 *    npm run demo            history only
 *    npm run demo -- --yes   no confirmation prompt
 * The live part comes from the server itself: with SIMULATE_HARDWARE=true a fake ESP32 sends telemetry every few seconds.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { loadConfig } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { localDay } from "./ml/localtime.js";
import { Alert, DailyWaterUsage, Device, Farm, IrrigationEvent, IrrigationLine, MLModel, Notification, Prediction, Pump, Sensor, SensorReading, Valve } from "./models/index.js";
import { seed } from "./services/seed.js";

const cfg = loadConfig();
const pw = { farmer: process.env.SEED_FARMER_PASSWORD, admin: process.env.SEED_ADMIN_PASSWORD, super_admin: process.env.SEED_SUPER_ADMIN_PASSWORD };
await connectDb(cfg.MONGO_URL);
await seed(pw);

if (!process.argv.includes("--yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question("This replaces readings, events, predictions, alerts and notifications of the demo farm. Continue? [y/N] ");
  rl.close();
  if (a.trim().toLowerCase() !== "y") { await disconnectDb(); process.exit(1); }
}

const farm = await Farm.findOne();
const lines = await IrrigationLine.find({ farm_id: farm.id }).sort({ created_at: 1 });
const ctl = await Device.findOne({ farm_id: farm.id });
const pump = await Pump.findOne({ farm_id: farm.id });
const now = Date.now(), H = 3_600_000, tz = farm.timezone ?? "Africa/Tripoli";
const sensor = (line: { id: string }, kind: string) => Sensor.findOne({ line_id: line.id, kind });

// the demo controller is approved so the simulated ESP32 may talk
await Device.updateOne({ _id: ctl.id }, { trust_status: "approved", approved_at: new Date(now) });

// ---------------------------------------------------------------- clean the demo collections
await Promise.all([SensorReading.deleteMany({}), IrrigationEvent.deleteMany({}), DailyWaterUsage.deleteMany({}), Prediction.deleteMany({}), Alert.deleteMany({}), Notification.deleteMany({})]);

// ---------------------------------------------------------------- 3 days of 10-minute readings. Line 1 is kept wet, line 2 dries towards the threshold.
const rows: Record<string, unknown>[] = [];
const [tS, hS] = [await sensor(lines[0], "air_temperature"), await sensor(lines[0], "air_humidity")];
const irrigationsAt: number[][] = [[], []];   // sawtooth: a recent irrigation resets moisture upward
for (let d = 3; d >= 1; d--) irrigationsAt[0]!.push(now - d * 24 * H + 6 * H);
for (let d = 3; d >= 2; d--) irrigationsAt[1]!.push(now - d * 24 * H + 7 * H);
const FIRST = now - 72 * H;
for (let t = FIRST; t <= now; t += 600_000) {
  const hour = ((t / H) + 2) % 24;                                  // Tripoli local hour
  const diurnal = Math.sin(((hour - 9) / 24) * 2 * Math.PI);
  const temp = 24 + 7 * diurnal + Math.sin(t / 5e6), hum = 52 - 16 * diurnal + Math.cos(t / 4e6) * 2;
  rows.push({ recorded_at: new Date(t), meta: { sensor_id: tS.id, line_id: lines[0].id }, value: Math.round(temp * 10) / 10, quality: "ok" });
  rows.push({ recorded_at: new Date(t), meta: { sensor_id: hS.id, line_id: lines[0].id }, value: Math.round(hum * 10) / 10, quality: "ok" });
  for (const [i, line] of lines.entries()) {
    const s = await sensor(line, "soil_moisture");
    const last = [...irrigationsAt[i]!].filter((x) => x <= t).pop() ?? FIRST - 6 * H, since = (t - last) / H;
    const theta = i === 0 ? 93 - 0.55 * since + Math.sin(t / 3e6) : 88 - 0.75 * since + Math.sin(t / 3e6);   // % per hour: line 2 loses water faster
    rows.push({ recorded_at: new Date(t), meta: { sensor_id: s.id, line_id: line.id }, value: Math.round(Math.max(30, Math.min(99, theta)) * 10) / 10, quality: "ok" });
  }
}
await SensorReading.insertMany(rows, { ordered: false });
await Sensor.updateMany({ device_id: ctl.id }, { last_seen_at: new Date(now) });

// ---------------------------------------------------------------- past irrigation events + daily usage
const valves = await Valve.find({ farm_id: farm.id });
let ev = 0;
for (const [i, line] of lines.entries()) {
  const valve = valves.find((v) => v.line_id === line.id)!;
  for (const [n, at] of irrigationsAt[i]!.entries()) {
    const min = 18 + 4 * n, vol = Math.round(min * (line.flow_rate_lpm ?? 5) * 0.97);
    await IrrigationEvent.create({ line_id: line.id, valve_id: valve.id, pump_id: pump.id, trigger: n % 2 ? "schedule" : "ai", planned_start: new Date(at), started_at: new Date(at), ended_at: new Date(at + min * 60_000),
      planned_volume_l: vol, actual_volume_l: vol, duration_s: min * 60, moisture_before: 66 + n, moisture_after: 92, flow_verified: true, status: "completed" });
    await DailyWaterUsage.updateOne({ line_id: line.id, day: localDay(at, tz) }, { $inc: { volume_l: vol, events_count: 1 }, $set: { baseline_l: Math.round(vol * 1.35) } }, { upsert: true });
    ev++;
  }
}

// ---------------------------------------------------------------- models (registered if the exported files exist), then one AI cycle for real predictions
const root = resolve(process.cwd(), "..");
let registered = 0;
for (const [purpose, file, version] of [["irrigation", "ml/irrigation/models/irrigation_rf_v1.model.json", "v1"], ["ids_http", "ml/ids/models/ids_http_v1.json", "v1"], ["ids_flow", "ml/ids/models/ids_flow_v1.json", "v1"]] as const) {
  const abs = resolve(root, file);
  if (!existsSync(abs)) continue;
  const raw = readFileSync(abs), spec = JSON.parse(raw.toString("utf8"));
  await MLModel.findOneAndUpdate({ purpose, version }, { purpose, version, algorithm: spec.kind, file_path: relative(process.cwd(), abs), sha256: createHash("sha256").update(raw).digest("hex"), metrics: spec.metrics ?? null,
    trained_at: spec.trained_at ? new Date(spec.trained_at) : new Date(), is_active: true, deployed_targets: ["local"] }, { upsert: true });
  registered++;
}
let predicted = 0;
if (registered) {
  const { buildApp } = await import("./app.js");
  const app = buildApp({ ...cfg, WEATHER_ENABLED: false });
  await app.ready();
  await app.models.reload();
  predicted = (await app.ai.tick()).filter((r) => r.decision).length;
  await IrrigationEvent.deleteMany({ status: "queued" });   // demo history only: do not leave an AI command waiting for the executor
  await app.close();
}

// ---------------------------------------------------------------- alerts + notifications for the farmer
const a1 = await Alert.create({ farm_id: farm.id, line_id: lines[1].id, kind: "low_moisture", severity: "medium", message_ar: `خط الري "${lines[1].name}" يقترب من حد الجفاف.`, message_en: "Line approaching dryness." });
await Alert.create({ farm_id: farm.id, kind: "heat_wave", severity: "info", message_ar: "🔥 درجات حرارة مرتفعة متوقعة هذا الأسبوع. يُفضَّل الري ليلاً.", message_en: "High temperatures expected." });
await Notification.create({ user_id: farm.owner_id, alert_id: a1.id, title_ar: "قطرة", body_ar: `🌱 خط الري "${lines[1].name}" سيحتاج ري قريباً.`, data: { type: "irrigation_soon", farm_id: farm.id, line_id: lines[1].id }, channel: "in_app", sent_at: new Date(now) });
await Notification.create({ user_id: farm.owner_id, title_ar: "قطرة", body_ar: "💧 اكتمل الري التلقائي لخط الري الأول (18 دقيقة).", data: { type: "irrigation_done", farm_id: farm.id }, channel: "in_app", sent_at: new Date(now - 5 * H) });

console.log(`demo ready: ${rows.length} readings, ${ev} irrigation events, ${predicted} predictions, ${registered} models registered`);
await disconnectDb();
