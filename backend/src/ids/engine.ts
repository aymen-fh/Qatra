/**
 * SecurityEngine: in-memory rate limiting / IP blocking, the deterministic rule engine, signatures, an optional ML classifier, detection -> case ->
 * playbook, and notifications. One instance per app (`app.security`).
 * Nothing blocks a request on analysis: it runs after the response (`spawn`); only the cheap checks (blocked IP, rate limit) run inline.
 * The ML models live in the Python `ids-sensor` service (step 8): plug it in with `setClassifier`; without it signatures + rules still work.
 */
import type { FastifyInstance } from "fastify";
import { Alert, BlockedIP, CaseTimeline, Device, Farm, IdsDetection, IrrigationLine, LoginAttempt, Notification, ResponseAction, SecurityCase, SecurityEvent, Session, User, ApiRequestLog } from "../models/index.js";
import { DEFAULTS, loadSettings, type Settings } from "../security/settings.js";
import { sendPush } from "../services/push.js";
import { ATTACK_AR, SEVERITY, SEV_ORDER } from "./labels.js";
import * as response from "./response.js";
import { normalizeRequest, signatureMatch } from "./signatures.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const OPEN = ["open", "investigating", "contained"];
const DEDUPE_MS = 60_000;
const SECRET_FIELD = /("(?:password|current_password|new_password|refresh_token|access_token|mfa_token|code|secret)"\s*:\s*")[^"]*(")/gi;
export const mask = (t: string): string => t.replace(SECRET_FIELD, "$1[masked]$2");

export interface Classifier { classifyFlow?(f: Record<string, number | undefined>): Promise<{ label: string; confidence: number; probs?: Record<string, number> } | null>; classifyHttp(text: { method: string; path: string; query?: string | null; body?: string | null; normalized: string }): Promise<{ label: string; confidence: number; probs?: Record<string, number> } | null> }
export interface RequestInfo { ip: string; user_id?: string | null; method: string; path: string; query?: string | null; status: number; latency_ms: number; req_bytes?: number; res_bytes?: number; user_agent?: string; request_id?: string; body?: string | null }

export class SecurityEngine {
  settings: Settings = { ...DEFAULTS };
  blocked = new Map<string, Date | null>();
  penalty = new Map<string, Date>();
  classifier: Classifier | null = null;
  private hits = new Map<string, number[]>();
  private authHits = new Map<string, number[]>();
  private badTokens = new Map<string, number[]>();
  private recent = new Map<string, { at: number; id: string }>();
  private tasks = new Set<Promise<unknown>>();
  private loaded = false;
  private loadedAt = 0;
  private chain: Promise<unknown> = Promise.resolve();   // detections are serialised: unique case numbers, no duplicate cases from racing tasks
  private newCase: string | null = null;
  pending: Promise<unknown>[] = [];

  constructor(private app: FastifyInstance) {}

  cfg<T = any>(key: string): T { return (this.settings[key] ?? DEFAULTS[key]) as T; }   // eslint-disable-line @typescript-eslint/no-explicit-any
  setClassifier(c: Classifier | null): void { this.classifier = c; }
  invalidate(): void { this.loaded = false; }

  spawn(p: Promise<unknown>): void {
    const t = p.catch((e) => this.app.log.warn({ err: String(e) }, "security task failed")).finally(() => this.tasks.delete(t));
    this.tasks.add(t);
  }
  async drain(): Promise<void> { while (this.tasks.size) await Promise.all([...this.tasks]); }

  async ensureLoaded(): Promise<void> {
    if (this.loaded && Date.now() - this.loadedAt < 30_000) return;
    this.settings = await loadSettings();
    const now = new Date();
    this.blocked = new Map((await BlockedIP.find()).filter((b) => !b.expires_at || b.expires_at > now).map((b) => [b.ip, b.expires_at ?? null]));
    this.loaded = true; this.loadedAt = Date.now();
  }

  // ------------------------------------------------------------------ inline checks (no DB, no ML)
  /** Returns [status, detail] to reject the request right away, else null. Expired blocks are dropped lazily. */
  inlineCheck(ip: string | undefined, path: string): [number, string] | null {
    if (!ip) return null;
    if (this.blocked.has(ip)) {
      const exp = this.blocked.get(ip);
      if (!exp || exp > new Date()) return [403, "blocked"];
      this.blocked.delete(ip);
    }
    const now = Date.now();
    let limit = Number(this.cfg("dos_rps"));
    const pen = this.penalty.get(ip);
    if (pen) { if (pen > new Date()) limit = Math.max(1, limit / 5); else this.penalty.delete(ip); }
    const q = this.window(this.hits, ip, now, 1000);
    if (q.length > limit) { this.pending.push(this.detect("dos", "rule", 1, ip, "service", "api", { rps: q.length, limit })); return [429, "rate_limited"]; }
    if (path.startsWith("/api/v1/auth/") && this.window(this.authHits, ip, now, 10_000).length > Number(this.cfg("auth_rate_limit"))) return [429, "rate_limited"];
    return null;
  }
  private window(m: Map<string, number[]>, key: string, now: number, ms: number): number[] {
    const q = (m.get(key) ?? m.set(key, []).get(key)!);
    q.push(now);
    while (q.length && now - q[0]! > ms) q.shift();
    return q;
  }
  flushPending(): void { const p = this.pending; this.pending = []; for (const x of p) this.spawn(x); }

  // ------------------------------------------------------------------ request analysis
  async onRequest(r: RequestInfo): Promise<void> {
    await this.ensureLoaded();
    await ApiRequestLog.create({ ip: r.ip, user_id: r.user_id ?? undefined, method: r.method, path: r.path.slice(0, 500), query: r.query?.slice(0, 1000), status: r.status, latency_ms: r.latency_ms,
      req_bytes: r.req_bytes, res_bytes: r.res_bytes, user_agent: (r.user_agent ?? "").slice(0, 400), request_id: r.request_id });
    if (r.status === 401 && !r.path.startsWith("/api/v1/auth/login")) {
      const q = this.window(this.badTokens, r.ip, Date.now(), 300_000);
      const thr = Number(this.cfg("invalid_token_threshold"));
      if (q.length >= thr) { this.badTokens.delete(r.ip); await this.detect("unauthorized_access", "rule", 1, r.ip, "endpoint", r.path.slice(0, 200), { rule: "invalid_tokens", count: thr }, { user_id: r.user_id }); }
    }
    const normalized = normalizeRequest(r.method, r.path, r.query, r.body);
    let label = "normal", conf = 0, detector = "http_model", probs: Record<string, number> | undefined;
    const ml = this.classifier ? await this.classifier.classifyHttp({ method: r.method, path: r.path, query: r.query, body: r.body, normalized }).catch(() => null) : null;
    if (ml) { label = ml.label; conf = ml.confidence; probs = ml.probs; }
    if (label === "normal" || conf < Number(this.cfg("http_min_confidence"))) {   // the model misses unseen payload families; signatures catch the textbook ones
      const sig = signatureMatch(normalized);
      if (!sig) return;
      label = sig; conf = 0.9; detector = "signature";
    }
    const excerpt = mask(`${r.method} ${r.path}${r.query ? "?" + r.query : ""} ${r.body ?? ""}`).slice(0, 800);
    await this.detect(label, detector, conf, r.ip, "endpoint", r.path.slice(0, 200), { probs, status: r.status, excerpt }, { user_id: r.user_id, excerpt, method: r.method, status_code: r.status });
  }

  /** Rules fed by security_events written elsewhere (auth service, MQTT worker). */
  async onEvent(e: { event_type: string; ip?: string | null; user_id?: string | null; raw?: Record<string, any> }): Promise<void> {   // eslint-disable-line @typescript-eslint/no-explicit-any
    await this.ensureLoaded();
    const raw = e.raw ?? {};
    if (e.event_type === "login_failed") await this.bruteForce(e.ip ?? null, raw.email);
    else if (e.event_type === "refresh_token_reuse") await this.detect("unauthorized_access", "rule", 1, e.ip, "account", e.user_id ?? null, { rule: "refresh_token_reuse" }, { user_id: e.user_id });
    else if (["mqtt_unknown_client", "mqtt_acl_denied", "revoked_gateway_attempt", "unauthorized_mqtt_client"].includes(e.event_type)) {
      const dev = raw.device_id ?? raw.client_id ?? raw.gateway_id;
      await this.detect("unauthorized_access", "rule", 1, raw.src_ip ?? e.ip, "device", dev ? String(dev) : null, { rule: e.event_type, ...(raw.client_id ? { client_id: raw.client_id } : {}), ...(raw.topic ? { topic: raw.topic } : {}) }, { device_id: raw.device_id });
    }
  }

  private async bruteForce(ip: string | null, email?: string): Promise<void> {
    const thr = Number(this.cfg("brute_force_threshold")), win = Number(this.cfg("brute_force_window_s"));
    const since = new Date(Date.now() - win * 1000);
    const byIp = ip ? await LoginAttempt.countDocuments({ ip, success: false, created_at: { $gte: since } }) : 0;
    const byAcc = email ? await LoginAttempt.countDocuments({ email_tried: email.toLowerCase(), success: false, created_at: { $gte: since } }) : 0;
    const uid = email ? (await User.findOne({ email: email.toLowerCase() }))?.id : undefined;
    if (byIp >= thr || byAcc >= thr) await this.detect("brute_force", "rule", 1, ip, uid ? "account" : "endpoint", uid ?? "/auth/login", { rule: "failed_logins", by_ip: byIp, by_account: byAcc, window_s: win, threshold: thr }, { user_id: uid });
  }

  /** A raw flow record from the gateway: classified by the flow model (if loaded), then handled like any detection. */
  async onFlow(flow: Record<string, number | undefined>, ip: string | null, service = "network"): Promise<void> {
    const r = this.classifier?.classifyFlow ? await this.classifier.classifyFlow(flow).catch(() => null) : null;
    if (r) await this.onFlowDetection(r.label, r.confidence, ip, service, flow);
  }
  /** Network flow features from the gateway: classified by the flow model in the Python ids-sensor (step 8). */
  async onFlowDetection(label: string, confidence: number, ip: string | null, service: string, features: object): Promise<void> {
    await this.ensureLoaded();
    if (label !== "normal" && confidence >= Number(this.cfg("flow_min_confidence"))) await this.detect(label, "flow_model", confidence, ip, "service", service || "network", { flow: features });
  }

  async onSensorAnomaly(a: { line_id?: string; device_id?: string; kind: string; value: number; reason: string; line_name?: string }): Promise<void> {
    await this.ensureLoaded();
    await this.detect("sensor_tampering", "rule", 1, null, "device", a.device_id ?? null, { rule: a.reason, kind: a.kind, value: a.value, line_id: a.line_id, line: a.line_name }, { device_id: a.device_id, line_id: a.line_id });
  }

  // ------------------------------------------------------------------ detection -> case -> playbook
  detect(label: string, detector: string, confidence: number, ip: string | null | undefined, targetKind: string | null, targetRef: string | null | undefined, features: Record<string, unknown> = {},
    o: { user_id?: string | null; device_id?: string | null; line_id?: string | null; excerpt?: string; method?: string; status_code?: number } = {}): Promise<string | null> {
    const run = this.chain.then(() => this.detectNow(label, detector, confidence, ip ?? null, targetKind, targetRef ?? null, features, o));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async detectNow(label: string, detector: string, confidence: number, ip: string | null, targetKind: string | null, targetRef: string | null, features: Record<string, unknown>,
    o: { user_id?: string | null; device_id?: string | null; line_id?: string | null; excerpt?: string; method?: string; status_code?: number }): Promise<string | null> {
    await this.ensureLoaded();
    const key = `${label}|${label === "brute_force" && o.user_id ? o.user_id : ip ?? targetRef}`;   // one brute-force detection per targeted account
    const prev = this.recent.get(key);
    if (prev && Date.now() - prev.at < DEDUPE_MS) {   // a flood of identical detections is one detection
      const d = await IdsDetection.findById(prev.id);
      if (d) { d.features = { ...(d.features ?? {}), repeat_count: Number(d.features?.repeat_count ?? 1) + 1 }; d.markModified("features"); await d.save(); }
      return prev.id;
    }
    const sev = SEVERITY[label] ?? "medium";
    const ev = await SecurityEvent.create({ source: detector === "flow_model" ? "network" : "api", event_type: `ids_${label}`, severity: sev, src_ip: ip ?? undefined, user_id: o.user_id ?? undefined,
      endpoint: targetKind === "endpoint" ? targetRef ?? undefined : undefined, http_method: o.method, status_code: o.status_code, payload_excerpt: o.excerpt, raw: { detector, confidence: Math.round(confidence * 1000) / 1000 } });
    const det = await IdsDetection.create({ detector, label, confidence, severity: sev, src_ip: ip ?? undefined, target_kind: targetKind ?? undefined, target_ref: targetRef ?? undefined, features, event_ids: [ev.id] });
    this.newCase = null;
    if (this.cfg(`playbook.${label}`)) await this.playbook(det, o);
    if (this.newCase) await this.collectEvidence(this.newCase);   // forensics runs when a case is created, after the playbook so the actions are part of the evidence
    this.recent.set(key, { at: Date.now(), id: det.id });
    this.app.hub.publish("security", { type: "detection", id: det.id, label, severity: sev, confidence: Math.round(confidence * 1000) / 1000, src_ip: ip, case_id: det.case_id ?? null });
    return det.id;
  }

  private async nextCaseNumber(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const nums = (await SecurityCase.find({ case_number: new RegExp(`^QTR-${year}-`) }).select("case_number")).map((c) => Number(c.case_number.split("-")[2]));
    return `QTR-${year}-${String(Math.max(0, ...nums) + 1).padStart(4, "0")}`;
  }

  /** One open case per (attack type, source IP or target) in the last 24 h: repeated detections extend it instead of spamming new cases. */
  async caseFor(det: Doc, title: string): Promise<{ c: Doc; isNew: boolean }> {
    const open = await SecurityCase.find({ attack_type: det.label, status: { $in: OPEN }, last_seen_at: { $gte: new Date(Date.now() - 86_400_000) } });
    for (const c of open) {
      if ((det.src_ip && (c.src_ips ?? []).includes(det.src_ip)) || (!det.src_ip && c.target_ref === det.target_ref)) {
        c.last_seen_at = new Date();
        if (det.src_ip && !(c.src_ips ?? []).includes(det.src_ip)) c.src_ips = [...(c.src_ips ?? []), det.src_ip];
        if (SEV_ORDER[det.severity]! > SEV_ORDER[c.severity]!) { c.severity = det.severity; det.features = { ...(det.features ?? {}), escalated: true }; det.markModified("features"); }
        c.ai_confidence = Math.max(c.ai_confidence ?? 0, det.confidence);
        await c.save();
        return { c, isNew: false };
      }
    }
    const now = new Date();
    // when the attack really began: the first refused request from this address in the last 30 min (gives MTTD a meaning; the detection itself is `detected_at`)
    const start = det.src_ip ? (await ApiRequestLog.findOne({ ip: det.src_ip, status: { $gte: 400 }, created_at: { $gte: new Date(now.getTime() - 30 * 60_000) } }).sort({ created_at: 1 }))?.created_at : null;
    const first = start && start < now ? start : now;
    for (let i = 0; i < 5; i++) {
      try {
        const c = await SecurityCase.create({ case_number: await this.nextCaseNumber(), title, attack_type: det.label, severity: det.severity, status: "open", detected_at: now, first_seen_at: first, last_seen_at: now,
          src_ips: det.src_ip ? [det.src_ip] : [], target_kind: det.target_kind, target_ref: det.target_ref, ai_confidence: det.confidence });
        return { c, isNew: true };
      } catch (e) { if ((e as { code?: number }).code !== 11000) throw e; }
    }
    throw new Error("case_number_contention");
  }

  private async playbook(det: Doc, o: { user_id?: string | null; device_id?: string | null; line_id?: string | null }): Promise<Doc> {
    const label = det.label, ip: string | undefined = det.src_ip;
    const title = ATTACK_AR[label] ?? label;
    const dev = det.target_kind === "device" && det.target_ref ? (await Device.findById(det.target_ref).catch(() => null))?.mqtt_client_id : null;   // a readable name instead of the device id
    const { c, isNew } = await this.caseFor(det, title + (ip ? ` من ${ip}` : "") + (det.target_ref && !["endpoint", "account"].includes(det.target_kind) ? ` على ${dev ?? det.target_ref}` : ""));
    det.case_id = c.id;
    await CaseTimeline.create({ case_id: c.id, kind: "detection", description: `${det.detector}: ${label} (ثقة ${det.confidence.toFixed(2)})`, ref_table: "ids_detections", ref_id: det.id });
    const acts: Doc[] = [];
    const cfg = (k: string) => Number(this.cfg(k));
    if (label === "brute_force") {
      if (o.user_id) acts.push(await response.lockAccount(c.id, o.user_id, cfg("lock_minutes")));
      if (ip) acts.push(await response.blockIp(this, c.id, ip, cfg("block_hours_brute_force"), "brute_force"));
    } else if (label === "sql_injection" || label === "xss") { if (ip) acts.push(await response.blockIp(this, c.id, ip, cfg("block_hours_injection"), label)); }
    else if (label === "port_scan") { if (ip) acts.push(await response.blockIp(this, c.id, ip, cfg("block_hours_scan"), "port_scan", { scope: "both" })); }
    else if (label === "dos" || label === "ddos") {
      if (ip) {
        acts.push(await response.rateLimitIp(this, c.id, ip, cfg("rate_limit_minutes")));
        if (!isNew) acts.push(await response.blockIp(this, c.id, ip, cfg("block_hours_dos"), label));   // still attacking after the first response: escalate to a block
      }
    } else if (label === "unauthorized_access") {
      if (o.user_id) acts.push(await response.revokeSessions(c.id, o.user_id));
      if (o.device_id) { acts.push(await response.quarantineDevice(c.id, o.device_id)); acts.push(await response.revokeDeviceCredentials(c.id, o.device_id)); }
    } else if (label === "suspicious_api") {
      const u = o.user_id ? await User.findById(o.user_id) : null;
      if (u?.role === "farmer") acts.push(await response.revokeSessions(c.id, u.id));   // an automatic verdict never logs out an admin/super_admin: a case is opened for a human instead
    } else if (label === "sensor_tampering" && o.line_id) { const a = await response.setLineSafeMode(c.id, o.line_id); if (a) acts.push(a); }
    for (const a of acts) await CaseTimeline.create({ case_id: c.id, kind: "action", description: `${a.automatic ? "تلقائي" : "يدوي"}: ${a.action} (${a.status}) ${a.result ?? ""}`, ref_table: "response_actions", ref_id: a.id });
    await det.save();
    if (isNew || det.features?.escalated) await this.notify(c, det, { user_id: label === "brute_force" ? o.user_id : null, line_id: label === "sensor_tampering" ? o.line_id : null });   // one notification per case (plus one when it escalates)
    if (isNew) this.newCase = c.id;
    return c;
  }

  private async notify(c: Doc, det: Doc, o: { user_id?: string | null; line_id?: string | null }): Promise<void> {
    const min = SEV_ORDER[String(this.cfg("notify_min_severity"))]!;
    const high = SEV_ORDER[det.severity]! >= min;
    if (!high && !o.user_id && !o.line_id) return;
    const title = `🛡️ ${c.case_number}: ${ATTACK_AR[det.label] ?? det.label}`;
    const body = `خطورة ${det.severity} · ثقة ${Math.round(det.confidence * 100)}%` + (det.src_ip ? ` · المصدر ${det.src_ip}` : "");
    const targets: [string, string, string][] = [];
    if (high) for (const s of await User.find({ role: "super_admin", status: "active", deleted_at: { $exists: false } })) targets.push([s.id, title, body]);
    if (o.user_id) targets.push([o.user_id, "🛡️ تم رصد محاولات دخول متكررة على حسابك", "تم قفل الحساب مؤقتاً. إذا لم تكن أنت، تواصل مع مسؤول النظام."]);
    if (o.line_id) {
      const z = await IrrigationLine.findById(o.line_id), f = z ? await Farm.findById(z.farm_id) : null;
      if (f && z) {
        targets.push([f.owner_id, `⚠️ قراءات غير منطقية في خط الري «${z.name}»`, "حُوِّل خط الري إلى الوضع اليدوي مؤقتاً حتى يتم فحص الحساس."]);
        await Alert.create({ farm_id: f.id, line_id: z.id, kind: "abnormal_value", severity: "high", message_ar: `قراءات غير منطقية في خط الري «${z.name}»: تم إيقاف الري التلقائي مؤقتاً.`,
          message_en: `Implausible sensor readings in irrigation line '${z.name}': automatic irrigation paused.` });
      }
    }
    for (const [uid, t, b] of targets) {
      await Notification.create({ user_id: uid, title_ar: t, body_ar: b, data: { type: "security", case_id: c.id }, channel: "in_app", sent_at: new Date() });
      await sendPush(this.app.log, uid, t).catch(() => undefined);   // push is best effort
    }
  }

  async collectEvidence(caseId: string): Promise<void> {
    try { const c = await SecurityCase.findById(caseId); if (c) await this.app.vault.collectCase(c); }
    catch (e) { this.app.log.error({ err: String(e) }, `evidence collection failed for ${caseId}`); }   // evidence failure must never break detection/response
  }

  // ------------------------------------------------------------------ housekeeping
  /** Reverts expired automatic actions (blocks are time-boxed; account locks expire on their own) and prunes the in-memory caches. */
  async expire(): Promise<number> {
    const now = new Date();
    let n = 0;
    for (const b of await BlockedIP.find({ expires_at: { $lte: now } })) { await b.deleteOne(); this.blocked.delete(b.ip); n++; }
    await ResponseAction.updateMany({ status: "done", expires_at: { $lte: now }, action: { $in: ["block_ip", "lock_account", "rate_limit_ip"] } }, { status: "reverted", reverted_at: now });
    for (const [ip, t] of this.penalty) if (t <= now) this.penalty.delete(ip);
    return n;
  }
  sessionsCount = (): Promise<number> => Session.countDocuments({ revoked_at: { $exists: false }, expires_at: { $gt: new Date() } });
}
