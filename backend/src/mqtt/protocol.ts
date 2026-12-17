/** Wire protocol between the server and the ESP32 field controller. Topics: qatra/{farm}/dev/{device}/{telemetry,status,log,cmd,ack} + qatra/{farm}/server/heartbeat. */
import { z } from "zod";

export const devTopic = (farm: string, device: string, kind: "telemetry" | "status" | "log" | "cmd" | "ack") => `qatra/${farm}/dev/${device}/${kind}`;
export const heartbeatTopic = (farm: string) => `qatra/${farm}/server/heartbeat`;
export const DEV_PATTERNS = ["telemetry", "status", "log", "ack"].map((k) => `qatra/+/dev/+/${k}`);

const num = z.number().finite();
export const Telemetry = z.object({
  seq: z.number().int().min(0), ts: num,                                           // ts = epoch seconds on the device (NTP-synced)
  soil: z.array(z.object({ ch: z.number().int().min(1).max(8), raw: z.number().int().min(0).max(65535), pct: num.optional() })).max(8).optional(),
  air_temp_c: num.nullish(), air_hum_pct: num.nullish(), flow_lpm: num.min(0).nullish(),
  pump: z.enum(["on", "off"]).optional(), open_channels: z.array(z.number().int()).max(8).optional(), rssi: z.number().int().optional(), fw: z.string().max(40).optional(),
});
export const Status = z.object({ state: z.enum(["boot", "online", "offline"]), uptime_s: z.number().int().optional(), ip: z.string().max(45).optional(), fw: z.string().max(40).optional() });
export const LogMsg = z.object({ ts: num, level: z.enum(["debug", "info", "warn", "error"]), msg: z.string().max(500) });
export const Ack = z.object({
  cmd_id: z.string().min(1).max(80), ts: num, result: z.enum(["ok", "rejected", "done", "stopped", "failsafe"]), ch: z.number().int().optional(),
  reason: z.string().max(60).optional(), volume_l: num.min(0).optional(), duration_s: num.min(0).optional(), flow_ok: z.boolean().optional(), pump: z.enum(["on", "off"]).optional(),
});
export type TelemetryMsg = z.infer<typeof Telemetry>;
export type AckMsg = z.infer<typeof Ack>;
export const SCHEMAS = { telemetry: Telemetry, status: Status, log: LogMsg, ack: Ack } as const;
export const FAILSAFE_REASONS = ["no_flow", "leak", "heartbeat_lost", "max_runtime", "estop", "mqtt_disconnected", "no_open_valve"] as const;
