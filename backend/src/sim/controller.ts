/**
 * Fake ESP32 field controller (same topics, same failsafes as the firmware): boot = everything OFF; no pump without an open valve; per-run cap;
 * heartbeat loss (15 s) and broker loss stop irrigation; no-flow (10 s) and leak (30 s) protection; E-stop; rejects stale or replayed commands.
 * Time is driven by `advance(seconds)` (tests) or `runRealtime()` (demo), so the failsafes are testable without waiting.
 */
import { devTopic, heartbeatTopic } from "../mqtt/protocol.js";
import type { Bus } from "../mqtt/bus.js";

export interface SimLine { ch: number; moisture: number; dry_raw?: number; wet_raw?: number }
export interface SimOptions { farm: string; id: string; lines: SimLine[]; pump_lpm?: number; heartbeat_timeout_s?: number; no_flow_timeout_s?: number; leak_timeout_s?: number; hard_cap_s?: number; now?: () => number }
interface Run { ch: number; cmd_id: string; deadline: number; started: number; volume: number }

export class SimFieldController {
  readonly faults = { no_flow: false, leak: false, mute_acks: false, ignore_stop: false };
  pumpOn = false;
  estop = false;
  open = new Set<number>();
  runs = new Map<number, Run>();
  airTemp = 24; airHum = 55;
  private seq = 0;
  private t = 0;               // simulated seconds since boot
  private lastHb = 0;
  private pumpSince = 0; private noFlowFor = 0; private leakFor = 0;
  private seenNonces = new Set<string>();
  private doneCmds = new Map<string, Record<string, unknown>>();
  private timer?: NodeJS.Timeout;
  private bus: Bus;
  private o: SimOptions & { pump_lpm: number; heartbeat_timeout_s: number; no_flow_timeout_s: number; leak_timeout_s: number; hard_cap_s: number; now: () => number };
  moisture: Map<number, number>;

  constructor(bus: Bus, o: SimOptions) {
    this.bus = bus;
    this.o = { pump_lpm: 6, heartbeat_timeout_s: 15, no_flow_timeout_s: 10, leak_timeout_s: 30, hard_cap_s: 3600, now: Date.now, ...o };
    this.moisture = new Map(o.lines.map((l) => [l.ch, l.moisture]));
  }
  private ts() { return this.o.now() / 1000; }
  get flowLpm(): number { return this.faults.leak && !this.pumpOn ? 2 : this.pumpOn && !this.faults.no_flow && this.open.size ? this.o.pump_lpm : 0; }

  async start(): Promise<void> {
    await this.bus.subscribe(devTopic(this.o.farm, this.o.id, "cmd"), (_t, b) => this.onCmd(b));
    await this.bus.subscribe(heartbeatTopic(this.o.farm), () => { this.lastHb = this.t; });
    this.lastHb = this.t;
    await this.bus.publish(devTopic(this.o.farm, this.o.id, "status"), { state: "boot", uptime_s: 1, fw: "sim-0.2", ip: "192.168.1.50" });
  }
  async stop(): Promise<void> { if (this.timer) clearInterval(this.timer); }
  runRealtime(stepMs = 1000, telemetryEverySteps = 30): void {
    let n = 0;
    this.timer = setInterval(() => { void this.advance(stepMs / 1000); if (++n % telemetryEverySteps === 0) void this.publishTelemetry(); }, stepMs);
  }

  private async ack(cmd_id: string, result: string, extra: Record<string, unknown> = {}): Promise<void> {
    const body = { cmd_id, ts: this.ts(), result, ...extra };
    if (!this.faults.mute_acks) await this.bus.publish(devTopic(this.o.farm, this.o.id, "ack"), body);
  }

  async publishTelemetry(): Promise<void> {
    this.seq++;
    await this.bus.publish(devTopic(this.o.farm, this.o.id, "telemetry"), {
      seq: this.seq, ts: this.ts(), air_temp_c: this.airTemp, air_hum_pct: this.airHum, flow_lpm: this.flowLpm, pump: this.pumpOn ? "on" : "off", open_channels: [...this.open], rssi: -58, fw: "sim-0.2",
      soil: this.o.lines.map((l) => ({ ch: l.ch, raw: Math.round((l.dry_raw ?? 3200) + ((l.wet_raw ?? 1400) - (l.dry_raw ?? 3200)) * ((this.moisture.get(l.ch) ?? 0) / 100)) })),
    });
  }

  // ------------------------------------------------------------------ commands
  private async onCmd(buf: Buffer): Promise<void> {
    let c: any;   // eslint-disable-line @typescript-eslint/no-explicit-any
    try { c = JSON.parse(buf.toString()); } catch { return; }
    const { cmd_id: id, action, nonce, ts } = c;
    if (typeof id !== "string" || typeof action !== "string") return;
    if (this.doneCmds.has(id) && action === "irrigate") return void this.ack(id, "ok", this.doneCmds.get(id)!);   // retry of a command we already executed: answer again, do nothing
    if (typeof nonce !== "string" || typeof ts !== "number" || Math.abs(this.ts() - ts) > 60 || this.seenNonces.has(nonce)) return void this.ack(id, "rejected", { reason: "stale_or_replayed" });
    this.seenNonces.add(nonce);
    if (action === "config") return void this.ack(id, "ok");
    if (action === "stop") return this.stopCh(id, c.ch);
    if (action !== "irrigate") return void this.ack(id, "rejected", { reason: "unknown_action" });
    const ch = Number(c.ch), dur = Math.min(Number(c.duration_s), Number(c.max_runtime_s) || Infinity, this.o.hard_cap_s);
    if (this.estop) return void this.ack(id, "rejected", { ch, reason: "estop" });
    if (!this.moisture.has(ch)) return void this.ack(id, "rejected", { ch, reason: "unknown_channel" });
    if (!(dur > 0)) return void this.ack(id, "rejected", { ch, reason: "bad_duration" });
    if (this.runs.has(ch)) return void this.ack(id, "rejected", { ch, reason: "already_running" });
    this.open.add(ch);                                   // 1) open the valve, 2) only then start the pump
    if (!this.pumpOn) { this.pumpOn = true; this.pumpSince = this.t; this.noFlowFor = 0; }
    this.runs.set(ch, { ch, cmd_id: id, deadline: this.t + dur, started: this.t, volume: 0 });
    this.doneCmds.set(id, { ch });
    await this.ack(id, "ok", { ch, pump: "on" });
  }

  private async stopCh(id: string, ch?: number): Promise<void> {
    if (this.faults.ignore_stop) return;   // test hook: a stuck controller that never confirms
    const targets = ch == null ? [...this.runs.keys()] : this.runs.has(ch) ? [ch] : [];
    if (!targets.length) return void this.ack(id, "stopped", { ch, volume_l: 0, duration_s: 0 });
    for (const t of targets) await this.endRun(t, "stopped", id);
  }

  /** Pump off first when this was the last open valve, then close the valve (never close the last valve under a running pump). */
  private async endRun(ch: number, result: "done" | "stopped", ackId?: string): Promise<void> {
    const r = this.runs.get(ch);
    if (!r) return;
    this.runs.delete(ch);
    if (!this.runs.size) this.pumpOn = false;
    this.open.delete(ch);
    await this.ack(ackId ?? r.cmd_id, result, { ch, volume_l: Math.round(r.volume * 100) / 100, duration_s: Math.round(this.t - r.started), flow_ok: true, pump: this.pumpOn ? "on" : "off" });
  }

  private async failsafe(reason: string): Promise<void> {
    const vol = new Map([...this.runs].map(([ch, r]) => [ch, r.volume]));
    this.runs.clear(); this.pumpOn = false; this.open.clear();   // pump off first, then every valve closes
    for (const [ch, v] of vol) await this.ack(`failsafe-${reason}-${ch}`, "failsafe", { ch, reason, volume_l: Math.round(v * 100) / 100, pump: "off" });
    if (!vol.size) await this.ack(`failsafe-${reason}`, "failsafe", { reason, pump: "off" });
  }
  async pressEstop(): Promise<void> { this.estop = true; await this.failsafe("estop"); }
  releaseEstop(): void { this.estop = false; }

  // ------------------------------------------------------------------ time
  async advance(dt: number): Promise<void> {
    this.t += dt;
    const flow = this.flowLpm;
    for (const r of this.runs.values()) r.volume += (flow / Math.max(1, this.runs.size)) * (dt / 60);
    for (const [ch, m] of this.moisture) {
      const wet = this.runs.has(ch) && flow > 0;
      this.moisture.set(ch, Math.max(0, Math.min(100, m - (2.5 * dt) / 3600 + (wet ? (4 * (flow / Math.max(1, this.runs.size)) / this.o.pump_lpm * dt) / 60 : 0))));
    }
    if (this.pumpOn) {
      if (this.t - this.lastHb > this.o.heartbeat_timeout_s) return this.failsafe("heartbeat_lost");
      if (!this.bus.connected) return this.failsafe("mqtt_disconnected");
      this.noFlowFor = flow < 0.2 ? this.noFlowFor + dt : 0;
      if (this.noFlowFor >= this.o.no_flow_timeout_s) return this.failsafe("no_flow");
      for (const r of [...this.runs.values()]) if (this.t >= r.deadline) await this.endRun(r.ch, "done");
    }
    this.leakFor = !this.pumpOn && flow > 0.2 ? this.leakFor + dt : 0;
    if (this.leakFor >= this.o.leak_timeout_s) { this.leakFor = 0; await this.failsafe("leak"); }
  }
}
