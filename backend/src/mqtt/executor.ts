/**
 * Irrigation executor. A queued IrrigationEvent is the command: the executor checks the interlock, sends `irrigate` to the field controller, tracks the
 * ACK, and closes the event from the controller's `done` / `stopped` / `failsafe` acks. The ESP32 runs the open-valve -> pump -> timer -> pump-off ->
 * close-valve sequence locally, so a lost server connection never leaves the pump running (its own failsafes cover that).
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { Alert, DailyWaterUsage, Device, IrrigationEvent, IrrigationLine, Pump, Valve } from "../models/index.js";
import type { Hub } from "../services/hub.js";
import type { Bus } from "./bus.js";
import { Ingest } from "./ingest.js";
import { devTopic, type AckMsg } from "./protocol.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
export interface ExecutorDeps {
  bus: Bus; hub: Hub; log: FastifyBaseLogger; now: () => number;
  security?: { onSensorAnomaly(a: { line_id?: string; device_id?: string; kind: string; value: number; reason: string }): Promise<void> };
  ackTimeoutMs?: number; queueTtlS?: number; onlineWindowS?: number; graceS?: number; maxParallelLines?: number;
}
const ALERT_FOR: Record<string, [string, string, string]> = {
  no_flow: ["no_flow", "⚠️ لا يوجد تدفق ماء: أُوقفت المضخة حماية لها. افحص الخزان والأنابيب.", "No water flow: pump stopped to protect it."],
  leak: ["leak_detected", "🚨 رُصد تسرب ماء: أُغلقت الصمامات وأُوقفت المضخة.", "Water leak detected: valves closed, pump stopped."],
  heartbeat_lost: ["pump_fault", "⚠️ انقطع الاتصال بالخادم: أوقف المتحكم الري تلقائياً.", "Server heartbeat lost: controller stopped irrigation."],
  max_runtime: ["pump_fault", "⚠️ بلغ الري الحد الأقصى للمدة وأُوقف تلقائياً.", "Maximum runtime reached: irrigation stopped."],
  estop: ["pump_fault", "🛑 زر الإيقاف الطارئ مضغوط على متحكم الحقل.", "Emergency stop pressed on the field controller."],
  mqtt_disconnected: ["pump_fault", "⚠️ فقد المتحكم اتصاله بالوسيط وأوقف الري.", "Controller lost the broker and stopped irrigation."],
  no_open_valve: ["valve_fault", "⚠️ رفض المتحكم تشغيل المضخة: لا يوجد صمام مفتوح.", "Controller refused to start the pump: no open valve."],
};

export class Executor {
  private waiters = new Map<string, (a: AckMsg) => void>();
  private stopAttempts = new Map<string, number>();
  private flowFaults = new Map<string, number[]>();
  private busy = false;
  constructor(private d: ExecutorDeps) {}
  private get ackMs() { return this.d.ackTimeoutMs ?? 5000; }

  private cmd(dev: Doc, body: Record<string, unknown>): Promise<void> {
    return this.d.bus.publish(devTopic(dev.farm_id, dev.mqtt_client_id, "cmd"), { ...body, ts: this.d.now() / 1000, nonce: randomBytes(8).toString("hex") });
  }
  /** Sends a command and waits for its ack (same cmd_id on retries: the controller answers duplicates idempotently). null = no ack. */
  private async request(dev: Doc, body: Record<string, unknown> & { cmd_id: string }, tries = 2): Promise<AckMsg | null> {
    for (let i = 0; i < tries; i++) {
      const p = new Promise<AckMsg | null>((resolve) => {
        const timer = setTimeout(() => { this.waiters.delete(body.cmd_id); resolve(null); }, this.ackMs);
        this.waiters.set(body.cmd_id, (a) => { clearTimeout(timer); this.waiters.delete(body.cmd_id); resolve(a); });
      });
      await this.cmd(dev, body);
      const a = await p;
      if (a) return a;
    }
    return null;
  }

  async sendConfig(dev: Doc): Promise<void> {
    const [valves, pump] = await Promise.all([Valve.find({ device_id: dev.id }), Pump.findOne({ device_id: dev.id })]);
    const lines = new Map((await IrrigationLine.find({ _id: { $in: valves.map((v) => v.line_id) } })).map((l) => [l.id, l]));
    await this.cmd(dev, { cmd_id: randomUUID(), action: "config", config: { channels: valves.map((v) => ({ ch: v.relay_channel, max_runtime_s: (lines.get(v.line_id)?.max_runtime_min ?? 60) * 60 })),
      no_flow_timeout_s: pump?.no_flow_timeout_s ?? 10, pump_max_runtime_s: (pump?.max_runtime_min ?? 60) * 60 } });
  }

  // ------------------------------------------------------------------ acks
  async onAck(dev: Doc, ack: AckMsg): Promise<void> {
    const w = this.waiters.get(ack.cmd_id);
    if (w && (ack.result === "ok" || ack.result === "rejected" || ack.result === "stopped")) { w(ack); if (ack.result !== "stopped") return; }
    if (ack.result === "done" || ack.result === "stopped") return this.finish(dev, ack);
    if (ack.result === "failsafe") return this.failsafe(dev, ack);
  }

  private async eventFor(dev: Doc, ack: AckMsg): Promise<Doc | null> {
    let ev = await IrrigationEvent.findOne({ cmd_id: ack.cmd_id, status: "running" });
    if (!ev && ack.ch != null) {   // a stop command has its own cmd_id: find the run by channel
      const v = await Valve.findOne({ device_id: dev.id, relay_channel: ack.ch });
      if (v) ev = await IrrigationEvent.findOne({ valve_id: v.id, status: "running" });
    }
    return ev;
  }

  private async close(ev: Doc, status: "completed" | "aborted" | "failed", fields: Record<string, unknown>): Promise<Doc | null> {
    const upd = await IrrigationEvent.findOneAndUpdate({ _id: ev.id, status: "running" }, { status, ended_at: new Date(this.d.now()), ...fields }, { returnDocument: "after" });
    if (!upd) return null;
    const [valve, line] = await Promise.all([Valve.findById(upd.valve_id), IrrigationLine.findById(upd.line_id)]);
    if (valve) await Valve.updateOne({ _id: valve.id }, { state: "closed", last_changed_at: new Date(this.d.now()) });
    if (!(await IrrigationEvent.exists({ pump_id: upd.pump_id, status: "running" }))) await Pump.updateOne({ _id: upd.pump_id }, { state: status === "failed" ? "fault" : "off", last_changed_at: new Date(this.d.now()) });
    const after = await Ingest.latest(upd.line_id, "soil_moisture");
    if (after != null) await IrrigationEvent.updateOne({ _id: upd.id }, { moisture_after: after });
    if (upd.actual_volume_l) {
      const day = new Date(this.d.now()).toLocaleDateString("sv-SE", { timeZone: "Africa/Tripoli" });
      await DailyWaterUsage.updateOne({ line_id: upd.line_id, day }, { $inc: { volume_l: upd.actual_volume_l, events_count: 1 } }, { upsert: true });
    }
    this.stopAttempts.delete(upd.id);
    if (line) this.pub(line, { type: "irrigation", line_id: line.id, event_id: upd.id, status, abort_reason: upd.abort_reason ?? null });
    return upd;
  }
  private pub(line: Doc, msg: Record<string, unknown>): void { this.d.hub.publish(`line:${line.id}`, msg); this.d.hub.publish(`farm:${line.farm_id}`, msg); }

  private async finish(dev: Doc, ack: AckMsg): Promise<void> {
    const ev = await this.eventFor(dev, ack);
    if (!ev) return;
    const stopped = ack.result === "stopped";
    await this.close(ev, stopped ? "aborted" : "completed", { actual_volume_l: ack.volume_l, duration_s: ack.duration_s, flow_verified: ack.flow_ok, ...(stopped ? { abort_reason: ev.abort_reason === "stop_requested" ? "stopped_by_user" : (ev.abort_reason ?? "stopped") } : {}) });
  }

  private async failsafe(dev: Doc, ack: AckMsg): Promise<void> {
    const reason = ack.reason ?? "unknown";
    const running = await IrrigationEvent.find({ status: "running", valve_id: { $in: (await Valve.find({ device_id: dev.id })).map((v) => v.id) } });
    for (const ev of running) await this.close(ev, "aborted", { abort_reason: `failsafe_${reason}`, actual_volume_l: ack.volume_l, duration_s: ack.duration_s, flow_verified: false });
    await Pump.updateOne({ device_id: dev.id }, { state: reason === "estop" ? "off" : "fault", last_changed_at: new Date(this.d.now()) });
    const [kind, ar, en] = ALERT_FOR[reason] ?? ["pump_fault", `⚠️ أوقف المتحكم الري لسبب: ${reason}`, `Controller stopped irrigation: ${reason}`];
    await Alert.create({ farm_id: dev.farm_id, device_id: dev.id, kind, severity: reason === "leak" ? "critical" : "high", message_ar: ar, message_en: en, data: { reason } });
    this.d.hub.publish(`farm:${dev.farm_id}`, { type: "alert", kind, reason });
    if (reason === "no_flow" || reason === "leak") {   // a storm of flow failsafes means a failing or tampered sensor/pipe: hand it to the rule engine
      const q = (this.flowFaults.get(dev.id) ?? []).filter((t) => this.d.now() - t < 3_600_000);
      q.push(this.d.now()); this.flowFaults.set(dev.id, q);
      if (q.length >= 3) await this.d.security?.onSensorAnomaly({ device_id: dev.id, line_id: running[0]?.line_id, kind: "flow", value: q.length, reason: "failsafe_storm" });
    }
  }

  // ------------------------------------------------------------------ the loop
  /** One pass: start queued events, send stops, time out stuck runs. Safe to call concurrently (second call is skipped). */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const ev of await IrrigationEvent.find({ status: "queued" }).sort({ created_at: 1 }).limit(20)) await this.start(ev).catch((e) => this.d.log.error({ err: String(e) }, "executor start failed"));
      for (const ev of await IrrigationEvent.find({ status: "running" })) await this.supervise(ev).catch((e) => this.d.log.error({ err: String(e) }, "executor supervise failed"));
    } finally { this.busy = false; }
  }

  private async reject(ev: Doc, reason: string, alert = true): Promise<void> {
    const upd = await IrrigationEvent.findOneAndUpdate({ _id: ev.id, status: { $in: ["queued", "running"] } }, { status: "failed", abort_reason: reason, ended_at: new Date(this.d.now()) }, { returnDocument: "after" });
    if (!upd) return;
    const line = await IrrigationLine.findById(ev.line_id);
    if (line && alert) {
      await Alert.create({ farm_id: line.farm_id, line_id: line.id, kind: "irrigation_failed", severity: "medium", message_ar: `⚠️ تعذّر تشغيل الري لخط «${line.name}» (${reason}).`, message_en: `Irrigation could not start for '${line.name}' (${reason}).`, data: { reason, event_id: ev.id } });
      this.pub(line, { type: "irrigation", line_id: line.id, event_id: ev.id, status: "failed", abort_reason: reason });
    }
  }

  private async start(ev: Doc): Promise<void> {
    const [line, valve, pump] = await Promise.all([IrrigationLine.findById(ev.line_id), Valve.findById(ev.valve_id), Pump.findById(ev.pump_id)]);
    if (!line || !valve || !pump) return this.reject(ev, "no_valve_or_pump");
    // ---- interlock: every condition is checked BEFORE the event may become `running`
    if (valve.device_id !== pump.device_id) return this.reject(ev, "valve_pump_device_mismatch");   // one pump feeds one controller's valves only
    if (line.mode === "off") return this.reject(ev, "line_off");
    if (ev.trigger !== "manual" && ev.trigger !== "emergency_stop" && (line.mode !== "auto" || line.status !== "normal")) return this.reject(ev, "line_not_auto", false);
    const dev = await Device.findById(valve.device_id);
    if (!dev || dev.trust_status !== "approved") return this.reject(ev, "device_not_approved");
    const ageS = (this.d.now() - ev.created_at.getTime()) / 1000;
    const online = dev.last_seen_at && (this.d.now() - dev.last_seen_at.getTime()) / 1000 <= (this.d.onlineWindowS ?? 45);
    if (!online) return ageS > (this.d.queueTtlS ?? 120) ? this.reject(ev, "device_offline") : undefined;   // wait: the controller may just be rebooting
    const rate = line.flow_rate_lpm;
    if (!rate || !ev.planned_volume_l) return this.reject(ev, "flow_rate_unknown");
    const duration = Math.min(Math.ceil((ev.planned_volume_l / rate) * 60), line.max_runtime_min * 60, pump.max_runtime_min * 60);
    const running = await IrrigationEvent.find({ status: "running", pump_id: pump.id });
    if (running.some((r) => r.line_id === ev.line_id || r.valve_id === ev.valve_id)) return this.reject(ev, "already_irrigating", false);
    if (running.length >= (this.d.maxParallelLines ?? 2)) return;   // wait for a free slot
    const cmdId = randomUUID();
    const claimed = await IrrigationEvent.findOneAndUpdate({ _id: ev.id, status: "queued" }, { status: "running", started_at: new Date(this.d.now()), cmd_id: cmdId, moisture_before: await Ingest.latest(line.id, "soil_moisture") ?? undefined }, { returnDocument: "after" });
    if (!claimed) return;   // cancelled by the user between our read and now
    const ack = await this.request(dev, { cmd_id: cmdId, action: "irrigate", ch: valve.relay_channel, duration_s: duration, max_runtime_s: duration });
    if (!ack || ack.result !== "ok") {
      if (!ack) await this.request(dev, { cmd_id: randomUUID(), action: "stop", ch: valve.relay_channel }, 1).catch(() => null);   // it may still have arrived: make sure nothing runs
      await Valve.updateOne({ _id: valve.id }, { state: ack ? "closed" : "fault" });
      return this.reject(claimed, ack ? `controller_${ack.reason ?? "rejected"}` : "no_ack");
    }
    await Promise.all([Valve.updateOne({ _id: valve.id }, { state: "open", last_changed_at: new Date(this.d.now()) }), Pump.updateOne({ _id: pump.id }, { state: "on", last_changed_at: new Date(this.d.now()) })]);
    this.pub(line, { type: "irrigation", line_id: line.id, event_id: ev.id, status: "running", planned_volume_l: ev.planned_volume_l });
  }

  private async supervise(ev: Doc): Promise<void> {
    const valve = await Valve.findById(ev.valve_id);
    const dev = valve ? await Device.findById(valve.device_id) : null;
    if (!valve || !dev || !ev.started_at) return;
    if (ev.abort_reason === "stop_requested") {   // the user pressed stop: tell the controller, retry, and escalate when it never answers
      const n = (this.stopAttempts.get(ev.id) ?? 0) + 1;
      this.stopAttempts.set(ev.id, n);
      const ack = await this.request(dev, { cmd_id: randomUUID(), action: "stop", ch: valve.relay_channel }, 1);
      if (ack?.result === "stopped") return;
      if (n >= 3) {
        await this.close(ev, "failed", { abort_reason: "stop_no_ack" });
        const line = await IrrigationLine.findById(ev.line_id);
        if (line) await Alert.create({ farm_id: line.farm_id, line_id: line.id, device_id: dev.id, kind: "pump_fault", severity: "critical", message_ar: "🚨 لم يؤكد المتحكم أمر الإيقاف. افحص المضخة يدوياً الآن.", message_en: "Controller did not confirm the stop command. Check the pump manually now." });
      }
      return;
    }
    const sinceS = (this.d.now() - ev.started_at.getTime()) / 1000;
    const planned = Math.min(Math.ceil(((ev.planned_volume_l ?? 0) / ((await IrrigationLine.findById(ev.line_id))?.flow_rate_lpm || 1)) * 60), 36000);
    if (sinceS > planned + (this.d.graceS ?? 30)) {   // the controller never reported the end: stop it and close the event honestly
      await this.request(dev, { cmd_id: randomUUID(), action: "stop", ch: valve.relay_channel }, 1);
      await this.close(ev, "failed", { abort_reason: "no_completion" });
    } else if (dev.last_seen_at && (this.d.now() - dev.last_seen_at.getTime()) / 1000 > 90) {   // silent controller: it stopped itself (heartbeat failsafe); record that
      await this.close(ev, "aborted", { abort_reason: "device_offline" });
    }
  }
}
