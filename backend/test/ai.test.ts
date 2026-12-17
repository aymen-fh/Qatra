import { copyFileSync, appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Alert, IrrigationEvent, IrrigationLine, MLModel, Notification, Prediction, Sensor, SensorReading, SecurityEvent, WeatherForecast, Farm } from "../src/models/index.js";
import { AiEngine, pickStart } from "../src/services/ai-engine.js";
import { OpenMeteoProvider, WeatherService, type DayPoint, type HourPoint, type WeatherProvider } from "../src/services/weather.js";
import { loadConfig } from "../src/config.js";
import { bearer, call, loginSuperAdmin, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

const ROOT = join(process.cwd(), "..");
const IRR = join(ROOT, "ml/irrigation/models/irrigation_rf_v1.model.json");
let mongo: MongoMemoryServer, app: FastifyInstance, ai: AiEngine, weather: WeatherService, stub: Stub, farm: any, line: any;
const clock = { t: Date.now() };
const now = () => clock.t;

class Stub implements WeatherProvider {
  fail = false; rain = 0; calls = 0; tmax = 30; tmin = 18;
  async fetch(): Promise<{ hourly: HourPoint[]; daily: DayPoint[] }> {
    this.calls++;
    if (this.fail) throw new Error("offline");
    const base = Math.floor(clock.t / 3_600_000) * 3_600_000;
    const hourly = Array.from({ length: 72 }, (_, i): HourPoint => ({ at: new Date(base + i * 3_600_000), temp_c: 24, humidity_pct: 50, wind_ms: 2, rain_mm: i >= 1 && i <= 3 ? this.rain / 3 : 0, rain_prob_pct: this.rain ? 80 : 5, et0_mm: 0.2, solar_mj: 1 }));
    const day0 = new Date(Math.floor(clock.t / 86_400_000) * 86_400_000);
    const daily = [0, 1, 2].map((d): DayPoint => ({ at: new Date(day0.getTime() + d * 86_400_000), temp_max_c: this.tmax, temp_min_c: this.tmin, rain_mm: this.rain, rain_prob_pct: this.rain ? 80 : 5, et0_mm: 5 }));
    return { hourly, daily };
  }
}

beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => {
  await resetDb();
  clock.t = Date.now();
  app = await seeded({ EVIDENCE_DIR: join(process.cwd(), "test", ".tmp", `ev-${Date.now()}`), FORENSICS_KEY_PATH: join(process.cwd(), "test", ".tmp", "fk.b64") });
  stub = new Stub();
  weather = new WeatherService(app.config, app.log, stub, now);
  ai = new AiEngine({ cfg: app.config, log: app.log, hub: app.hub, models: app.models, weather, now });
  farm = await Farm.findOne();
  line = await IrrigationLine.findOne({ name: "خط 1 — بطاطا" });
  await IrrigationLine.updateOne({ _id: line.id }, { mode: "auto", planting_date: new Date(now() - 30 * 86_400_000) });
  line = await IrrigationLine.findById(line.id);
});
afterEach(async () => { await app.security.drain(); await app.close(); });

const sensor = (kind: string) => Sensor.findOne({ line_id: line.id, kind });
/** `values` = soil moisture by hours ago (e.g. {0: 40, 1: 42, 3: 45, 6: 50}); air readings every 30 min for 24 h unless `air` is false. */
async function feed(values: Record<number, number>, o: { air?: boolean; quality?: string; ageMin?: number } = {}) {
  const s = await sensor("soil_moisture"), ts = await sensor("air_temperature"), hs = await sensor("air_humidity"), rows: any[] = [];
  const at = (h: number, extraMin = 0) => new Date(now() - h * 3_600_000 - extraMin * 60_000);
  for (const [h, v] of Object.entries(values)) rows.push({ recorded_at: at(+h, h === "0" ? o.ageMin ?? 0 : 0), meta: { sensor_id: s!.id, line_id: line.id }, value: v, quality: h === "0" ? o.quality ?? "ok" : "ok" });
  if (o.air !== false) for (let i = 0; i < 48; i++) {
    rows.push({ recorded_at: at(i / 2), meta: { sensor_id: ts!.id, line_id: line.id }, value: 24 + 6 * Math.sin(i / 8), quality: "ok" }, { recorded_at: at(i / 2), meta: { sensor_id: hs!.id, line_id: line.id }, value: 45 + 10 * Math.cos(i / 8), quality: "ok" });
  }
  await SensorReading.insertMany(rows);
}
const dry = { 0: 30, 1: 31, 3: 34, 6: 38 }, wet = { 0: 97, 1: 97, 3: 98, 6: 98 };
const withModel = async () => {
  await MLModel.create({ purpose: "irrigation", version: "v1", algorithm: "irrigation_rf", file_path: IRR, sha256: createHash("sha256").update(readFileSync(IRR)).digest("hex"), is_active: true, trained_at: new Date() });
  await app.models.reload();
};

test("Open-Meteo response is parsed; refresh caches hourly + daily; a failure keeps the cache and never throws", async () => {
  const body = { hourly: { time: [1_800_000_000, 1_800_003_600], temperature_2m: [20, 21], relative_humidity_2m: [50, 55], wind_speed_10m: [3, 4], precipitation: [0, 1.5], precipitation_probability: [10, 90], et0_fao_evapotranspiration: [0.1, 0.2], shortwave_radiation: [100, 200] },
    daily: { time: [1_799_971_200], temperature_2m_max: [31], temperature_2m_min: [19], precipitation_sum: [1.5], precipitation_probability_max: [90], et0_fao_evapotranspiration: [5.2] } };
  const p = new OpenMeteoProvider("http://x", (async () => new Response(JSON.stringify(body))) as never);
  const w = await p.fetch(32.9, 13.2);
  expect(w.hourly[1]).toMatchObject({ rain_mm: 1.5, rain_prob_pct: 90, temp_c: 21 });
  expect(w.daily[0]!.temp_max_c).toBe(31);
  expect(await weather.refresh(farm, true)).toBe(true);
  expect(await WeatherForecast.countDocuments({ farm_id: farm.id, granularity: "hourly" })).toBe(72);
  expect(await WeatherForecast.countDocuments({ farm_id: farm.id, granularity: "daily" })).toBe(3);
  await weather.refresh(farm, true);
  expect(await WeatherForecast.countDocuments({ farm_id: farm.id })).toBe(75);   // upserted, not duplicated
  expect(await weather.refresh(farm)).toBe(false);                               // throttled
  stub.fail = true;
  expect(await weather.refresh(farm, true)).toBe(false);
  expect(weather.lastError).toContain("offline");
  expect(await weather.freshness(farm.id)).not.toBeNull();                       // old cache still usable
  clock.t += 25 * 3_600_000;
  expect(await weather.freshness(farm.id)).toBeNull();                           // > 24 h: no forecast information
  expect(await weather.rainExpected(farm.id)).toBeNull();
});

test("rain expectation uses probability and the horizon; heat/frost/rain alerts fire once per day", async () => {
  stub.rain = 6;
  await weather.refresh(farm, true);
  const r = await weather.rainExpected(farm.id, 6, 1);
  expect(r!.mm).toBeGreaterThanOrEqual(5.9);
  expect(r!.starts_in_h).toBeLessThanOrEqual(2);
  expect(await weather.rainExpected(farm.id, 6, 50)).toBeNull();
  stub.rain = 0; await WeatherForecast.deleteMany({}); stub.tmax = 43; stub.tmin = 1; stub.rain = 12;
  await weather.refresh(farm, true);
  expect((await weather.alerts(farm)).sort()).toEqual(["frost", "heat_wave", "rain_expected"]);
  expect(await weather.alerts(farm)).toEqual([]);
  expect(await Notification.countDocuments({ "data.type": "weather" })).toBe(3);
});

test("pickStart never schedules in 11:00-16:00 and prefers the latest slot before the crossing", () => {
  const utc = (h: number) => Date.UTC(2026, 5, 10, h - 2, 0);   // Tripoli = UTC+2
  const s = pickStart(utc(10), utc(20), "Africa/Tripoli");
  const lh = new Date(s + 2 * 3_600_000).getUTCHours();
  expect(lh).toBeGreaterThanOrEqual(18);
  expect(lh).toBeLessThan(21);
  expect(s).toBeLessThanOrEqual(utc(20) - 15 * 60_000);
  expect(pickStart(utc(10), utc(14), "Africa/Tripoli")).toBe(utc(10));   // no slot fits before the crossing: water now
});

test("dry line: decision, Arabic reasons, queued AI event; the executor-facing event is complete", async () => {
  await withModel();
  await feed(dry);
  const r = await ai.decideLine(line, farm);
  expect(r.decision).toBe("immediate");
  const pred = await Prediction.findById(r.prediction_id);
  expect(pred.features.reasons.length).toBeGreaterThanOrEqual(3);
  expect(pred.features.weather_source).toBe("sensors");
  expect(pred.model_id).toBe("v1");
  expect(r.action).toBe("irrigate");
  const ev = await IrrigationEvent.findOne({ line_id: line.id });
  expect(ev).toMatchObject({ trigger: "ai", status: "queued", prediction_id: pred.id });
  expect(ev.planned_volume_l).toBeGreaterThan(0);
  expect(ev.planned_volume_l).toBeLessThanOrEqual(line.flow_rate_lpm * 60 + 0.1);   // never above the line's max runtime
  expect(await Notification.countDocuments({ "data.type": "irrigation_started" })).toBe(1);
  const again = await ai.decideLine(line, farm);   // a queued/running event blocks a second one
  expect(await IrrigationEvent.countDocuments({ line_id: line.id })).toBe(1);
  expect(again.reason).toBe("already_irrigating");
});

test("without a model (or with too little history) the FAO rule is used and flagged", async () => {
  await feed(dry);
  const r = await ai.evaluate(line, farm);
  expect(r.used_fallback).toBe(true);
  expect(r.features.fallback_reason).toBe("no_model");
  expect(r.decision).toBe("immediate");
  await withModel();
  await SensorReading.deleteMany({});
  await feed({ 0: 30 }, { air: false });   // no 1 h / 3 h history, no air data
  const r2 = await ai.evaluate(line, farm);
  expect(r2.features.fallback_reason).toBe("not_enough_history");
  expect(r2.features.weather_source).toBe("climate_normals");
});

test("a wet line needs nothing", async () => {
  await withModel();
  await feed(wet);
  const r = await ai.decideLine(line, farm);
  expect(r.decision).toBe("no_need");
  expect(r.action).toBe("none");
  expect(await IrrigationEvent.countDocuments()).toBe(0);
});

test("rain: postponed when it arrives before the crossing; a critically dry line is watered anyway; the next cycle re-evaluates", async () => {
  await feed({ 0: 60, 1: 60.2, 3: 60.6, 6: 61.2 });
  const probe = await ai.evaluate(line, farm);
  const crit = probe.theta_crit;
  await SensorReading.deleteMany({});
  stub.rain = 9; await weather.refresh(farm, true);
  const near = { 0: crit - 2, 1: crit - 1.8, 3: crit - 1.2, 6: crit - 0.5 };
  await feed(near);
  const r = await ai.decideLine(line, farm);
  expect(r.decision).toBe("postpone_rain");
  expect(r.rain_expected_mm).toBeGreaterThan(5);
  expect(await IrrigationEvent.countDocuments()).toBe(0);
  expect(await Notification.countDocuments({ "data.type": "irrigation_postponed_rain" })).toBe(1);
  await ai.decideLine(line, farm);
  expect(await Notification.countDocuments({ "data.type": "irrigation_postponed_rain" })).toBe(1);   // no spam
  await SensorReading.deleteMany({});
  await feed({ 0: crit - 25, 1: crit - 24, 3: crit - 22, 6: crit - 19 });
  expect((await ai.decideLine(line, farm)).action).toBe("irrigate");   // critical moisture ignores rain
  await IrrigationEvent.deleteMany({});
  stub.rain = 0; await WeatherForecast.deleteMany({}); await weather.refresh(farm, true);   // the rain did not come
  await SensorReading.deleteMany({});
  await feed(near);
  expect((await ai.decideLine(line, farm)).decision).toBe("immediate");
});

test("lines that are manual/off/safe-mode, silent or untrusted get no automatic irrigation", async () => {
  await feed(dry);
  await IrrigationLine.updateOne({ _id: line.id }, { mode: "manual" });
  expect((await ai.evaluate(await IrrigationLine.findById(line.id), farm)).reason).toBe("mode_manual");
  await IrrigationLine.updateOne({ _id: line.id }, { mode: "auto", status: "safe_mode" });
  expect((await ai.evaluate(await IrrigationLine.findById(line.id), farm)).reason).toBe("status_safe_mode");
  await IrrigationLine.updateOne({ _id: line.id }, { status: "normal" });
  await SensorReading.deleteMany({});
  await feed(dry, { quality: "suspect" });
  expect((await ai.evaluate(line, farm)).reason).toBe("sensor_untrusted");
  expect(await Alert.countDocuments({ kind: "abnormal_value" })).toBe(1);
  await ai.evaluate(line, farm);
  expect(await Alert.countDocuments({ kind: "abnormal_value" })).toBe(1);   // one alert per 6 h
  await SensorReading.deleteMany({});
  await feed(dry, { ageMin: 30 });
  expect((await ai.evaluate(line, farm)).reason).toBe("sensor_offline");
  expect(await Alert.countDocuments({ kind: "sensor_offline" })).toBe(1);
});

test("cooldown after a recent irrigation", async () => {
  await feed(dry);
  await IrrigationEvent.create({ line_id: line.id, valve_id: "v", pump_id: "p", trigger: "ai", status: "completed", started_at: new Date(now() - 40 * 60_000), ended_at: new Date(now() - 30 * 60_000), actual_volume_l: 50 });
  const r = await ai.evaluate(line, farm);
  expect(r.action).toBe("none");
  expect(r.reason).toBe("cooldown");
});

test("IDS: the registered HTTP model is used (hash verified), the flow model classifies flows, a tampered file is refused", async () => {
  const sa = bearer(await loginSuperAdmin(app));
  const tmp = join(process.cwd(), "test", ".tmp", "models");
  mkdirSync(tmp, { recursive: true });
  const files = { http: join(tmp, "ids_http.json"), flow: join(tmp, "ids_flow.json") };
  copyFileSync(join(ROOT, "ml/ids/models/ids_http_v1.json"), files.http); copyFileSync(join(ROOT, "ml/ids/models/ids_flow_v1.json"), files.flow);
  const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
  const h = await MLModel.create({ purpose: "ids_http", version: "v1", algorithm: "http_tfidf_lr", file_path: files.http, sha256: sha(files.http), is_active: false });
  const f = await MLModel.create({ purpose: "ids_flow", version: "v1", algorithm: "flow_rf", file_path: files.flow, sha256: sha(files.flow), is_active: false });
  expect((await call(app, { method: "POST", url: `/security/models/ids/${h.id}/activate`, headers: sa })).status).toBe(200);
  expect((await call(app, { method: "POST", url: `/security/models/ids/${f.id}/activate`, headers: sa })).status).toBe(200);
  expect(app.models.http).not.toBeNull();
  expect(app.models.flow).not.toBeNull();
  const farmer = await call(app, { method: "POST", url: "/auth/login", json: { email: "farmer@example.com", password: "Farmer-Pass-123" } });
  await call(app, { method: "GET", url: "/farms?q=%27%20OR%201%3D1--%20", ip: "203.0.113.9", headers: bearer(farmer.body) });
  await app.security.drain();
  const det = (await call(app, { method: "GET", url: "/security/detections", headers: sa })).body.items;
  expect(det.some((d: any) => d.label === "sql_injection" && ["http_model", "signature"].includes(d.detector))).toBe(true);
  await app.security.onFlow({ duration_s: 3, src_pkts: 3, dst_pkts: 1, src_bytes: 180, dst_bytes: 60, pkts_per_s: 1.3, bytes_per_s: 80, mean_pkt_size: 60, syn_ratio: 0.95, rst_ratio: 0.7, unique_dst_ports: 90, flows_from_src: 120, dst_port_is_mqtt: 0, dst_port_is_http: 0, failed_auth_ratio: 0 }, "203.0.113.20", "mqtt");
  await app.security.drain();
  const flow = (await call(app, { method: "GET", url: "/security/detections?label=port_scan", headers: sa })).body.items;
  expect(flow[0].detector).toBe("flow_model");
  appendFileSync(files.http, " ");   // tamper
  await app.models.reload();
  expect(app.models.http).toBeNull();
  expect(app.models.errors.ids_http).toBe("model_hash_mismatch");
  expect(await SecurityEvent.countDocuments({ event_type: "model_integrity_failure" })).toBe(1);
});
