/** Feature vector for the irrigation model. Ported 1:1 from edge/qatra_edge/features.py (same order, same maths). */
import * as fao from "./fao.js";

export const HORIZONS = [1, 3, 6, 12] as const;
export const FEATURES = ["theta_now", "d1h", "d3h", "d6h", "temp_now", "hum_now", "temp_mean_6h", "hum_mean_6h", "hour_sin", "hour_cos", "doy_sin", "doy_cos", "kc", "stage", "soil_fine", "soil_medium", "soil_coarse",
  "taw", "etc", "theta_crit", "margin", "hours_since_irrigation", "last_irrigation_l_m2"] as const;
const MAX_HOURS_SINCE = 240;
/** Tripoli-like monthly normals [Tmax C, Tmin C, RHmin %]: weather fallback when the DHT has too few readings. */
export const CLIMATE: Record<number, [number, number, number]> = { 1: [17, 9, 62], 2: [18, 9, 58], 3: [20, 11, 55], 4: [23, 14, 52], 5: [26, 17, 50], 6: [29, 20, 48], 7: [31, 22, 47], 8: [32, 23, 48], 9: [31, 22, 50], 10: [27, 18, 55], 11: [23, 14, 58], 12: [19, 10, 62] };

export interface LocalTime { year: number; month: number; day: number; hour: number; minute: number }
export interface FeatureInput {
  nowLocal: LocalTime; lat: number; soilType: string; crop: fao.Crop; planting: number | null; thetaNow: number;
  theta1hAgo: number | null; theta3hAgo: number | null; theta6hAgo: number | null; tempNow: number; humNow: number; tempMean6h: number; humMean6h: number;
  tmax24h: number; tmin24h: number; rhMin24h: number; hoursSinceIrrigation: number | null; lastIrrigationLM2: number; moistureMinOverride: number | null;
}
export interface Ctx { et0: number; kc: number; kc_assumed: boolean; etc: number; zr: number; taw: number; p: number; theta_crit: number; stage: number; hour: number; raw_mm: number }

export function buildFeatures(fi: FeatureInput): { vec: number[]; ctx: Ctx } {
  const t = fi.nowLocal, today = fao.dateOf(t.year, t.month, t.day), doy = fao.dayOfYear(today);
  const tmean = (fi.tmax24h + fi.tmin24h) / 2;
  const et0 = fao.et0Hargreaves(fi.lat, doy, fi.tmax24h, fi.tmin24h, tmean);
  const [kc, kcAssumed] = fao.kcNow(fi.crop, fi.planting, today, fi.rhMin24h);
  const etc = kc * et0;
  const zr = fao.rootDepthM(fi.crop, fi.planting, today), taw = fao.tawMm(fi.soilType, zr);
  const p = fao.pAdjusted(fi.crop.p_fraction, etc), crit = fao.thetaCrit(p, fi.moistureMinOverride);
  const [stage] = fao.growthStage(fi.crop, fi.planting, today);
  const th = fi.thetaNow, ago = (v: number | null) => (v === null ? th : v);
  const hour = t.hour + t.minute / 60;
  const hsi = fi.hoursSinceIrrigation === null ? MAX_HOURS_SINCE : Math.min(fi.hoursSinceIrrigation, MAX_HOURS_SINCE);
  const vec = [th, th - ago(fi.theta1hAgo), th - ago(fi.theta3hAgo), th - ago(fi.theta6hAgo), fi.tempNow, fi.humNow, fi.tempMean6h, fi.humMean6h,
    Math.sin((2 * Math.PI * hour) / 24), Math.cos((2 * Math.PI * hour) / 24), Math.sin((2 * Math.PI * doy) / 365), Math.cos((2 * Math.PI * doy) / 365),
    kc, stage, +(fi.soilType === "fine"), +(fi.soilType === "medium"), +(fi.soilType === "coarse"), taw, etc, crit, th - crit, hsi, fi.lastIrrigationLM2];
  return { vec, ctx: { et0, kc, kc_assumed: kcAssumed, etc, zr, taw, p, theta_crit: crit, stage, hour, raw_mm: p * taw } };
}

// ---- forecast helpers (edge/qatra_edge/forecast.py)
export type Decision = "no_need" | "within_hours" | "immediate";
/** Pure FAO physics: moisture falls by hourly ETc / TAW (no irrigation, no rain). Fallback and baseline. */
export function ruleForecast(thetaNow: number, ctx: Pick<Ctx, "taw" | "etc" | "hour">): number[] {
  const out: number[] = [];
  let depletion = 0;
  for (let h = 0; h < Math.max(...HORIZONS); h++) {
    depletion += fao.hourlyEtcMm(ctx.etc, (ctx.hour + h) % 24);
    if ((HORIZONS as readonly number[]).includes(h + 1)) out.push(Math.max(0, thetaNow - (depletion / ctx.taw) * 100));
  }
  return out;
}
export const decide = (thetaNow: number, crit: number, forecast: number[]): Decision => (thetaNow <= crit ? "immediate" : Math.min(...forecast) <= crit ? "within_hours" : "no_need");
/** First time the piecewise-linear forecast crosses theta_crit; 0 if already below, null if not within the horizon. */
export function hoursToThreshold(thetaNow: number, crit: number, forecast: number[]): number | null {
  if (thetaNow <= crit) return 0;
  const pts: [number, number][] = [[0, thetaNow], ...HORIZONS.map((h, i) => [h, forecast[i]!] as [number, number])];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [h0, v0] = pts[i]!, [h1, v1] = pts[i + 1]!;
    if (v1 <= crit) return v0 !== v1 ? h0 + ((h1 - h0) * (v0 - crit)) / (v0 - v1) : h1;
  }
  return null;
}
