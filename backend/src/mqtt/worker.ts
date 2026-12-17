/** MQTT worker: wires ingest + executor to a bus, sends the server heartbeat, and raises an offline alert when a controller goes silent. */
import type { FastifyBaseLogger } from "fastify";
import { Alert, Device } from "../models/index.js";
import type { Hub } from "../services/hub.js";
import type { Bus } from "./bus.js";
import { Executor } from "./executor.js";
import { Ingest, type Security } from "./ingest.js";
import { heartbeatTopic } from "./protocol.js";

export interface WorkerDeps { bus: Bus; hub: Hub; log: FastifyBaseLogger; security?: Security; now?: () => number; maxSkewS?: number; heartbeatS?: number; staleS?: number; ackTimeoutMs?: number; queueTtlS?: number; onlineWindowS?: number }

export class MqttWorker {
  readonly executor: Executor;
  readonly ingest: Ingest;
  private timers: NodeJS.Timeout[] = [];
  private alerted = new Set<string>();
  private now: () => number;
  constructor(private d: WorkerDeps) {
    this.now = d.now ?? Date.now;
    this.executor = new Executor({ bus: d.bus, hub: d.hub, log: d.log, now: this.now, security: d.security, ackTimeoutMs: d.ackTimeoutMs, queueTtlS: d.queueTtlS, onlineWindowS: d.onlineWindowS });
    this.ingest = new Ingest({ bus: d.bus, hub: d.hub, log: d.log, now: this.now, maxSkewS: d.maxSkewS ?? 60, security: d.security,
      onAck: (dev, ack) => this.executor.onAck(dev, ack), onBoot: (dev) => this.executor.sendConfig(dev) });
  }

  async start(): Promise<void> {
    await this.ingest.start();
    const every = (ms: number, fn: () => Promise<void>) => { const t = setInterval(() => void fn().catch((e) => this.d.log.error({ err: String(e) }, "worker task failed")), ms); t.unref(); this.timers.push(t); };
    every((this.d.heartbeatS ?? 5) * 1000, () => this.heartbeat());
    every(1000, () => this.executor.tick());
    every(30_000, async () => { await this.watchOffline(); });
  }
  async stop(): Promise<void> { for (const t of this.timers) clearInterval(t); this.timers = []; }

  /** Controllers fail safe when this stops (15 s): that is the "server gone" failsafe. Sent to every farm that has an approved controller. */
  async heartbeat(): Promise<void> {
    for (const farm of await Device.distinct("farm_id", { trust_status: "approved" })) await this.d.bus.publish(heartbeatTopic(farm as string), { ts: this.now() / 1000 });
  }

  async watchOffline(staleS = this.d.staleS ?? 180): Promise<number> {
    let n = 0;
    for (const dev of await Device.find({ trust_status: "approved", last_seen_at: { $ne: null } })) {
      const silent = (this.now() - dev.last_seen_at.getTime()) / 1000 > staleS;
      if (!silent) { this.alerted.delete(dev.id); continue; }
      if (this.alerted.has(dev.id)) continue;
      this.alerted.add(dev.id); n++;
      await Device.updateOne({ _id: dev.id }, { state: "offline" });
      await Alert.create({ farm_id: dev.farm_id, device_id: dev.id, kind: "sensor_offline", severity: "medium", message_ar: "⚠️ متحكم الحقل لا يرسل بيانات منذ فترة.", message_en: "Field controller stopped reporting." });
    }
    return n;
  }
}
