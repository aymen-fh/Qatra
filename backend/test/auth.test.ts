import { MongoMemoryServer } from "mongodb-memory-server";
import { generateSync } from "otplib";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { LoginAttempt, SecurityEvent, User } from "../src/models/index.js";
import { EMAIL, PW, bearer, call, login, loginSuperAdmin, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer, app: FastifyInstance;
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => { await resetDb(); app = await seeded(); });
afterEach(() => app.close());

test("login, /me and generic errors (no account enumeration)", async () => {
  const t = await login(app, "farmer");
  const me = await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) });
  expect(me.status).toBe(200);
  expect(me.body.role).toBe("farmer");
  expect(me.body).not.toHaveProperty("password_hash");
  const wrong = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.farmer, password: "Wrong-password-1" } });
  const unknown = await call(app, { method: "POST", url: "/auth/login", json: { email: "nobody@example.com", password: "Wrong-password-1" } });
  expect([wrong.status, unknown.status]).toEqual([401, 401]);
  expect(wrong.body).toEqual(unknown.body);
});

test("farmers sign in with their phone, in any common format", async () => {
  for (const phone of ["0910000000", "+218910000000", "218910000000", "00218910000000", "٠٩١٠٠٠٠٠٠٠"]) {
    const r = await call(app, { method: "POST", url: "/auth/login", json: { phone, password: PW.farmer } });
    expect(r.status, phone).toBe(200);
  }
  expect((await call(app, { method: "POST", url: "/auth/login", json: { phone: "0910000000", email: EMAIL.farmer, password: PW.farmer } })).status).toBe(422);
});

test("phone sign-up always makes a farmer, rejects duplicates/weak passwords and is rate limited per IP", async () => {
  const body = { full_name: "مزارع جديد", phone: "0915555555", password: "Strong-Pass-123", role: "super_admin" };
  const r = await call(app, { method: "POST", url: "/auth/register", json: body });
  expect(r.status).toBe(201);
  const me = await call(app, { method: "GET", url: "/auth/me", headers: bearer(r.body) });
  expect(me.body.role).toBe("farmer");                       // the request field is ignored
  expect(me.body.phone).toBe("+218915555555");
  expect((await call(app, { method: "POST", url: "/auth/register", json: body })).status).toBe(409);
  expect((await call(app, { method: "POST", url: "/auth/register", json: { ...body, phone: "0916666666", password: "weak" } })).status).toBe(422);
  expect((await call(app, { method: "POST", url: "/auth/register", json: { ...body, phone: "abc" } })).status).toBe(422);
  for (let i = 0; i < 4; i++) await call(app, { method: "POST", url: "/auth/register", json: { ...body, phone: `091777777${i}` }, ip: "203.0.113.9" });
  expect((await call(app, { method: "POST", url: "/auth/register", json: { ...body, phone: "0917777779" }, ip: "203.0.113.9" })).status).toBe(201);   // the 5th sign-up from this IP is still allowed
  const over = await call(app, { method: "POST", url: "/auth/register", json: { ...body, phone: "0918888888" }, ip: "203.0.113.9" });
  expect(over.status).toBe(429);
});

test("refresh rotation and reuse detection revoke the whole family", async () => {
  const t1 = await login(app, "farmer");
  const r = await call(app, { method: "POST", url: "/auth/refresh", json: { refresh_token: t1.refresh_token } });
  expect(r.status).toBe(200);
  const t2 = r.body;
  expect(t2.refresh_token).not.toBe(t1.refresh_token);
  expect((await call(app, { method: "POST", url: "/auth/refresh", json: { refresh_token: t1.refresh_token } })).status).toBe(401);   // replay = theft
  expect((await call(app, { method: "POST", url: "/auth/refresh", json: { refresh_token: t2.refresh_token } })).status).toBe(401);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t2) })).status).toBe(401);          // access token dies with its session
  const ev = await SecurityEvent.find({ event_type: "refresh_token_reuse" });
  expect(ev).toHaveLength(1);
  expect(ev[0]!.severity).toBe("high");
});

test("two concurrent refreshes with the same token: exactly one wins", async () => {
  const t = await login(app, "farmer");
  const rs = await Promise.all([1, 2, 3].map(() => call(app, { method: "POST", url: "/auth/refresh", json: { refresh_token: t.refresh_token } })));
  expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
});

test("web clients get the refresh token as an httpOnly cookie, not in the body", async () => {
  const r = await call(app, { method: "POST", url: "/auth/login", headers: { "x-client": "web" }, json: { email: EMAIL.farmer, password: PW.farmer } });
  expect(r.body).not.toHaveProperty("refresh_token");
  const cookie = String(r.headers["set-cookie"]);
  expect(cookie).toMatch(/qatra_refresh=/);
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Strict/i);
  const token = /qatra_refresh=([^;]+)/.exec(cookie)![1]!;
  const again = await call(app, { method: "POST", url: "/auth/refresh", headers: { "x-client": "web", cookie: `qatra_refresh=${token}` } });
  expect(again.status).toBe(200);
});

test("logout revokes the access and refresh tokens", async () => {
  const t = await login(app, "farmer");
  expect((await call(app, { method: "POST", url: "/auth/logout", headers: bearer(t) })).status).toBe(204);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(401);
  expect((await call(app, { method: "POST", url: "/auth/refresh", json: { refresh_token: t.refresh_token } })).status).toBe(401);
});

test("lockout after 5 failures, even the right password is refused, then the lock expires", async () => {
  for (let i = 0; i < 5; i++) expect((await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.farmer, password: "Wrong-password-1" } })).status).toBe(401);
  const r = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.farmer, password: PW.farmer } });
  expect(r.status).toBe(401);
  expect(r.body).toEqual({ detail: "invalid_credentials" });
  const u = (await User.findOne({ email: EMAIL.farmer }))!;
  expect(u.locked_until.getTime()).toBeGreaterThan(Date.now());
  const reasons = (await LoginAttempt.find()).map((a) => a.failure_reason);
  expect(reasons.filter((x) => x === "bad_password")).toHaveLength(5);
  expect(reasons).toContain("locked");
  expect(await SecurityEvent.countDocuments({ event_type: "account_locked" })).toBe(1);
  await User.updateOne({ _id: u.id }, { locked_until: new Date(Date.now() - 1000) });
  await login(app, "farmer");                                 // lock expired: works and the counter resets
  expect((await User.findById(u.id))!.failed_login_count).toBe(0);
});

test("super_admin must use MFA; it cannot be switched off", async () => {
  const first = await loginSuperAdmin(app);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(first) })).body.role).toBe("super_admin");
  const nxt = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.super_admin, password: PW.super_admin } });
  expect(nxt.body.mfa_required).toBe(true);
  expect(nxt.body.mfa_setup_required).toBe(false);
  expect(nxt.body).not.toHaveProperty("access_token");
  expect((await call(app, { method: "POST", url: "/auth/mfa/verify", json: { mfa_token: nxt.body.mfa_token, code: "000000" } })).status).toBe(401);
  const ok = await call(app, { method: "POST", url: "/auth/mfa/verify", json: { mfa_token: nxt.body.mfa_token, code: generateSync({ secret: first.totp_secret }) } });
  expect(ok.status).toBe(200);
  expect(ok.body.access_token).toBeTruthy();
  const off = await call(app, { method: "POST", url: "/auth/mfa/disable", headers: bearer(ok.body), json: { password: PW.super_admin, code: generateSync({ secret: first.totp_secret }) } });
  expect(off.status).toBe(403);
  const u = (await User.findOne({ role: "super_admin" }))!;
  expect(u.mfa_secret_enc).toBeTruthy();
  expect(u.mfa_secret_enc).not.toContain(first.totp_secret);     // the TOTP seed is encrypted at rest
});

test("an MFA token cannot be used as an access token (and vice versa)", async () => {
  const r = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.super_admin, password: PW.super_admin } });
  expect((await call(app, { method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${r.body.mfa_token}` } })).status).toBe(401);
  const t = await login(app, "farmer");
  expect((await call(app, { method: "POST", url: "/auth/mfa/setup", headers: bearer(t) })).status).toBe(200);   // access token is fine for self-service setup
  expect((await call(app, { method: "POST", url: "/auth/mfa/verify", json: { mfa_token: t.access_token, code: "123456" } })).status).toBe(401);
});

test("optional MFA for an admin", async () => {
  const t = await login(app, "admin");
  const secret = (await call(app, { method: "POST", url: "/auth/mfa/setup", headers: bearer(t) })).body.secret;
  expect((await call(app, { method: "POST", url: "/auth/mfa/enable", headers: bearer(t), json: { code: "000000" } })).status).toBe(400);
  expect((await call(app, { method: "POST", url: "/auth/mfa/enable", headers: bearer(t), json: { code: generateSync({ secret }) } })).body).toEqual({ mfa_enabled: true });
  const again = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.admin, password: PW.admin } });
  expect(again.body.mfa_required).toBe(true);
});

test("password policy, change (other sessions die), forgot (no enumeration) and single-use reset", async () => {
  const t = await login(app, "farmer");
  const other = await login(app, "farmer");
  expect((await call(app, { method: "POST", url: "/auth/password/change", headers: bearer(t), json: { current_password: PW.farmer, new_password: "short" } })).status).toBe(422);
  expect((await call(app, { method: "POST", url: "/auth/password/change", headers: bearer(t), json: { current_password: "nope-nope-1A", new_password: "Brand-New-Passw0rd" } })).status).toBe(400);
  expect((await call(app, { method: "POST", url: "/auth/password/change", headers: bearer(t), json: { current_password: PW.farmer, new_password: "Brand-New-Passw0rd" } })).status).toBe(204);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(other) })).status).toBe(401);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(200);

  const a = await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: EMAIL.farmer } });
  const b = await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: "ghost@example.com" } });
  expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
  expect(a.body).toBe(b.body);
});

test("reset token is single use and ends all sessions", async () => {
  const { AuthService } = await import("../src/services/auth.js");
  const svc = new AuthService(app.jwt, app.box, app.config, "127.0.0.1");
  let token = "";
  await svc.forgot(EMAIL.farmer, (m) => { token = m.split("token=")[1]!; });
  expect(token.length).toBeGreaterThan(30);
  const t = await login(app, "farmer");
  const r1 = await call(app, { method: "POST", url: "/auth/password/reset", json: { token, new_password: "Another-Passw0rd-9" } });
  expect(r1.status).toBe(204);
  expect((await call(app, { method: "POST", url: "/auth/password/reset", json: { token, new_password: "Another-Passw0rd-9" } })).status).toBe(400);
  expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(401);
  expect((await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.farmer, password: "Another-Passw0rd-9" } })).status).toBe(200);
});

test("sessions: list own, never revoke someone else's", async () => {
  const f = await login(app, "farmer");
  const a = await login(app, "admin");
  const adminSession = (await call(app, { method: "GET", url: "/auth/sessions", headers: bearer(a) })).body[0].id;
  expect((await call(app, { method: "DELETE", url: `/auth/sessions/${adminSession}`, headers: bearer(f) })).status).toBe(404);
  expect((await call(app, { method: "GET", url: "/auth/sessions", headers: bearer(f) })).body[0].current).toBe(true);
});

test("oversized bodies are rejected with 413", async () => {
  const small = await seededSmall();
  const r = await small.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "a@b.com", password: "x".repeat(5000) } });
  expect(r.statusCode).toBe(413);
  expect(r.json()).toEqual({ detail: "payload_too_large" });
  await small.close();
});

async function seededSmall(): Promise<FastifyInstance> {
  const { makeApp } = await import("./helpers.js");
  const a = makeApp({ MAX_BODY_BYTES: "1000" });
  await a.ready();
  return a;
}
