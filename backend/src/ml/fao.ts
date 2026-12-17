/** FAO-24 (Doorenbos & Pruitt) crop water logic. Pure functions. Ported 1:1 from edge/qatra_edge/fao.py; test/ml.test.ts checks every number against the Python reference.
 *  Units: depths in mm, volumes in litres, theta in % of plant-available water (100 = field capacity, 0 = wilting point). */
export const SOIL_SA_MM_PER_M: Record<string, number> = { fine: 200, medium: 140, coarse: 60 };
export const EFFICIENCY: Record<string, number> = { drip: 0.9, sprinkler: 0.75, surface: 0.6 };
const KC_INI_DEFAULT = 0.45, KC_UNKNOWN_DEFAULT = 0.75, GSC = 0.082, DHT_MIN_RANGE_K = 2.0;

export interface Crop {
  code: string; p_fraction: number; root_min_m: number; root_max_m: number; is_perennial: boolean;
  stage_days: [number, number, number, number] | null;
  kc_ini: number | null; kc_mid_humid: number | null; kc_mid_arid: number | null; kc_end_humid: number | null; kc_end_arid: number | null;
}
const nz = (v: unknown): number | null => (typeof v === "number" ? v : null);
/** From a Mongo crop document. */
export function cropFromDoc(c: any): Crop {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const sd = [c.stage_ini_days, c.stage_dev_days, c.stage_mid_days, c.stage_late_days];
  return { code: c.code, p_fraction: c.p_fraction, root_min_m: c.root_depth_min_m, root_max_m: c.root_depth_max_m, is_perennial: !!c.is_perennial,
    stage_days: sd.every((x) => typeof x === "number") ? (sd as [number, number, number, number]) : null,
    kc_ini: nz(c.kc_ini), kc_mid_humid: nz(c.kc_mid_humid), kc_mid_arid: nz(c.kc_mid_arid), kc_end_humid: nz(c.kc_end_humid), kc_end_arid: nz(c.kc_end_arid) };
}

/** Calendar date as UTC midnight: day arithmetic never depends on the machine's timezone. */
export const dateOf = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d);
export const parseDate = (s: string | Date | null | undefined): number | null => {
  if (!s) return null;
  const d = typeof s === "string" ? new Date(s.slice(0, 10) + "T00:00:00Z") : s;
  return typeof s === "string" ? d.getTime() : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const DAY = 86_400_000;
const daysBetween = (later: number, earlier: number): number => Math.floor((later - earlier) / DAY);
export const dayOfYear = (t: number): number => daysBetween(t, Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) + 1;

export function extraterrestrialRadiationMj(latDeg: number, doy: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta))));
  return ((24 * 60) / Math.PI) * GSC * dr * (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));
}
/** ET0 (mm/day) = 0.0023 * Ra * (Tmean + 17.8) * sqrt(Tmax - Tmin). */
export function et0Hargreaves(lat: number, doy: number, tmax: number, tmin: number, tmean?: number): number {
  const tm = tmean ?? (tmax + tmin) / 2;
  const ra = 0.408 * extraterrestrialRadiationMj(lat, doy);
  return Math.max(0, 0.0023 * ra * (tm + 17.8) * Math.sqrt(Math.max(tmax - tmin, DHT_MIN_RANGE_K)));
}

function interpRh(humid: number | null, arid: number | null, rhMin: number): number | null {
  if (humid === null && arid === null) return null;
  const h = humid ?? arid!, a = arid ?? humid!;
  const w = Math.max(0, Math.min(1, (rhMin - 20) / 50));
  return a + w * (h - a);
}
/** [stage index, days since planting]: 0 ini, 1 dev, 2 mid, 3 late, 4 = perennial / unknown calendar. */
export function growthStage(crop: Crop, planting: number | null, today: number): [number, number | null] {
  if (crop.is_perennial || !crop.stage_days || planting === null) return [4, null];
  const d = daysBetween(today, planting);
  const [ini, dev, mid] = crop.stage_days;
  if (d < ini) return [0, d];
  if (d < ini + dev) return [1, d];
  if (d < ini + dev + mid) return [2, d];
  return [3, d];
}
export function kcNow(crop: Crop, planting: number | null, today: number, rhMin: number): [number, boolean] {
  const mid = interpRh(crop.kc_mid_humid, crop.kc_mid_arid, rhMin), end = interpRh(crop.kc_end_humid, crop.kc_end_arid, rhMin);
  const [stage, d] = growthStage(crop, planting, today);
  if (stage === 4) return mid !== null ? [mid, false] : [KC_UNKNOWN_DEFAULT, true];
  const ini = crop.kc_ini ?? KC_INI_DEFAULT;
  if (mid === null || end === null) return [KC_UNKNOWN_DEFAULT, true];
  const [iniD, devD, midD, lateD] = crop.stage_days!;
  if (stage === 0) return [ini, false];
  if (stage === 1) return [ini + ((mid - ini) * (d! - iniD)) / devD, false];
  if (stage === 2) return [mid, false];
  if (d! >= iniD + devD + midD + lateD) return [end, false];
  return [mid + ((end - mid) * (d! - iniD - devD - midD)) / lateD, false];
}
export function rootDepthM(crop: Crop, planting: number | null, today: number): number {
  if (crop.is_perennial || !crop.stage_days || planting === null) return crop.root_max_m;
  const d = Math.max(0, daysBetween(today, planting));
  const grow = crop.stage_days[0] + crop.stage_days[1];
  return crop.root_min_m + (crop.root_max_m - crop.root_min_m) * Math.min(1, d / grow);
}
export const tawMm = (soil: string, zr: number): number => SOIL_SA_MM_PER_M[soil]! * zr;
export function pAdjusted(p: number, etc: number): number {
  if (etc <= 3) return Math.min(0.8, p * 1.3);
  if (etc >= 8) return p * 0.7;
  return p;
}
export const thetaCrit = (p: number, override?: number | null): number => override ?? (1 - p) * 100;
export const waterNeedPct = (theta: number, p: number): number => Math.max(0, ((1 - theta / 100) / p) * 100);
export function hourlyEtcMm(etcDay: number, hour: number): number {
  const w = (h: number) => Math.max(0, Math.sin((Math.PI * (h - 6)) / 12));
  let total = 0;
  for (let h = 0; h < 24; h++) total += w(h + 0.5);
  return (etcDay * w(hour + 0.5)) / total;
}
export interface Plan { net_mm: number; gross_mm: number; volume_l: number; duration_min: number | null; capped: boolean }
/** Net depth = (target - now)/100 * TAW; gross = net / Ea; volume (L) = gross (mm) * area (m2); duration = volume / flow. */
export function irrigationPlan(thetaNow: number, target: number, taw: number, areaM2: number, flowLpm: number | null, method = "drip", efficiency?: number | null, maxRuntimeMin?: number | null): Plan {
  const ea = efficiency || EFFICIENCY[method]!;
  const net = Math.max(0, ((target - thetaNow) / 100) * taw);
  const gross = net / ea;
  let volume = gross * areaM2;
  let duration = flowLpm ? volume / flowLpm : null;
  let capped = false;
  if (duration !== null && maxRuntimeMin != null && duration > maxRuntimeMin) { duration = maxRuntimeMin; volume = maxRuntimeMin * flowLpm!; capped = true; }
  return { net_mm: net, gross_mm: gross, volume_l: volume, duration_min: duration, capped };
}
export const nextIrrigationDays = (rawMm: number, etc: number): number => (etc > 0 ? rawMm / etc : Infinity);
