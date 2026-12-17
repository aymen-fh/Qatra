/**
 * Weather: a provider abstraction (Open-Meteo by default), an hourly + daily cache in `weatherforecasts`, rain/heat/frost helpers and alerts.
 * The decision path reads ONLY the cache. A stale (> WEATHER_MAX_AGE_H) or empty cache means "no forecast information": irrigation then runs on sensors alone
 * and never waits for the internet.
 */
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import { Alert, Farm, Notification, WeatherForecast } from "../models/index.js";
import { localDay, localParts } from "../ml/localtime.js";
import { sendPush } from "./push.js";

export interface HourPoint { at: Date; temp_c: number | null; humidity_pct: number | null; wind_ms: number | null; rain_mm: number; rain_prob_pct: number | null; et0_mm: number | null; solar_mj: number | null }
export interface DayPoint { at: Date; temp_max_c: number | null; temp_min_c: number | null; rain_mm: number; rain_prob_pct: number | null; et0_mm: number | null }
export interface WeatherProvider { fetch(lat: number, lng: number): Promise<{ hourly: HourPoint[]; daily: DayPoint[] }> }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export class OpenMeteoProvider implements WeatherProvider {
  constructor(private url: string, private fetchImpl: typeof fetch = fetch) {}
  async fetch(lat: number, lng: number) {
    const q = new URLSearchParams({ latitude: String(lat), longitude: String(lng), timezone: "UTC", timeformat: "unixtime", forecast_days: "3", wind_speed_unit: "ms",
      hourly: "temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,precipitation_probability,et0_fao_evapotranspiration,shortwave_radiation",
      daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,et0_fao_evapotranspiration" });
    const r = await this.fetchImpl(`${this.url}?${q}`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`open-meteo http ${r.status}`);
    const j = (await r.json()) as any;   // eslint-disable-line @typescript-eslint/no-explicit-any
    const h = j.hourly, d = j.daily;
    if (!h?.time || !d?.time) throw new Error("open-meteo: unexpected response");
    return {
      hourly: (h.time as number[]).map((t, i): HourPoint => ({ at: new Date(t * 1000), temp_c: num(h.temperature_2m?.[i]), humidity_pct: num(h.relative_humidity_2m?.[i]), wind_ms: num(h.wind_speed_10m?.[i]),
        rain_mm: num(h.precipitation?.[i]) ?? 0, rain_prob_pct: num(h.precipitation_probability?.[i]), et0_mm: num(h.et0_fao_evapotranspiration?.[i]), solar_mj: h.shortwave_radiation?.[i] != null ? (h.shortwave_radiation[i] * 3600) / 1e6 : null })),
      daily: (d.time as number[]).map((t, i): DayPoint => ({ at: new Date(t * 1000), temp_max_c: num(d.temperature_2m_max?.[i]), temp_min_c: num(d.temperature_2m_min?.[i]), rain_mm: num(d.precipitation_sum?.[i]) ?? 0,
        rain_prob_pct: num(d.precipitation_probability_max?.[i]), et0_mm: num(d.et0_fao_evapotranspiration?.[i]) })),
    };
  }
}

export interface RainInfo { mm: number; starts_in_h: number; horizon_h: number; probability: number | null }
type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any

export class WeatherService {
  private lastTry = new Map<string, number>();
  lastError: string | null = null;
  constructor(private cfg: Config, private log: FastifyBaseLogger, private provider: WeatherProvider = new OpenMeteoProvider(cfg.WEATHER_URL), private now: () => number = Date.now) {}

  get enabled(): boolean { return this.cfg.WEATHER_ENABLED; }

  /** Fetches and caches (hourly + 3 days). Skipped while the cache is younger than WEATHER_REFRESH_MIN. A failure keeps the old cache and never throws. */
  async refresh(farm: Doc, force = false): Promise<boolean> {
    if (!this.enabled || farm.lat == null || farm.lng == null) return false;
    const t = this.now();
    if (!force && t - (this.lastTry.get(farm.id) ?? 0) < this.cfg.WEATHER_REFRESH_MIN * 60_000) return false;
    this.lastTry.set(farm.id, t);
    try {
      const w = await this.provider.fetch(farm.lat, farm.lng);
      const fetched_at = new Date(t);
      const ops = [
        ...w.hourly.map((p) => ({ updateOne: { filter: { farm_id: farm.id, granularity: "hourly", valid_at: p.at }, update: { $set: { temp_c: p.temp_c, humidity_pct: p.humidity_pct, wind_ms: p.wind_ms, rain_mm: p.rain_mm, rain_prob_pct: p.rain_prob_pct, et0_mm: p.et0_mm, solar_mj: p.solar_mj, fetched_at, source: "open-meteo" }, $setOnInsert: { created_at: fetched_at } }, upsert: true } })),
        ...w.daily.map((p) => ({ updateOne: { filter: { farm_id: farm.id, granularity: "daily", valid_at: p.at }, update: { $set: { temp_max_c: p.temp_max_c, temp_min_c: p.temp_min_c, rain_mm: p.rain_mm, rain_prob_pct: p.rain_prob_pct, et0_mm: p.et0_mm, fetched_at, source: "open-meteo" }, $setOnInsert: { created_at: fetched_at } }, upsert: true } })),
      ];
      await WeatherForecast.bulkWrite(ops as never, { ordered: false });
      this.lastError = null;
      return true;
    } catch (e) {
      this.lastError = `${(e as Error).name}: ${(e as Error).message}`.slice(0, 200);
      this.log.warn({ err: this.lastError }, "weather refresh failed; using cache");
      return false;
    }
  }

  /** Newest cache entry for the farm, or null when there is none or it is older than WEATHER_MAX_AGE_H (then there is NO forecast information). */
  async freshness(farmId: string): Promise<{ id: string; fetched_at: Date; age_h: number } | null> {
    const last = await WeatherForecast.findOne({ farm_id: farmId }).sort({ fetched_at: -1 }).lean();
    if (!last) return null;
    const age = (this.now() - last.fetched_at.getTime()) / 3_600_000;
    return age > this.cfg.WEATHER_MAX_AGE_H ? null : { id: `${farmId}:${last.fetched_at.getTime()}`, fetched_at: last.fetched_at, age_h: Math.round(age * 10) / 10 };
  }

  /** Likely rain (probability >= minProb when known) inside the horizon, summed in mm; null without fresh data or without enough rain. */
  async rainExpected(farmId: string, horizonH = this.cfg.RAIN_HORIZON_H, minMm = this.cfg.RAIN_MIN_MM, minProb = 50): Promise<RainInfo | null> {
    if (!(await this.freshness(farmId))) return null;
    const t = this.now();
    const rows: Doc[] = await WeatherForecast.find({ farm_id: farmId, granularity: "hourly", valid_at: { $gt: new Date(t - 3_600_000), $lte: new Date(t + horizonH * 3_600_000) } }).sort({ valid_at: 1 }).lean();
    const w = rows.filter((r) => r.rain_prob_pct == null || r.rain_prob_pct >= minProb);
    const total = w.reduce((s, r) => s + (r.rain_mm ?? 0), 0);
    if (total < minMm) return null;
    const first = w.find((r) => (r.rain_mm ?? 0) > 0)!;
    const probs = w.map((r) => r.rain_prob_pct).filter((p) => p != null) as number[];
    return { mm: Math.round(total * 10) / 10, starts_in_h: Math.round(Math.max(0, (first.valid_at.getTime() - t) / 3_600_000) * 10) / 10, horizon_h: horizonH, probability: probs.length ? Math.max(...probs) : null };
  }

  /** Today's [Tmax, Tmin, RHmin, ET0] from the cache (local day of the farm), or null. Used when the farm's own DHT has too little data. */
  async todayEstimate(farm: Doc): Promise<{ tmax: number; tmin: number; rhmin: number | null; et0: number | null } | null> {
    if (!(await this.freshness(farm.id))) return null;
    const day = localDay(this.now(), farm.timezone);
    const daily: Doc[] = await WeatherForecast.find({ farm_id: farm.id, granularity: "daily" }).lean();
    const d = daily.find((r) => localDay(r.valid_at.getTime(), farm.timezone) === day) ?? daily.sort((a, b) => Math.abs(a.valid_at - this.now()) - Math.abs(b.valid_at - this.now()))[0];
    if (!d || d.temp_max_c == null || d.temp_min_c == null) return null;
    const hours: Doc[] = await WeatherForecast.find({ farm_id: farm.id, granularity: "hourly", valid_at: { $gte: new Date(this.now() - 12 * 3_600_000), $lte: new Date(this.now() + 12 * 3_600_000) } }).lean();
    const hum = hours.map((h) => h.humidity_pct).filter((v) => v != null) as number[];
    return { tmax: d.temp_max_c, tmin: d.temp_min_c, rhmin: hum.length ? Math.min(...hum) : null, et0: d.et0_mm ?? null };
  }

  /** Heat / frost / rain notices for today and tomorrow, at most one per kind per local day per farm. Called around 06:00 and 18:00. */
  async alerts(farm: Doc): Promise<string[]> {
    if (!(await this.freshness(farm.id))) return [];
    const day = localDay(this.now(), farm.timezone), made: string[] = [];
    const daily: Doc[] = (await WeatherForecast.find({ farm_id: farm.id, granularity: "daily", valid_at: { $gte: new Date(this.now() - 12 * 3_600_000) } }).sort({ valid_at: 1 }).limit(2).lean());
    const items: [string, string, string, string][] = [];
    const hot = daily.find((d) => (d.temp_max_c ?? -99) >= this.cfg.HEAT_ALERT_C), cold = daily.find((d) => (d.temp_min_c ?? 99) <= this.cfg.FROST_ALERT_C), wet = daily.find((d) => (d.rain_mm ?? 0) >= this.cfg.RAIN_ALERT_MM);
    if (hot) items.push(["heat_wave", "high", `🔥 موجة حر متوقعة: حتى ${Math.round(hot.temp_max_c)}°م. الري التلقائي يُفضَّل ليلاً.`, `Heat wave expected: up to ${Math.round(hot.temp_max_c)}°C.`]);
    if (cold) items.push(["frost", "high", `❄️ خطر صقيع: ${Math.round(cold.temp_min_c)}°م. غطِّ المحاصيل الحساسة.`, `Frost risk: ${Math.round(cold.temp_min_c)}°C.`]);
    if (wet) items.push(["rain_expected", "info", `🌧️ يُتوقع مطر ~${Math.round(wet.rain_mm)} ملم. سيُؤجَّل الري التلقائي عند الحاجة.`, `Rain expected: ~${Math.round(wet.rain_mm)} mm.`]);
    for (const [kind, sev, ar, en] of items) {
      if (await Alert.exists({ farm_id: farm.id, kind, "data.day": day })) continue;
      const a = await Alert.create({ farm_id: farm.id, kind, severity: sev, message_ar: ar, message_en: en, data: { day } });
      await Notification.create({ user_id: farm.owner_id, alert_id: a.id, title_ar: "قطرة · الطقس", body_ar: ar, title_en: "Qatra · Weather", body_en: en, data: { type: "weather", kind, farm_id: farm.id }, channel: "in_app", sent_at: new Date(this.now()) });
      await sendPush(this.log, farm.owner_id, ar).catch(() => undefined);
      made.push(kind);
    }
    return made;
  }

  /** Runs `alerts` for every farm when the farm-local hour is 6 or 18. */
  async alertSweep(): Promise<void> {
    for (const farm of await Farm.find({ deleted_at: { $exists: false } })) { const h = localParts(this.now(), farm.timezone).hour; if (h === 6 || h === 18) await this.alerts(farm); }
  }
}
