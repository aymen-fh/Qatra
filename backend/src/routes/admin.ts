/**
 * Admin (agronomy operations) API. Admin only: no security, evidence, IDS, audit or device-credential endpoints here.
 * Every write under /admin is audit-logged by the app-level hook. Lists answer {"total", "items"}.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { Alert, Benchmark, Crop, Device, EdgeGateway, Farm, IrrigationEvent, IrrigationLine, IrrigationSchedule, MLModel, Notification, Prediction, Pump, SoilType, TrainingJob, User, Valve } from "../models/index.js";
import { requireRole } from "../plugins/auth.js";
import { HttpError } from "../security/errors.js";
import { hashPassword, passwordPolicyErrors } from "../security/passwords.js";
import { normalizePhone } from "../security/phone.js";
import { parse } from "../security/validate.js";
import { FarmIn, farmJson, farmingOps, type Actor } from "../services/farming.js";
import { sendPush } from "../services/push.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const Page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const csv = (rows: unknown[][]) => rows.map((r) => r.map((c) => { const t = String(c ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(",")).join("\n") + "\n";
const r1 = (v: number) => Math.round(v * 10) / 10;
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const FarmerIn = z.object({ full_name: z.string().min(2).max(200), email: z.email().nullish(), phone: z.string().nullish(), password: z.string().max(256) });
const CropPatch = z.object({
  name_ar: z.string().min(1).max(100), name_en: z.string().min(1).max(100), category: z.string().max(40),
  stage_ini_days: z.number().int().min(0).max(400), stage_dev_days: z.number().int().min(0).max(400), stage_mid_days: z.number().int().min(0).max(400), stage_late_days: z.number().int().min(0).max(400),
  kc_ini: z.number().min(0).max(2), kc_mid_humid: z.number().min(0).max(2), kc_mid_arid: z.number().min(0).max(2), kc_end_humid: z.number().min(0).max(2), kc_end_arid: z.number().min(0).max(2),
  root_depth_min_m: z.number().gt(0).max(6), root_depth_max_m: z.number().gt(0).max(6), p_fraction: z.number().gt(0).lt(1),
  notes: z.string().max(2000), source: z.string().max(2000), is_active: z.boolean(),
}).partial();
const CROP_FIELDS = ["name_ar", "name_en", "category", "is_perennial", "stage_ini_days", "stage_dev_days", "stage_mid_days", "stage_late_days", "kc_ini", "kc_mid_humid", "kc_mid_arid", "kc_end_humid", "kc_end_arid",
  "root_depth_min_m", "root_depth_max_m", "p_fraction", "notes", "source", "is_active"];
const cropJson = (c: Doc) => ({ id: c.id, code: c.code, ...Object.fromEntries(CROP_FIELDS.map((k) => [k, c[k] ?? null])) });

const DeviceIn = z.object({
  farm_id: z.string(), gateway_id: z.string().nullish(), line_id: z.string().nullish(), type: z.enum(["field_controller", "extension_node"]), hardware_model: z.string().max(100).nullish(),
  mac: z.string().regex(/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/), serial: z.string().max(100).nullish(), firmware_version: z.string().max(50).nullish(),
  mqtt_client_id: z.string().min(3).max(100).regex(/^[A-Za-z0-9_.-]+$/),
});
const deviceJson = (d: Doc) => ({ id: d.id, farm_id: d.farm_id, gateway_id: d.gateway_id, line_id: d.line_id ?? null, type: d.type, hardware_model: d.hardware_model ?? null, mac: d.mac, serial: d.serial ?? null,
  firmware_version: d.firmware_version ?? null, mqtt_client_id: d.mqtt_client_id, trust_status: d.trust_status, last_seen_at: d.last_seen_at ?? null, rssi: d.rssi ?? null, approved_at: d.approved_at ?? null });

const ScheduleIn = z.object({ line_id: z.string(), kind: z.enum(["ai", "fixed", "threshold"]), days_of_week: z.array(z.number().int()).nullish(), start_time: Time.nullish(),
  duration_min: z.number().int().gt(0).max(600).nullish(), volume_l: z.number().gt(0).max(1e6).nullish(), enabled: z.boolean().default(true) });
const SchedulePatch = z.object({ days_of_week: z.array(z.number().int()).nullable(), start_time: Time.nullable(), duration_min: z.number().int().gt(0).max(600).nullable(),
  volume_l: z.number().gt(0).max(1e6).nullable(), enabled: z.boolean() }).partial();
const schedJson = (x: Doc) => ({ id: x.id, line_id: x.line_id, kind: x.kind, days_of_week: x.days_of_week?.length ? x.days_of_week : null, start_time: x.start_time ?? null, duration_min: x.duration_min ?? null, volume_l: x.volume_l ?? null, enabled: x.enabled });
function checkSchedule(kind: string, days?: number[] | null, start?: string | null, dur?: number | null, vol?: number | null): void {
  if (days != null && (!days.length || days.some((d) => d < 0 || d > 6))) throw new HttpError(422, "invalid_days");
  if (kind === "fixed" && (start == null || days == null || (dur == null) === (vol == null))) throw new HttpError(422, "fixed_schedule_needs_days_start_and_duration_or_volume");
}

export default async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.register(async (adm) => {
    adm.addHook("preHandler", requireRole(app, "admin"));
    const ops = farmingOps(app);
    const me = (req: { principal?: { user: Doc } }): Actor => ({ id: req.principal!.user.id, role: "admin" });
    const pid = (req: { params: unknown }) => (req.params as { id: string }).id;
    const sendCsv = (reply: FastifyReply, name: string, body: string, bom = false) =>
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}"`).send((bom ? "﻿" : "") + body);

    /** Deleting a farm keeps its lines (history), so every cross-farm list must skip them. */
    const liveFarmIds = async () => (await Farm.find({ deleted_at: { $exists: false } }).select("_id")).map((f) => f.id);

    // ---------------------------------------------------------------- overview
    adm.get("/stats/overview", async () => {
      const now = new Date(), day = new Date(now); day.setUTCHours(0, 0, 0, 0);
      const online = new Date(now.getTime() - 600_000);
      const farms = await Farm.find({ deleted_at: { $exists: false } });
      const [water] = await IrrigationEvent.aggregate([{ $match: { status: { $in: ["completed", "aborted"] }, started_at: { $gte: day } } },
        { $group: { _id: null, v: { $sum: { $ifNull: ["$actual_volume_l", "$planned_volume_l"] } } } }]);
      const farmer = { role: "farmer", deleted_at: { $exists: false } };
      return {
        farmers: await User.countDocuments(farmer), farms: farms.length, lines: await IrrigationLine.countDocuments({ farm_id: { $in: farms.map((f) => f.id) } }), devices: await Device.countDocuments(),
        devices_online: await Device.countDocuments({ last_seen_at: { $gte: online } }), devices_pending: await Device.countDocuments({ trust_status: "pending" }),
        crops: await Crop.countDocuments({ is_active: true }), water_today_l: r1(water?.v ?? 0),
        irrigation_events_today: await IrrigationEvent.countDocuments({ $or: [{ started_at: { $gte: day } }, { started_at: { $exists: false }, planned_start: { $gte: day } }] }),
        running_now: await IrrigationEvent.countDocuments({ status: { $in: ["queued", "running"] } }),
        open_alerts: await Alert.countDocuments({ acknowledged_at: { $exists: false }, kind: { $ne: "security" } }),
        farm_map: farms.filter((f) => f.lat != null && f.lng != null).map((f) => ({ id: f.id, name: f.name, lat: f.lat, lng: f.lng })),
        self_signups_7d: await User.countDocuments({ ...farmer, created_by: { $exists: false }, email: { $exists: false }, created_at: { $gte: new Date(now.getTime() - 7 * 86_400_000) } }),
      };
    });

    // ---------------------------------------------------------------- farmers (profile only: lock/disable is a security action)
    adm.get("/users", async (req) => {
      const { q } = parse(z.object({ q: z.string().max(100).optional() }), req.query);
      const pg = parse(Page, req.query);
      const cond: Record<string, unknown> = { role: "farmer", deleted_at: { $exists: false } };
      if (q) {
        const digits = q.replace(/\D/g, "").replace(/^0+/, "");   // 0915... finds +218915... (phones are stored in E.164)
        cond.$or = [{ full_name: { $regex: esc(q), $options: "i" } }, { email: { $regex: esc(q), $options: "i" } }, { phone: { $regex: esc(digits || q) } }];
      }
      const [total, rows, counts] = await Promise.all([User.countDocuments(cond), User.find(cond).sort({ created_at: 1 }).skip(pg.offset).limit(pg.limit),
        Farm.aggregate([{ $match: { deleted_at: null } }, { $group: { _id: "$owner_id", n: { $sum: 1 } } }])]);
      const fc = new Map(counts.map((c) => [c._id, c.n]));
      return { total, items: rows.map((u) => ({ id: u.id, full_name: u.full_name, email: u.email ?? null, phone: u.phone ?? null, status: u.status, created_at: u.created_at,
        self_signup: !u.created_by && !u.email, last_login_at: u.last_login_at ?? null, farms: fc.get(u.id) ?? 0 })) };
    });

    adm.get("/users/:id", async (req) => {
      const u = await User.findById(pid(req));
      if (!u || u.role !== "farmer" || u.deleted_at) throw new HttpError(404, "not_found");
      return { id: u.id, full_name: u.full_name, email: u.email ?? null, phone: u.phone ?? null, status: u.status, created_at: u.created_at, self_signup: !u.created_by && !u.email,
        last_login_at: u.last_login_at ?? null, farms: await Farm.countDocuments({ owner_id: u.id, deleted_at: { $exists: false } }) };
    });

    adm.post("/users", async (req, reply) => {
      const b = parse(FarmerIn, req.body);
      const rules = passwordPolicyErrors(b.password);
      if (rules.length) throw new HttpError(422, { error: "weak_password", rules });
      if (!b.email && !b.phone) throw new HttpError(422, "phone_required");
      const email = b.email?.toLowerCase();
      if (email && (await User.exists({ email }))) throw new HttpError(409, "email_exists");
      let phone: string | undefined;
      if (b.phone) {
        phone = normalizePhone(b.phone) ?? undefined;
        if (!phone) throw new HttpError(422, "invalid_phone");
        if (await User.exists({ phone })) throw new HttpError(409, "phone_exists");
      }
      const u = await User.create({ full_name: b.full_name, email, phone, role: "farmer", password_hash: await hashPassword(b.password), created_by: req.principal!.user.id });   // the role is fixed server-side
      return reply.code(201).send({ id: u.id, email: u.email ?? null, role: u.role });
    });

    adm.patch("/users/:id", async (req) => {
      const u = await User.findById(pid(req));
      if (!u || u.role !== "farmer" || u.deleted_at) throw new HttpError(404, "not_found");
      const b = parse(z.object({ full_name: z.string().min(2).max(200), phone: z.string().max(40) }).partial(), req.body);
      if (b.phone) {
        const phone = normalizePhone(b.phone);
        if (!phone) throw new HttpError(422, "invalid_phone");
        if (await User.exists({ phone, _id: { $ne: u.id } })) throw new HttpError(409, "phone_exists");
        u.phone = phone;
      }
      if (b.full_name) u.full_name = b.full_name;
      await u.save();
      return { id: u.id, full_name: u.full_name, phone: u.phone ?? null };
    });

    // ---------------------------------------------------------------- farms & lines (every owner)
    const farmerOwner = async (id: string) => {
      const u = await User.findById(id);
      if (!u || u.role !== "farmer" || u.deleted_at) throw new HttpError(422, "unknown_owner");
    };
    adm.get("/farms", async (req) => {
      const q = parse(z.object({ owner_id: z.string().optional(), q: z.string().max(100).optional() }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = { deleted_at: { $exists: false } };
      if (q.owner_id) cond.owner_id = q.owner_id;
      if (q.q) cond.name = { $regex: esc(q.q), $options: "i" };
      const [total, rows, lc] = await Promise.all([Farm.countDocuments(cond), Farm.find(cond).sort({ created_at: 1 }).skip(pg.offset).limit(pg.limit),
        IrrigationLine.aggregate([{ $group: { _id: "$farm_id", n: { $sum: 1 } } }])]);
      const owners = new Map((await User.find({ _id: { $in: rows.map((f) => f.owner_id) } })).map((u) => [u.id, u.full_name]));
      const lines = new Map(lc.map((c) => [c._id, c.n]));
      return { total, items: rows.map((f) => ({ ...farmJson(f), owner_id: f.owner_id, owner_name: owners.get(f.owner_id) ?? null, lines: lines.get(f.id) ?? 0 })) };
    });
    adm.post("/farms", async (req, reply) => {
      const b = parse(FarmIn.extend({ owner_id: z.string() }), req.body);
      await farmerOwner(b.owner_id);
      await ops.checkSoil(b.default_soil_type);
      const f = await Farm.create(Object.fromEntries(Object.entries(b).filter(([, v]) => v != null)));
      return reply.code(201).send({ ...farmJson(f), owner_id: f.owner_id });
    });
    adm.get("/farms/:id", async (req) => {
      const f = await ops.ownFarm(pid(req), me(req));
      const lines = await IrrigationLine.find({ farm_id: f.id }).sort({ created_at: 1 });
      const owner = await User.findById(f.owner_id);
      return { ...farmJson(f), owner_id: f.owner_id, owner_name: owner?.full_name ?? null, lines: await Promise.all(lines.map(ops.lineSummary)) };
    });
    adm.patch("/farms/:id", async (req) => farmJson(await ops.patchFarm(me(req), pid(req), req.body)));
    adm.delete("/farms/:id", async (req, reply) => { await ops.deleteFarm(me(req), pid(req)); return reply.code(204).send(); });

    adm.get("/farms/:id/water-usage", async (req) => ops.waterUsage(await ops.ownFarm(pid(req), me(req)), req.query));

    adm.get("/lines", async (req) => {
      const { farm_id } = parse(z.object({ farm_id: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const live = await liveFarmIds(), cond = { farm_id: { $in: farm_id ? live.filter((x) => x === farm_id) : live } };
      const [total, rows] = await Promise.all([IrrigationLine.countDocuments(cond), IrrigationLine.find(cond).sort({ created_at: 1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: await Promise.all(rows.map(ops.lineSummary)) };
    });
    adm.post("/farms/:id/lines", async (req, reply) => reply.code(201).send(await ops.lineSummary(await ops.createLine(me(req), pid(req), req.body))));
    adm.get("/lines/:id", async (req) => ops.lineSummary(await ops.ownLine(pid(req), me(req))));
    adm.get("/lines/:id/recommendation", async (req) => ops.recommendation(await ops.ownLine(pid(req), me(req))));
    adm.patch("/lines/:id", async (req) => ops.lineSummary(await ops.patchLine(me(req), pid(req), req.body)));
    adm.delete("/lines/:id", async (req, reply) => { await ops.deleteLine(me(req), pid(req)); return reply.code(204).send(); });
    adm.patch("/lines/:id/mode", async (req) => { const z = await ops.setMode(me(req), pid(req), req.body); return { id: z.id, mode: z.mode }; });
    adm.post("/lines/:id/irrigate", async (req, reply) => reply.code(202).send(await ops.irrigate(me(req), pid(req), req.body)));
    adm.post("/lines/:id/stop", async (req, reply) => reply.code(202).send(await ops.stop(me(req), pid(req))));

    // ---------------------------------------------------------------- crop catalogue (FAO-24)
    adm.get("/crops", async (req) => {
      const { include_inactive } = parse(z.object({ include_inactive: z.stringbool().default(true) }), req.query);
      const rows = await Crop.find(include_inactive ? {} : { is_active: true }).sort({ is_active: -1, name_en: 1 });
      return { items: rows.map(cropJson) };
    });
    adm.patch("/crops/:id", async (req) => {
      const c = await Crop.findById(pid(req));
      if (!c) throw new HttpError(404, "not_found");
      const b = parse(CropPatch, req.body);
      const lo = b.root_depth_min_m ?? c.root_depth_min_m, hi = b.root_depth_max_m ?? c.root_depth_max_m;
      if (lo != null && hi != null && lo > hi) throw new HttpError(422, "root_depth_range");
      if (b.is_active === false && (await IrrigationLine.exists({ crop_id: c.id }))) throw new HttpError(409, "crop_in_use");   // a crop that lines still use cannot be switched off
      c.set(b);
      await c.save();
      return cropJson(c);
    });
    adm.get("/soil-types", async () => ({ items: (await SoilType.find()).map((s) => ({ code: s.id, name_ar: s.name_ar, name_en: s.name_en ?? null, sa_mm_per_m: s.sa_mm_per_m })) }));

    // ---------------------------------------------------------------- devices, gateways, valves, pumps
    adm.get("/devices", async (req) => {
      const q = parse(z.object({ farm_id: z.string().optional(), trust_status: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = { ...(q.farm_id ? { farm_id: q.farm_id } : {}), ...(q.trust_status ? { trust_status: q.trust_status } : {}) };
      const [total, rows] = await Promise.all([Device.countDocuments(cond), Device.find(cond).sort({ mqtt_client_id: 1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map(deviceJson) };
    });
    /** Registers a device as `pending`. Only the super admin approves it and issues credentials (device-trust workflow). */
    adm.post("/devices", async (req, reply) => {
      const b = parse(DeviceIn, req.body);
      if (!(await Farm.exists({ _id: b.farm_id }))) throw new HttpError(422, "unknown_farm");
      if (b.line_id && (await IrrigationLine.findById(b.line_id))?.farm_id !== b.farm_id) throw new HttpError(422, "unknown_line");
      const mac = b.mac.toUpperCase();
      const gateway_id = b.gateway_id ?? (await EdgeGateway.findOne({ farm_id: b.farm_id }))?.id;
      if (!gateway_id) throw new HttpError(422, "farm_has_no_gateway");   // the farm's BPI-M5 server must exist first
      if (await Device.exists({ $or: [{ mac }, { mqtt_client_id: b.mqtt_client_id }] })) throw new HttpError(409, "device_exists");
      const d = await Device.create({ ...Object.fromEntries(Object.entries(b).filter(([, v]) => v != null)), mac, gateway_id, trust_status: "pending", registered_by: req.principal!.user.id });
      return reply.code(201).send(deviceJson(d));
    });
    adm.get("/gateways", async () => {
      const now = Date.now();
      return { items: (await EdgeGateway.find().sort({ name: 1 })).map((g) => ({ id: g.id, farm_id: g.farm_id, name: g.name, hardware_model: g.hardware_model ?? null, os_version: g.os_version ?? null,
        agent_version: g.agent_version ?? null, last_seen_at: g.last_seen_at ?? null, status: g.last_seen_at && now - g.last_seen_at.getTime() < 300_000 ? "online" : "offline" })) };
    });
    adm.post("/gateways", async (req, reply) => {
      const b = parse(z.object({ farm_id: z.string(), name: z.string().min(1).max(100), hardware_model: z.string().max(100).default("Banana Pi BPI-M5"), serial: z.string().max(100).nullish() }), req.body);
      if (!(await Farm.exists({ _id: b.farm_id }))) throw new HttpError(422, "unknown_farm");
      const g = await EdgeGateway.create({ ...b, status: "offline" });
      return reply.code(201).send({ id: g.id, name: g.name });
    });
    adm.get("/valves", async () => {
      const valves = await Valve.find(), lines = new Map((await IrrigationLine.find({ _id: { $in: valves.map((v) => v.line_id) } })).map((l) => [l.id, l.name]));
      return { items: valves.map((v) => ({ id: v.id, line_id: v.line_id, line_name: lines.get(v.line_id) ?? null, device_id: v.device_id, relay_channel: v.relay_channel, gpio_pin: v.gpio_pin ?? null,
        normally_closed: v.normally_closed, state: v.state, last_changed_at: v.last_changed_at ?? null })).sort((a, b) => String(a.line_name).localeCompare(String(b.line_name))) };
    });
    adm.get("/pumps", async () => ({ items: (await Pump.find()).map((x) => ({ id: x.id, farm_id: x.farm_id, device_id: x.device_id, flow_rate_lpm: x.flow_rate_lpm ?? null, power_w: x.power_w ?? null,
      max_runtime_min: x.max_runtime_min, state: x.state, last_changed_at: x.last_changed_at ?? null })) }));
    /** A valve test is a short manual irrigation of the valve's line through the normal command queue (same interlocks, 5 min max). */
    adm.post("/valves/:id/test", async (req, reply) => {
      const v = await Valve.findById(pid(req));
      if (!v) throw new HttpError(404, "not_found");
      const b = parse(z.object({ confirm: z.boolean().default(false), duration_min: z.number().gt(0).max(5).default(1) }), req.body);
      return reply.code(202).send(await ops.irrigate(me(req), v.line_id, { duration_min: b.duration_min, confirm: b.confirm }));
    });

    // ---------------------------------------------------------------- schedules
    adm.get("/schedules", async (req) => {
      const { line_id } = parse(z.object({ line_id: z.string().optional() }), req.query);
      return { items: (await IrrigationSchedule.find(line_id ? { line_id } : {})).map(schedJson) };
    });
    adm.post("/schedules", async (req, reply) => {
      const b = parse(ScheduleIn, req.body);
      if (!(await IrrigationLine.exists({ _id: b.line_id }))) throw new HttpError(422, "unknown_line");
      checkSchedule(b.kind, b.days_of_week, b.start_time, b.duration_min, b.volume_l);
      const x = await IrrigationSchedule.create({ ...Object.fromEntries(Object.entries(b).filter(([, v]) => v != null)), created_by: req.principal!.user.id });
      return reply.code(201).send(schedJson(x));
    });
    adm.patch("/schedules/:id", async (req) => {
      const x = await IrrigationSchedule.findById(pid(req));
      if (!x) throw new HttpError(404, "not_found");
      const b = parse(SchedulePatch, req.body);
      for (const [k, v] of Object.entries(b)) x.set(k, v === null ? undefined : v);
      checkSchedule(x.kind, x.days_of_week?.length ? x.days_of_week : null, x.start_time, x.duration_min, x.volume_l);
      await x.save();
      return schedJson(x);
    });
    adm.delete("/schedules/:id", async (req, reply) => {
      const x = await IrrigationSchedule.findById(pid(req));
      if (!x) throw new HttpError(404, "not_found");
      await x.deleteOne();
      return reply.code(204).send();
    });

    // ---------------------------------------------------------------- irrigation log, readings, alerts
    adm.get("/irrigation-events", async (req) => {
      const q = parse(z.object({ line_id: z.string().optional(), status: z.string().optional(), trigger: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond = Object.fromEntries(Object.entries(q).filter(([, v]) => v));
      const [total, rows] = await Promise.all([IrrigationEvent.countDocuments(cond), IrrigationEvent.find(cond).sort({ planned_start: -1, started_at: -1, created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      const names = new Map((await IrrigationLine.find({ _id: { $in: rows.map((e) => e.line_id) } })).map((l) => [l.id, l.name]));
      return { total, items: rows.map((e) => ({ id: e.id, line_id: e.line_id, line_name: names.get(e.line_id) ?? null, trigger: e.trigger, status: e.status, started_at: e.started_at ?? null, ended_at: e.ended_at ?? null,
        planned_start: e.planned_start ?? null, duration_s: e.duration_s ?? null, planned_volume_l: e.planned_volume_l ?? null, actual_volume_l: e.actual_volume_l ?? null,
        moisture_before: e.moisture_before ?? null, moisture_after: e.moisture_after ?? null, abort_reason: e.abort_reason ?? null })) };
    });
    adm.get("/readings", async (req, reply) => {
      const { line_id, format } = parse(z.object({ line_id: z.string().optional(), format: z.enum(["json", "csv"]).default("json") }), req.query);
      if (!line_id) throw new HttpError(422, "line_id_required");
      const data = (await ops.readings(await ops.ownLine(line_id, me(req)), req.query)) as { kind: string; points: { t: Date; v: number; min?: number; max?: number }[] };
      if (format === "json") return data;
      return sendCsv(reply, `readings-${data.kind}.csv`, csv([["time_utc", data.kind, "min", "max"], ...data.points.map((p) => [p.t.toISOString(), p.v, p.min ?? "", p.max ?? ""])]));
    });
    adm.get("/alerts", async (req) => {
      const q = parse(z.object({ farm_id: z.string().optional(), open_only: z.stringbool().default(false), severity: z.string().optional() }), req.query), pg = parse(Page, req.query);
      const cond: Record<string, unknown> = { kind: { $ne: "security" } };   // security alerts belong to the security dashboard
      if (q.farm_id) cond.farm_id = q.farm_id;
      if (q.open_only) cond.acknowledged_at = { $exists: false };
      if (q.severity) cond.severity = q.severity;
      const [total, rows] = await Promise.all([Alert.countDocuments(cond), Alert.find(cond).sort({ created_at: -1 }).skip(pg.offset).limit(pg.limit)]);
      return { total, items: rows.map((a) => ({ id: a.id, line_id: a.line_id ?? null, farm_id: a.farm_id, kind: a.kind, severity: a.severity, message_ar: a.message_ar, message_en: a.message_en ?? null, created_at: a.created_at, acknowledged_at: a.acknowledged_at ?? null })) };
    });
    adm.post("/alerts/:id/ack", async (req, reply) => {
      const a = await Alert.findById(pid(req));
      if (!a || a.kind === "security") throw new HttpError(404, "not_found");
      if (!a.acknowledged_at) { a.acknowledged_by = req.principal!.user.id; a.acknowledged_at = new Date(); await a.save(); }
      return reply.code(204).send();
    });

    // ---------------------------------------------------------------- AI model
    const modelJson = (m: Doc) => ({ id: m.id, algorithm: m.algorithm ?? null, version: m.version, sha256: m.sha256, metrics: m.metrics ?? null, trained_at: m.trained_at ?? null, is_active: m.is_active, deployed_targets: m.deployed_targets });
    adm.get("/models/irrigation", async () => {
      const [ms, jobs] = await Promise.all([MLModel.find({ purpose: "irrigation" }).sort({ trained_at: -1 }), TrainingJob.find({ purpose: "irrigation" }).sort({ started_at: -1, created_at: -1 }).limit(10)]);
      return { models: ms.map(modelJson), jobs: jobs.map((j) => ({ id: j.id, status: j.status, started_at: j.started_at ?? null, finished_at: j.finished_at ?? null, params: j.params ?? null })) };
    });
    adm.post("/models/irrigation/:id/activate", async (req) => {
      const m = await MLModel.findById(pid(req));
      if (!m || m.purpose !== "irrigation") throw new HttpError(404, "not_found");
      if (!m.sha256 || !m.file_path) throw new HttpError(422, "model_has_no_file");   // the edge only accepts hash-verified model files
      await MLModel.updateMany({ purpose: "irrigation", is_active: true }, { is_active: false });
      m.is_active = true;
      await m.save();
      return modelJson(m);
    });
    /** Queues a training job; training runs outside the API process (the Python ai-engine), so the job stays `queued` until one picks it up. */
    adm.post("/models/irrigation/retrain", async (req, reply) => {
      if (await TrainingJob.exists({ purpose: "irrigation", status: { $in: ["queued", "running"] } })) throw new HttpError(409, "training_already_queued");
      const j = await TrainingJob.create({ purpose: "irrigation", status: "queued", requested_by: req.principal!.user.id, params: { requested_via: "admin" } });
      return reply.code(202).send({ id: j.id, status: j.status });
    });
    adm.get("/benchmarks", async (req) => {
      parse(z.object({ purpose: z.literal("irrigation").default("irrigation") }), req.query);
      const rows = await Benchmark.find({ model_purpose: "irrigation" }).sort({ run_at: -1 }).limit(100);
      const models = new Map((await MLModel.find({ _id: { $in: rows.map((b) => b.model_id).filter(Boolean) } })).map((m) => [m.id, `${m.algorithm ?? ""} ${m.version}`.trim()]));
      return { items: rows.map((b) => ({ id: b.id, model: models.get(b.model_id) ?? null, location: b.location, samples: b.samples ?? null, latency_ms_p50: b.latency_ms_p50 ?? null, latency_ms_p95: b.latency_ms_p95 ?? null,
        accuracy: b.accuracy ?? null, f1_macro: b.f1 ?? null, cpu_pct: b.cpu_pct ?? null, ram_mb: b.mem_mb ?? null, run_at: b.run_at, notes: b.notes ?? null })) };
    });

    // ---------------------------------------------------------------- reports & broadcast
    adm.get("/reports/water-usage", async (req, reply) => {
      const q = parse(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), farm_id: z.string().optional(), format: z.enum(["json", "csv"]).default("json") }), req.query);
      const to = q.to ?? new Date().toISOString().slice(0, 10);
      const from = q.from ?? new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
      if (days < 1 || days > 367) throw new HttpError(422, "invalid_range");
      const start = new Date(from + "T00:00:00Z"), end = new Date(Date.parse(to) + 86_400_000);
      const lines = await IrrigationLine.find(q.farm_id ? { farm_id: q.farm_id } : {});
      const farms = new Map((await Farm.find({ _id: { $in: lines.map((l) => l.farm_id) } })).map((f) => [f.id, f.name]));
      const crops = new Map((await Crop.find({ _id: { $in: lines.map((l) => l.crop_id).filter(Boolean) } })).map((c) => [c.id, c.name_ar]));
      const items = [];
      for (const z of lines) {
        const evs = await IrrigationEvent.find({ line_id: z.id, status: { $in: ["completed", "aborted"] }, started_at: { $gte: start, $lt: end } });
        const used = evs.reduce((s, e) => s + (e.actual_volume_l ?? e.planned_volume_l ?? 0), 0);
        const [etc] = await Prediction.aggregate([{ $match: { line_id: z.id, created_at: { $gte: start, $lt: end }, etc_mm: { $ne: null } } }, { $group: { _id: null, avg: { $avg: "$etc_mm" } } }]);
        const baseline = etc ? r1((etc.avg * (z.area_m2 ?? 0)) / (z.efficiency || 0.9) * days) : null;
        items.push({ line_id: z.id, line: z.name, farm: farms.get(z.farm_id) ?? null, crop: crops.get(z.crop_id) ?? null, events: evs.length, used_l: r1(used), baseline_l: baseline, saved_l: baseline != null ? r1(Math.max(0, baseline - used)) : null });
      }
      if (q.format === "json") return { from, to, items, total_used_l: r1(items.reduce((s, i) => s + i.used_l, 0)), total_saved_l: r1(items.reduce((s, i) => s + (i.saved_l ?? 0), 0)) };
      return sendCsv(reply, `water-usage-${from}-${to}.csv`, csv([["farm", "line", "crop", "events", "used_l", "baseline_l", "saved_l"], ...items.map((i) => [i.farm, i.line, i.crop, i.events, i.used_l, i.baseline_l, i.saved_l])]), true);
    });

    adm.post("/notifications/broadcast", async (req, reply) => {
      const b = parse(z.object({ title_ar: z.string().min(1).max(300), body_ar: z.string().min(1).max(2000), title_en: z.string().max(300).nullish(), body_en: z.string().max(2000).nullish(), farm_id: z.string().nullish() }), req.body);
      let ids: string[];
      if (b.farm_id) {
        const f = await Farm.findById(b.farm_id);
        if (!f || f.deleted_at) throw new HttpError(422, "unknown_farm");
        ids = [f.owner_id];
      } else ids = (await User.find({ role: "farmer", status: "active", deleted_at: { $exists: false } }).select("_id")).map((u) => u.id);
      const now = new Date();
      await Notification.insertMany(ids.map((user_id) => ({ _id: crypto.randomUUID(), user_id, title_ar: b.title_ar, body_ar: b.body_ar, title_en: b.title_en ?? undefined, body_en: b.body_en ?? undefined, data: { type: "broadcast" }, channel: "in_app", sent_at: now })));
      for (const id of ids) await sendPush(req.log, id, b.title_ar);
      return reply.code(201).send({ recipients: ids.length });
    });
  }, { prefix: "/admin" });
}
