import { MongoMemoryServer } from "mongodb-memory-server";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Alert, Crop, Device, Farm, IrrigationEvent, IrrigationLine, Notification, Prediction, Sensor, SensorReading, User } from "../src/models/index.js";
import { hashPassword } from "../src/security/passwords.js";
import { bearer, call, login, resetDb, seeded, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer, app: FastifyInstance, h: { authorization: string };
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(async () => { await resetDb(); app = await seeded(); h = bearer(await login(app, "farmer")); });
afterEach(() => app.close());

const line = async (name = "خط 2 — طماطم") => (await IrrigationLine.findOne({ name }))!;
async function addReading(l: any, kind: string, value: number, ageS = 0, quality = "ok") {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const sensor = kind === "soil_moisture" ? await Sensor.findOne({ kind, line_id: l.id }) : (await Sensor.findOne({ kind, device_id: { $in: (await Device.find({ farm_id: l.farm_id })).map((d) => d.id) } }))!;
  await SensorReading.create({ recorded_at: new Date(Date.now() - ageS * 1000), meta: { sensor_id: sensor!.id, line_id: l.id }, value, quality });
}
async function otherFarmer() {
  await User.create({ full_name: "Other", email: "other@example.com", role: "farmer", password_hash: await hashPassword("Other-Farmer-Pass1") });
  const r = await call(app, { method: "POST", url: "/auth/login", json: { email: "other@example.com", password: "Other-Farmer-Pass1" } });
  return bearer(r.body);
}

test("farmer-only: anonymous 401, admin 403, farmer sees own farm and lines with crop + latest", async () => {
  expect((await call(app, { method: "GET", url: "/farms" })).status).toBe(401);
  expect((await call(app, { method: "GET", url: "/farms", headers: bearer(await login(app, "admin")) })).status).toBe(403);
  const farms = (await call(app, { method: "GET", url: "/farms", headers: h })).body;
  expect(farms).toHaveLength(1);
  const lines = (await call(app, { method: "GET", url: `/farms/${farms[0].id}/lines`, headers: h })).body;
  expect(lines).toHaveLength(2);
  expect(lines[0].crop.name_ar).toBeTruthy();
  expect(lines[0]).toHaveProperty("latest");
});

test("IDOR: every object route returns 404 for another farmer, and lists are empty", async () => {
  const other = await otherFarmer();
  const l = await line();
  const f = l.farm_id;
  for (const [m, u] of [["GET", `/farms/${f}`], ["GET", `/farms/${f}/lines`], ["GET", `/farms/${f}/alerts`], ["GET", `/farms/${f}/water-usage`], ["GET", `/lines/${l.id}`],
    ["GET", `/lines/${l.id}/latest`], ["GET", `/lines/${l.id}/readings`], ["GET", `/lines/${l.id}/recommendation`], ["GET", `/lines/${l.id}/irrigation-events`],
    ["PATCH", `/lines/${l.id}/mode`], ["POST", `/lines/${l.id}/stop`], ["DELETE", `/lines/${l.id}`], ["DELETE", `/farms/${f}`]] as const) {
    const r = await call(app, { method: m, url: u, headers: other, json: m === "PATCH" ? { mode: "off" } : undefined });
    expect(r.status, `${m} ${u}`).toBe(404);
  }
  expect((await call(app, { method: "POST", url: `/lines/${l.id}/irrigate`, headers: other, json: { duration_min: 5, confirm: true } })).status).toBe(404);
  expect((await call(app, { method: "GET", url: "/farms", headers: other })).body).toEqual([]);
  expect((await call(app, { method: "GET", url: `/farms/not-a-uuid`, headers: h })).status).toBe(404);
});

test("farm and line CRUD with validation, derived flow rate, and duplicate names", async () => {
  const created = await call(app, { method: "POST", url: "/farms", headers: h, json: { name: "مزرعة 2", area_m2: 500, default_soil_type: "fine", owner_id: "x" } });
  expect(created.status).toBe(201);
  const fid = created.body.id;
  expect((await call(app, { method: "POST", url: "/farms", headers: h, json: { name: "x", default_soil_type: "mud" } })).status).toBe(422);
  expect((await call(app, { method: "POST", url: "/farms", headers: h, json: { name: "" } })).status).toBe(422);
  expect((await call(app, { method: "PATCH", url: `/farms/${fid}`, headers: h, json: { name: "جديدة" } })).body.name).toBe("جديدة");
  const crop = (await Crop.findOne({ code: "tomato" }))!;
  const body = { name: "خط جديد", crop_id: crop.id, area_m2: 100, soil_type: "medium", emitters_count: 120, emitter_lph: 2 };
  const ln = await call(app, { method: "POST", url: `/farms/${fid}/lines`, headers: h, json: body });
  expect(ln.status).toBe(201);
  expect(ln.body.flow_rate_lpm).toBe(4);                    // 120 x 2 L/h = 240 L/h = 4 L/min
  expect(ln.body.mode).toBe("manual");                       // new lines start manual
  expect((await call(app, { method: "POST", url: `/farms/${fid}/lines`, headers: h, json: body })).status).toBe(409);
  expect((await call(app, { method: "POST", url: `/farms/${fid}/lines`, headers: h, json: { ...body, name: "b", crop_id: "nope" } })).status).toBe(422);
  const patched = await call(app, { method: "PATCH", url: `/lines/${ln.body.id}`, headers: h, json: { emitter_lph: 3, irrigation_method: "sprinkler" } });
  expect(patched.body.flow_rate_lpm).toBe(6);
  expect((await IrrigationLine.findById(ln.body.id))!.efficiency).toBe(0.75);
  expect((await call(app, { method: "DELETE", url: `/lines/${ln.body.id}`, headers: h })).status).toBe(204);
  expect((await call(app, { method: "DELETE", url: `/farms/${fid}`, headers: h })).status).toBe(204);
  expect((await call(app, { method: "GET", url: `/farms/${fid}`, headers: h })).status).toBe(404);   // soft-deleted
});

test("latest readings and bucketed history; shared DHT11 sensors read farm-wide; invalid readings hidden", async () => {
  const l = await line(), other = await line("خط 1 — بطاطا");
  await addReading(l, "soil_moisture", 61.5, 60);
  await addReading(l, "soil_moisture", 40, 7200, "invalid");
  await addReading(other, "soil_moisture", 12, 30);           // another line's value must not leak
  await addReading(l, "air_temperature", 27.5, 120);
  await addReading(l, "air_humidity", 48, 120);
  const latest = (await call(app, { method: "GET", url: `/lines/${l.id}/latest`, headers: h })).body;
  expect(latest).toMatchObject({ soil_moisture_pct: 61.5, air_temp_c: 27.5, air_humidity_pct: 48, soil_quality: "ok" });
  // the shared air sensors also show on the other line
  expect((await call(app, { method: "GET", url: `/lines/${other.id}/latest`, headers: h })).body.air_temp_c).toBe(27.5);
  const hist = (await call(app, { method: "GET", url: `/lines/${l.id}/readings?interval=raw`, headers: h })).body;
  expect(hist.points.map((p: any) => p.v)).toEqual([61.5]);
  expect((await call(app, { method: "GET", url: `/lines/${l.id}/readings?interval=1h&kind=air_temperature`, headers: h })).body.points[0].v).toBe(27.5);
  expect((await call(app, { method: "GET", url: `/lines/${l.id}/readings?interval=2h`, headers: h })).status).toBe(422);
  const to = new Date().toISOString(), from = new Date(Date.now() - 100 * 86_400_000).toISOString();
  expect((await call(app, { method: "GET", url: `/lines/${l.id}/readings?from=${from}&to=${to}`, headers: h })).status).toBe(422);
});

test("latest prediction and recommendation with plain-language reason", async () => {
  const l = await line();
  expect((await call(app, { method: "GET", url: `/lines/${l.id}/recommendation`, headers: h })).status).toBe(404);
  await Prediction.create({ line_id: l.id, decision: "within_hours", theta_now: 55, theta_crit: 48, hours_to_threshold: 4.2, used_fallback: true });
  const r = (await call(app, { method: "GET", url: `/lines/${l.id}/recommendation`, headers: h })).body;
  expect(r).toMatchObject({ decision: "within_hours", source: "rule_fallback" });
  expect(r.explanation_ar).toContain("4");
  expect((await call(app, { method: "GET", url: `/lines/${l.id}`, headers: h })).body.decision.decision).toBe("within_hours");
});

test("manual irrigation: confirm, validation, queued event, one at a time, cooldown, stop", async () => {
  const l = await line();
  await IrrigationLine.updateOne({ _id: l.id }, { flow_rate_lpm: 10, max_runtime_min: 30 });
  const go = (json: object) => call(app, { method: "POST", url: `/lines/${l.id}/irrigate`, headers: h, json });
  expect((await go({ duration_min: 5 })).status).toBe(422);                                  // no confirm
  expect((await go({ confirm: true })).status).toBe(422);                                    // neither duration nor volume
  expect((await go({ duration_min: 5, volume_l: 5, confirm: true })).status).toBe(422);      // both
  expect((await go({ duration_min: 31, confirm: true })).status).toBe(422);                  // over max runtime
  expect((await go({ volume_l: 400, confirm: true })).status).toBe(422);                     // 40 min at 10 L/min
  const ok = await go({ volume_l: 100, confirm: true });
  expect(ok.status).toBe(202);
  expect(ok.body).toMatchObject({ status: "queued", duration_min: 10, planned_volume_l: 100 });
  const ev = (await IrrigationEvent.findById(ok.body.event_id))!;
  expect(ev).toMatchObject({ status: "queued", trigger: "manual" });
  expect(ev.valve_id && ev.pump_id).toBeTruthy();
  expect((await go({ duration_min: 5, confirm: true })).status).toBe(429);                   // 30 s cooldown
  await IrrigationEvent.collection.updateOne({ _id: ev.id as any }, { $set: { created_at: new Date(Date.now() - 60_000) } });   // created_at is immutable through mongoose
  expect((await go({ duration_min: 5, confirm: true })).status).toBe(409);                   // already irrigating
  expect((await call(app, { method: "GET", url: `/lines/${l.id}`, headers: h })).body.irrigation).toMatchObject({ event_id: ev.id, status: "queued" });
  expect((await call(app, { method: "DELETE", url: `/lines/${l.id}`, headers: h })).status).toBe(409);
  const stop = await call(app, { method: "POST", url: `/lines/${l.id}/stop`, headers: h });
  expect(stop.status).toBe(202);
  expect(await IrrigationEvent.findById(ev.id)).toMatchObject({ status: "aborted", abort_reason: "cancelled_by_user" });
  expect((await call(app, { method: "POST", url: `/lines/${l.id}/stop`, headers: h })).status).toBe(409);
  const hist = (await call(app, { method: "GET", url: `/lines/${l.id}/irrigation-events`, headers: h })).body;
  expect(hist[0]).toMatchObject({ id: ev.id, status: "aborted" });
});

test("a running event is stopped by flagging it for the executor; off-mode and unwired lines refuse", async () => {
  const l = await line();
  await IrrigationLine.updateOne({ _id: l.id }, { flow_rate_lpm: 10 });
  const ev = await IrrigationEvent.create({ line_id: l.id, valve_id: "v", pump_id: "p", trigger: "ai", status: "running", started_at: new Date() });
  expect((await call(app, { method: "POST", url: `/lines/${l.id}/stop`, headers: h })).status).toBe(202);
  expect(await IrrigationEvent.findById(ev.id)).toMatchObject({ status: "running", abort_reason: "stop_requested" });
  await IrrigationEvent.deleteMany({});
  expect((await call(app, { method: "PATCH", url: `/lines/${l.id}/mode`, headers: h, json: { mode: "off" } })).body.mode).toBe("off");
  expect((await call(app, { method: "POST", url: `/lines/${l.id}/irrigate`, headers: h, json: { duration_min: 1, confirm: true } })).status).toBe(409);
  expect((await call(app, { method: "PATCH", url: `/lines/${l.id}/mode`, headers: h, json: { mode: "weird" } })).status).toBe(422);
});

test("hourly cap on manual commands per user", async () => {
  const l = await line();
  await IrrigationLine.updateOne({ _id: l.id }, { flow_rate_lpm: 10 });
  const me = (await User.findOne({ email: "farmer@example.com" }))!;
  await IrrigationEvent.insertMany(Array.from({ length: 20 }, () => ({ _id: crypto.randomUUID(), line_id: "x", valve_id: "v", pump_id: "p", trigger: "manual", triggered_by_user: me.id, status: "completed", created_at: new Date(Date.now() - 600_000) })));
  expect((await call(app, { method: "POST", url: `/lines/${l.id}/irrigate`, headers: h, json: { duration_min: 1, confirm: true } })).status).toBe(429);
});

test("water usage totals per day and per line, in the farm's timezone", async () => {
  const l = await line();
  const mk = (ageH: number, vol: number, status = "completed") => IrrigationEvent.create({ line_id: l.id, valve_id: "v", pump_id: "p", trigger: "manual", status, started_at: new Date(Date.now() - ageH * 3_600_000), actual_volume_l: vol });
  await mk(1, 100); await mk(2, 50); await mk(30, 25); await mk(24 * 20, 999);
  const week = (await call(app, { method: "GET", url: `/farms/${l.farm_id}/water-usage?period=week`, headers: h })).body;
  expect(week.series).toHaveLength(7);
  expect(week.total_l).toBe(175);
  expect(week.by_line).toEqual([{ line_id: l.id, name: l.name, liters: 175 }]);
  expect((await call(app, { method: "GET", url: `/farms/${l.farm_id}/water-usage?period=month`, headers: h })).body.total_l).toBe(1174);
  const day = (await call(app, { method: "GET", url: `/farms/${l.farm_id}/water-usage?period=day`, headers: h })).body;
  expect(day.series).toHaveLength(24);
  expect(day.total_l).toBe(150);
  expect((await call(app, { method: "GET", url: `/farms/${l.farm_id}/water-usage?period=year`, headers: h })).status).toBe(422);
});

test("alerts hide help requests; notifications list/read; explain/ask/contact-admin ladder", async () => {
  const l = await line();
  const f = await Farm.findOne();
  await Alert.create({ farm_id: f!.id, line_id: l.id, kind: "pump_fault", severity: "high", message_ar: "عطل" });
  expect((await call(app, { method: "GET", url: `/farms/${f!.id}/alerts`, headers: h })).body.map((a: any) => a.kind)).not.toContain("help_request");
  const me = (await User.findOne({ email: "farmer@example.com" }))!;
  const n = await Notification.create({ user_id: me.id, title_ar: "الري", body_ar: "الصمام لا يفتح", data: { kind: "valve_fault", line_id: l.id }, sent_at: new Date() });
  await Notification.create({ user_id: me.id, title_ar: "ب", body_ar: "ب", sent_at: new Date(Date.now() - 1000) });
  const list = (await call(app, { method: "GET", url: "/notifications", headers: h })).body;
  expect(list.unread).toBe(2);
  expect((await call(app, { method: "GET", url: "/notifications?unread_only=true", headers: h })).body.items).toHaveLength(2);
  const ex = (await call(app, { method: "GET", url: `/notifications/${n.id}/explain`, headers: h })).body;
  expect(ex).toMatchObject({ kind: "valve_fault" });
  expect(ex.what).toContain("الصمام");
  const ask = (await call(app, { method: "POST", url: `/notifications/${n.id}/ask`, headers: h, json: { question: "هل في خطر؟" } })).body;
  expect(ask).toMatchObject({ source: "guide", resolved: true });
  expect(ask.answer).toContain("نعم");
  const unknown = (await call(app, { method: "POST", url: `/notifications/${n.id}/ask`, headers: h, json: { question: "بكم سعر البطاطا" } })).body;
  expect(unknown).toEqual({ answer: null, source: null, resolved: false });
  expect((await call(app, { method: "POST", url: `/notifications/${n.id}/contact-admin`, headers: h })).status).toBe(201);
  const help = (await Alert.findOne({ kind: "help_request" }))!;
  expect(help.line_id).toBe(l.id);
  expect((await call(app, { method: "GET", url: `/farms/${f!.id}/alerts`, headers: h })).body.map((a: any) => a.kind)).toContain("pump_fault");
  expect((await call(app, { method: "GET", url: `/farms/${f!.id}/alerts`, headers: h })).body.map((a: any) => a.kind)).not.toContain("help_request");
  const alertEx = await call(app, { method: "GET", url: `/notifications/alert:${help.id}/explain`, headers: h });
  expect(alertEx.status).toBe(200);
  expect((await call(app, { method: "PATCH", url: `/notifications/${n.id}`, headers: h, json: { read: true } })).body.read_at).toBeTruthy();
  expect((await call(app, { method: "POST", url: "/notifications/read-all", headers: h })).status).toBe(204);
  expect((await call(app, { method: "GET", url: "/notifications", headers: h })).body.unread).toBe(0);
  // another user cannot read, explain or mark it
  const other = await otherFarmer();
  for (const [m, u] of [["GET", `/notifications/${n.id}/explain`], ["PATCH", `/notifications/${n.id}`], ["POST", `/notifications/${n.id}/contact-admin`]] as const)
    expect((await call(app, { method: m, url: u, headers: other, json: {} })).status, u).toBe(404);
  expect((await call(app, { method: "GET", url: `/notifications/alert:${help.id}/explain`, headers: other })).status).toBe(404);
});

test("ask is rate limited per user", async () => {
  const me = (await User.findOne({ email: "farmer@example.com" }))!;
  const n = await Notification.create({ user_id: me.id, title_ar: "ا", body_ar: "ب", sent_at: new Date() });
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await call(app, { method: "POST", url: `/notifications/${n.id}/ask`, headers: h, json: { question: "ماذا يعني" } })).status;
  expect(last).toBe(429);
});

test("push tokens: register, move to a new owner, delete only your own", async () => {
  const token = "t".repeat(40);
  expect((await call(app, { method: "POST", url: "/push-tokens", headers: h, json: { fcm_token: token, platform: "android" } })).status).toBe(204);
  expect((await call(app, { method: "POST", url: "/push-tokens", headers: h, json: { fcm_token: "short", platform: "android" } })).status).toBe(422);
  const other = await otherFarmer();
  await call(app, { method: "DELETE", url: "/push-tokens", headers: other, json: { fcm_token: token, platform: "android" } });
  const { PushToken } = await import("../src/models/index.js");
  expect(await PushToken.countDocuments({ token })).toBe(1);                                  // not theirs: untouched
  await call(app, { method: "POST", url: "/push-tokens", headers: other, json: { fcm_token: token, platform: "ios" } });
  expect(await PushToken.countDocuments({ token })).toBe(1);                                  // token follows the new owner
  expect((await PushToken.findOne({ token }))!.platform).toBe("ios");
});

test("catalogue: active crops by default, planting check, soil types", async () => {
  const crops = (await call(app, { method: "GET", url: "/crops", headers: h })).body;
  expect(crops.length).toBeGreaterThanOrEqual(28);
  const tomato = crops.find((c: any) => c.code === "tomato");
  await Crop.updateOne({ code: "onion_dry" }, { is_active: false });
  expect((await call(app, { method: "GET", url: "/crops", headers: h })).body.some((c: any) => c.code === "onion_dry")).toBe(false);
  expect((await call(app, { method: "GET", url: "/crops?all=true", headers: h })).body.some((c: any) => c.code === "onion_dry")).toBe(true);
  const good = (await call(app, { method: "GET", url: `/crops/${tomato.id}/planting-check?on=2026-03-10`, headers: h })).body;
  expect(good).toMatchObject({ status: "good", suitable: true });
  const bad = (await call(app, { method: "GET", url: `/crops/${tomato.id}/planting-check?on=2026-12-10`, headers: h })).body;
  expect(bad).toMatchObject({ status: "bad", suitable: false, next_month: 2 });
  expect(bad.message_ar).toContain("ديسمبر");
  expect((await call(app, { method: "GET", url: `/crops/${tomato.id}/planting-check?on=nope`, headers: h })).status).toBe(422);
  const soils = (await call(app, { method: "GET", url: "/soil-types", headers: h })).body;
  expect(soils.map((s: any) => s.code)).toEqual(["coarse", "medium", "fine"].sort((a, b) => soils.find((s: any) => s.code === b).sa_mm_per_m - soils.find((s: any) => s.code === a).sa_mm_per_m));
});

test("websocket: owner subscribes to own line and gets live events; others are denied; bad token closes 4401", async () => {
  const l = await line();
  await IrrigationLine.updateOne({ _id: l.id }, { flow_rate_lpm: 10 });
  const token = h.authorization.slice(7);
  const ws = await app.injectWS(`/api/v1/ws?token=${token}&channels=line:${l.id}`);
  const msgs: any[] = [];
  ws.on("message", (m) => msgs.push(JSON.parse(m.toString())));
  await new Promise((r) => setTimeout(r, 150));
  expect(msgs[0]).toEqual({ type: "subscribed", channel: `line:${l.id}` });
  ws.send(JSON.stringify({ subscribe: ["farm:" + crypto.randomUUID(), "security"] }));
  await call(app, { method: "POST", url: `/lines/${l.id}/irrigate`, headers: h, json: { duration_min: 1, confirm: true } });
  await new Promise((r) => setTimeout(r, 250));
  expect(msgs.filter((m) => m.type === "denied").map((m) => m.channel)).toContain("security");
  expect(msgs.find((m) => m.type === "irrigation")).toMatchObject({ channel: `line:${l.id}`, status: "queued" });
  ws.send(JSON.stringify({ type: "ping" }));
  await new Promise((r) => setTimeout(r, 100));
  expect(msgs.at(-1)).toEqual({ type: "pong" });
  ws.terminate();

  const bad = await app.injectWS(`/api/v1/ws?token=garbage`);
  const code = await new Promise<number>((r) => bad.on("close", r));
  expect(code).toBe(4401);
});

test("websocket: a revoked session loses its stream; another farmer cannot subscribe to my line", async () => {
  const l = await line();
  const mine = await login(app, "farmer");
  process.env.WS_REVALIDATE_MS = "100";
  const w = await app.injectWS(`/api/v1/ws?token=${mine.access_token}`);
  const closed = new Promise<number>((r) => w.on("close", r));
  const other = await otherFarmer();
  const ow = await app.injectWS(`/api/v1/ws?token=${other.authorization.slice(7)}&channels=line:${l.id}`);
  const got: any[] = [];
  ow.on("message", (m) => got.push(JSON.parse(m.toString())));
  await new Promise((r) => setTimeout(r, 100));
  expect(got[0]).toEqual({ type: "denied", channel: `line:${l.id}` });
  await call(app, { method: "POST", url: "/auth/logout", headers: bearer(mine) });
  expect(await closed).toBe(4401);
  delete process.env.WS_REVALIDATE_MS;
  ow.terminate();
});
