import { isIP } from "node:net";
import { SecuritySetting } from "../models/index.js";

/** Security settings: code defaults, overridable per key in the `security_settings` collection. */
export const DEFAULTS: Record<string, boolean | number | string | string[]> = {
  http_min_confidence: 0.85, flow_min_confidence: 0.8,
  brute_force_threshold: 5, brute_force_window_s: 300,
  dos_rps: 60, auth_rate_limit: 20, invalid_token_threshold: 10,
  sensor_jump_soil: 30, sensor_jump_temp: 15, sensor_jump_humidity: 40, sensor_jump_window_s: 120,
  lock_minutes: 15, block_hours_brute_force: 1, block_hours_injection: 24, block_hours_scan: 24, block_hours_dos: 2, rate_limit_minutes: 15,
  notify_min_severity: "high", admin_ip_allowlist: [], mfa_required_super_admin: true,
  "playbook.brute_force": true, "playbook.sql_injection": true, "playbook.xss": true, "playbook.port_scan": true, "playbook.dos": true, "playbook.ddos": true,
  "playbook.unauthorized_access": true, "playbook.suspicious_api": true, "playbook.sensor_tampering": true,
};
export type Settings = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any

export async function loadSettings(): Promise<Settings> {
  const out: Settings = { ...DEFAULTS };
  for (const row of await SecuritySetting.find()) if (row.id in DEFAULTS) out[row.id] = row.value;   // unknown keys are ignored, never trusted
  return out;
}

/** Type/range check for an update; throws Error(code). */
export function validateSetting(key: string, value: unknown): unknown {
  if (!(key in DEFAULTS)) throw new Error("unknown_setting");
  const d = DEFAULTS[key];
  if (typeof d === "boolean") { if (typeof value !== "boolean") throw new Error("expected_bool"); return value; }
  if (typeof d === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error("expected_positive_number");
    if (key.endsWith("confidence") && (value < 0.5 || value > 1)) throw new Error("confidence_between_0.5_and_1");
    return value;
  }
  if (Array.isArray(d)) {
    if (!Array.isArray(value) || value.length > 100 || value.some((v) => typeof v !== "string" || !isIP(v))) throw new Error("expected_list_of_ips");
    return value;
  }
  if (!["low", "medium", "high", "critical"].includes(String(value))) throw new Error("invalid_severity");
  return value;
}
