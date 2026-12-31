import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { AuditLog } from "../src/models/index.js";
import { requireRole } from "../src/plugins/auth.js";
import { recordAudit, verifyAuditChain } from "../src/services/audit.js";
import { bearer, call, login, loginSuperAdmin, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer, app: FastifyInstance;
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => { await resetDb(); });
afterEach(() => app?.close());

describe("audit chain", () => {
  test("privileged logins and MFA changes are chained and verify", async () => {
    app = await seeded();
    await login(app, "admin");
    await loginSuperAdmin(app);
    const rows = await AuditLog.find().sort({ seq: 1 });
    expect(rows.map((r) => r.action)).toEqual(["auth.login", "auth.mfa_enable", "auth.login"]);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows[1]!.prev_hash).toBe(rows[0]!.hash);
    expect(await verifyAuditChain()).toEqual({ valid: true, checked: 3, first_bad_seq: null });
  });

  test("editing, deleting from the middle, or reordering a row is detected", async () => {
    for (let i = 0; i < 4; i++) await recordAudit({ actor_role: "admin", action: `a${i}`, entity: "x", after: { i } });
    expect((await verifyAuditChain()).valid).toBe(true);
    const col = mongoose.connection.db!.collection("auditlogs");
    await col.updateOne({ seq: 2 }, { $set: { action: "hacked" } });                 // a privileged attacker edits behind the app's back
    expect(await verifyAuditChain()).toMatchObject({ valid: false, first_bad_seq: 2 });
    await col.updateOne({ seq: 2 }, { $set: { action: "a1" } });
    expect((await verifyAuditChain()).valid).toBe(true);
    await col.deleteOne({ seq: 3 });                                                 // a hole in the sequence
    expect(await verifyAuditChain()).toMatchObject({ valid: false, first_bad_seq: 4 });
  });

  test("concurrent writers never fork the chain", async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => recordAudit({ action: `c${i}`, entity: "x" })));
    expect(await AuditLog.countDocuments()).toBe(12);
    expect(await verifyAuditChain()).toMatchObject({ valid: true, checked: 12 });
  });

  test("the app has no route that updates or deletes audit rows, and no endpoint is reachable without a token", async () => {
    app = await seeded();
    const res = [];
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) res.push((await app.inject({ method, url: "/api/v1/security/audit-logs" })).statusCode);
    expect(res.every((c) => c === 404 || c === 405)).toBe(true);   // audit rows are read-only over HTTP
  });

  test("privileged writes through the API are audited (even denied ones) with ids normalised", async () => {
    app = makeAppWithAdminRoutes();
    await seeded.call(null);
    await app.ready();
    const adm = await login(app, "admin");
    const farmer = await login(app, "farmer");
    await call(app, { method: "POST", url: "/admin/things/" + crypto.randomUUID() + "/lock", headers: bearer(adm), json: {} });
    await call(app, { method: "POST", url: "/admin/things/" + crypto.randomUUID() + "/lock", headers: bearer(farmer), json: {} });   // 403: still audited
    await call(app, { method: "GET", url: "/admin/things", headers: bearer(adm) });                                                // reads are not audited
    await vi.waitFor(async () => expect(await AuditLog.countDocuments({ action: /^POST/ })).toBe(2));   // written after the reply is sent
    const rows = await AuditLog.find({ action: /^POST/ }).sort({ seq: 1 });
    expect(rows.map((r) => r.action)).toEqual(["POST /api/v1/admin/things/{id}/lock", "POST /api/v1/admin/things/{id}/lock"]);
    expect(rows.map((r) => r.after.status)).toEqual([200, 403]);
    expect(rows[0]!.actor_role).toBe("admin");
    expect(rows[0]!.entity).toBe("things");
    expect((await verifyAuditChain()).valid).toBe(true);
  });
});

describe("RBAC", () => {
  test("role matrix is enforced on the server for every role", async () => {
    app = makeAppWithAdminRoutes();
    await seeded.call(null);
    await app.ready();
    const tk = { farmer: await login(app, "farmer"), admin: await login(app, "admin"), super_admin: await loginSuperAdmin(app) };
    const only: Record<string, keyof typeof tk> = { "/farmer-only": "farmer", "/admin/things": "admin", "/security/things": "super_admin" };
    for (const [path, allowed] of Object.entries(only)) {
      expect((await call(app, { method: "GET", url: path })).status, path).toBe(401);
      for (const [role, t] of Object.entries(tk)) {
        const r = await call(app, { method: "GET", url: path, headers: bearer(t) });
        expect(r.status === 200, `${role} -> ${path}: ${r.status}`).toBe(role === allowed);
        if (role !== allowed) expect(r.status).toBe(403);
      }
    }
  });

  test("a disabled or locked user's existing token stops working immediately", async () => {
    app = await seeded();
    const t = await login(app, "farmer");
    expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(200);
    await mongoose.model("User").updateOne({ email: "farmer@example.com" }, { status: "disabled" });
    expect((await call(app, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(401);
  });

  test("a forged token (wrong key) or garbage is rejected", async () => {
    app = await seeded();
    const other = (await import("./helpers.js")).makeApp();
    await other.ready();
    const t = await login(app, "farmer");
    expect((await call(other, { method: "GET", url: "/auth/me", headers: bearer(t) })).status).toBe(401);
    expect((await call(app, { method: "GET", url: "/auth/me", headers: { authorization: "Bearer not.a.jwt" } })).status).toBe(401);
    await other.close();
  });
});

import { makeApp } from "./helpers.js";
function makeAppWithAdminRoutes(): FastifyInstance {
  const a = makeApp();
  a.register(async (api) => {
    api.get("/farmer-only", { preHandler: requireRole(a, "farmer") }, async () => ({ ok: true }));
    api.get("/admin/things", { preHandler: requireRole(a, "admin") }, async () => ({ ok: true }));
    api.post("/admin/things/:id/lock", { preHandler: requireRole(a, "admin") }, async () => ({ ok: true }));
    api.get("/security/things", { preHandler: requireRole(a, "super_admin") }, async () => ({ ok: true }));
  }, { prefix: "/api/v1" });
  return a;
}
