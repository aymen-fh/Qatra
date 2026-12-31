/**
 * Security API (super_admin only): events, IDS detections, cases + response actions, blocked IPs, sessions, device trust, IDS models, settings, pentest reports,
 * benchmarks, accounts (create/disable admins, lock/unlock), audit log, plus the forensics endpoints (evidence vault, chain of custody, reports).
 * Admins never reach this router. Every write is audit-logged by the app-level hook.
 */
import { isIP } from "node:net";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { ApiRequestLog, AuditLog, Benchmark, BlockedIP, CaseTimeline, Device, DeviceCredential, Evidence, ForensicReport, IdsDetection, LoginAttempt, MLModel, PentestReport, ResponseAction,
  SecurityCase, SecurityEvent, SecuritySetting, Session, TrainingJob, User, ChainOfCustody } from "../models/index.js";
import { requireRole } from "../plugins/auth.js";
import { isProtectedIp, revert } from "../ids/response.js";
import * as response from "../ids/response.js";
import { generateReport } from "../forensics/report.js";
import { appendCustody, verifyCustodyChain } from "../forensics/custody.js";
import { sha } from "../forensics/vault.js";
import { HttpError } from "../security/errors.js";
import { hashPassword, passwordPolicyErrors } from "../security/passwords.js";
import { newOpaqueToken } from "../security/crypto.js";
import { DEFAULTS, loadSettings, validateSetting } from "../security/settings.js";
import { parse } from "../security/validate.js";
import { recordAudit, verifyAuditChain } from "../services/audit.js";
import { AuthService } from "../services/auth.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const Page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ip4 = (s: unknown): string => { const v = String(s ?? ""); if (!isIP(v)) throw new HttpError(422, "invalid_ip"); return v.toLowerCase(); };
const TRANSITIONS: Record<string, string[]> = { open: ["investigating", "contained", "false_positive", "closed"], investigating: ["contained", "eradicated", "false_positive", "closed"],
  contained: ["eradicated", "investigating", "false_positive", "closed"], eradicated: ["recovered", "closed"], recovered: ["closed"], closed: [], false_positive: [] };

const eventJson = (e: Doc) => ({ id: e.id, source: e.source, event_type: e.event_type, severity: e.severity, src_ip: e.src_ip ?? null, user_id: e.user_id ?? null, endpoint: e.endpoint ?? null, http_method: e.http_method ?? null,
  status_code: e.status_code ?? null, payload_excerpt: e.payload_excerpt ?? null, created_at: e.created_at });
const detJson = (d: Doc) => ({ id: d.id, detector: d.detector, label: d.label, confidence: d.confidence, severity: d.severity, src_ip: d.src_ip ?? null, target_kind: d.target_kind ?? null, target_ref: d.target_ref ?? null,
  features: d.features ?? null, case_id: d.case_id ?? null, created_at: d.created_at, false_positive: !!d.features?.false_positive });
const caseJson = (c: Doc) => ({ id: c.id, case_number: c.case_number, title: c.title, attack_type: c.attack_type, severity: c.severity, status: c.status, detected_at: c.detected_at, first_seen_at: c.first_seen_at,
  last_seen_at: c.last_seen_at, src_ips: c.src_ips ?? [], target_kind: c.target_kind ?? null, target_ref: c.target_ref ?? null, ai_confidence: c.ai_confidence ?? null, assigned_to: c.assigned_to ?? null,
  summary: c.summary ?? null, root_cause: c.root_cause ?? null, lessons_learned: c.lessons_learned ?? null, closed_at: c.closed_at ?? null });
const actionJson = (a: Doc) => ({ id: a.id, case_id: a.case_id, action: a.action, automatic: a.automatic, params: a.params ?? null, status: a.status, result: a.result ?? null, executed_at: a.executed_at ?? null,
  expires_at: a.expires_at ?? null, reverted_at: a.reverted_at ?? null, executed_by: a.executed_by ?? null });
const deviceJson = (d: Doc) => ({ id: d.id, farm_id: d.farm_id, type: d.type, mqtt_client_id: d.mqtt_client_id, mac: d.mac, hardware_model: d.hardware_model ?? null, trust_status: d.trust_status,
  last_seen_at: d.last_seen_at ?? null, approved_at: d.approved_at ?? null, registered_by: d.registered_by ?? null });
const modelJson = (m: Doc) => ({ id: m.id, purpose: m.purpose, algorithm: m.algorithm ?? null, version: m.version, sha256: m.sha256, metrics: m.metrics ?? null, trained_at: m.trained_at ?? null, is_active: m.is_active, deployed_targets: m.deployed_targets });
const evJson = (e: Doc) => ({ id: e.id, case_id: e.case_id, evidence_number: e.evidence_number, kind: e.kind, description: e.description, time_from: e.time_from, time_to: e.time_to, size_bytes: e.size_bytes,
  sha256_plain: e.sha256_plain, sha256_cipher: e.sha256_cipher, enc_alg: e.enc_alg, key_id: e.key_id, collected_at: e.created_at, collected_by: e.collected_by ?? null });
const repJson = (r: Doc, content = false) => ({ id: r.id, case_id: r.case_id, version: r.version, sha256: r.sha256, generated_by: r.generated_by ?? null, generated_at: r.created_at, ...(content ? { content: r.content } : {}) });
const ptJson = (r: Doc) => ({ id: r.id, title: r.title, scope: r.scope ?? null, methodology: r.methodology ?? null, tools: r.tools ?? null, performed_by: r.performed_by ?? null, performed_at: r.performed_at, findings: r.findings ?? [] });

const Finding = z.object({ title: z.string().min(1).max(300), severity: z.enum(["info", "low", "medium", "high", "critical"]), cvss: z.number().min(0).max(10).nullish(), component: z.string().max(200).nullish(),
  description: z.string().max(4000).nullish(), recommendation: z.string().max(4000).nullish(), status: z.enum(["open", "in_progress", "fixed", "accepted", "wont_fix"]).default("open") });
const Pentest = z.object({ title: z.string().min(1).max(300), scope: z.string().max(4000).nullish(), methodology: z.string().max(4000).nullish(), tools: z.string().max(1000).nullish(),
  performed_at: z.iso.date().nullish(), findings: z.array(Finding).max(200).default([]) });
const Bench = z.object({ location: z.enum(["edge", "cloud"]), run_at: z.coerce.date().optional(), host: z.record(z.string(), z.unknown()).default({}),
  runs: z.array(z.object({ purpose: z.enum(["ids_http", "ids_flow", "irrigation"]), version: z.string().max(40).nullish(), samples: z.number().int().gt(0).max(10_000_000), latency_ms_p50: z.number().min(0), latency_ms_p95: z.number().min(0),
    accuracy: z.number().min(0).max(1).nullish(), f1_macro: z.number().min(0).max(1).nullish(), cpu_pct: z.number().min(0).nullish(), ram_mb: z.number().min(0).nullish(), notes: z.string().max(1000).nullish() })).min(1).max(20) });
const csvOf = (rows: unknown[][]) => rows.map((r) => r.map((c) => { const t = String(c ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(",")).join("\n") + "\n";

export default async function securityRoutes(app: FastifyInstance): Promise<void> {
  app.register(async (sec) => {
    sec.addHook("preHandler", requireRole(app, "super_admin"));
    const eng = app.security;
    const pid = (req: { params: unknown }) => (req.params as { id: string }).id;
    const me = (req: { principal?: { user: Doc } }) => req.principal!.user;
    const found = (x: Doc): Doc => { if (!x) throw new HttpError(404, "not_found"); return x; };
    /** id -> display name, so the UI never has to show a raw user id. */
    const names = async (ids: (string | null | undefined)[]): Promise<Record<string, string>> => {
      const list = [...new Set(ids.filter((x): x is string => !!x))];
      return Object.fromEntries((list.length ? await User.find({ _id: { $in: list } }).select("full_name") : []).map((u) => [u.id, u.full_name]));
    };
    const caseNumbers = async (ids: (string | null | undefined)[]): Promise<Record<string, string>> => {
      const list = [...new Set(ids.filter((x): x is string => !!x))];
      return Object.fromEntries((list.length ? await SecurityCase.find({ _id: { $in: list } }).select("case_number") : []).map((c) => [c.id, c.case_number]));
    };
    const pick = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));

    // ---------------------------------------------------------------- overview
    sec.get("/overview", async () => {
      const since = new Date(Date.now() - 86_400_000);
      const [roles, det, cases, failed, evs24, blocked, pendingDev, sessions] = await Promise.all([
        User.aggregate([{ $match: { deleted_at: null } }, { $group: { _id: "$role", n: { $sum: 1 } } }]), IdsDetection.find({ created_at: { $gte: since } }), SecurityCase.find(),
        LoginAttempt.countDocuments({ success: false, created_at: { $gte: since } }), SecurityEvent.countDocuments({ created_at: { $gte: since } }), BlockedIP.countDocuments(),
        Device.countDocuments({ trust_status: "pending" }), eng.sessionsCount()]);
      const tally = (f: (d: Doc) => string | undefined) => det.reduce<Record<string, number>>((m, d) => { const k = f(d); if (k) m[k] = (m[k] ?? 0) + 1; return m; }, {});
      const ips = Object.entries(tally((d) => d.src_ip)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([ip, count]) => ({ ip, count }));
      const ttd = cases.filter((c) => c.first_seen_at && c.detected_at).map((c) => (c.detected_at - c.first_seen_at) / 1000);
      const ttr = cases.filter((c) => c.closed_at && c.detected_at && c.status === "closed").map((c) => (c.closed_at - c.detected_at) / 1000);
      const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
      return { users_by_role: Object.fromEntries(roles.map((r) => [r._id, r.n])), active_sessions: sessions, failed_logins_24h: failed, security_events_24h: evs24,
        open_cases: cases.filter((c) => ["open", "investigating", "contained", "eradicated", "recovered"].includes(c.status)).length,
        detections_24h: det.length, detections_by_label: tally((d) => d.label), detections_by_severity: tally((d) => d.severity), top_source_ips: ips, blocked_ips: blocked, pending_devices: pendingDev,
        mttd_s: avg(ttd), mttr_s: avg(ttr), ids_classifier: eng.classifier ? "connected" : "signatures + rules only",
        ids_models: { http: app.models.http?.version ?? null, flow: app.models.flow?.version ?? null } };
    });

    /** Detections and failed logins per bucket (hour for 24h, local day otherwise). Empty buckets are returned as zeros so the chart has no gaps. */
    sec.get("/trends", async (req) => {
      const { range } = parse(z.object({ range: z.enum(["24h", "7d", "30d"]).default("7d") }), req.query);
      const hourly = range === "24h", step = hourly ? 3_600_000 : 86_400_000, n = hourly ? 24 : range === "7d" ? 7 : 30;
      const LOCAL = 2 * 3_600_000, len = hourly ? 13 : 10;   // Africa/Tripoli is UTC+2 all year
      const key = (t: number) => new Date(t + LOCAL).toISOString().slice(0, len);
      const keys = Array.from({ length: n }, (_, i) => key(Date.now() - (n - 1 - i) * step));
      const since = new Date(Date.parse(hourly ? `${keys[0]}:00:00Z` : `${keys[0]}T00:00:00Z`) - LOCAL);
      const bucket = { $dateToString: { date: "$created_at", format: hourly ? "%Y-%m-%dT%H" : "%Y-%m-%d", timezone: "+02:00" } };
      const [det, failed] = await Promise.all([
        IdsDetection.aggregate([{ $match: { created_at: { $gte: since }, "features.false_positive": { $ne: true } } }, { $group: { _id: { b: bucket, s: "$severity", l: "$label" }, n: { $sum: 1 } } }]),
        LoginAttempt.aggregate([{ $match: { created_at: { $gte: since }, success: false } }, { $group: { _id: bucket, n: { $sum: 1 } } }])]);
      const points = new Map(keys.map((t) => [t, { t, total: 0, failed_logins: 0, info: 0, low: 0, medium: 0, high: 0, critical: 0 } as Record<string, number | string>]));
      const by_label: Record<string, number> = {};
      for (const d of det) {
        const p = points.get(d._id.b);
        if (!p) continue;
        p.total = Number(p.total) + d.n; p[d._id.s] = Number(p[d._id.s]) + d.n;
        by_label[d._id.l] = (by_label[d._id.l] ?? 0) + d.n;
      }
      for (const f of failed) { const p = points.get(f._id); if (p) p.failed_logins = f.n; }
      return { range, points: [...points.values()], by_label };
    });
    /** Protection checklist: every item is computed from live data, nothing is self-declared. */
    sec.get("/posture", async () => {
      await eng.ensureLoaded();
      const [supers, admins, adminsMfa, waiting, unassigned, pentest] = await Promise.all([
        User.find({ role: "super_admin", deleted_at: { $exists: false }, status: "active" }).select("mfa_enabled"), User.countDocuments({ role: "admin", status: "active", deleted_at: { $exists: false } }),
        User.countDocuments({ role: "admin", status: "active", mfa_enabled: true, deleted_at: { $exists: false } }), Device.countDocuments({ trust_status: { $in: ["pending", "quarantined"] } }),
        SecurityCase.countDocuments({ severity: { $in: ["high", "critical"] }, status: { $in: ["open", "investigating", "contained"] }, assigned_to: null }), PentestReport.find().select("findings")]);
      const books = Object.keys(DEFAULTS).filter((k) => k.startsWith("playbook.")), off = books.filter((k) => !eng.cfg(k)).length;
      const weak = pentest.flatMap((r) => r.findings ?? []).filter((f: Doc) => ["high", "critical"].includes(f.severity) && ["open", "in_progress"].includes(f.status)).length;
      const checks = [
        { key: "super_admin_mfa", ok: supers.length > 0 && supers.every((u) => u.mfa_enabled), value: supers.filter((u) => u.mfa_enabled).length, of: supers.length },
        { key: "admin_mfa", ok: adminsMfa === admins, value: adminsMfa, of: admins },
        { key: "playbooks", ok: off === 0, value: books.length - off, of: books.length },
        { key: "ids_models", ok: !!app.models.http && !!app.models.flow, value: [app.models.http, app.models.flow].filter(Boolean).length, of: 2 },
        { key: "devices", ok: waiting === 0, value: waiting, of: null },
        { key: "unassigned_cases", ok: unassigned === 0, value: unassigned, of: null },
        { key: "pentest_findings", ok: weak === 0, value: weak, of: null },
      ];
      return { score: Math.round((checks.filter((c) => c.ok).length / checks.length) * 100), checks };
    });

    // ---------------------------------------------------------------- events & detections
    sec.get("/events", async (req) => {
      const q = parse(z.object({ source: z.string().optional(), severity: z.string().optional(), event_type: z.string().optional(), src_ip: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = pick(q);
      const [total, rows] = await Promise.all([SecurityEvent.countDocuments(cond), SecurityEvent.find(cond).sort({ created_at: -1, _id: -1 }).skip(pg.offset).limit(pg.limit)]);
      const who = await names(rows.map((e) => e.user_id));
      return { total, items: rows.map((e) => ({ ...eventJson(e), user_name: who[e.user_id] ?? null })) };
    });
    /** Raw API request log (14-day retention). Bodies are never stored here. */
    sec.get("/requests", async (req) => {
      const q = parse(z.object({ ip: z.string().max(64).optional(), method: z.string().max(10).optional(), path: z.string().max(200).optional(), status: z.enum(["2xx", "3xx", "4xx", "5xx"]).optional() }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = pick({ ip: q.ip, method: q.method });
      if (q.path) cond.path = { $regex: esc(q.path), $options: "i" };
      if (q.status) { const h = Number(q.status[0]) * 100; cond.status = { $gte: h, $lt: h + 100 }; }
      const [total, rows] = await Promise.all([ApiRequestLog.countDocuments(cond), ApiRequestLog.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map((r) => ({ id: r.id, ip: r.ip, user_id: r.user_id ?? null, method: r.method, path: r.path, query: r.query ?? null, status: r.status, latency_ms: r.latency_ms, user_agent: r.user_agent ?? null, created_at: r.created_at })) };
    });
    /** Everything known about one source address, for triage. */
    sec.get("/ip/:id", async (req) => {
      const ip = ip4(pid(req));
      await eng.ensureLoaded();
      const [block, det, detections, cases, logins, failed, reqs, last, first, events] = await Promise.all([BlockedIP.findOne({ ip }), IdsDetection.countDocuments({ src_ip: ip }), IdsDetection.find({ src_ip: ip }).sort({ created_at: -1 }).limit(20),
        SecurityCase.find({ src_ips: ip }).sort({ last_seen_at: -1 }).limit(20), LoginAttempt.find({ ip }).sort({ created_at: -1 }).limit(20), LoginAttempt.countDocuments({ ip, success: false }),
        ApiRequestLog.countDocuments({ ip }), ApiRequestLog.find({ ip }).sort({ created_at: -1 }).limit(20), ApiRequestLog.findOne({ ip }).sort({ created_at: 1 }), SecurityEvent.countDocuments({ src_ip: ip })]);
      const active = block && (!block.expires_at || block.expires_at > new Date());
      return { ip, protected: isProtectedIp(ip, eng.cfg("admin_ip_allowlist")), is_you: req.ip === ip, blocked: active ? { reason: block.reason, expires_at: block.expires_at ?? null, scope: block.scope, automatic: !block.blocked_by } : null,
        counts: { detections: det, cases: cases.length, failed_logins: failed, requests: reqs, events }, first_seen_at: first?.created_at ?? null, last_seen_at: last[0]?.created_at ?? detections[0]?.created_at ?? null,
        detections: detections.map(detJson), cases: cases.map(caseJson), logins: logins.map((r) => ({ id: r.id, email_tried: r.email_tried, success: r.success, failure_reason: r.failure_reason ?? null, created_at: r.created_at })),
        requests: last.map((r) => ({ id: r.id, method: r.method, path: r.path, status: r.status, user_agent: r.user_agent ?? null, created_at: r.created_at })) };
    });
    sec.get("/detections", async (req) => {
      const q = parse(z.object({ label: z.string().optional(), detector: z.string().optional(), src_ip: z.string().optional(), min_confidence: z.coerce.number().min(0).max(1).optional(), include_false_positives: z.stringbool().default(false) }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = pick({ label: q.label, detector: q.detector, src_ip: q.src_ip });
      if (q.min_confidence != null) cond.confidence = { $gte: q.min_confidence };
      if (!q.include_false_positives) cond["features.false_positive"] = { $ne: true };
      const [total, rows] = await Promise.all([IdsDetection.countDocuments(cond), IdsDetection.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map(detJson) };
    });
    sec.get("/detections/:id", async (req) => detJson(found(await IdsDetection.findById(pid(req)))));
    sec.post("/detections/:id/false-positive", async (req, reply) => {
      const d = found(await IdsDetection.findById(pid(req)));
      d.features = { ...(d.features ?? {}), false_positive: true }; d.markModified("features");
      await d.save();
      if (d.case_id) await CaseTimeline.create({ case_id: d.case_id, kind: "note", description: `الكشف ${d.id.slice(0, 8)} صُنّف إيجابياً كاذباً`, actor_id: me(req).id });
      return reply.code(204).send();
    });
    sec.post("/detections/:id/open-case", async (req, reply) => {
      const d = found(await IdsDetection.findById(pid(req)));
      if (d.case_id) return { id: d.case_id, existing: true };
      const { c } = await eng.caseFor(d, d.src_ip ? `${d.label} من ${d.src_ip}` : d.label);
      d.case_id = c.id; await d.save();
      await CaseTimeline.create({ case_id: c.id, kind: "detection", description: `فُتحت القضية يدوياً من الكشف ${d.id.slice(0, 8)}`, ref_table: "ids_detections", ref_id: d.id, actor_id: me(req).id });
      return reply.code(201).send({ id: c.id, case_number: c.case_number, existing: false });
    });

    // ---------------------------------------------------------------- cases
    const caseOr404 = async (id: string) => found(await SecurityCase.findById(id));
    sec.get("/cases", async (req) => {
      const q = parse(z.object({ status: z.string().optional(), severity: z.string().optional(), attack_type: z.string().optional(), q: z.string().max(100).optional(), assigned: z.enum(["me", "none"]).optional() }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = pick({ status: q.status, severity: q.severity, attack_type: q.attack_type });
      if (q.q) cond.$or = ["case_number", "title", "src_ips"].map((f) => ({ [f]: { $regex: esc(q.q!), $options: "i" } }));
      if (q.assigned) cond.assigned_to = q.assigned === "me" ? me(req).id : null;
      const [total, rows] = await Promise.all([SecurityCase.countDocuments(cond), SecurityCase.find(cond).sort({ detected_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      const who = await names(rows.map((c) => c.assigned_to));
      return { total, items: rows.map((c) => ({ ...caseJson(c), assigned_name: who[c.assigned_to] ?? null })) };
    });
    sec.get("/cases/:id", async (req) => {
      const c = await caseOr404(pid(req));
      const [dets, acts, tl] = await Promise.all([IdsDetection.find({ case_id: c.id }).sort({ created_at: 1 }), ResponseAction.find({ case_id: c.id }).sort({ executed_at: 1 }), CaseTimeline.find({ case_id: c.id }).sort({ ts: 1 })]);
      const targets = c.target_kind === "account" ? [c.target_ref] : [];
      const who = await names([...acts.map((a) => a.executed_by), ...tl.map((t) => t.actor_id), ...dets.filter((d) => d.target_kind === "account").map((d) => d.target_ref), ...acts.map((a) => a.params?.user_id), ...targets]);
      return { ...caseJson(c), target_name: who[c.target_ref] ?? null, names: who, detections: dets.map(detJson), actions: acts.map(actionJson),
        timeline: tl.map((t) => ({ id: t.id, ts: t.ts, kind: t.kind, description: t.description, ref_table: t.ref_table ?? null, ref_id: t.ref_id ?? null, actor_id: t.actor_id ?? null })) };
    });
    sec.get("/cases/:id/timeline", async (req) => {
      const c = await caseOr404(pid(req));
      return { items: (await CaseTimeline.find({ case_id: c.id }).sort({ ts: 1 })).map((t) => ({ id: t.id, ts: t.ts, kind: t.kind, description: t.description, actor_id: t.actor_id ?? null })) };
    });
    sec.patch("/cases/:id", async (req) => {
      const c = await caseOr404(pid(req));
      const b = parse(z.object({ status: z.enum(["open", "investigating", "contained", "eradicated", "recovered", "closed", "false_positive"]), assigned_to: z.string().nullable(), summary: z.string().max(4000),
        root_cause: z.string().max(4000), lessons_learned: z.string().max(4000) }).partial(), req.body);
      if (b.assigned_to) { const u = await User.findById(b.assigned_to); if (!u || u.role !== "super_admin") throw new HttpError(422, "assignee_must_be_super_admin"); }
      if (b.status && b.status !== c.status) {
        if (!TRANSITIONS[c.status]!.includes(b.status)) throw new HttpError(409, "invalid_status_transition");
        const old = c.status;
        c.status = b.status;
        await CaseTimeline.create({ case_id: c.id, kind: "status_change", description: `${old} ← ${c.status}`, actor_id: me(req).id });
        if (c.status === "closed" || c.status === "false_positive") { c.closed_at = new Date(); c.closed_by = me(req).id; }
        if (c.status === "false_positive") {   // undo what the playbook did automatically
          for (const a of await ResponseAction.find({ case_id: c.id, status: "done", automatic: true })) {
            try { await revert(eng, a, me(req).id); await CaseTimeline.create({ case_id: c.id, kind: "action", description: `تراجع تلقائي عن ${a.action} (إيجابي كاذب)`, ref_table: "response_actions", ref_id: a.id, actor_id: me(req).id }); }
            catch { /* nothing to revert */ }
          }
        }
      }
      const { status: _s, assigned_to, ...rest } = b;
      c.set(rest);
      if (assigned_to !== undefined) c.assigned_to = assigned_to ?? undefined;
      await c.save();
      return caseJson(c);
    });
    sec.post("/cases/:id/notes", async (req, reply) => {
      await caseOr404(pid(req));
      const { text } = parse(z.object({ text: z.string().min(1).max(4000) }), req.body);
      const t = await CaseTimeline.create({ case_id: pid(req), kind: "note", description: text, actor_id: me(req).id });
      return reply.code(201).send({ id: t.id });
    });
    sec.get("/cases/:id/actions", async (req) => { await caseOr404(pid(req)); return { items: (await ResponseAction.find({ case_id: pid(req) }).sort({ executed_at: 1 })).map(actionJson) }; });
    sec.post("/cases/:id/actions", async (req, reply) => {
      const c = await caseOr404(pid(req));
      const b = parse(z.object({ action: z.enum(["block_ip", "unblock_ip", "lock_account", "unlock_account", "revoke_sessions", "quarantine_device", "revoke_device_credentials", "rate_limit_ip"]),
        ip: z.string().nullish(), user_id: z.string().nullish(), device_id: z.string().nullish(), hours: z.number().gt(0).max(720).default(24), minutes: z.number().gt(0).max(10080).default(15), confirm: z.boolean().default(false) }), req.body);
      if (!b.confirm) throw new HttpError(422, "confirmation_required");
      const uid = me(req).id, man = { automatic: false, userId: uid };
      let ra: Doc;
      if (["block_ip", "unblock_ip", "rate_limit_ip"].includes(b.action)) {
        const ip = ip4(b.ip);
        ra = b.action === "block_ip" ? await response.blockIp(eng, c.id, ip, b.hours, "manual", man) : b.action === "unblock_ip" ? await response.unblockIp(eng, c.id, ip, { userId: uid }) : await response.rateLimitIp(eng, c.id, ip, b.minutes, man);
      } else if (["lock_account", "unlock_account", "revoke_sessions"].includes(b.action)) {
        if (!b.user_id) throw new HttpError(422, "user_id_required");
        ra = b.action === "lock_account" ? await response.lockAccount(c.id, b.user_id, b.minutes, man) : b.action === "unlock_account" ? await response.unlockAccount(c.id, b.user_id, { userId: uid }) : await response.revokeSessions(c.id, b.user_id, man);
      } else {
        if (!b.device_id) throw new HttpError(422, "device_id_required");
        ra = b.action === "quarantine_device" ? await response.quarantineDevice(c.id, b.device_id, man) : await response.revokeDeviceCredentials(c.id, b.device_id, man);
      }
      await CaseTimeline.create({ case_id: c.id, kind: "action", description: `يدوي: ${ra.action} (${ra.status}) ${ra.result ?? ""}`, ref_table: "response_actions", ref_id: ra.id, actor_id: uid });
      if (ra.status === "failed") throw new HttpError(409, ra.result ?? "action_failed");
      return reply.code(201).send(actionJson(ra));
    });
    sec.get("/actions", async (req) => {
      const q = parse(z.object({ action: z.string().optional(), status: z.string().optional(), automatic: z.stringbool().optional() }), req.query), pg = parse(Page, req.query);
      const cond = { ...pick({ action: q.action, status: q.status }), ...(q.automatic === undefined ? {} : { automatic: q.automatic }) };
      const [total, rows] = await Promise.all([ResponseAction.countDocuments(cond), ResponseAction.find(cond).sort({ executed_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      const [who, nums] = await Promise.all([names(rows.flatMap((a) => [a.executed_by, a.params?.user_id])), caseNumbers(rows.map((a) => a.case_id))]);
      return { total, items: rows.map((a) => ({ ...actionJson(a), case_number: nums[a.case_id] ?? null, executed_by_name: who[a.executed_by] ?? null, target: a.params?.ip ?? who[a.params?.user_id] ?? a.params?.device_id ?? a.params?.line_id ?? null })) };
    });
    sec.post("/actions/:id/revert", async (req) => {
      const ra = found(await ResponseAction.findById(pid(req)));
      try { await revert(eng, ra, me(req).id); } catch { throw new HttpError(409, "not_reversible"); }
      await CaseTimeline.create({ case_id: ra.case_id, kind: "action", description: `تراجع عن ${ra.action}`, ref_table: "response_actions", ref_id: ra.id, actor_id: me(req).id });
      return actionJson(ra);
    });

    // ---------------------------------------------------------------- blocked IPs
    sec.get("/blocked-ips", async () => ({ items: (await BlockedIP.find().sort({ created_at: -1 })).map((b) => ({ ip: b.ip, reason: b.reason, case_id: b.case_id ?? null, automatic: !b.blocked_by, created_at: b.created_at, expires_at: b.expires_at ?? null, scope: b.scope })) }));
    sec.post("/blocked-ips", async (req, reply) => {
      const b = parse(z.object({ ip: z.string(), hours: z.number().gt(0).max(8760).nullable().default(24), reason: z.string().max(500).default("manual"), scope: z.enum(["cloud", "edge", "both"]).default("cloud") }), req.body);
      const ip = ip4(b.ip);
      await eng.ensureLoaded();
      if (isProtectedIp(ip, eng.cfg("admin_ip_allowlist"))) throw new HttpError(409, "protected_ip");
      if (req.ip === ip) throw new HttpError(409, "cannot_block_own_ip");
      const exp = b.hours ? new Date(Date.now() + b.hours * 3_600_000) : null;
      await BlockedIP.updateOne({ ip }, { ip, reason: b.reason, blocked_by: me(req).id, expires_at: exp, scope: b.scope }, { upsert: true });
      eng.blocked.set(ip, exp);
      return reply.code(201).send({ ip, expires_at: exp });
    });
    sec.delete("/blocked-ips/:id", async (req, reply) => {
      const ip = ip4(pid(req));
      found(await BlockedIP.findOne({ ip }));
      await BlockedIP.deleteOne({ ip });
      eng.blocked.delete(ip);
      return reply.code(204).send();
    });

    // ---------------------------------------------------------------- sessions, accounts, audit, login attempts
    sec.get("/sessions", async (req) => {
      const { user_id } = parse(z.object({ user_id: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = { revoked_at: { $exists: false }, expires_at: { $gt: new Date() }, ...(user_id ? { user_id } : {}) };
      const [total, rows] = await Promise.all([Session.countDocuments(cond), Session.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      const users = new Map((await User.find({ _id: { $in: rows.map((s) => s.user_id) } })).map((u) => [u.id, u]));
      return { total, items: rows.map((s) => ({ id: s.id, user_id: s.user_id, email: users.get(s.user_id)?.email ?? users.get(s.user_id)?.phone ?? null, role: users.get(s.user_id)?.role ?? null, ip: s.ip ?? null,
        user_agent: s.user_agent ?? null, created_at: s.created_at, expires_at: s.expires_at })) };
    });
    sec.delete("/sessions/:id", async (req, reply) => {
      const s = found(await Session.findById(pid(req)));
      if (!s.revoked_at) { s.revoked_at = new Date(); s.revoked_reason = "admin"; await s.save(); }
      return reply.code(204).send();
    });
    const authSvc = (req: { ip: string; headers: Record<string, unknown> }) => new AuthService(app.jwt, app.box, app.config, req.ip, String(req.headers["user-agent"] ?? ""));
    sec.get("/users", async (req) => {
      const { role } = parse(z.object({ role: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = { deleted_at: { $exists: false }, ...(role ? { role } : {}) };
      const [total, rows] = await Promise.all([User.countDocuments(cond), User.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map((u) => ({ id: u.id, full_name: u.full_name, email: u.email ?? null, phone: u.phone ?? null, role: u.role, status: u.status, mfa_enabled: u.mfa_enabled, locked_until: u.locked_until ?? null,
        last_login_at: u.last_login_at ?? null, last_login_ip: u.last_login_ip ?? null, failed_login_count: u.failed_login_count })) };
    });
    sec.post("/users", async (req, reply) => {
      const b = parse(z.object({ full_name: z.string().min(2).max(200), email: z.email(), password: z.string().max(256) }), req.body);
      const rules = passwordPolicyErrors(b.password);
      if (rules.length) throw new HttpError(422, { error: "weak_password", rules });
      const email = b.email.toLowerCase();
      if (await User.exists({ email })) throw new HttpError(409, "email_exists");
      const u = await User.create({ full_name: b.full_name, email, role: "admin", password_hash: await hashPassword(b.password), created_by: me(req).id });   // this route only creates admins, never a super_admin
      return reply.code(201).send({ id: u.id, email: u.email, role: u.role });
    });
    /** One account for investigation: sessions, login attempts, cases that target it. Never returns credentials. */
    sec.get("/users/:id", async (req) => {
      const u = await target(pid(req));
      const [sessions, attempts, cases, creator] = await Promise.all([Session.find({ user_id: u.id, revoked_at: { $exists: false }, expires_at: { $gt: new Date() } }).sort({ created_at: -1 }).limit(50),
        LoginAttempt.find({ $or: [{ user_id: u.id }, ...[u.email, u.phone].filter(Boolean).map((x) => ({ email_tried: x }))] }).sort({ created_at: -1 }).limit(30), SecurityCase.find({ target_kind: "account", target_ref: u.id }).sort({ detected_at: -1 }).limit(20), names([u.created_by])]);
      return { id: u.id, full_name: u.full_name, email: u.email ?? null, phone: u.phone ?? null, role: u.role, status: u.status, mfa_enabled: u.mfa_enabled, locked_until: u.locked_until ?? null, last_login_at: u.last_login_at ?? null,
        last_login_ip: u.last_login_ip ?? null, failed_login_count: u.failed_login_count, password_changed_at: u.password_changed_at ?? null, created_at: u.created_at, created_by_name: creator[u.created_by] ?? null,
        sessions: sessions.map((s) => ({ id: s.id, ip: s.ip ?? null, user_agent: s.user_agent ?? null, created_at: s.created_at, expires_at: s.expires_at })),
        attempts: attempts.map((r) => ({ id: r.id, ip: r.ip, success: r.success, failure_reason: r.failure_reason ?? null, created_at: r.created_at })), cases: cases.map(caseJson) };
    });
    sec.post("/users/:id/revoke-sessions", async (req, reply) => {
      const u = await target(pid(req));
      if (u.id === me(req).id) throw new HttpError(409, "use_logout_for_own_sessions");
      await authSvc(req).revokeUserSessions(u.id, "admin");
      return reply.code(204).send();
    });
    /** Forced reset: the old password stops working at once, every session ends, and a one-time-displayed temporary password is returned. Not for super admins (they use change password). */
    sec.post("/users/:id/force-password-reset", async (req, reply) => {
      const u = await target(pid(req));
      if (u.role === "super_admin") throw new HttpError(409, "cannot_reset_super_admin");
      const temp = `Qt1-${newOpaqueToken().replace(/[^A-Za-z0-9]/g, "").slice(0, 14)}`;
      u.password_hash = await hashPassword(temp); u.password_changed_at = new Date(); u.failed_login_count = 0;
      await u.save();
      await authSvc(req).revokeUserSessions(u.id, "password_change");
      return reply.code(201).header("cache-control", "no-store").send({ temporary_password: temp, login: u.email ?? u.phone });
    });
    const target = async (id: string) => { const u = await User.findById(id); if (!u || u.deleted_at) throw new HttpError(404, "not_found"); return u; };
    sec.post("/users/:id/lock", async (req, reply) => {
      const u = await target(pid(req));
      if (u.role === "super_admin") throw new HttpError(409, "cannot_lock_super_admin");   // never lock a super_admin through the API (avoids losing the last one)
      u.status = "locked"; await u.save();
      await authSvc(req).revokeUserSessions(u.id, "admin");
      return reply.code(204).send();
    });
    sec.post("/users/:id/unlock", async (req, reply) => { const u = await target(pid(req)); u.status = "active"; u.failed_login_count = 0; u.locked_until = undefined; await u.save(); return reply.code(204).send(); });
    sec.post("/users/:id/disable", async (req, reply) => {   // admin accounts only: farmers are managed by admins, super admins are never disabled here
      const u = await target(pid(req));
      if (u.role !== "admin") throw new HttpError(409, "only_admin_accounts");
      u.status = "disabled"; await u.save();
      await authSvc(req).revokeUserSessions(u.id, "admin");
      return reply.code(204).send();
    });
    sec.post("/users/:id/enable", async (req, reply) => {
      const u = await target(pid(req));
      if (u.role !== "admin") throw new HttpError(409, "only_admin_accounts");
      u.status = "active"; u.failed_login_count = 0; u.locked_until = undefined; await u.save();
      return reply.code(204).send();
    });
    const AuditQ = z.object({ q: z.string().max(100).optional(), actor_id: z.string().optional(), role: z.string().max(20).optional() });
    const auditCond = (query: unknown) => {
      const q = parse(AuditQ, query);
      const cond: Record<string, unknown> = {};
      if (q.q) cond.$or = ["action", "entity", "entity_id"].map((f) => ({ [f]: { $regex: esc(q.q!), $options: "i" } }));
      if (q.actor_id) cond.actor_id = q.actor_id;
      if (q.role) cond.actor_role = q.role;
      return cond;
    };
    sec.get("/audit-logs/export", async (req, reply) => {
      const rows = await AuditLog.find(auditCond(req.query)).sort({ seq: -1 }).limit(10_000), who = await names(rows.map((a) => a.actor_id));
      const safe = (v: unknown) => { const t = String(v ?? ""); return /^[=+\-@\t]/.test(t) ? `'${t}` : t; };   // no spreadsheet formula injection
      return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="audit_log.csv"')
        .send("\ufeff" + csvOf([["seq", "ts", "actor", "role", "action", "entity", "entity_id", "ip", "prev_hash", "hash"], ...rows.map((a) => [a.seq, a.ts.toISOString(), who[a.actor_id] ?? a.actor_id, a.actor_role, a.action, a.entity, a.entity_id, a.ip, a.prev_hash, a.hash].map(safe))]));
    });
    sec.get("/audit-logs", async (req) => {
      const cond = auditCond(req.query), pg = parse(Page, req.query);
      const [total, rows] = await Promise.all([AuditLog.countDocuments(cond), AuditLog.find(cond).sort({ seq: -1 }).skip(pg.offset).limit(pg.limit)]);
      const who = await names(rows.map((a) => a.actor_id));
      return { total, items: rows.map((a) => ({ id: a.seq, ts: a.ts, actor_id: a.actor_id ?? null, actor_role: a.actor_role ?? null, action: a.action, entity: a.entity, entity_id: a.entity_id ?? null, ip: a.ip ?? null, hash: a.hash,
        actor_name: who[a.actor_id] ?? null, prev_hash: a.prev_hash ?? null, before: a.before ?? null, after: a.after ?? null, user_agent: a.user_agent ?? null })) };
    });
    sec.get("/audit-logs/verify-chain", async () => verifyAuditChain());
    sec.get("/login-attempts", async (req) => {
      const { success } = parse(z.object({ success: z.stringbool().optional() }), req.query), pg = parse(Page, req.query);
      const cond = success === undefined ? {} : { success };
      const [total, rows] = await Promise.all([LoginAttempt.countDocuments(cond), LoginAttempt.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map((r) => ({ id: r.id, email_tried: r.email_tried, ip: r.ip, success: r.success, failure_reason: r.failure_reason ?? null, created_at: r.created_at })) };
    });

    // ---------------------------------------------------------------- device trust
    sec.get("/devices", async (req) => {
      const { trust_status } = parse(z.object({ trust_status: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = trust_status ? { trust_status } : {};
      const [total, rows] = await Promise.all([Device.countDocuments(cond), Device.find(cond).sort({ mqtt_client_id: 1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map(deviceJson) };
    });
    sec.post("/devices/:id/approve", async (req) => {
      const d = found(await Device.findById(pid(req)));
      if (d.trust_status === "revoked") throw new HttpError(409, "device_revoked");   // a revoked device is replaced, never resurrected
      d.trust_status = "approved"; d.approved_by = me(req).id; d.approved_at = new Date();
      await d.save();
      return deviceJson(d);
    });
    sec.post("/devices/:id/quarantine", async (req) => { const d = found(await Device.findById(pid(req))); d.trust_status = "quarantined"; await d.save(); return deviceJson(d); });
    sec.post("/devices/:id/revoke", async (req) => {
      const d = found(await Device.findById(pid(req)));
      await DeviceCredential.updateMany({ device_id: d.id, revoked_at: { $exists: false } }, { revoked_at: new Date() });
      d.trust_status = "revoked"; await d.save();
      return deviceJson(d);
    });
    /** Issues MQTT credentials for an APPROVED device. The secret is returned once and stored only as an Argon2id hash. */
    sec.post("/devices/:id/credentials", async (req, reply) => {
      const d = found(await Device.findById(pid(req)));
      if (d.trust_status !== "approved") throw new HttpError(409, "device_not_approved");
      await DeviceCredential.updateMany({ device_id: d.id, revoked_at: { $exists: false } }, { revoked_at: new Date() });
      const secret = newOpaqueToken().slice(0, 32);
      await DeviceCredential.updateOne({ mqtt_username: d.mqtt_client_id }, { device_id: d.id, kind: "password", mqtt_username: d.mqtt_client_id, secret_hash: await hashPassword(secret), issued_by: me(req).id, $unset: { revoked_at: 1 } }, { upsert: true });   // mqtt_username is unique: re-issue reuses the row
      await recordAudit({ actor_id: me(req).id, actor_role: "super_admin", action: "device.credentials_issued", entity: "devices", entity_id: d.id, ip: req.ip });
      return reply.code(201).send({ mqtt_username: d.mqtt_client_id, mqtt_password: secret, note: "shown once; load it into the broker with scripts/mqtt/add_device.sh" });
    });

    // ---------------------------------------------------------------- IDS models, settings
    const IDS = ["ids_flow", "ids_http"];
    sec.get("/models/ids", async () => {
      const [ms, jobs] = await Promise.all([MLModel.find({ purpose: { $in: IDS } }).sort({ trained_at: -1 }), TrainingJob.find({ purpose: { $in: IDS } }).sort({ created_at: -1 }).limit(10)]);
      return { models: ms.map(modelJson), jobs: jobs.map((j) => ({ id: j.id, purpose: j.purpose, status: j.status })) };
    });
    sec.post("/models/ids/:id/activate", async (req) => {
      const m = found(await MLModel.findById(pid(req)));
      if (!IDS.includes(m.purpose)) throw new HttpError(404, "not_found");
      if (!m.sha256 || !m.file_path) throw new HttpError(422, "model_has_no_file");
      await MLModel.updateMany({ purpose: m.purpose, is_active: true }, { is_active: false });
      m.is_active = true; await m.save();
      eng.invalidate();
      await app.models.reload();   // hot-swap: the file's SHA-256 is verified again before it is used
      return modelJson(m);
    });
    sec.post("/models/ids/retrain", async (req, reply) => {   // queues a job; training runs outside the API (the Python ids-sensor)
      const { purpose } = parse(z.object({ purpose: z.enum(["ids_flow", "ids_http"]) }), req.query);
      if (await TrainingJob.exists({ purpose, status: { $in: ["queued", "running"] } })) throw new HttpError(409, "training_already_queued");
      const j = await TrainingJob.create({ purpose, status: "queued", requested_by: me(req).id, params: { requested_via: "security" } });
      return reply.code(202).send({ id: j.id, status: j.status });
    });
    sec.get("/settings", async () => ({ settings: await loadSettings(), defaults: DEFAULTS }));
    sec.put("/settings", async (req) => {
      const { values } = parse(z.object({ values: z.record(z.string(), z.unknown()).refine((v) => Object.keys(v).length <= 60) }), req.body);
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(values)) { try { clean[k] = validateSetting(k, v); } catch (e) { throw new HttpError(422, `${k}:${(e as Error).message}`); } }
      for (const [k, v] of Object.entries(clean)) await SecuritySetting.updateOne({ _id: k }, { value: v, updated_by: me(req).id }, { upsert: true });
      eng.invalidate(); await eng.ensureLoaded();
      return { settings: await loadSettings() };
    });

    // ---------------------------------------------------------------- pentest reports & benchmarks
    sec.get("/pentest-reports", async () => ({ items: (await PentestReport.find().sort({ performed_at: -1 })).map(ptJson) }));
    sec.post("/pentest-reports", async (req, reply) => {
      const b = parse(Pentest, req.body);
      const r = await PentestReport.create({ ...b, performed_at: b.performed_at ? new Date(b.performed_at) : new Date(), performed_by: me(req).id });
      return reply.code(201).send(ptJson(r));
    });
    sec.put("/pentest-reports/:id", async (req) => {
      const r = found(await PentestReport.findById(pid(req)));
      const b = parse(Pentest, req.body);
      r.set({ ...b, performed_at: b.performed_at ? new Date(b.performed_at) : r.performed_at });
      await r.save();
      return ptJson(r);
    });
    const PURPOSES: Record<string, string[]> = { ids: ["ids_http", "ids_flow"], irrigation: ["irrigation"] };
    const benchRows = async (purpose: string) => {
      const rows = await Benchmark.find({ model_purpose: { $in: PURPOSES[purpose]! } }).sort({ run_at: -1 }).limit(500);
      const models = new Map((await MLModel.find({ _id: { $in: rows.map((b) => b.model_id).filter(Boolean) } })).map((m) => [m.id, m]));
      return rows.map((b) => ({ id: b.id, model_purpose: b.model_purpose, algorithm: models.get(b.model_id)?.algorithm ?? null, model_version: models.get(b.model_id)?.version ?? null, location: b.location,
        samples: b.samples ?? null, latency_ms_p50: b.latency_ms_p50 ?? null, latency_ms_p95: b.latency_ms_p95 ?? null, accuracy: b.accuracy ?? null, f1_macro: b.f1 ?? null, cpu_pct: b.cpu_pct ?? null, ram_mb: b.mem_mb ?? null, run_at: b.run_at, notes: b.notes ?? null }));
    };
    const BPurpose = z.object({ purpose: z.enum(["ids", "irrigation"]).default("ids") });
    sec.get("/benchmarks", async (req) => ({ items: await benchRows(parse(BPurpose, req.query).purpose) }));
    sec.get("/benchmarks/export", async (req, reply: FastifyReply) => {
      const { purpose } = parse(BPurpose, req.query);
      const cols = ["run_at", "location", "model_purpose", "algorithm", "model_version", "samples", "latency_ms_p50", "latency_ms_p95", "accuracy", "f1_macro", "cpu_pct", "ram_mb", "notes"];
      const rows = await benchRows(purpose);
      return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="benchmarks_${purpose}.csv"`).send(csvOf([cols, ...rows.map((r: any) => cols.map((c) => r[c]))]));   // eslint-disable-line @typescript-eslint/no-explicit-any
    });
    /** Imports the JSON produced by ml/benchmarks/run_benchmark.py (run it on the gateway for edge, on the server for cloud). */
    sec.post("/benchmarks", async (req, reply) => {
      const b = parse(Bench, req.body);
      const host = String((b.host as any).description ?? (b.host as any).machine ?? "");   // eslint-disable-line @typescript-eslint/no-explicit-any
      let n = 0;
      for (const r of b.runs) {
        const models = (await MLModel.find({ purpose: r.purpose }).sort({ is_active: -1, trained_at: -1 }));
        const m = models.find((x) => r.version && x.version.replace(/^v/, "").startsWith(r.version.replace(/^v/, ""))) ?? models[0];
        if (!m) throw new HttpError(422, `no registered model for ${r.purpose}`);
        await Benchmark.create({ location: b.location, model_purpose: r.purpose, model_id: m.id, samples: r.samples, latency_ms_p50: r.latency_ms_p50, latency_ms_p95: r.latency_ms_p95, accuracy: r.accuracy ?? undefined,
          f1: r.f1_macro ?? undefined, cpu_pct: r.cpu_pct ?? undefined, mem_mb: r.ram_mb ?? undefined, run_at: b.run_at ?? new Date(), notes: [r.notes, host].filter(Boolean).join(" | ").slice(0, 1000) || undefined });
        n++;
      }
      return reply.code(201).send({ imported: n });
    });

    // ---------------------------------------------------------------- forensics: evidence vault, chain of custody, reports (every access writes a custody entry)
    const vault = app.vault;
    const evOr404 = async (id: string) => found(await Evidence.findById(id));
    sec.get("/cases/:id/evidence", async (req) => { await caseOr404(pid(req)); return { items: (await Evidence.find({ case_id: pid(req) }).sort({ evidence_number: 1 })).map(evJson) }; });
    sec.post("/cases/:id/evidence/collect", async (req, reply) => reply.code(201).send(await vault.collectCase(await caseOr404(pid(req)), me(req).id)));   // adds new sealed items, never replaces earlier ones
    sec.get("/evidence", async (req) => {
      const q = parse(z.object({ kind: z.string().optional(), q: z.string().max(100).optional() }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = pick({ kind: q.kind });
      if (q.q) cond.$or = ["evidence_number", "description", "sha256_plain"].map((f) => ({ [f]: { $regex: esc(q.q!), $options: "i" } }));
      const [total, rows, sum] = await Promise.all([Evidence.countDocuments(cond), Evidence.find(cond).sort({ created_at: -1, evidence_number: -1 }).skip(pg.offset).limit(pg.limit), Evidence.aggregate([{ $group: { _id: null, bytes: { $sum: "$size_bytes" }, n: { $sum: 1 } } }])]);
      const last = new Map((await ChainOfCustody.aggregate([{ $match: { evidence_id: { $in: rows.map((e) => e.id) }, action: "verified" } }, { $sort: { seq: 1 } }, { $group: { _id: "$evidence_id", ok: { $last: "$integrity_ok" }, ts: { $last: "$ts" } } }])).map((v) => [String(v._id), v]));
      const nums = await caseNumbers(rows.map((e) => e.case_id));
      return { total, total_items: sum[0]?.n ?? 0, total_bytes: sum[0]?.bytes ?? 0, items: rows.map((e) => ({ ...evJson(e), case_number: nums[e.case_id] ?? null, last_verified_at: last.get(e.id)?.ts ?? null, last_verified_ok: last.get(e.id)?.ok ?? null })) };
    });
    /** Re-hashes and authenticates every item; each check is written to that item's custody chain. */
    sec.post("/evidence/verify-all", async (req) => {
      const failed: { evidence_number: string; reason: string | null }[] = [];
      let checked = 0;
      for await (const e of Evidence.find().sort({ evidence_number: 1 }).cursor()) { const r = await vault.verify(e, me(req).id, req.ip); checked++; if (!r.integrity_ok) failed.push({ evidence_number: r.evidence_number, reason: r.reason }); }
      return { checked, failed };
    });
    sec.get("/evidence/:id", async (req) => { const e = await evOr404(pid(req)); await appendCustody(e.id, "viewed", { actor_id: me(req).id, actor_ip: req.ip, note: "metadata" }); return evJson(e); });
    sec.post("/evidence/:id/verify", async (req) => vault.verify(await evOr404(pid(req)), me(req).id, req.ip));
    /** Decrypts and returns the plaintext. A reason is mandatory and recorded; a failed integrity check refuses the download and is recorded too. */
    sec.post("/evidence/:id/download", async (req, reply) => {
      const e = await evOr404(pid(req));
      const { reason } = parse(z.object({ reason: z.string().min(5).max(500) }), req.body);
      let plain: Buffer;
      try { plain = vault.decrypt(e); }
      catch (ex) {
        await appendCustody(e.id, "downloaded", { actor_id: me(req).id, actor_ip: req.ip, integrity_ok: false, note: `refused: ${(ex as Error).message}; reason: ${reason}` });
        throw new HttpError(409, `integrity_failure:${(ex as Error).message}`);
      }
      await appendCustody(e.id, "decrypted", { actor_id: me(req).id, actor_ip: req.ip, sha256_observed: e.sha256_plain, integrity_ok: true, note: reason });
      await appendCustody(e.id, "downloaded", { actor_id: me(req).id, actor_ip: req.ip, sha256_observed: e.sha256_plain, integrity_ok: true, note: reason });
      return reply.header("content-type", "text/plain; charset=utf-8").header("content-disposition", `attachment; filename="${e.evidence_number}.jsonl"`).header("x-evidence-sha256", e.sha256_plain).send(plain);
    });
    sec.get("/evidence/:id/custody", async (req) => {
      await evOr404(pid(req));
      const chain = await ChainOfCustody.find({ evidence_id: pid(req) }).sort({ seq: 1 }), who = await names(chain.map((c) => c.actor_id));
      return { items: chain.map((c) => ({ id: c.id, actor_name: who[c.actor_id] ?? null, seq: c.seq, action: c.action, actor_id: c.actor_id ?? null, actor_ip: c.actor_ip ?? null, ts: c.ts,
        sha256_observed: c.sha256_observed ?? null, integrity_ok: c.integrity_ok ?? null, note: c.note ?? null, prev_entry_hash: c.prev_entry_hash ?? null, entry_hash: c.entry_hash })) };
    });
    sec.get("/custody/verify-chain", async () => verifyCustodyChain());
    sec.post("/cases/:id/report", async (req, reply) => reply.code(201).send(repJson(await generateReport(vault, await caseOr404(pid(req)), me(req).id, req.ip), true)));
    sec.get("/cases/:id/reports", async (req) => { await caseOr404(pid(req)); return { items: (await ForensicReport.find({ case_id: pid(req) }).sort({ version: -1 })).map((r) => repJson(r)) }; });
    sec.get("/reports", async (req) => {
      const pg = parse(Page, req.query);
      const [total, rows] = await Promise.all([ForensicReport.countDocuments(), ForensicReport.find().sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      const [who, cases] = await Promise.all([names(rows.map((r) => r.generated_by)), SecurityCase.find({ _id: { $in: rows.map((r) => r.case_id) } })]);
      const byId = new Map(cases.map((c) => [c.id, c]));
      return { total, items: rows.map((r) => ({ ...repJson(r), generated_by_name: who[r.generated_by] ?? null, case_number: byId.get(r.case_id)?.case_number ?? null, case_title: byId.get(r.case_id)?.title ?? null })) };
    });
    sec.get("/reports/:id", async (req) => repJson(found(await ForensicReport.findById(pid(req))), true));
    sec.get("/reports/:id/pdf", async (req, reply) => {
      const r = found(await ForensicReport.findById(pid(req)));
      if (!r.file_path || !existsSync(r.file_path)) throw new HttpError(404, "not_found");
      const ok = sha(readFileSync(r.file_path)) === r.sha256;
      await recordAudit({ actor_id: me(req).id, actor_role: me(req).role, action: "forensic_report_download", entity: "forensic_reports", entity_id: r.id, after: { integrity_ok: ok }, ip: req.ip });
      if (!ok) throw new HttpError(409, "integrity_failure");
      return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="${basename(r.file_path)}"`).header("x-report-sha256", r.sha256).send(createReadStream(r.file_path));
    });
  }, { prefix: "/security" });
}
