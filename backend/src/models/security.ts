import mongoose, { type Model } from "mongoose";
const { model, models } = mongoose;
import { makeLogSchema, makeSchema, oneOf, ref, SEVERITIES } from "./base.js";

export const LABELS = ["normal", "sql_injection", "xss", "brute_force", "port_scan", "dos", "ddos", "unauthorized_access", "suspicious_api", "sensor_tampering"] as const;

/** retention 180 days (TTL) */
export const SecurityEvent: Model<any> = models.SecurityEvent ?? model("SecurityEvent", makeLogSchema({
  source: oneOf(["api", "app", "system", "mqtt", "iot", "gateway", "network", "db", "auth"], { required: true }), event_type: { type: String, required: true },
  severity: oneOf(SEVERITIES, { required: true }), src_ip: String, user_id: ref("User"), device_id: ref("Device"), gateway_id: String,
  endpoint: String, http_method: String, status_code: Number, payload_excerpt: String, raw: {},
}, {}, [[{ created_at: 1 }, { expireAfterSeconds: 180 * 86400 }], [{ src_ip: 1, created_at: -1 }]]));

/** retention 14 days (TTL) */
export const ApiRequestLog: Model<any> = models.ApiRequestLog ?? model("ApiRequestLog", makeLogSchema({
  ip: { type: String, required: true }, user_id: ref("User"), method: String, path: String, query: String, status: Number, latency_ms: Number,
  req_bytes: Number, res_bytes: Number, user_agent: String, request_id: String,
}, {}, [[{ created_at: 1 }, { expireAfterSeconds: 14 * 86400 }], [{ ip: 1, created_at: -1 }]]));

export const IdsDetection: Model<any> = models.IdsDetection ?? model("IdsDetection", makeLogSchema({
  detector: oneOf(["flow_model", "http_model", "rule", "signature"], { required: true }), label: oneOf(LABELS, { required: true }),
  confidence: Number, severity: oneOf(SEVERITIES, { required: true }), src_ip: String, case_id: ref("SecurityCase"),
  target_kind: oneOf(["service", "device", "endpoint", "account"]), target_ref: String, event_ids: [String], features: {},
}));

export const SecurityCase: Model<any> = models.SecurityCase ?? model("SecurityCase", makeSchema({
  case_number: { type: String, required: true, unique: true }, title: { type: String, required: true }, attack_type: oneOf(LABELS), severity: oneOf(SEVERITIES, { required: true }),
  status: oneOf(["open", "investigating", "contained", "eradicated", "recovered", "closed", "false_positive"], { default: "open" }),
  detected_at: Date, first_seen_at: Date, last_seen_at: Date, src_ips: [String], target_kind: String, target_ref: String, ai_confidence: Number,
  assigned_to: ref("User"), summary: String, root_cause: String, lessons_learned: String, closed_at: Date, closed_by: ref("User"),
}));

export const CaseTimeline: Model<any> = models.CaseTimeline ?? model("CaseTimeline", makeLogSchema({
  case_id: ref("SecurityCase", { required: true, index: true }), ts: { type: Date, default: () => new Date() },
  kind: oneOf(["detection", "action", "evidence", "note", "status_change"], { required: true }), description: String, actor_id: ref("User"), ref_table: String, ref_id: String,
}));

export const ResponseAction: Model<any> = models.ResponseAction ?? model("ResponseAction", makeSchema({
  case_id: ref("SecurityCase", { required: true, index: true }),
  action: oneOf(["block_ip", "unblock_ip", "lock_account", "unlock_account", "revoke_sessions", "quarantine_device", "revoke_device_credentials", "rate_limit_ip", "disable_endpoint", "notify"], { required: true }),
  automatic: { type: Boolean, default: false }, params: {}, status: oneOf(["pending", "done", "failed", "reverted"], { default: "pending" }),
  result: String, executed_by: ref("User"), executed_at: Date, expires_at: Date, reverted_at: Date, reverted_by: ref("User"),
}));

export const BlockedIP: Model<any> = models.BlockedIP ?? model("BlockedIP", makeSchema({
  ip: { type: String, required: true, unique: true }, reason: { type: String, required: true }, case_id: ref("SecurityCase"), blocked_by: ref("User"),
  expires_at: Date, scope: oneOf(["cloud", "edge", "both"], { default: "both" }),
}));

export const EncryptionKey: Model<any> = models.EncryptionKey ?? model("EncryptionKey", makeSchema({
  _id: { type: String }, purpose: { type: String, required: true }, status: oneOf(["active", "retired", "compromised"], { default: "active" }), retired_at: Date,
}));

export const EVIDENCE_KINDS = ["system_log", "app_log", "api_log", "esp32_log", "gateway_log", "mqtt_log", "db_log", "network_capture", "user_info", "device_info", "timeline", "other"] as const;
export const Evidence: Model<any> = models.Evidence ?? model("Evidence", makeSchema({
  case_id: ref("SecurityCase", { required: true, index: true }), evidence_number: { type: String, required: true, unique: true }, kind: oneOf(EVIDENCE_KINDS, { required: true }),
  description: String, time_from: { type: Date, required: true }, time_to: { type: Date, required: true }, storage_path: { type: String, required: true },
  size_bytes: { type: Number, required: true }, sha256_plain: { type: String, required: true }, sha256_cipher: { type: String, required: true },
  enc_alg: { type: String, default: "AES-256-GCM" }, key_id: ref("EncryptionKey", { required: true }), nonce: { type: Buffer, required: true }, collected_by: ref("User"),
}));

/** Append-only, hash-chained per evidence item (no update/delete routes; see services/custody). */
export const ChainOfCustody: Model<any> = models.ChainOfCustody ?? model("ChainOfCustody", makeLogSchema({
  evidence_id: ref("Evidence", { required: true }), seq: { type: Number, required: true },
  action: oneOf(["collected", "sealed", "viewed", "downloaded", "verified", "exported", "transferred", "decrypted"], { required: true }),
  actor_id: ref("User"), actor_ip: String, ts: { type: Date, required: true }, sha256_observed: String, integrity_ok: Boolean, note: String,
  prev_entry_hash: String, entry_hash: { type: String, required: true },
}, {}, [[{ evidence_id: 1, seq: 1 }, { unique: true }]]));

export const ForensicReport: Model<any> = models.ForensicReport ?? model("ForensicReport", makeLogSchema({
  case_id: ref("SecurityCase", { required: true, index: true }), version: { type: Number, required: true }, file_path: String, sha256: String,
  integrity_summary: {}, content: {}, generated_by: ref("User"),
}, {}, [[{ case_id: 1, version: 1 }, { unique: true }]]));

/** Append-only, one global chain: `seq` is unique, so two writers cannot both extend the same tip. */
export const AuditLog: Model<any> = models.AuditLog ?? model("AuditLog", makeLogSchema({
  seq: { type: Number, required: true, unique: true }, actor_id: ref("User"), actor_role: String, action: { type: String, required: true, maxlength: 60 },
  entity: { type: String, required: true, maxlength: 40 }, entity_id: String, before: {}, after: {}, ip: String, user_agent: String,
  ts: { type: Date, required: true }, prev_hash: String, hash: { type: String, required: true },
}));

export const PentestReport: Model<any> = models.PentestReport ?? model("PentestReport", makeSchema({
  title: { type: String, required: true }, scope: String, methodology: String, tools: String, performed_by: ref("User"), performed_at: { type: Date, required: true }, findings: [{}],
}));

export const SecuritySetting: Model<any> = models.SecuritySetting ?? model("SecuritySetting", makeSchema({
  _id: { type: String }, value: {}, description: String, updated_by: ref("User"),
}));
