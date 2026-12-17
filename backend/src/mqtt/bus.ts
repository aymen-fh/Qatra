/** Message bus abstraction: InMemoryBus (simulator / tests) and MqttBus (real Mosquitto over TLS). */
import { readFileSync } from "node:fs";
import mqtt, { type MqttClient } from "mqtt";

export type Handler = (topic: string, payload: Buffer) => Promise<void> | void;
export interface Bus {
  connected: boolean;
  publish(topic: string, payload: object | Buffer, retain?: boolean): Promise<void>;
  subscribe(pattern: string, handler: Handler): Promise<void>;
  close(): Promise<void>;
}

export function topicMatches(pattern: string, topic: string): boolean {
  const p = pattern.split("/"), t = topic.split("/");
  for (let i = 0; i < p.length; i++) {
    if (p[i] === "#") return true;
    if (i >= t.length || (p[i] !== "+" && p[i] !== t[i])) return false;
  }
  return p.length === t.length;
}
const raw = (p: object | Buffer): Buffer => (Buffer.isBuffer(p) ? p : Buffer.from(JSON.stringify(p)));

/** Delivers through the event loop (never inline), like a broker. `idle()` waits for every handler, including the ones they trigger. */
export class InMemoryBus implements Bus {
  connected = true;
  log: { topic: string; payload: Buffer }[] = [];
  private subs: { pattern: string; handler: Handler }[] = [];
  private retained = new Map<string, Buffer>();
  private pending = new Set<Promise<void>>();

  private deliver(h: Handler, topic: string, payload: Buffer): void {
    const t: Promise<void> = Promise.resolve().then(() => h(topic, payload)).catch(() => undefined).then(() => { this.pending.delete(t); });
    this.pending.add(t);
  }
  async publish(topic: string, payload: object | Buffer, retain = false): Promise<void> {
    if (!this.connected) return;   // an offline client cannot publish
    const b = raw(payload);
    this.log.push({ topic, payload: b });
    if (retain) this.retained.set(topic, b);
    for (const s of [...this.subs]) if (topicMatches(s.pattern, topic)) this.deliver(s.handler, topic, b);
  }
  async subscribe(pattern: string, handler: Handler): Promise<void> {
    this.subs.push({ pattern, handler });
    for (const [t, b] of this.retained) if (topicMatches(pattern, t)) this.deliver(handler, t, b);
  }
  async idle(): Promise<void> { while (this.pending.size) await Promise.all([...this.pending]); }
  published(pattern: string): Record<string, any>[] { return this.log.filter((m) => topicMatches(pattern, m.topic)).map((m) => JSON.parse(m.payload.toString())); }   // eslint-disable-line @typescript-eslint/no-explicit-any
  async close(): Promise<void> { this.connected = false; }
}

/** TLS 1.2+, per-client username/password, CA pinned from a file, QoS 1, automatic reconnect with backoff. */
export class MqttBus implements Bus {
  connected = false;
  private subs: { pattern: string; handler: Handler }[] = [];
  private client: MqttClient;
  constructor(o: { url: string; username: string; password: string; caPath: string; clientId: string; will?: { topic: string; payload: object } }) {
    this.client = mqtt.connect(o.url, {
      username: o.username, password: o.password, clientId: o.clientId, ca: o.url.startsWith("mqtts") ? readFileSync(o.caPath) : undefined, rejectUnauthorized: true,
      reconnectPeriod: 2000, clean: true, will: o.will ? { topic: o.will.topic, payload: Buffer.from(JSON.stringify(o.will.payload)), qos: 1, retain: true } : undefined,
    });
    this.client.on("connect", () => { this.connected = true; for (const s of this.subs) this.client.subscribe(s.pattern, { qos: 1 }); });
    this.client.on("close", () => { this.connected = false; });
    this.client.on("error", () => undefined);   // reconnect handles it; the caller watches `connected`
    this.client.on("message", (topic, payload) => { for (const s of this.subs) if (topicMatches(s.pattern, topic)) void Promise.resolve(s.handler(topic, payload)).catch(() => undefined); });
  }
  async publish(topic: string, payload: object | Buffer, retain = false): Promise<void> { await this.client.publishAsync(topic, raw(payload), { qos: 1, retain }); }
  async subscribe(pattern: string, handler: Handler): Promise<void> {
    this.subs.push({ pattern, handler });
    if (this.connected) await this.client.subscribeAsync(pattern, { qos: 1 });
  }
  async close(): Promise<void> { await this.client.endAsync(); this.connected = false; }
}
