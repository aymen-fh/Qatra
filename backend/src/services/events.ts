import { SecurityEvent } from "../models/index.js";

export interface SecurityEventInput {
  source: "api" | "app" | "system" | "mqtt" | "iot" | "gateway" | "network" | "db" | "auth";
  event_type: string; severity: "info" | "low" | "medium" | "high" | "critical";
  ip?: string | null; user_id?: string | null; endpoint?: string | null; raw?: Record<string, unknown>;
}

type Handler = (e: SecurityEventInput) => void | Promise<void>;
let handler: Handler | null = null;
/** The IDS rule engine (step 6) subscribes here; it never runs inside the request that raised the event. */
export const onSecurityEvent = (h: Handler | null): void => { handler = h; };

export async function logEvent(e: SecurityEventInput): Promise<void> {
  await SecurityEvent.create({ source: e.source, event_type: e.event_type, severity: e.severity, src_ip: e.ip ?? undefined, user_id: e.user_id ?? undefined, endpoint: e.endpoint ?? undefined, raw: e.raw });
  if (handler) void Promise.resolve(handler(e)).catch(() => undefined);
}
