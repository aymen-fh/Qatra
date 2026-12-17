/** Validates every MQTT message from the field controller before it touches the database: trust, farm ACL, schema, clock skew, replay, plausibility. */
import type { FastifyBaseLogger } from "fastify";
import { Alert, Device, EdgeGateway, Sensor, SensorReading, Valve } from "../models/index.js";
import { logEvent } from "../services/events.js";
import type { Hub } from "../services/hub.js";
import type { Bus } from "./bus.js";
import { DEV_PATTERNS, SCHEMAS, type AckMsg, type TelemetryMsg } from "./protocol.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Security { onSensorAnomaly(a: { line_id?: string; device_id?: string; kind: string; value: number; reason: string; line_name?: string }): Promise<void>; cfg<T = any>(key: string): T }   // eslint-disable-line @typescript-eslint/no-explicit-any
export interface IngestDeps { bus: Bus; hub: Hub; log: FastifyBaseLogger; now: () => number; maxSkewS: number; security?: Security; onAck?: (device: Doc, ack: AckMsg) => Promise<void>; onBoot?: (device: Doc) => Promise<void> }

const PHYSICAL: Record<string, [number, number]> = { soil_moisture: [0, 100], air_temperature: [-40, 80], air_humidity: [0, 100], flow: [0, 60] };
const JUMP: Record<string, string> = { soil_moisture: "sensor_jump_soil", air_temperature: "sensor_jump_temp", air_humidity: "sensor_jump_humidity" };

/** 0 % = dry_raw, 100 % = wet_raw. Works for sensors that read higher or lower when wet. */
export function calibratedPct(raw: number, dry?: number | null, wet?: number | null): number | null {
  if (dry == null || wet == null || dry === wet) return null;
  return Math.max(0, Math.min(100, ((raw - dry) / (wet - dry)) * 100));
}

export class Ingest {
  private last = new Map<string, { value: number; t: number }>();   // per sensor, for the jump check
  private touched = new Map<string, number>();
  constructor(private d: IngestDeps) {}

  async start(): Promise<void> { for (const p of DEV_PATTERNS) await this.d.bus.subscribe(p, (t, b) => this.onMessage(t, b)); }

  private async reject(type: string, severity: "low" | "medium" | "high", device: string, topic: string, raw: Record<string, unknown> = {}, userDeviceId?: string): Promise<void> {
    await logEvent({ source: "mqtt", event_type: type, severity, raw: { client_id: device, topic, ...(userDeviceId ? { device_id: userDeviceId } : {}), ...raw } });
  }

  async onMessage(topic: string, payload: Buffer): Promise<void> {
    const [, farm, , clientId, kind] = topic.split("/");
    if (!farm || !clientId || !(kind && kind in SCHEMAS)) return;
    const dev = await Device.findOne({ mqtt_client_id: clientId });
    if (!dev) return this.reject("mqtt_unknown_client", "high", clientId, topic);
    if (dev.farm_id !== farm) return this.reject("mqtt_acl_denied", "high", clientId, topic, { claimed_farm: farm }, dev.id);
    if (dev.trust_status !== "approved") return this.reject("unauthorized_mqtt_client", "high", clientId, topic, { trust_status: dev.trust_status }, dev.id);
    let data: unknown;
    try { data = JSON.parse(payload.toString()); } catch { return this.reject("invalid_payload", "medium", clientId, topic, { error: "not_json" }); }
    const parsed = SCHEMAS[kind as keyof typeof SCHEMAS].safeParse(data);
    if (!parsed.success) return this.reject("invalid_payload", "medium", clientId, topic, { error: parsed.error.issues[0]?.message?.slice(0, 200) });
    const m = parsed.data as any;   // eslint-disable-line @typescript-eslint/no-explicit-any
    if ("ts" in m && Math.abs(this.d.now() / 1000 - m.ts) > this.d.maxSkewS) return this.reject("stale_or_future_timestamp", "medium", clientId, topic, { skew_s: Math.round(this.d.now() / 1000 - m.ts) });

    if (kind === "telemetry") {
      // replay protection: telemetry timestamps must advance (seq alone resets on reboot); an exact repeat is a replay too
      if (dev.last_ts != null && (m.ts < dev.last_ts || (m.ts === dev.last_ts && m.seq === dev.last_seq))) return this.reject("replay_detected", "high", clientId, topic, { seq: m.seq, last_seq: dev.last_seq }, dev.id);
      await Device.updateOne({ _id: dev.id }, { last_seq: m.seq, last_ts: m.ts, last_seen_at: new Date(this.d.now()), rssi: m.rssi, firmware_version: m.fw ?? dev.firmware_version, state: "online" });
      await this.touchGateway(dev);
      await this.telemetry(dev, m);
    } else if (kind === "status") {
      await Device.updateOne({ _id: dev.id }, { state: m.state, last_seen_at: new Date(this.d.now()), last_ip: m.ip ?? dev.last_ip, firmware_version: m.fw ?? dev.firmware_version });
      await this.touchGateway(dev);
      if (m.state === "boot" && this.d.onBoot) await this.d.onBoot(dev);
    } else if (kind === "log") {
      this.d.log.info({ device: clientId, level: m.level, msg: m.msg }, "device log");
    } else if (this.d.onAck) {
      await Device.updateOne({ _id: dev.id }, { last_seen_at: new Date(this.d.now()) });
      await this.d.onAck(dev, m);
    }
  }

  private async touchGateway(dev: Doc): Promise<void> {
    const t = this.d.now();
    if (t - (this.touched.get(dev.gateway_id) ?? 0) < 10_000) return;
    this.touched.set(dev.gateway_id, t);
    await EdgeGateway.updateOne({ _id: dev.gateway_id }, { status: "online", last_seen_at: new Date(t) });
  }

  private async telemetry(dev: Doc, m: TelemetryMsg): Promise<void> {
    const at = new Date(m.ts * 1000);
    const sensors: Doc[] = await Sensor.find({ device_id: dev.id, active: true });
    const valves: Doc[] = await Valve.find({ device_id: dev.id });
    const lineOfCh = new Map(valves.map((v) => [v.relay_channel, v.line_id]));
    const rows: Record<string, unknown>[] = [];
    const anomalies = new Map<string, { s: Doc; value: number; reason: string }>();
    const add = async (s: Doc, value: number, raw?: number) => {
      const reason = await this.check(s, value, m.ts);
      if (reason) anomalies.set(s.id, { s, value, reason });
      rows.push({ recorded_at: at, meta: { sensor_id: s.id, line_id: s.line_id }, value, raw_value: raw, gateway_id: dev.gateway_id, quality: reason ? "suspect" : "ok" });
      this.d.hub.publish(`line:${s.line_id}`, { type: "reading", line_id: s.line_id, kind: s.kind, value, quality: reason ? "suspect" : "ok", t: at.toISOString() });
      await Sensor.updateOne({ _id: s.id }, { last_seen_at: at });
    };
    for (const sm of m.soil ?? []) {
      const lineId = lineOfCh.get(sm.ch);
      const s = sensors.find((x) => x.kind === "soil_moisture" && x.line_id === lineId);
      if (!s) { await this.reject("invalid_payload", "medium", dev.mqtt_client_id, "telemetry", { error: `unknown_channel_${sm.ch}` }); continue; }
      const v = calibratedPct(sm.raw, s.calib_dry_raw, s.calib_wet_raw) ?? sm.pct;   // uncalibrated: trust the node's own estimate
      if (v != null) await add(s, Math.round(v * 10) / 10, sm.raw);
    }
    for (const [kind, v] of [["air_temperature", m.air_temp_c], ["air_humidity", m.air_hum_pct], ["flow", m.flow_lpm]] as const) {
      const s = sensors.find((x) => x.kind === kind);
      if (s && v != null) await add(s, v);
    }
    if (rows.length) await SensorReading.insertMany(rows);
    for (const a of anomalies.values()) {
      await this.d.security?.onSensorAnomaly({ line_id: a.s.line_id, device_id: dev.id, kind: a.s.kind, value: a.value, reason: a.reason });
    }
  }

  /** null = plausible; else the reason. Out-of-range and impossible jumps are stored as `suspect` (the AI ignores them) and reported to the rule engine. */
  private async check(s: Doc, value: number, tsSec: number): Promise<string | null> {
    const [plo, phi] = PHYSICAL[s.kind]!;
    if (!Number.isFinite(value) || value < plo || value > phi) return "out_of_range";
    if (s.min_valid != null && s.max_valid != null && (value < s.min_valid || value > s.max_valid)) return "out_of_rated_range";
    const key = JUMP[s.kind];
    if (!key) return null;
    let last = this.last.get(s.id);
    if (!last) {
      const r = await SensorReading.findOne({ "meta.sensor_id": s.id, quality: { $ne: "invalid" } }).sort({ recorded_at: -1 }).lean();
      if (r) last = { value: r.value, t: r.recorded_at.getTime() / 1000 };
    }
    this.last.set(s.id, { value, t: tsSec });
    const limit = Number(this.d.security?.cfg(key) ?? 30), window = Number(this.d.security?.cfg("sensor_jump_window_s") ?? 120);
    if (last && tsSec - last.t >= 0 && tsSec - last.t <= window && Math.abs(value - last.value) > limit) return "impossible_jump";
    return null;
  }

  /** Latest fresh reading of one kind for a line (used by the executor for moisture before/after). */
  static async latest(lineId: string, kind: string): Promise<number | null> {
    const s = await Sensor.findOne({ line_id: lineId, kind });
    if (!s) return null;
    const r = await SensorReading.findOne({ "meta.sensor_id": s.id, quality: "ok" }).sort({ recorded_at: -1 }).lean();
    return r ? r.value : null;
  }
  static async staleAlert(dev: Doc, farmId: string): Promise<void> {
    await Alert.create({ farm_id: farmId, device_id: dev.id, kind: "sensor_offline", severity: "medium", message_ar: "⚠️ متحكم الحقل لا يرسل بيانات منذ فترة.", message_en: "Field controller stopped reporting." });
  }
}
