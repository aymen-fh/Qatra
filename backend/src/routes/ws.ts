/**
 * WebSocket `/api/v1/ws?token=<access jwt>&channels=a,b`. Channels: `line:<id>` live readings/irrigation, `farm:<id>` alerts/irrigation status,
 * `security` (super_admin only). The client subscribes with {"subscribe": [...]}; every channel is authorised against ownership. The token is
 * re-validated against its session every 60 s so a revoked session or locked account loses its stream.
 */
import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { Farm, IrrigationLine } from "../models/index.js";
import { resolvePrincipal, type Principal } from "../plugins/auth.js";
import type { Sink } from "../services/hub.js";

const MAX_CHANNELS = 20;

export async function authorised(p: Principal, channel: string): Promise<boolean> {
  const [kind, ...rest] = channel.split(":");
  const ref = rest.join(":");
  if (kind === "security") return p.user.role === "super_admin" && !ref;
  if ((kind !== "line" && kind !== "farm") || p.user.role !== "farmer" || !ref) return false;
  let farmId = ref;
  if (kind === "line") {
    const z = await IrrigationLine.findById(ref);
    if (!z) return false;
    farmId = z.farm_id;
  }
  const f = await Farm.findById(farmId);
  return !!f && !f.deleted_at && f.owner_id === p.user.id;
}

export default async function wsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/ws", { websocket: true }, async (socket: WebSocket, req) => {
    const q = req.query as { token?: string; channels?: string };
    let p: Principal;
    try { p = await resolvePrincipal(app.jwt, q.token ?? ""); }
    catch { socket.close(4401); return; }   // the browser sees 4401 and refreshes its token

    const subs = new Set<string>();
    const queue: unknown[] = [];
    const sink: Sink = (m) => { if (queue.length >= 200) queue.shift(); queue.push(m); flush(); };   // slow consumer: drop the oldest, keep the stream live
    const send = (m: unknown) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m)); };
    const flush = () => { while (queue.length && socket.bufferedAmount < 1_000_000) send(queue.shift()); };

    async function subscribe(names: unknown[]): Promise<void> {
      for (const name of names.slice(0, MAX_CHANNELS)) {
        if (typeof name !== "string" || subs.has(name) || subs.size >= MAX_CHANNELS) continue;
        if (await authorised(p, name)) { app.hub.subscribe(name, sink); subs.add(name); send({ type: "subscribed", channel: name }); }
        else send({ type: "denied", channel: name });
      }
    }

    socket.on("message", (raw) => {
      let msg: any;   // eslint-disable-line @typescript-eslint/no-explicit-any
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      void (async () => {
        if (Array.isArray(msg.subscribe)) await subscribe(msg.subscribe);
        if (Array.isArray(msg.unsubscribe)) for (const n of msg.unsubscribe) if (subs.delete(n)) app.hub.unsubscribe(n, sink);
        if (msg.type === "ping") send({ type: "pong" });
      })().catch(() => undefined);
    });

    const revalidateMs = Number(process.env.WS_REVALIDATE_MS ?? 60_000);
    const watchdog = setInterval(() => { resolvePrincipal(app.jwt, q.token!).catch(() => socket.close(4401)); }, revalidateMs);
    socket.on("close", () => { clearInterval(watchdog); for (const n of subs) app.hub.unsubscribe(n, sink); });

    if (q.channels) await subscribe(q.channels.split(",").filter(Boolean));
  });
}
