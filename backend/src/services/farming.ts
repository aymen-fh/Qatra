/** Operations shared by the farmer routes and the /admin routes (same rules, different actor). */
import type { FastifyInstance } from "fastify";
import { z as zz } from "zod";
import { Crop, Device, Farm, IrrigationEvent, IrrigationLine, Prediction, Pump, Sensor, SensorReading, SoilType, Valve } from "../models/index.js";
import { HttpError } from "../security/errors.js";
import { parse } from "../security/validate.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const ACTIVE = ["queued", "running"];
const COOLDOWN_MS = 30_000;
const MAX_COMMANDS_PER_HOUR = 20;
const SHARED_KINDS = ["air_temperature", "air_humidity", "flow"];   // one DHT11 / flow sensor serves the whole farm
const EFFICIENCY: Record<string, number> = { drip: 0.9, sprinkler: 0.75, surface: 0.6 };
const num = (min: number, max: number) => zz.number().gt(min).lte(max);

const FarmIn = zz.object({
  name: zz.string().min(1).max(200), location_text: zz.string().max(300).nullish(), lat: zz.number().min(-90).max(90).nullish(), lng: zz.number().min(-180).max(180).nullish(),
  area_m2: num(0, 1e8).nullish(), default_soil_type: zz.string().max(20).nullish(), water_source: zz.string().max(100).nullish(),
});
const LineIn = zz.object({
  name: zz.string().min(1).max(200), crop_id: zz.string().min(1), planting_date: zz.coerce.date().nullish(), area_m2: num(0, 1e7), soil_type: zz.string().max(20),
  irrigation_method: zz.enum(["drip", "sprinkler", "surface"]).default("drip"), emitters_count: zz.number().int().gt(0).max(100000).nullish(),
  emitter_lph: num(0, 1000).nullish(), flow_rate_lpm: num(0, 10000).nullish(), moisture_target: zz.number().min(30).max(100).default(90), max_runtime_min: zz.number().int().min(1).max(600).default(60),
});
/** PATCH body. `.partial()` alone would still inject the create defaults (Zod 4), silently resetting method, target and runtime on every edit. */
const LinePatch = LineIn.extend({ irrigation_method: LineIn.shape.irrigation_method.unwrap(), moisture_target: LineIn.shape.moisture_target.unwrap(), max_runtime_min: LineIn.shape.max_runtime_min.unwrap() }).partial();
const Irrigate = zz.object({ duration_min: num(0, 600).optional(), volume_l: num(0, 1e6).optional(), confirm: zz.boolean().default(false) })
  .refine((b) => (b.duration_min === undefined) !== (b.volume_l === undefined), "give exactly one of duration_min or volume_l");

const farmJson = (f: Doc) => ({ id: f.id, name: f.name, location_text: f.location_text ?? null, lat: f.lat ?? null, lng: f.lng ?? null, area_m2: f.area_m2 ?? null,
  default_soil_type: f.default_soil_type, timezone: f.timezone, water_source: f.water_source ?? null });
const predictionJson = (p: Doc) => ({ id: p.id, created_at: p.created_at, decision: p.decision, theta_now: p.theta_now, theta_1h: p.theta_1h, theta_3h: p.theta_3h, theta_6h: p.theta_6h,
  theta_12h: p.theta_12h, theta_crit: p.theta_crit, hours_to_threshold: p.hours_to_threshold, water_need_pct: p.water_need_pct, et0_mm: p.et0_mm, kc: p.kc, etc_mm: p.etc_mm,
  recommended_start_at: p.recommended_start_at, recommended_volume_l: p.recommended_volume_l, recommended_duration_min: p.recommended_duration_min, confidence: p.confidence, used_fallback: p.used_fallback });


const ReadingsQ = zz.object({ from: zz.coerce.date().optional(), to: zz.coerce.date().optional(), interval: zz.enum(["raw", "5m", "1h", "1d"]).default("1h"),
  kind: zz.enum(["soil_moisture", "air_temperature", "air_humidity"]).default("soil_moisture") });
const BUCKETS = { raw: 0, "5m": 300, "1h": 3600, "1d": 86400 } as const;
function explainPrediction(p: Doc): { explanation_ar: string; explanation_en: string } {
  const h = p.hours_to_threshold as number | undefined;
  if (p.decision === "immediate") return { explanation_ar: "رطوبة التربة وصلت إلى الحد الحرج لهذا المحصول، ويُنصح بالري الآن.", explanation_en: "Soil moisture has reached this crop's critical level; irrigate now." };
  if (p.decision === "within_hours") {
    const hh = h != null ? h.toFixed(0) : "عدة";
    return { explanation_ar: `تنخفض رطوبة التربة ومن المتوقع أن تصل إلى الحد الحرج خلال ${hh} ساعات تقريباً.`, explanation_en: `Soil moisture is falling and is expected to reach the critical level in about ${h != null ? h.toFixed(0) : "a few"} hours.` };
  }
  if (p.decision === "postpone_rain") return { explanation_ar: "المطر متوقع قريباً، لذلك يُنصح بتأجيل الري.", explanation_en: "Rain is expected soon, so irrigation is postponed." };
  return { explanation_ar: "رطوبة التربة كافية ولا يُتوقع الوصول إلى الحد الحرج خلال 12 ساعة القادمة.", explanation_en: "Soil moisture is sufficient and is not expected to reach the critical level within 12 hours." };
}

/** Local calendar day (YYYY-MM-DD) and hour in the farm's timezone. */
export function localParts(d: Date, tz: string): { day: string; hour: string } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => f.find((x) => x.type === t)!.value;
  return { day: `${g("year")}-${g("month")}-${g("day")}`, hour: g("hour") };
}

export interface Actor { id: string; role: string }
export { FarmIn, LineIn, farmJson, predictionJson, ACTIVE };

export function farmingOps(app: FastifyInstance) {

  /** Farmers see only their own farms (404, never 403, so ids cannot be probed); admins reach every farm through the /admin routes. */
  async function ownFarm(id: string, actor: Actor): Promise<Doc> {
    const f = await Farm.findById(id);
    if (!f || f.deleted_at || (f.owner_id !== actor.id && actor.role !== "admin")) throw new HttpError(404, "not_found");
    return f;
  }
  async function ownLine(id: string, actor: Actor): Promise<Doc> {
    const z = await IrrigationLine.findById(id);
    if (!z) throw new HttpError(404, "not_found");
    await ownFarm(z.farm_id, actor);
    return z;
  }
  const checkSoil = async (code?: string | null) => { if (code != null && !(await SoilType.exists({ _id: code }))) throw new HttpError(422, "unknown_soil_type"); };
  const checkCrop = async (id?: string | null) => { if (id) { const c = await Crop.findById(id); if (!c || !c.is_active) throw new HttpError(422, "unknown_crop"); } };
  const activeEvent = (lineId: string) => IrrigationEvent.findOne({ line_id: lineId, status: { $in: ACTIVE } });
  const publish = (z: Doc, event: Record<string, unknown>) => { app.hub.publish(`line:${z.id}`, event); app.hub.publish(`farm:${z.farm_id}`, event); };

  // ---------------------------------------------------------------- readings
  async function scopeFilter(kind: string, line: Doc): Promise<Record<string, unknown> | null> {
    if (!SHARED_KINDS.includes(kind)) return { "meta.line_id": line.id };
    const devices = (await Device.find({ farm_id: line.farm_id }).select("_id")).map((d) => d.id);
    const sensors = (await Sensor.find({ device_id: { $in: devices }, kind }).select("_id")).map((s) => s.id);
    return sensors.length ? { "meta.sensor_id": { $in: sensors } } : null;
  }
  async function latestReadings(line: Doc): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const [kind, key] of [["soil_moisture", "soil_moisture_pct"], ["air_temperature", "air_temp_c"], ["air_humidity", "air_humidity_pct"]] as const) {
      const scope = await scopeFilter(kind, line);
      let row: Doc = null;
      if (scope) {
        const sensorIds = SHARED_KINDS.includes(kind) ? null : (await Sensor.find({ line_id: line.id, kind }).select("_id")).map((s) => s.id);
        row = await SensorReading.findOne({ ...scope, ...(sensorIds ? { "meta.sensor_id": { $in: sensorIds } } : {}) }).sort({ recorded_at: -1 }).lean();
      }
      out[key] = row?.value ?? null; out[key + "_at"] = row?.recorded_at ?? null;
      if (kind === "soil_moisture") out.soil_quality = row?.quality ?? null;
    }
    const stamps = ["soil_moisture_pct_at", "air_temp_c_at", "air_humidity_pct_at"].map((k) => out[k] as Date | null).filter(Boolean) as Date[];
    out.updated_at = stamps.length ? new Date(Math.max(...stamps.map((d) => d.getTime()))) : null;
    return out;
  }
  async function lineSummary(z: Doc): Promise<Record<string, unknown>> {
    const [crop, latest, pred, valve, running] = await Promise.all([
      z.crop_id ? Crop.findById(z.crop_id) : null, latestReadings(z), Prediction.findOne({ line_id: z.id }).sort({ created_at: -1 }),
      Valve.findOne({ line_id: z.id }), IrrigationEvent.findOne({ line_id: z.id, status: { $in: ACTIVE } }).sort({ started_at: -1 }),
    ]);
    return {
      id: z.id, farm_id: z.farm_id, name: z.name, mode: z.mode, status: z.status, area_m2: z.area_m2, soil_type: z.soil_type, irrigation_method: z.irrigation_method,
      planting_date: z.planting_date ?? null, moisture_target: z.threshold_pct ?? null, flow_rate_lpm: z.flow_rate_lpm ?? null, emitters_count: z.emitters_count ?? null,
      emitter_lph: z.emitter_lph ?? null, max_runtime_min: z.max_runtime_min,
      crop: crop ? { id: crop.id, code: crop.code, name_ar: crop.name_ar, name_en: crop.name_en } : null,
      theta_crit: pred?.theta_crit ?? z.threshold_pct ?? (crop?.p_fraction != null ? (1 - crop.p_fraction) * 100 : null), latest,
      decision: pred ? predictionJson(pred) : null, valve_state: valve?.state ?? null,
      irrigation: running ? { event_id: running.id, status: running.status, started_at: running.started_at ?? null, planned_volume_l: running.planned_volume_l, trigger: running.trigger } : null,
    };
  }

  // ---------------------------------------------------------------- operations shared by the farmer and admin routes
  const flowFrom = (n?: number | null, lph?: number | null) => (n && lph ? Math.round((n * lph / 60) * 1000) / 1000 : undefined);   // emitters x L/h -> L/min
  const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

  async function patchFarm(actor: Actor, id: string, body: unknown): Promise<Doc> {
    const f = await ownFarm(id, actor);
    const b = parse(FarmIn.partial(), body);
    await checkSoil(b.default_soil_type);
    f.set(clean(b));
    await f.save();
    return f;
  }
  async function deleteFarm(actor: Actor, id: string): Promise<void> {
    const f = await ownFarm(id, actor);
    const lineIds = (await IrrigationLine.find({ farm_id: f.id }).select("_id")).map((l) => l.id);
    if (await IrrigationEvent.exists({ line_id: { $in: lineIds }, status: { $in: ACTIVE } })) throw new HttpError(409, "irrigation_in_progress");
    f.deleted_at = new Date();
    await f.save();
  }
  async function createLine(actor: Actor, farmId: string, body: unknown): Promise<Doc> {
    const f = await ownFarm(farmId, actor);
    const b = parse(LineIn, body);
    await checkCrop(b.crop_id); await checkSoil(b.soil_type);
    if (await IrrigationLine.exists({ farm_id: f.id, name: b.name })) throw new HttpError(409, "line_name_exists");
    const data: Record<string, unknown> = Object.fromEntries(Object.entries(b).filter(([, v]) => v != null));
    data.flow_rate_lpm ??= flowFrom(b.emitters_count, b.emitter_lph);
    return IrrigationLine.create({ ...data, farm_id: f.id, efficiency: EFFICIENCY[b.irrigation_method], mode: "manual", threshold_pct: b.moisture_target });   // new lines start manual until a device is approved
  }
  async function patchLine(actor: Actor, id: string, body: unknown): Promise<Doc> {
    const z = await ownLine(id, actor);
    const b = parse(LinePatch, body) as Record<string, any>;
    if ("crop_id" in b) await checkCrop(b.crop_id);
    if ("soil_type" in b) await checkSoil(b.soil_type);
    if (("emitters_count" in b || "emitter_lph" in b) && !("flow_rate_lpm" in b)) {
      const f = flowFrom(b.emitters_count ?? z.emitters_count, b.emitter_lph ?? z.emitter_lph);
      if (f) b.flow_rate_lpm = f;
    }
    if ("moisture_target" in b) { b.threshold_pct = b.moisture_target; delete b.moisture_target; }
    if (b.irrigation_method) b.efficiency = EFFICIENCY[b.irrigation_method];
    z.set(clean(b));
    await z.save();
    return z;
  }
  async function deleteLine(actor: Actor, id: string): Promise<void> {
    const z = await ownLine(id, actor);
    if (await activeEvent(z.id)) throw new HttpError(409, "irrigation_in_progress");
    await IrrigationEvent.deleteMany({ line_id: z.id });
    await z.deleteOne();
  }
  async function setMode(actor: Actor, id: string, body: unknown): Promise<Doc> {
    const z = await ownLine(id, actor);
    z.mode = parse(zz.object({ mode: zz.enum(["auto", "manual", "off"]) }), body).mode;   // reaches the gateway with the next config pull
    await z.save();
    return z;
  }

  async function readings(z: Doc, query: unknown): Promise<Record<string, unknown>> {
    const q = parse(ReadingsQ, query);
    const to = q.to ?? new Date(), from = q.from ?? new Date(to.getTime() - 86_400_000);
    if (from >= to || to.getTime() - from.getTime() > 92 * 86_400_000) throw new HttpError(422, "invalid_range");
    const scope = await scopeFilter(q.kind, z);
    const sensorIds = (await Sensor.find({ kind: q.kind, ...(SHARED_KINDS.includes(q.kind) ? {} : { line_id: z.id }) }).select("_id")).map((s) => s.id);
    const rows = scope ? await SensorReading.find({ ...scope, "meta.sensor_id": { $in: sensorIds }, quality: { $ne: "invalid" }, recorded_at: { $gte: from, $lte: to } }).sort({ recorded_at: 1 }).limit(200_000).lean() : [];
    const step = BUCKETS[q.interval];
    let points: Record<string, unknown>[];
    if (step === 0) points = rows.slice(-5000).map((r) => ({ t: r.recorded_at, v: r.value }));
    else {
      const acc = new Map<number, number[]>();
      for (const r of rows) { const k = Math.floor(r.recorded_at.getTime() / 1000 / step) * step; (acc.get(k) ?? acc.set(k, []).get(k)!).push(r.value); }
      points = [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ t: new Date(k * 1000), v: Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100, min: Math.min(...v), max: Math.max(...v) }));
    }
    return { line_id: z.id, kind: q.kind, interval: q.interval, from, to, points };
  }

  // ---------------------------------------------------------------- recommendation & water usage
  async function latestPrediction(lineId: string): Promise<Doc> {
    const pr = await Prediction.findOne({ line_id: lineId }).sort({ created_at: -1 });
    if (!pr) throw new HttpError(404, "no_prediction");
    return pr;
  }
  async function recommendation(z: Doc): Promise<Record<string, unknown>> {
    const pr = await latestPrediction(z.id);
    return { ...predictionJson(pr), ...explainPrediction(pr), source: pr.used_fallback ? "rule_fallback" : "ai_model" };
  }
  async function waterUsage(f: Doc, query: unknown): Promise<Record<string, unknown>> {
      const { period } = parse(zz.object({ period: zz.enum(["day", "week", "month"]).default("week") }), query);
      const tz = f.timezone || "Africa/Tripoli";
      const hourly = period === "day", n = hourly ? 24 : period === "week" ? 7 : 30;
      const now = new Date();
      const keys: string[] = [];   // bucket labels, oldest first, in farm-local time
      for (let i = n - 1; i >= 0; i--) {
        const t = new Date(now.getTime() - i * (hourly ? 3_600_000 : 86_400_000)), p = localParts(t, tz);
        keys.push(hourly ? `${p.day}T${p.hour}:00` : p.day);
      }
      const since = new Date(now.getTime() - n * (hourly ? 3_600_000 : 86_400_000));
      const lines = new Map<string, Doc>((await IrrigationLine.find({ farm_id: f.id })).map((l) => [l.id, l]));
      const evs = await IrrigationEvent.find({ line_id: { $in: [...lines.keys()] }, status: { $in: ["completed", "aborted"] }, started_at: { $gte: since } });
      const series = new Map(keys.map((k) => [k, 0])), perLine = new Map<string, number>();
      for (const e of evs) {
        const vol = e.actual_volume_l ?? (e.status === "completed" ? e.planned_volume_l ?? 0 : 0);
        const p = localParts(e.started_at, tz), key = hourly ? `${p.day}T${p.hour}:00` : p.day;
        if (series.has(key)) series.set(key, series.get(key)! + vol);
        perLine.set(e.line_id, (perLine.get(e.line_id) ?? 0) + vol);
      }
      const total = [...series.values()].reduce((a, b) => a + b, 0);
      let baseline: number | null = null;   // fixed daily schedule that replaces each day's crop water use (ETc / efficiency x area), ASSUMPTIONS #29
      if (!hourly) {
        const preds = await Prediction.aggregate([{ $match: { line_id: { $in: [...lines.keys()] }, created_at: { $gte: since }, etc_mm: { $ne: null } } }, { $group: { _id: "$line_id", avg: { $avg: "$etc_mm" } } }]);
        if (preds.length) baseline = Math.round(preds.reduce((s, r) => s + (r.avg * (lines.get(r._id)?.area_m2 ?? 0)) / (lines.get(r._id)?.efficiency || 0.9) * n, 0) * 10) / 10;
      }
      const r1 = (v: number) => Math.round(v * 10) / 10;
      return { period, unit: "L", total_l: r1(total), events: evs.length, baseline_l: baseline, saved_l: baseline != null ? r1(Math.max(0, baseline - total)) : null,
        series: keys.map((k) => ({ t: k, liters: r1(series.get(k)!) })),
        by_line: [...perLine.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => ({ line_id: id, name: lines.get(id)?.name, liters: r1(v) })) };
  }

  /** A queued event IS the command: the MQTT executor (step 7) sends it to the field controller and moves it to running -> completed. */
  async function irrigate(actor: Actor, lineId: string, body: unknown): Promise<Record<string, unknown>> {
    const z = await ownLine(lineId, actor);
    const b = parse(Irrigate, body);
    if (!b.confirm) throw new HttpError(422, "confirmation_required");
    if (z.mode === "off") throw new HttpError(409, "line_off");
    if (!z.flow_rate_lpm) throw new HttpError(422, "flow_rate_unknown");
    const minutes = b.duration_min ?? b.volume_l! / z.flow_rate_lpm;
    if (minutes > z.max_runtime_min) throw new HttpError(422, "exceeds_max_runtime");
    const now = new Date();
    if (await IrrigationEvent.countDocuments({ trigger: "manual", triggered_by_user: actor.id, created_at: { $gte: new Date(now.getTime() - 3_600_000) } }) >= MAX_COMMANDS_PER_HOUR) throw new HttpError(429, "too_many_commands");
    const last = await IrrigationEvent.findOne({ line_id: z.id, trigger: "manual" }).sort({ created_at: -1 });
    if (last && now.getTime() - last.created_at.getTime() < COOLDOWN_MS) throw new HttpError(429, "too_soon");
    if (await activeEvent(z.id)) throw new HttpError(409, "already_irrigating");
    const [valve, pump] = await Promise.all([Valve.findOne({ line_id: z.id }), Pump.findOne({ farm_id: z.farm_id })]);
    if (!valve || !pump) throw new HttpError(409, "no_valve_or_pump");   // the line is not wired to a field controller yet
    const ev = await IrrigationEvent.create({ line_id: z.id, valve_id: valve.id, pump_id: pump.id, trigger: "manual", triggered_by_user: actor.id, planned_start: now,
      planned_volume_l: Math.round(minutes * z.flow_rate_lpm * 10) / 10, status: "queued" });
    publish(z, { type: "irrigation", line_id: z.id, event_id: ev.id, status: "queued" });
    return { command_id: ev.id, event_id: ev.id, status: "queued", duration_min: Math.round(minutes * 100) / 100, planned_volume_l: ev.planned_volume_l };
  }
  async function stop(actor: Actor, lineId: string): Promise<Record<string, unknown>> {
    const z = await ownLine(lineId, actor);
    const ev = await activeEvent(z.id);
    if (!ev) throw new HttpError(409, "not_irrigating");
    // queued: never reached the controller, so just cancel. running: the executor sees `stop_requested`, sends `stop` and closes the event
    const res = ev.status === "queued"
      ? await IrrigationEvent.updateOne({ _id: ev.id, status: "queued" }, { status: "aborted", abort_reason: "cancelled_by_user" })
      : await IrrigationEvent.updateOne({ _id: ev.id, status: "running" }, { abort_reason: "stop_requested" });
    if (res.modifiedCount !== 1) throw new HttpError(409, "not_irrigating");   // the executor moved it between our read and write
    publish(z, { type: "irrigation", line_id: z.id, event_id: ev.id, status: "stopping" });
    return { event_id: ev.id, status: "stopping" };
  }

  return { ownFarm, ownLine, checkSoil, checkCrop, activeEvent, publish, scopeFilter, latestReadings, lineSummary, patchFarm, deleteFarm, createLine, patchLine, deleteLine, setMode, readings, latestPrediction, recommendation, waterUsage, irrigate, stop };
}
