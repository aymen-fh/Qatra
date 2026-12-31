import { MongoMemoryServer } from "mongodb-memory-server";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { AuditLog, Device, IrrigationEvent, IrrigationLine, MLModel, Notification, User } from "../src/models/index.js";
import { verifyAuditChain } from "../src/services/audit.js";
import { bearer, call, login, loginSuperAdmin, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer, app: FastifyInstance, adm: { authorization: string };
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => { await resetDb(); app = await seeded(); adm = bearer(await login(app, "admin")); });
afterEach(() => app.close());
const get = (url: string) => call(app, { method: "GET", url, headers: adm });
const send = (method: "POST" | "PATCH" | "DELETE", url: string, json?: unknown) => call(app, { method, url, headers: adm, json });
const line = async (name = "خط 2 — طماطم") => (await IrrigationLine.findOne({ name }))!;

test("role separation: farmer 403, anonymous 401, admin blocked from /security", async () => {
  expect((await call(app, { method: "GET", url: "/admin/farms", headers: bearer(await login(app, "farmer")) })).status).toBe(403);
  expect((await call(app, { method: "GET", url: "/admin/farms" })).status).toBe(401);
  expect((await get("/admin/farms")).status).toBe(200);
  const sa = bearer(await loginSuperAdmin(app));
  expect((await call(app, { method: "GET", url: "/admin/farms", headers: sa })).status).toBe(403);   // super_admin does not run agronomy
});

test("crop catalogue is editable, validated, and inactive crops are rejected for lines", async () => {
  const items = (await get("/admin/crops")).body.items;
  expect(items).toHaveLength(28);
  const tomato = items.find((c: any) => c.code === "tomato");
  const r = await send("PATCH", `/admin/crops/${tomato.id}`, { kc_mid_arid: 1.2, source: "FAO-24 Table 18" });
  expect(r.body.kc_mid_arid).toBe(1.2);
  expect((await send("PATCH", `/admin/crops/${tomato.id}`, { p_fraction: 1.5 })).status).toBe(422);
  expect((await send("PATCH", `/admin/crops/${tomato.id}`, { root_depth_min_m: 5, root_depth_max_m: 1 })).status).toBe(422);
  expect((await send("PATCH", `/admin/crops/${tomato.id}`, { is_active: false })).body).toEqual({ detail: "crop_in_use" });
  const onion = items.find((c: any) => c.code === "onion_dry");
  expect((await send("PATCH", `/admin/crops/${onion.id}`, { is_active: false })).status).toBe(200);
  const farm = (await get("/admin/farms")).body.items[0];
  const body = { name: "بصل", crop_id: onion.id, area_m2: 100, soil_type: "medium" };
  expect((await send("POST", `/admin/farms/${farm.id}/lines`, body)).body).toEqual({ detail: "unknown_crop" });
  await send("PATCH", `/admin/crops/${onion.id}`, { is_active: true });
  expect((await send("POST", `/admin/farms/${farm.id}/lines`, body)).status).toBe(201);
  expect((await get("/admin/crops?include_inactive=false")).body.items.length).toBe(28);
});

test("farmers, farms, lines across owners; the owner must be a farmer", async () => {
  const fr = (await get("/admin/users")).body;
  expect(fr.total).toBe(1);
  expect(fr.items[0].farms).toBe(1);
  const owner = fr.items[0].id;
  expect((await send("PATCH", `/admin/users/${owner}`, { phone: "0910000000" })).body.phone).toBe("+218910000000");
  expect((await send("POST", "/admin/farms", { name: "مزرعة 2", owner_id: owner, lat: 32.9, lng: 13.2 })).status).toBe(201);
  const adminId = (await User.findOne({ role: "admin" }))!.id;
  expect((await send("POST", "/admin/farms", { name: "x", owner_id: adminId })).body).toEqual({ detail: "unknown_owner" });
  const farms = (await get("/admin/farms")).body;
  expect(farms.total).toBe(2);
  expect(farms.items.every((f: any) => f.owner_name)).toBe(true);
  const withLines = farms.items.find((f: any) => f.lines === 2);
  const detail = (await get(`/admin/farms/${withLines.id}`)).body;
  expect(detail.lines).toHaveLength(2);
  expect(detail.lines[0].crop).toBeTruthy();
  expect((await send("PATCH", `/admin/lines/${detail.lines[0].id}/mode`, { mode: "manual" })).status).toBe(200);
  expect((await get("/admin/lines")).body.total).toBe(2);
  expect((await get("/admin/stats/overview")).body.crops).toBe(28);
  expect((await send("PATCH", `/admin/farms/${withLines.id}`, { name: "اسم جديد" })).body.name).toBe("اسم جديد");
});

test("several farmers, each with several farms; a new farmer sees exactly their own farms in the app", async () => {
  const ids: string[] = [];
  for (const [i, phone] of ["0917777771", "0917777772"].entries()) {
    const u = await send("POST", "/admin/users", { full_name: `مزارع ${i}`, phone, password: "Strong-Pass-1234" });
    expect(u.status).toBe(201);
    ids.push(u.body.id);
    for (const n of [1, 2, 3]) expect((await send("POST", "/admin/farms", { name: `مزرعة ${i}-${n}`, owner_id: u.body.id })).status).toBe(201);
  }
  expect((await get(`/admin/farms?owner_id=${ids[0]}`)).body.total).toBe(3);
  expect((await get(`/admin/users/${ids[0]}`)).body).toMatchObject({ full_name: "مزارع 0", farms: 3 });
  const tok = (await call(app, { method: "POST", url: "/auth/login", json: { phone: "0917777771", password: "Strong-Pass-1234" } })).body;
  const mine = (await call(app, { method: "GET", url: "/farms", headers: bearer(tok) })).body;
  expect(mine.map((f: any) => f.name)).toEqual(["مزرعة 0-1", "مزرعة 0-2", "مزرعة 0-3"]);
  expect((await call(app, { method: "POST", url: "/farms", headers: bearer(tok), json: { name: "من التطبيق" } })).status).toBe(201);
  expect((await get(`/admin/farms?owner_id=${ids[0]}`)).body.total).toBe(4);   // farms added in the app show up for the admin
  expect((await get(`/admin/users/${(await User.findOne({ role: "admin" }))!.id}`)).status).toBe(404);
});

test("editing one field of a line keeps the others", async () => {
  const z = await line();
  await send("PATCH", `/admin/lines/${z.id}`, { moisture_target: 72, irrigation_method: "sprinkler", max_runtime_min: 25 });
  const r = await send("PATCH", `/admin/lines/${z.id}`, { name: "اسم آخر" });
  expect(r.body).toMatchObject({ name: "اسم آخر", moisture_target: 72, irrigation_method: "sprinkler", max_runtime_min: 25 });
});

test("a deleted farm disappears with its lines; recommendation and water usage match the farmer routes", async () => {
  const farm = (await get("/admin/farms")).body.items[0], z = await line();
  const f = bearer(await login(app, "farmer"));
  const usage = (await get(`/admin/farms/${farm.id}/water-usage?period=week`)).body;
  expect(usage.series).toHaveLength(7);
  expect(usage).toEqual((await call(app, { method: "GET", url: `/farms/${farm.id}/water-usage?period=week`, headers: f })).body);
  const rec = await get(`/admin/lines/${z.id}/recommendation`), own = await call(app, { method: "GET", url: `/lines/${z.id}/recommendation`, headers: f });
  expect([rec.status, rec.body]).toEqual([own.status, own.body]);
  expect((await send("DELETE", `/admin/farms/${farm.id}`)).status).toBe(204);
  expect((await get("/admin/lines")).body.total).toBe(0);
  expect((await get("/admin/stats/overview")).body.lines).toBe(0);
});

test("admin never escalates: farmer-only creation, role and weak passwords handled server-side", async () => {
  const r = await send("POST", "/admin/users", { full_name: "حيلة", email: "evil@example.com", password: "Strong-Passw0rd-1", role: "super_admin" });
  expect(r.status).toBe(201);
  expect(r.body.role).toBe("farmer");
  expect((await send("POST", "/admin/users", { full_name: "ضعيف", email: "w@example.com", password: "weak" })).status).toBe(422);
  expect((await send("POST", "/admin/users", { full_name: "بلا معرّف", password: "Strong-Pass-1234" })).status).toBe(422);
  expect((await send("POST", "/admin/users", { full_name: "مكرر", email: "evil@example.com", password: "Strong-Pass-1234" })).status).toBe(409);
  const adminId = (await User.findOne({ role: "admin" }))!.id;
  expect((await send("PATCH", `/admin/users/${adminId}`, { full_name: "هاك" })).status).toBe(404);   // profile edits reach farmers only
});

test("self sign-ups and phone-only farmers show up for the admin", async () => {
  expect((await call(app, { method: "POST", url: "/auth/register", json: { full_name: "مزارع من التطبيق", phone: "0915555555", password: "Strong-Pass-123" } })).status).toBe(201);
  expect((await get("/admin/stats/overview")).body.self_signups_7d).toBe(1);
  const users = (await get("/admin/users?q=0915")).body.items;
  expect(users).toHaveLength(1);
  expect(users[0]).toMatchObject({ self_signup: true, email: null });
  expect((await send("POST", "/admin/users", { full_name: "مزارع بالهاتف", phone: "0916666666", password: "Strong-Pass-1234" })).status).toBe(201);
  expect((await call(app, { method: "POST", url: "/auth/login", json: { phone: "0916666666", password: "Strong-Pass-1234" } })).status).toBe(200);
  expect((await get("/admin/users?q=" + encodeURIComponent("(.*"))).body.total).toBe(0);   // regex characters in the search are escaped, not executed
});

test("device registration is pending and validated; no approve route for admins", async () => {
  const farm = (await get("/admin/farms")).body.items[0];
  const body = { farm_id: farm.id, type: "field_controller", mac: "aa:bb:cc:00:00:99", mqtt_client_id: "qatra-node-9", hardware_model: "ESP32" };
  const r = await send("POST", "/admin/devices", body);
  expect(r.status).toBe(201);
  expect(r.body).toMatchObject({ trust_status: "pending", mac: "AA:BB:CC:00:00:99" });
  expect((await send("POST", "/admin/devices", body)).status).toBe(409);
  expect((await send("POST", "/admin/devices", { ...body, mac: "nope", mqtt_client_id: "z1" })).status).toBe(422);
  expect((await send("POST", "/admin/devices", { ...body, farm_id: "nope", mac: "aa:bb:cc:00:00:98", mqtt_client_id: "z2" })).status).toBe(422);
  expect((await get("/admin/devices?trust_status=pending")).body.total).toBeGreaterThanOrEqual(1);
  expect((await Device.findOne({ mqtt_client_id: "qatra-node-9" }))!.trust_status).toBe("pending");
  expect([404, 405]).toContain((await send("POST", `/admin/devices/${r.body.id}/approve`)).status);
  expect((await get("/admin/gateways")).body.items).toHaveLength(1);
  expect((await send("POST", "/admin/gateways", { farm_id: farm.id, name: "BPI 2" })).status).toBe(201);
});

test("schedules validation, patch, delete", async () => {
  const z = await line();
  const ok = { line_id: z.id, kind: "fixed", days_of_week: [0, 2, 4], start_time: "06:30", duration_min: 20 };
  const r = await send("POST", "/admin/schedules", ok);
  expect(r.status).toBe(201);
  for (const bad of [{ start_time: "25:00" }, { days_of_week: [9] }, { volume_l: 50 }, { days_of_week: [] }]) expect((await send("POST", "/admin/schedules", { ...ok, ...bad })).status, JSON.stringify(bad)).toBe(422);
  expect((await send("POST", "/admin/schedules", { ...ok, line_id: "nope" })).status).toBe(422);
  expect((await send("PATCH", `/admin/schedules/${r.body.id}`, { enabled: false })).body.enabled).toBe(false);
  expect((await send("PATCH", `/admin/schedules/${r.body.id}`, { start_time: null })).status).toBe(422);   // a fixed schedule needs a start time
  expect((await send("DELETE", `/admin/schedules/${r.body.id}`)).status).toBe(204);
  expect((await get("/admin/schedules")).body.items).toEqual([]);
  expect((await send("DELETE", `/admin/schedules/${r.body.id}`)).status).toBe(404);
});

test("valve test needs confirmation and goes through the same command queue", async () => {
  const valves = (await get("/admin/valves")).body.items;
  expect(valves).toHaveLength(2);
  const v = valves.find((x: any) => x.line_name === "خط 2 — طماطم");
  expect((await send("POST", `/admin/valves/${v.id}/test`, { duration_min: 1 })).body).toEqual({ detail: "confirmation_required" });
  expect((await send("POST", `/admin/valves/${v.id}/test`, { confirm: true, duration_min: 30 })).status).toBe(422);   // > 5 min
  const r = await send("POST", `/admin/valves/${v.id}/test`, { confirm: true, duration_min: 1 });
  expect(r.status).toBe(202);
  expect(r.body.status).toBe("queued");
  const ev = (await get("/admin/irrigation-events?status=queued")).body;
  expect(ev.total).toBe(1);
  expect(ev.items[0]).toMatchObject({ line_name: "خط 2 — طماطم", trigger: "manual" });
  expect((await send("POST", `/admin/lines/${v.line_id}/stop`)).status).toBe(202);
  expect((await IrrigationEvent.findById(r.body.event_id))!.status).toBe("aborted");
  expect((await get("/admin/pumps")).body.items).toHaveLength(1);
  expect((await send("POST", `/admin/valves/nope/test`, { confirm: true })).status).toBe(404);
});

test("readings export, alerts, models, benchmarks, reports", async () => {
  const z = await line();
  const csvR = await call(app, { method: "GET", url: `/admin/readings?line_id=${z.id}&format=csv`, headers: adm });
  expect(csvR.status).toBe(200);
  expect(String(csvR.body)).toMatch(/^time_utc,soil_moisture/);
  expect(csvR.headers["content-type"]).toMatch(/text\/csv/);
  expect((await get(`/admin/readings?line_id=${z.id}`)).body.points).toEqual([]);
  expect((await get("/admin/readings")).status).toBe(422);
  const al = (await get("/admin/alerts")).body;
  expect(al.items.every((a: any) => a.kind !== "security")).toBe(true);
  expect((await send("POST", `/admin/alerts/${al.items[0].id}/ack`)).status).toBe(204);
  expect((await get("/admin/alerts?open_only=true")).body.total).toBe(al.total - 1);
  expect((await get("/admin/models/irrigation")).body).toEqual({ models: [], jobs: [] });
  expect((await send("POST", "/admin/models/irrigation/retrain")).status).toBe(202);
  expect((await send("POST", "/admin/models/irrigation/retrain")).body).toEqual({ detail: "training_already_queued" });
  const m = await MLModel.create({ purpose: "irrigation", version: "v1", algorithm: "rf", file_path: "m.pkl", sha256: "a".repeat(64) });
  const m2 = await MLModel.create({ purpose: "irrigation", version: "v2", algorithm: "rf", file_path: "m2.pkl", sha256: "b".repeat(64), is_active: true });
  expect((await send("POST", `/admin/models/irrigation/${m.id}/activate`)).body.is_active).toBe(true);
  expect((await MLModel.findById(m2.id))!.is_active).toBe(false);   // exactly one active model
  expect((await get("/admin/benchmarks?purpose=ids")).status).toBe(422);
  expect((await get("/admin/benchmarks")).body).toEqual({ items: [] });
  const rep = (await get("/admin/reports/water-usage")).body;
  expect(rep.items).toHaveLength(2);
  expect(rep.total_used_l).toBe(0);
  expect((await get("/admin/reports/water-usage?from=2026-02-01&to=2026-01-01")).status).toBe(422);
  const csvRep = await call(app, { method: "GET", url: "/admin/reports/water-usage?format=csv", headers: adm });
  expect(String(csvRep.body).replace(/^﻿/, "")).toMatch(/^farm,line,crop/);
});

test("water report sums only completed/aborted events inside the range", async () => {
  const z = await line();
  const mk = (daysAgo: number, vol: number, status = "completed") => IrrigationEvent.create({ line_id: z.id, valve_id: "v", pump_id: "p", trigger: "manual", status, started_at: new Date(Date.now() - daysAgo * 86_400_000), actual_volume_l: vol });
  await mk(1, 100); await mk(2, 40, "aborted"); await mk(3, 999, "running"); await mk(60, 500);
  const rep = (await get("/admin/reports/water-usage")).body;
  expect(rep.items.find((i: any) => i.line_id === z.id)).toMatchObject({ events: 2, used_l: 140 });
});

test("broadcast reaches all active farmers or one farm's owner", async () => {
  expect((await send("POST", "/admin/notifications/broadcast", { title_ar: "صيانة", body_ar: "صيانة الشبكة غداً" })).body).toEqual({ recipients: 1 });
  expect((await Notification.findOne({ title_ar: "صيانة" }))!.data).toEqual({ type: "broadcast" });
  const farm = (await get("/admin/farms")).body.items[0];
  expect((await send("POST", "/admin/notifications/broadcast", { title_ar: "ا", body_ar: "ب", farm_id: farm.id })).body).toEqual({ recipients: 1 });
  expect((await send("POST", "/admin/notifications/broadcast", { title_ar: "ا", body_ar: "ب", farm_id: "nope" })).status).toBe(422);
  await User.updateOne({ role: "farmer" }, { status: "disabled" });
  expect((await send("POST", "/admin/notifications/broadcast", { title_ar: "ا", body_ar: "ب" })).body).toEqual({ recipients: 0 });
});

test("every admin write is audited, including rejected ones, and the chain verifies", async () => {
  await send("POST", "/admin/users", { full_name: "مزارع", email: "x@example.com", password: "Strong-Passw0rd-1" });
  await send("POST", "/admin/users", { full_name: "ضعيف", email: "y@example.com", password: "weak" });
  await call(app, { method: "POST", url: "/admin/users", headers: bearer(await login(app, "farmer")), json: {} });   // 403 is audited too
  await get("/admin/users");                                                                                          // reads are not
  const rows = await AuditLog.find({ action: /^POST \/api\/v1\/admin/ }).sort({ seq: 1 });
  expect(rows.map((r) => r.after.status)).toEqual([201, 422, 403]);
  expect(rows[0]!.actor_role).toBe("admin");
  expect(rows[2]!.actor_role).toBe("farmer");
  expect((await verifyAuditChain()).valid).toBe(true);
});
