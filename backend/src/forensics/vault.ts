/** Evidence vault: collection (spec 11.2), AES-256-GCM sealing, integrity verification. Every touch writes a hash-chained custody entry. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.js";
import { ApiRequestLog, AuditLog, CaseTimeline, Device, Evidence, IdsDetection, LoginAttempt, ResponseAction, SecurityEvent, Session, User } from "../models/index.js";
import { windowOf } from "./applog.js";
import { appendCustody } from "./custody.js";
import { KeyStore } from "./keystore.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const PRE = 30 * 60_000, POST = 10 * 60_000;
export const NOT_COLLECTED: Record<string, string> = {
  system_log: "journald lives on the gateway/host; collected by the gateway agent (hardening phase)",
  mqtt_log: "Mosquitto logs live on the gateway; not shipped to the cloud yet",
  esp32_log: "the ESP32 `log` topic is not stored by the gateway yet",
  "network_capture(pcap)": "the gateway tcpdump ring buffer is not implemented; flow features from detections are collected instead",
};
export const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const jsonl = (rows: object[]): Buffer => Buffer.from(rows.map((r) => JSON.stringify(r, (_k, v) => (v instanceof Date ? v.toISOString() : v))).join("\n"));

export class Vault {
  readonly keys: KeyStore;
  constructor(readonly cfg: Config) { this.keys = new KeyStore(cfg); }

  /** SHA-256 of plaintext -> AES-256-GCM (random 96-bit nonce, evidence number bound as AAD) -> SHA-256 of ciphertext -> store -> custody collected + sealed. */
  async seal(c: Doc, kind: string, description: string, plain: Buffer, t0: Date, t1: Date, actorId?: string | null): Promise<Doc> {
    const kid = await this.keys.ensureMetadata();
    const n = (await Evidence.countDocuments({ case_id: c.id })) + 1;
    const number = `EV-${c.case_number}-${String(n).padStart(2, "0")}`;
    const nonce = randomBytes(12);
    const ci = createCipheriv("aes-256-gcm", this.keys.get(kid), nonce);
    ci.setAAD(Buffer.from(number));
    const cipher = Buffer.concat([ci.update(plain), ci.final(), ci.getAuthTag()]);
    const dir = join(this.cfg.EVIDENCE_DIR, c.case_number);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${number}-${nonce.toString("hex").slice(0, 8)}.enc`);   // unique name + "wx": sealed evidence can never be overwritten, even if a case number is reused
    writeFileSync(path, cipher, { mode: 0o600, flag: "wx" }); chmodSync(path, 0o600);
    const ev = await Evidence.create({ case_id: c.id, evidence_number: number, kind, description, time_from: t0, time_to: t1, storage_path: path, size_bytes: plain.length,
      sha256_plain: sha(plain), sha256_cipher: sha(cipher), enc_alg: "AES-256-GCM", key_id: kid, nonce, collected_by: actorId ?? undefined });
    await appendCustody(ev.id, "collected", { actor_id: actorId, sha256_observed: ev.sha256_plain, integrity_ok: true, note: `${kind}: ${description}` });
    await appendCustody(ev.id, "sealed", { actor_id: actorId, sha256_observed: ev.sha256_cipher, integrity_ok: true, note: `AES-256-GCM key ${kid}` });
    await CaseTimeline.create({ case_id: c.id, kind: "evidence", description: `${number} (${kind}) sha256=${ev.sha256_plain.slice(0, 16)}…`, ref_table: "evidence", ref_id: ev.id, actor_id: actorId ?? undefined });
    return ev;
  }

  /** Throws Error(reason) when the file is missing, altered, or fails authentication. */
  decrypt(ev: Doc): Buffer {
    if (!existsSync(ev.storage_path)) throw new Error("blob_missing");
    const cipher = readFileSync(ev.storage_path);
    if (sha(cipher) !== ev.sha256_cipher) throw new Error("cipher_hash_mismatch");
    let plain: Buffer;
    try {
      const d = createDecipheriv("aes-256-gcm", this.keys.get(ev.key_id), Buffer.from(ev.nonce));
      d.setAAD(Buffer.from(ev.evidence_number));
      d.setAuthTag(cipher.subarray(cipher.length - 16));
      plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
    } catch { throw new Error("authentication_failed"); }
    if (sha(plain) !== ev.sha256_plain) throw new Error("plain_hash_mismatch");
    return plain;
  }

  async verify(ev: Doc, actorId?: string | null, ip?: string | null) {
    let ok = true, why: string | null = null, observed: string | null;
    try { observed = sha(this.decrypt(ev)); }
    catch (e) { ok = false; why = (e as Error).message; observed = existsSync(ev.storage_path) ? sha(readFileSync(ev.storage_path)) : null; }
    await appendCustody(ev.id, "verified", { actor_id: actorId, actor_ip: ip, sha256_observed: observed, integrity_ok: ok, note: why ?? "hash and authentication tag match" });
    if (!ok) await SecurityEvent.create({ source: "system", event_type: "evidence_integrity_failure", severity: "critical", user_id: actorId ?? undefined, raw: { evidence: ev.evidence_number, reason: why } });
    return { evidence_number: ev.evidence_number, integrity_ok: ok, reason: why, sha256_expected: ev.sha256_plain, sha256_observed: observed };
  }

  async collectCase(c: Doc, actorId?: string | null) {
    const t0 = new Date((c.first_seen_at ?? c.detected_at).getTime() - PRE), t1 = new Date((c.last_seen_at ?? c.detected_at).getTime() + POST);
    const ips: string[] = c.src_ips ?? [];
    const made: Doc[] = [];
    const add = async (kind: string, desc: string, rows: object[]) => { if (rows.length) made.push(await this.seal(c, kind, `${desc} (${rows.length})`, jsonl(rows), t0, t1, actorId)); };
    const win = { $gte: t0, $lte: t1 };

    const api = await ApiRequestLog.find({ created_at: win, ...(ips.length ? { ip: { $in: ips } } : {}) }).sort({ created_at: 1 }).limit(5000);
    await add("api_log", "API request log", api.map((r) => ({ ts: r.created_at, ip: r.ip, user_id: r.user_id, method: r.method, path: r.path, query: r.query, status: r.status, ua: r.user_agent })));
    const evs = (await SecurityEvent.find({ created_at: win }).sort({ created_at: 1 }).limit(5000)).filter((e) => !ips.length || ips.includes(e.src_ip) || !e.src_ip);
    await add("app_log", "Security events", evs.filter((e) => e.source !== "gateway").map((e) => ({ ts: e.created_at, source: e.source, type: e.event_type, severity: e.severity, ip: e.src_ip, endpoint: e.endpoint, excerpt: e.payload_excerpt })));
    await add("gateway_log", "Gateway security events", evs.filter((e) => e.source === "gateway").map((e) => ({ ts: e.created_at, type: e.event_type, severity: e.severity, ip: e.src_ip, raw: e.raw })));
    await add("app_log", "Application log (in-process ring buffer)", windowOf(t0, t1));
    await add("db_log", "Audit log rows", (await AuditLog.find({ ts: win }).sort({ seq: 1 }).limit(5000)).map((a) => ({ seq: a.seq, ts: a.ts, actor: a.actor_id, role: a.actor_role, action: a.action, entity: a.entity, entity_id: a.entity_id, ip: a.ip, hash: a.hash })));
    await add("db_log", "Login attempts", (await LoginAttempt.find({ created_at: win, ...(ips.length ? { ip: { $in: ips } } : {}) }).sort({ created_at: 1 }).limit(5000))
      .map((r) => ({ ts: r.created_at, email: r.email_tried, ip: r.ip, success: r.success, reason: r.failure_reason, ua: r.user_agent })));
    const dets = await IdsDetection.find({ case_id: c.id }).sort({ created_at: 1 });
    await add("network_capture", "Flow features / detector inputs (no pcap)", dets.map((d) => ({ ts: d.created_at, detector: d.detector, label: d.label, confidence: d.confidence, ip: d.src_ip, features: d.features })));

    const uids = new Set<string>([...evs.map((e) => e.user_id), ...(ips.length ? api.map((r) => r.user_id) : [])].filter(Boolean));
    if (c.target_kind === "account" && c.target_ref) uids.add(c.target_ref);
    const users = [];
    for (const u of uids.size ? await User.find({ _id: { $in: [...uids] } }) : []) {
      const sess = await Session.find({ user_id: u.id }).sort({ created_at: -1 }).limit(20);
      users.push({ id: u.id, email: u.email, role: u.role, status: u.status, locked_until: u.locked_until, failed_login_count: u.failed_login_count, last_login_at: u.last_login_at, last_login_ip: u.last_login_ip,
        sessions: sess.map((s) => ({ ip: s.ip, created_at: s.created_at, revoked_at: s.revoked_at, reason: s.revoked_reason })) });   // never credentials
    }
    await add("user_info", "User snapshot (no credentials)", users);
    const devIds = new Set<string>(dets.filter((d) => d.target_kind === "device" && d.target_ref).map((d) => d.target_ref));
    if (c.target_kind === "device" && c.target_ref) devIds.add(c.target_ref);
    const devs = devIds.size ? await Device.find({ _id: { $in: [...devIds] } }) : [];
    await add("device_info", "Device snapshot (no credentials)", devs.map((d) => ({ id: d.id, client_id: d.mqtt_client_id, type: d.type, mac: d.mac, trust_status: d.trust_status, last_seen_at: d.last_seen_at, farm_id: d.farm_id })));
    const acts = await ResponseAction.find({ case_id: c.id }).sort({ executed_at: 1 });
    const tl = await CaseTimeline.find({ case_id: c.id, kind: { $ne: "evidence" } }).sort({ ts: 1 });
    await add("timeline", "Generated incident timeline", [...tl.map((t) => ({ ts: t.ts, kind: t.kind, text: t.description })), ...acts.map((a) => ({ ts: a.executed_at, kind: "response_action", text: `${a.action} ${a.status} ${a.result ?? ""}` }))]
      .sort((a, b) => String(a.ts instanceof Date ? a.ts.toISOString() : a.ts).localeCompare(String(b.ts instanceof Date ? b.ts.toISOString() : b.ts))));
    return { collected: made.map((e) => e.evidence_number), window: [t0, t1], not_collected: NOT_COLLECTED };
  }
}
