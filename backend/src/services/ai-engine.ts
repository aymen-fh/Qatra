/**
 * Irrigation decision engine (spec 4.5). Every AI_INTERVAL_MIN minutes, per `auto` line: build the feature vector, forecast soil moisture (RF model, or the FAO rule when
 * the model is missing / low-confidence / has too little history), classify no_need | within_hours | immediate | postpone_rain, plan volume + duration, record a Prediction
 * with Arabic reasons, notify the owner, and queue an IrrigationEvent (the MQTT executor runs it).
 * Safety rules are enforced HERE, after the model: they cannot be bypassed by a model output.
 */
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import { Alert, Crop, Device, Farm, IrrigationEvent, IrrigationLine, Notification, Prediction, Pump, Sensor, SensorReading, Valve } from "../models/index.js";
import * as fao from "../ml/fao.js";
import { buildFeatures, CLIMATE, decide, FEATURES, hoursToThreshold, ruleForecast, type FeatureInput } from "../ml/features.js";
import { fromLocal, localParts } from "../ml/localtime.js";
import type { ModelRegistry } from "../ml/registry.js";
import type { Hub } from "./hub.js";
import { sendPush } from "./push.js";
import type { WeatherService } from "./weather.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const WINDOWS: [number, number][] = [[5, 8], [18, 21]];          // preferred local hours: early morning and evening (less evaporation); 11:00-16:00 is never used
const HEAT_WINDOWS: [number, number][] = [[3, 6], [19, 22]];     // hot day (Tmax >= HEAT_DAY_C): cooler, night-side windows
const HEAT_DAY_C = 36, LEAD_H = 0.25, RENOTIFY_MS = 6 * 3600_000, COOLDOWN_MS = 2 * 3600_000, STALE_SENSOR_S = 600, RAIN_OVERRIDE_PTS = 5;
const ar = (h: number) => { const n = Math.max(1, Math.round(h)); return n === 1 ? "ساعة" : n === 2 ? "ساعتين" : n <= 10 ? `${n} ساعات` : `${n} ساعة`; };

/** Latest start (UTC ms) inside a preferred window that is still before the crossing minus a lead; none fits -> start now. */
export function pickStart(now: number, cross: number, tz: string, windows: [number, number][] = WINDOWS): number {
  let best: number | null = null;
  const l = localParts(now, tz);
  for (let day = 0; day < 3; day++) {
    const base = { year: l.year, month: l.month, day: l.day + day };
    for (const [a, b] of windows) {
      const ws = fromLocal({ ...base, hour: a, minute: 0 }, tz), we = fromLocal({ ...base, hour: b, minute: 0 }, tz);
      const lo = Math.max(ws, now), hi = Math.min(we, cross - LEAD_H * 3600_000);
      if (lo <= hi && (best === null || hi > best)) best = hi;
    }
  }
  return best ?? now;
}

export interface AiDeps { cfg: Config; log: FastifyBaseLogger; hub: Hub; models: ModelRegistry; weather: WeatherService; now?: () => number }

export class AiEngine {
  private now: () => number;
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private d: AiDeps) { this.now = d.now ?? Date.now; }

  start(): void { this.timer = setInterval(() => void this.tick().catch((e) => this.d.log.error({ err: String(e) }, "ai tick failed")), this.d.cfg.AI_INTERVAL_MIN * 60_000); this.timer.unref(); }
  stop(): void { if (this.timer) clearInterval(this.timer); }

  private pub(line: Doc, msg: Record<string, unknown>): void { this.d.hub.publish(`line:${line.id}`, msg); this.d.hub.publish(`farm:${line.farm_id}`, msg); }
  private async once(farmId: string, lineId: string, kind: string): Promise<boolean> {   // one alert/notification per kind per line per 6 h
    return !(await Alert.exists({ farm_id: farmId, line_id: lineId, kind, created_at: { $gte: new Date(this.now() - RENOTIFY_MS) } }));
  }
  private async notify(farm: Doc, kind: string, ar: string, en: string, line?: Doc): Promise<void> {
    await Notification.create({ user_id: farm.owner_id, title_ar: "قطرة", body_ar: ar, title_en: "Qatra", body_en: en, data: { type: kind, farm_id: farm.id, line_id: line?.id }, channel: "in_app", sent_at: new Date(this.now()) });
    await sendPush(this.d.log, farm.owner_id, ar).catch(() => undefined);
  }
  private async recentNotice(farm: Doc, line: Doc, kind: string): Promise<boolean> {   // true when a notice of this kind was already sent in the last 6 h
    return !!(await Notification.exists({ user_id: farm.owner_id, "data.type": kind, "data.line_id": line.id, created_at: { $gte: new Date(this.now() - RENOTIFY_MS) } }));
  }

  private async series(sensorId: string, since: number, quality?: string): Promise<{ v: number; t: number }[]> {
    const rows = await SensorReading.find({ "meta.sensor_id": sensorId, recorded_at: { $gte: new Date(since) }, ...(quality ? { quality } : {}) }).sort({ recorded_at: 1 }).lean();
    return rows.map((r) => ({ v: r.value, t: r.recorded_at.getTime() }));
  }
  private nearest(rows: { v: number; t: number }[], target: number, tol = 20 * 60_000): number | null {
    let best: { v: number; t: number } | null = null;
    for (const r of rows) if (Math.abs(r.t - target) <= tol && (!best || Math.abs(r.t - target) < Math.abs(best.t - target))) best = r;
    return best ? best.v : null;
  }

  // ------------------------------------------------------------------ evaluation (no decisions executed here)
  async evaluate(line: Doc, farm: Doc): Promise<Record<string, any>> {   // eslint-disable-line @typescript-eslint/no-explicit-any
    const now = this.now(), out: Record<string, any> = { line_id: line.id, ts: now };   // eslint-disable-line @typescript-eslint/no-explicit-any
    const skip = (reason: string) => ({ ...out, action: "skip", reason });
    if (line.mode !== "auto") return skip(`mode_${line.mode}`);
    if (line.status !== "normal") return skip(`status_${line.status}`);          // safe_mode / fault: a human decides
    const cropDoc = line.crop_id ? await Crop.findById(line.crop_id) : null;
    if (!cropDoc || cropDoc.p_fraction == null) return skip("unknown_crop");
    const crop = fao.cropFromDoc(cropDoc);
    const soil = await Sensor.findOne({ line_id: line.id, kind: "soil_moisture", active: true });
    if (!soil) return skip("no_sensor");
    const last = await SensorReading.findOne({ "meta.sensor_id": soil.id, quality: { $ne: "invalid" } }).sort({ recorded_at: -1 }).lean();
    if (!last) return skip("no_data");
    const ageS = (now - last.recorded_at.getTime()) / 1000;
    if (ageS > STALE_SENSOR_S) {
      if (await this.once(farm.id, line.id, "sensor_offline")) {
        const m = Math.floor(ageS / 60);
        await Alert.create({ farm_id: farm.id, line_id: line.id, kind: "sensor_offline", severity: "medium", message_ar: `⚠️ حساس الرطوبة في خط الري "${line.name}" لا يرسل بيانات منذ ${m} دقيقة.`, message_en: `Soil sensor of "${line.name}" silent for ${m} min.` });
      }
      return skip("sensor_offline");
    }
    if (last.quality !== "ok") {   // suspect readings never drive automatic irrigation
      if (await this.once(farm.id, line.id, "abnormal_value"))
        await Alert.create({ farm_id: farm.id, line_id: line.id, kind: "abnormal_value", severity: "high", message_ar: `⚠️ قراءات حساس خط الري "${line.name}" غير موثوقة: أُوقف الري التلقائي له مؤقتاً.`, message_en: "Untrusted sensor values: automatic irrigation paused." });
      return skip("sensor_untrusted");
    }
    const tz = farm.timezone ?? "Africa/Tripoli", local = localParts(now, tz);
    const th = last.value;
    const hist = await this.series(soil.id, now - 7 * 3600_000, "ok");
    const th1 = this.nearest(hist, now - 3600_000), th3 = this.nearest(hist, now - 3 * 3600_000), th6 = this.nearest(hist, now - 6 * 3600_000);

    // ---- air readings of the farm's controller(s); few/none -> weather cache -> climate normals
    const devIds = (await Device.find({ farm_id: farm.id }).select("_id")).map((d) => d.id);
    const [tSens, hSens] = await Promise.all([Sensor.findOne({ device_id: { $in: devIds }, kind: "air_temperature" }), Sensor.findOne({ device_id: { $in: devIds }, kind: "air_humidity" })]);
    const airT = tSens ? await this.series(tSens.id, now - 86400_000, "ok") : [], airH = hSens ? await this.series(hSens.id, now - 86400_000, "ok") : [];
    const weatherFallback = airT.length < 6 || airH.length < 6;
    let tx: number, tn: number, rhm: number, tempNow: number, humNow: number, t6: number, h6: number, forecastEt0: number | null = null, source = "sensors";
    if (weatherFallback) {
      const est = await this.d.weather.todayEstimate(farm);
      const [cx, cn, cr] = CLIMATE[local.month]!;
      if (est) { tx = est.tmax; tn = est.tmin; rhm = est.rhmin ?? cr; forecastEt0 = est.et0; source = "forecast"; } else { tx = cx; tn = cn; rhm = cr; source = "climate_normals"; }
      tempNow = (tx + tn) / 2; humNow = 60; t6 = tempNow; h6 = 60;
    } else {
      const tail = (rows: { v: number; t: number }[]) => { const w = rows.filter((r) => r.t >= now - 6 * 3600_000).map((r) => r.v); return w.length ? w : [rows[rows.length - 1]!.v]; };
      const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      tx = Math.max(...airT.map((r) => r.v)); tn = Math.min(...airT.map((r) => r.v)); rhm = Math.min(...airH.map((r) => r.v));
      tempNow = airT[airT.length - 1]!.v; humNow = airH[airH.length - 1]!.v; t6 = mean(tail(airT)); h6 = mean(tail(airH));
      forecastEt0 = (await this.d.weather.todayEstimate(farm))?.et0 ?? null;
    }
    const prevEv = await IrrigationEvent.findOne({ line_id: line.id, ended_at: { $exists: true }, status: { $in: ["completed", "aborted"] } }).sort({ ended_at: -1 });
    const planting = fao.parseDate(line.planting_date);
    const fi: FeatureInput = { nowLocal: local, lat: farm.lat ?? 32.9, soilType: line.soil_type ?? farm.default_soil_type ?? "medium", crop, planting, thetaNow: th, theta1hAgo: th1, theta3hAgo: th3, theta6hAgo: th6,
      tempNow, humNow, tempMean6h: t6, humMean6h: h6, tmax24h: tx, tmin24h: tn, rhMin24h: rhm, hoursSinceIrrigation: prevEv ? (now - prevEv.ended_at.getTime()) / 3600_000 : null,
      lastIrrigationLM2: prevEv && line.area_m2 ? (prevEv.actual_volume_l ?? 0) / line.area_m2 : 0, moistureMinOverride: null };
    const { vec, ctx } = buildFeatures(fi), crit = ctx.theta_crit;

    // ---- forecast: model first, FAO rule when it is missing / unsure / has no history
    const model = this.d.models.irrigation;
    let forecast: number[] | null = null, confidence: number | null = null, fallback = true, why: string | null = "no_model";
    if (model && th1 !== null && th3 !== null) {
      try {
        const pred = model.predict(vec);
        forecast = pred.theta;
        const dec = decide(th, crit, forecast);                       // FAO threshold rule applied to the model's forecast (hybrid)
        confidence = pred.proba[dec] ?? 0;
        fallback = confidence < this.d.cfg.AI_MIN_CONFIDENCE; why = fallback ? "low_confidence" : null;
      } catch (e) { why = `model_error: ${(e as Error).message}`.slice(0, 120); }   // a broken model must never stop irrigation decisions
    } else if (model) why = "not_enough_history";
    if (fallback || !forecast) { forecast = ruleForecast(th, ctx); confidence = null; }
    let decision: string = decide(th, crit, forecast);
    const hours = hoursToThreshold(th, crit, forecast);

    // ---- plan
    const pump = await Pump.findOne({ farm_id: farm.id });
    const maxMin = Math.min(line.max_runtime_min ?? 60, pump?.max_runtime_min ?? 60);
    const target = line.threshold_pct ?? 90;
    const plan = fao.irrigationPlan(th, target, ctx.taw, line.area_m2 ?? 0, line.flow_rate_lpm ?? null, line.irrigation_method ?? "drip", line.efficiency, maxMin);
    const heatDay = tx >= HEAT_DAY_C;
    let start: number | null = null;
    if (decision === "immediate") start = now;
    else if (decision === "within_hours") start = pickStart(now, now + hours! * 3600_000, tz, heatDay ? HEAT_WINDOWS : WINDOWS);

    // ---- rain: hold only when rain is likely AND arrives before the zone would cross the threshold; a critically dry line is watered anyway
    const rain = await this.d.weather.rainExpected(farm.id);
    let postponed = false;
    if (rain && (decision === "immediate" || decision === "within_hours")) {
      const arrivesInTime = decision === "immediate" ? th >= crit - RAIN_OVERRIDE_PTS : rain.starts_in_h <= (hours ?? 0);
      if (arrivesInTime) { postponed = true; decision = "postpone_rain"; }
    }
    const fresh = await this.d.weather.freshness(farm.id);
    const reasons: string[] = [
      `الرطوبة الحالية ${th.toFixed(0)}% والحد الحرج ${crit.toFixed(0)}%.`,
      hours === 0 ? "الرطوبة وصلت الحد الحرج الآن." : hours != null ? `يُتوقع بلوغ الحد الحرج بعد نحو ${ar(hours)}.` : "لا يُتوقع بلوغ الحد الحرج خلال 12 ساعة.",
      fallback ? `استُخدمت قاعدة FAO (${why === "no_model" ? "لا يوجد نموذج" : why === "low_confidence" ? "ثقة النموذج منخفضة" : why === "not_enough_history" ? "السجل غير كافٍ" : "خطأ في النموذج"}).` : "التوقع من نموذج Random Forest ثم طُبّقت قاعدة FAO.",
      source === "sensors" ? "الحرارة والرطوبة من حساسات المزرعة." : source === "forecast" ? "بيانات الحساسات قليلة فاستُخدم توقع الطقس." : "استُخدمت المعدلات المناخية لعدم توفر بيانات.",
    ];
    if (ctx.kc_assumed) reasons.push("معامل المحصول Kc افتراضي لعدم توفره في الكتالوج.");
    if (postponed && rain) reasons.push(`أُجّل الري: يُتوقع مطر ~${rain.mm} ملم خلال ${ar(Math.max(rain.starts_in_h, 0.5))}.`);
    if (heatDay && decision === "within_hours") reasons.push("يوم حار: اختير وقت ري ليلي أو مبكر.");

    Object.assign(out, { decision, theta_now: th, theta_1h: forecast[0], theta_3h: forecast[1], theta_6h: forecast[2], theta_12h: forecast[3], theta_crit: crit, hours_to_threshold: hours,
      water_need_pct: fao.waterNeedPct(th, ctx.p), et0_mm: ctx.et0, kc: ctx.kc, etc_mm: ctx.etc, rain_expected_mm: rain?.mm ?? null, forecast_et0_mm: forecastEt0, forecast_id: fresh?.id ?? null,
      recommended_start_at: start ? new Date(start) : null, recommended_volume_l: plan.volume_l, recommended_duration_min: plan.duration_min, confidence, used_fallback: fallback,
      features: { ...Object.fromEntries(FEATURES.map((f, i) => [f, vec[i]])), reasons, fallback_reason: why, weather_source: source, weather_fallback: weatherFallback, kc_assumed: ctx.kc_assumed, capped: plan.capped,
        rain: rain ?? undefined, heat_day: heatDay, model_version: model?.version ?? null }, plan, hours, start, rain, line_name: line.name });
    out.action = "none"; out.reason = null;
    if ((decision === "immediate" || decision === "within_hours") && start !== null && start <= now + this.d.cfg.AI_INTERVAL_MIN * 60_000) {
      if (!line.flow_rate_lpm) out.reason = "no_flow_rate";
      else if (!plan.duration_min || plan.duration_min <= 0) out.reason = "nothing_to_apply";
      else if (prevEv && now - prevEv.ended_at.getTime() < COOLDOWN_MS) out.reason = "cooldown";
      else out.action = "irrigate";
    }
    return out;
  }

  // ------------------------------------------------------------------ one cycle
  async tick(): Promise<Record<string, any>[]> {   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (this.running) return [];
    this.running = true;
    const results: Record<string, any>[] = [];   // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      for (const farm of await Farm.find({ deleted_at: { $exists: false } })) {
        await this.d.weather.refresh(farm);
        for (const line of await IrrigationLine.find({ farm_id: farm.id })) {
          try { results.push(await this.decideLine(line, farm)); } catch (e) { this.d.log.error({ err: String(e), line: line.id }, "line decision failed"); }
        }
      }
    } finally { this.running = false; }
    return results;
  }

  async decideLine(line: Doc, farm: Doc): Promise<Record<string, any>> {   // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await this.evaluate(line, farm);
    if (!r.decision) return r;
    const pred = await Prediction.create({ line_id: line.id, forecast_id: r.forecast_id ?? undefined, decision: r.decision, theta_now: r.theta_now, theta_1h: r.theta_1h, theta_3h: r.theta_3h, theta_6h: r.theta_6h,
      theta_12h: r.theta_12h, theta_crit: r.theta_crit, hours_to_threshold: r.hours_to_threshold ?? undefined, water_need_pct: r.water_need_pct, et0_mm: r.et0_mm, kc: r.kc, etc_mm: r.etc_mm,
      rain_expected_mm: r.rain_expected_mm ?? undefined, forecast_et0_mm: r.forecast_et0_mm ?? undefined, recommended_start_at: r.recommended_start_at ?? undefined, recommended_volume_l: r.recommended_volume_l,
      recommended_duration_min: r.recommended_duration_min ?? undefined, confidence: r.confidence ?? undefined, used_fallback: r.used_fallback, model_id: this.d.models.irrigation?.version, features: r.features });
    r.prediction_id = pred.id;
    this.pub(line, { type: "prediction", line_id: line.id, decision: r.decision, prediction_id: pred.id });
    if (r.decision === "within_hours" && !(await this.recentNotice(farm, line, "irrigation_soon")))
      await this.notify(farm, "irrigation_soon", `🌱 خط الري "${line.name}" يحتاج ري خلال ${ar(r.hours)} — الكمية المقترحة ${Math.round(r.recommended_volume_l)} لتر.`, `Line "${line.name}" needs irrigation in ~${Math.round(r.hours)} h.`, line);
    if (r.decision === "postpone_rain" && r.rain && !(await this.recentNotice(farm, line, "irrigation_postponed_rain")))
      await this.notify(farm, "irrigation_postponed_rain", `🌧️ تم تأجيل ري خط "${line.name}": يُتوقع مطر (~${r.rain.mm} ملم) خلال ${ar(Math.max(r.rain.starts_in_h, 0.5))}.`, `Irrigation of "${line.name}" postponed: ~${r.rain.mm} mm of rain expected.`, line);
    if (r.action === "irrigate") {
      const [valve, active] = await Promise.all([Valve.findOne({ line_id: line.id }), IrrigationEvent.exists({ line_id: line.id, status: { $in: ["queued", "running"] } })]);
      const pump = await Pump.findOne({ farm_id: farm.id });
      if (active) { r.action = "none"; r.reason = "already_irrigating"; return r; }
      if (!valve || !pump) { r.action = "none"; r.reason = "no_valve_or_pump"; return r; }
      const ev = await IrrigationEvent.create({ line_id: line.id, valve_id: valve.id, pump_id: pump.id, trigger: "ai", prediction_id: pred.id, planned_start: new Date(this.now()), planned_volume_l: Math.round(r.plan.volume_l * 10) / 10, status: "queued" });
      r.event_id = ev.id;
      this.pub(line, { type: "irrigation", line_id: line.id, event_id: ev.id, status: "queued" });
      await this.notify(farm, "irrigation_started", `💧 سيبدأ الري التلقائي لخط "${line.name}" لمدة ${Math.ceil(r.plan.duration_min)} دقيقة.`, `Automatic irrigation for "${line.name}" for ${Math.ceil(r.plan.duration_min)} min.`, line);
    }
    return r;
  }
}
