import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { BlockedIP, ChainOfCustody, Device, DeviceCredential, Evidence, IdsDetection, IrrigationLine, MLModel, Notification, ResponseAction, SecurityCase, User } from "../src/models/index.js";
import { verifyAuditChain } from "../src/services/audit.js";
import { bearer, call, login, loginSuperAdmin, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

const ATTACKER = "203.0.113.7";   // TEST-NET-3: never loopback, so the playbooks may block it
const SQLI = "/farms?q=%27%20UNION%20SELECT%20NULL%2Cusername%2Cpassword%20FROM%20users--";
let mongo: MongoMemoryServer, app: FastifyInstance, sa: { authorization: string };
const dir = join(process.cwd(), "test", ".tmp");
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => {
  await resetDb();
  app = await seeded({ EVIDENCE_DIR: join(dir, `ev-${Date.now()}`), FORENSICS_KEY_PATH: join(dir, "fk.b64") });
  sa = bearer(await loginSuperAdmin(app));
});
afterEach(async () => { await app.security.drain(); await app.close(); });
const get = (url: string) => call(app, { method: "GET", url: "/security" + url, headers: sa });
const send = (method: "POST" | "PATCH" | "PUT" | "DELETE", url: string, json?: unknown) => call(app, { method, url: "/security" + url, headers: sa, json });
const attack = async () => { await call(app, { method: "GET", url: SQLI, ip: ATTACKER, headers: bearer(await login(app, "farmer")) }); await app.security.drain(); };

test("role matrix: only super_admin reaches /security", async () => {
  expect((await call(app, { method: "GET", url: "/security/overview" })).status).toBe(401);
  for (const r of ["farmer", "admin"] as const) expect((await call(app, { method: "GET", url: "/security/overview", headers: bearer(await login(app, r)) })).status).toBe(403);
  const o = await get("/overview");
  expect(o.status).toBe(200);
  expect(o.body.users_by_role.super_admin).toBe(1);
});

test("SQL injection: detection, case, block, evidence, notification; the blocked IP is refused afterwards", async () => {
  await attack();
  const det = (await get("/detections")).body.items;
  expect(det.map((d: any) => d.label)).toContain("sql_injection");
  expect(det[0].detector).toBe("signature");
  const c = (await get("/cases")).body.items[0];
  expect(c.case_number).toMatch(/^QTR-\d{4}-0001$/);
  expect(c.src_ips).toEqual([ATTACKER]);
  expect(await BlockedIP.exists({ ip: ATTACKER })).toBeTruthy();
  const full = (await get(`/cases/${c.id}`)).body;
  expect(full.actions.some((a: any) => a.action === "block_ip" && a.status === "done" && a.automatic)).toBe(true);
  expect(full.timeline.some((t: any) => t.kind === "evidence")).toBe(true);
  expect((await get(`/cases/${c.id}/evidence`)).body.items.length).toBeGreaterThan(2);
  expect(await Notification.countDocuments({ title_ar: new RegExp(c.case_number) })).toBe(1);
  expect((await call(app, { method: "GET", url: "/health", ip: ATTACKER })).status).toBe(403);
  expect((await call(app, { method: "GET", url: "/health", ip: "198.51.100.9" })).status).toBe(200);
  expect(JSON.stringify((await get("/events")).body)).not.toContain("password\":\"");
});

test("loopback is never auto-blocked; the attack is still detected and logged", async () => {
  await call(app, { method: "GET", url: SQLI, headers: bearer(await login(app, "farmer")) });
  await app.security.drain();
  expect(await BlockedIP.countDocuments()).toBe(0);
  const acts = await ResponseAction.find({ action: "block_ip" });
  expect(acts[0].status).toBe("failed");
  expect(acts[0].result).toBe("protected_ip");
});

test("brute force locks the account and blocks the IP once; repeats join the same case", async () => {
  for (let i = 0; i < 6; i++) await call(app, { method: "POST", url: "/auth/login", json: { email: "farmer@example.com", password: "wrong-Pass-1" }, ip: ATTACKER });
  await app.security.drain();
  const cases = (await get("/cases?attack_type=brute_force")).body.items;
  expect(cases).toHaveLength(1);
  expect(await BlockedIP.exists({ ip: ATTACKER })).toBeTruthy();
  const farmer = await User.findOne({ email: "farmer@example.com" });
  expect(farmer.locked_until > new Date()).toBe(true);
});

test("duplicate detections inside 60 s collapse into one with a repeat counter", async () => {
  const a = await app.security.detect("port_scan", "flow_model", 0.95, ATTACKER, "service", "mqtt", {});
  const b = await app.security.detect("port_scan", "flow_model", 0.97, ATTACKER, "service", "mqtt", {});
  expect(b).toBe(a);
  expect(await IdsDetection.countDocuments()).toBe(1);
  expect((await IdsDetection.findById(a)).features.repeat_count).toBe(2);
});

test("false positive reverts the automatic actions", async () => {
  await attack();
  const c = (await get("/cases")).body.items[0];
  const r = await send("PATCH", `/cases/${c.id}`, { status: "false_positive" });
  expect(r.status).toBe(200);
  expect(await BlockedIP.exists({ ip: ATTACKER })).toBeNull();
  expect((await send("PATCH", `/cases/${c.id}`, { status: "open" })).body).toEqual({ detail: "invalid_status_transition" });
  expect((await call(app, { method: "GET", url: "/health", ip: ATTACKER })).status).toBe(200);
});

test("manual actions need confirmation, refuse protected IPs, and can be reverted", async () => {
  await attack();
  const c = (await get("/cases")).body.items[0];
  expect((await send("POST", `/cases/${c.id}/actions`, { action: "block_ip", ip: "198.51.100.20" })).body).toEqual({ detail: "confirmation_required" });
  expect((await send("POST", `/cases/${c.id}/actions`, { action: "block_ip", ip: "127.0.0.1", confirm: true })).body).toEqual({ detail: "protected_ip" });
  const ok = await send("POST", `/cases/${c.id}/actions`, { action: "block_ip", ip: "198.51.100.20", hours: 2, confirm: true });
  expect(ok.status).toBe(201);
  expect((await call(app, { method: "GET", url: "/health", ip: "198.51.100.20" })).status).toBe(403);
  expect((await send("POST", `/actions/${ok.body.id}/revert`)).body.status).toBe("reverted");
  expect((await call(app, { method: "GET", url: "/health", ip: "198.51.100.20" })).status).toBe(200);
  expect((await send("POST", `/actions/${ok.body.id}/revert`)).body).toEqual({ detail: "not_reversible" });
  expect((await send("POST", "/blocked-ips", { ip: "10.0.0.1", hours: 1 })).status).toBe(201);
  expect((await send("DELETE", "/blocked-ips/10.0.0.1")).status).toBe(204);
});

test("sensor tampering puts the line in safe mode and alerts the owner", async () => {
  const z = await IrrigationLine.findOne({ mode: "auto" });
  await app.security.onSensorAnomaly({ line_id: z.id, device_id: undefined, kind: "soil", value: 250, reason: "implausible_jump", line_name: z.name });
  await app.security.drain();
  expect((await IrrigationLine.findById(z.id)).mode).toBe("manual");
  const a = await ResponseAction.findOne({ action: "notify" });
  await send("POST", `/actions/${a.id}/revert`);
  expect((await IrrigationLine.findById(z.id)).mode).toBe("auto");
});

test("evidence is encrypted, custody is hash-chained, tampering is detected and refused", async () => {
  await attack();
  const c = (await get("/cases")).body.items[0];
  const ev = (await get(`/cases/${c.id}/evidence`)).body.items[0];
  expect((await send("POST", `/evidence/${ev.id}/verify`)).body.integrity_ok).toBe(true);
  expect((await send("POST", `/evidence/${ev.id}/download`, { reason: "x" })).status).toBe(422);
  const dl = await call(app, { method: "POST", url: `/security/evidence/${ev.id}/download`, headers: sa, json: { reason: "تحليل داخلي للحادثة" } });
  expect(dl.status).toBe(200);
  expect(dl.headers["x-evidence-sha256"]).toBe(ev.sha256_plain);
  const row = await Evidence.findById(ev.id);
  expect(readFileSync(row.storage_path).includes(Buffer.from("UNION"))).toBe(false);   // ciphertext, not plaintext
  expect((await get("/custody/verify-chain")).body.valid).toBe(true);
  const actions = (await get(`/evidence/${ev.id}/custody`)).body.items.map((x: any) => x.action);
  expect(actions).toEqual(expect.arrayContaining(["collected", "sealed", "verified", "decrypted", "downloaded"]));

  // tamper with the custody log
  await ChainOfCustody.collection.updateOne({ evidence_id: ev.id, seq: 2 }, { $set: { note: "edited" } });
  expect((await get("/custody/verify-chain")).body.valid).toBe(false);

  // tamper with the blob
  const buf = readFileSync(row.storage_path); buf[0] = buf[0]! ^ 1; writeFileSync(row.storage_path, buf);
  const v = await send("POST", `/evidence/${ev.id}/verify`);
  expect(v.body.integrity_ok).toBe(false);
  const dl2 = await call(app, { method: "POST", url: `/security/evidence/${ev.id}/download`, headers: sa, json: { reason: "تحليل داخلي للحادثة" } });
  expect(dl2.status).toBe(409);
  expect(dl2.body.detail).toMatch(/^integrity_failure:/);
});

test("forensic report: versioned, hashed PDF, integrity restated, download audited", async () => {
  await attack();
  const c = (await get("/cases")).body.items[0];
  const r1 = await send("POST", `/cases/${c.id}/report`);
  expect(r1.status).toBe(201);
  expect(r1.body.version).toBe(1);
  expect(r1.body.content.conclusions.integrity).toBe("all evidence verified");
  expect((await send("POST", `/cases/${c.id}/report`)).body.version).toBe(2);
  expect((await get(`/cases/${c.id}/reports`)).body.items).toHaveLength(2);
  const pdf = await call(app, { method: "GET", url: `/security/reports/${r1.body.id}/pdf`, headers: sa });
  expect(pdf.status).toBe(200);
  expect(pdf.headers["content-type"]).toBe("application/pdf");
  expect(String(pdf.body).startsWith("%PDF")).toBe(true);
  expect((await verifyAuditChain()).valid).toBe(true);
});

test("device trust: approve → credentials (shown once, hashed), revoke is final", async () => {
  const d = await Device.findOne();
  d.trust_status = "pending"; await d.save();
  expect((await send("POST", `/devices/${d.id}/credentials`)).body).toEqual({ detail: "device_not_approved" });
  expect((await send("POST", `/devices/${d.id}/approve`)).body.trust_status).toBe("approved");
  const cr = await send("POST", `/devices/${d.id}/credentials`);
  expect(cr.status).toBe(201);
  const row = await DeviceCredential.findOne({ mqtt_username: d.mqtt_client_id });
  expect(row.secret_hash).toMatch(/^\$argon2/);
  expect(JSON.stringify(row)).not.toContain(cr.body.mqtt_password);
  expect((await send("POST", `/devices/${d.id}/credentials`)).status).toBe(201);   // re-issue reuses the unique username row
  await send("POST", `/devices/${d.id}/revoke`);
  expect((await send("POST", `/devices/${d.id}/approve`)).body).toEqual({ detail: "device_revoked" });
  expect((await DeviceCredential.findOne({ mqtt_username: d.mqtt_client_id })).revoked_at).toBeTruthy();
});

test("unauthorized MQTT access quarantines and revokes the device", async () => {
  const d = await Device.findOne();
  d.trust_status = "approved"; await d.save();
  await app.security.detect("unauthorized_access", "rule", 1, null, "device", d.id, { rule: "mqtt_acl_denied" }, { device_id: d.id });
  expect((await Device.findById(d.id)).trust_status).toBe("revoked");
  expect(await SecurityCase.countDocuments({ attack_type: "unauthorized_access" })).toBe(1);
});

test("settings: validated per key, unknown keys rejected, defaults served", async () => {
  expect((await get("/settings")).body.defaults.brute_force_threshold).toBe(5);
  expect((await send("PUT", "/settings", { values: { evil: 1 } })).body.detail).toBe("evil:unknown_setting");
  expect((await send("PUT", "/settings", { values: { http_min_confidence: 0.2 } })).status).toBe(422);
  expect((await send("PUT", "/settings", { values: { admin_ip_allowlist: ["nope"] } })).status).toBe(422);
  const ok = await send("PUT", "/settings", { values: { brute_force_threshold: 3, "playbook.xss": false } });
  expect(ok.body.settings.brute_force_threshold).toBe(3);
  expect(app.security.cfg("brute_force_threshold")).toBe(3);
});

test("admin account management: create admins only, never lock a super_admin, disable admins only", async () => {
  expect((await send("POST", "/users", { full_name: "مدير جديد", email: "new.admin@example.com", password: "weak" })).status).toBe(422);
  const r = await send("POST", "/users", { full_name: "مدير جديد", email: "new.admin@example.com", password: "Strong-Admin-Pass-1" });
  expect(r.status).toBe(201);
  expect(r.body.role).toBe("admin");
  expect((await send("POST", "/users", { full_name: "مدير جديد", email: "new.admin@example.com", password: "Strong-Admin-Pass-1" })).body).toEqual({ detail: "email_exists" });
  const sid = (await User.findOne({ role: "super_admin" })).id, fid = (await User.findOne({ role: "farmer" })).id;
  expect((await send("POST", `/users/${sid}/lock`)).body).toEqual({ detail: "cannot_lock_super_admin" });
  expect((await send("POST", `/users/${fid}/disable`)).body).toEqual({ detail: "only_admin_accounts" });
  expect((await send("POST", `/users/${r.body.id}/disable`)).status).toBe(204);
  expect((await call(app, { method: "POST", url: "/auth/login", json: { email: "new.admin@example.com", password: "Strong-Admin-Pass-1" } })).status).toBe(401);
  expect((await send("POST", `/users/${r.body.id}/enable`)).status).toBe(204);
  expect((await get("/audit-logs/verify-chain")).body.valid).toBe(true);
  expect((await get("/audit-logs?q=users")).body.total).toBeGreaterThan(0);
});

test("IDS models, pentest reports and benchmarks", async () => {
  const m = await MLModel.create({ purpose: "ids_http", version: "v1", algorithm: "tfidf+logreg", file_path: "x.json", sha256: "a".repeat(64), is_active: false });
  expect((await send("POST", `/models/ids/${m.id}/activate`)).body.is_active).toBe(true);
  expect((await send("POST", "/models/ids/retrain?purpose=ids_flow")).status).toBe(202);
  expect((await send("POST", "/models/ids/retrain?purpose=ids_flow")).body).toEqual({ detail: "training_already_queued" });
  const p = await send("POST", "/pentest-reports", { title: "فحص داخلي", findings: [{ title: "XSS", severity: "medium" }] });
  expect(p.status).toBe(201);
  expect((await send("PUT", `/pentest-reports/${p.body.id}`, { title: "فحص داخلي 2", findings: [] })).body.title).toBe("فحص داخلي 2");
  const b = await send("POST", "/benchmarks", { location: "edge", host: { machine: "BPI-M5" }, runs: [{ purpose: "ids_http", samples: 1000, latency_ms_p50: 1.2, latency_ms_p95: 3.4, accuracy: 0.97 }] });
  expect(b.body).toEqual({ imported: 1 });
  expect((await send("POST", "/benchmarks", { location: "cloud", runs: [{ purpose: "ids_flow", samples: 1, latency_ms_p50: 1, latency_ms_p95: 1 }] })).status).toBe(422);
  const items = (await get("/benchmarks?purpose=ids")).body.items;
  expect(items[0].location).toBe("edge");
  const csv = await call(app, { method: "GET", url: "/security/benchmarks/export?purpose=ids", headers: sa });
  expect(String(csv.body)).toContain("BPI-M5");
});

test("overview exposes the loaded IDS model versions (security dashboard contract)", async () => {
  const r = await call(app, { method: "GET", url: "/security/overview", headers: sa });
  expect(r.status).toBe(200);
  expect(r.body.ids_models).toEqual({ http: null, flow: null });
});

test("trends fill empty buckets and follow the IDS; posture is computed from live data", async () => {
  await attack();
  await call(app, { method: "POST", url: "/auth/login", json: { email: "nobody@example.com", password: "bad" }, ip: "198.51.100.4" });
  for (const [range, n] of [["24h", 24], ["7d", 7], ["30d", 30]] as const) {
    const t = (await get(`/trends?range=${range}`)).body;
    expect(t.points).toHaveLength(n);
    expect(t.points.at(-1).total).toBeGreaterThan(0);
    expect(t.points.at(-1).high + t.points.at(-1).critical).toBeGreaterThan(0);
    expect(t.points.at(-1).failed_logins).toBe(1);
    expect(t.points[0].total).toBe(0);
    expect(t.by_label.sql_injection).toBe(1);
  }
  const p = (await get("/posture")).body, by = (k: string) => p.checks.find((c: any) => c.key === k);
  expect(by("super_admin_mfa").ok).toBe(true);
  expect(by("admin_mfa").ok).toBe(false);
  expect(by("unassigned_cases")).toMatchObject({ ok: false, value: 1 });
  await send("PUT", "/settings", { values: { "playbook.xss": false } });
  expect((await get("/posture")).body.checks.find((c: any) => c.key === "playbooks").ok).toBe(false);
});

test("IP profile joins block, detections, cases, logins and requests; invalid IPs are refused", async () => {
  await attack();
  const r = (await get(`/ip/${ATTACKER}`)).body;
  expect(r.blocked).toMatchObject({ automatic: true });
  expect(r.counts.detections).toBe(1);
  expect(r.cases[0].attack_type).toBe("sql_injection");
  expect(r.requests.some((x: any) => x.path === "/api/v1/farms")).toBe(true);
  expect((await get("/ip/127.0.0.1")).body).toMatchObject({ protected: true, blocked: null });
  expect((await get("/ip/not-an-ip")).status).toBe(422);
});

test("request log: filters work and tokens in the query string are never stored", async () => {
  await call(app, { method: "GET", url: "/health?token=super.secret.jwt&x=1", ip: "198.51.100.9" });
  await app.security.drain();
  const r = (await get("/requests?ip=198.51.100.9&status=2xx")).body;
  expect(r.total).toBe(1);
  expect(r.items[0].query).toBe("token=[masked]&x=1");
  expect((await get("/requests?ip=198.51.100.9&status=5xx")).body.total).toBe(0);
});

test("evidence vault, reports and response log across cases; verify-all finds a tampered file", async () => {
  await attack();
  const c = (await get("/cases?q=QTR-&assigned=none")).body.items[0];
  await send("POST", `/cases/${c.id}/report`);
  const v = (await get("/evidence")).body;
  expect(v.total_items).toBe(v.total);
  expect(v.items[0].case_number).toBe(c.case_number);
  expect((await get("/reports")).body.items[0]).toMatchObject({ case_number: c.case_number, version: 1 });
  expect((await get("/actions?automatic=true")).body.items.find((a: any) => a.action === "block_ip")).toMatchObject({ target: ATTACKER, case_number: c.case_number });
  expect((await send("POST", "/evidence/verify-all")).body).toEqual({ checked: v.total, failed: [] });
  const e = await Evidence.findOne();
  const b = readFileSync(e.storage_path); b[0] = b[0]! ^ 1; writeFileSync(e.storage_path, b);
  expect((await send("POST", "/evidence/verify-all")).body.failed).toEqual([{ evidence_number: e.evidence_number, reason: "cipher_hash_mismatch" }]);
  expect((await get(`/evidence?q=${e.evidence_number}`)).body.items[0].last_verified_ok).toBe(false);
});

test("forced password reset: old password and sessions die, the temporary one works, super admins are exempt", async () => {
  const s = await login(app, "farmer"), f = await User.findOne({ email: "farmer@example.com" }), root = await User.findOne({ role: "super_admin" });
  const r = await send("POST", `/users/${f.id}/force-password-reset`);
  expect(r.status).toBe(201);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(s) })).status).toBe(401);
  await expect(login(app, "farmer")).rejects.toThrow("401");
  expect((await call(app, { method: "POST", url: "/auth/login", json: { email: "farmer@example.com", password: r.body.temporary_password } })).status).toBe(200);
  const d = (await get(`/users/${f.id}`)).body;
  expect(d.sessions).toHaveLength(1);
  expect(JSON.stringify(d)).not.toMatch(/password_hash|mfa_secret/);
  expect((await send("POST", `/users/${f.id}/revoke-sessions`)).status).toBe(204);
  expect((await get(`/users/${f.id}`)).body.sessions).toHaveLength(0);
  expect((await send("POST", `/users/${root.id}/force-password-reset`)).status).toBe(409);
  expect((await send("POST", `/users/${root.id}/revoke-sessions`)).status).toBe(409);
  const csv = await get("/audit-logs/export?role=super_admin");
  expect(csv.body).toContain("force-password-reset");
  expect(csv.body).not.toContain(r.body.temporary_password);
});
