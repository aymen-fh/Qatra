/** Farmer (mobile app) API. Every query is scoped to the caller's own farms: 404 instead of 403 so ids cannot be probed. */
import type { FastifyInstance } from "fastify";
import { z as zz } from "zod";
import { Alert, Farm, IrrigationEvent, IrrigationLine, Notification, Prediction, PushToken, SoilType, Crop } from "../models/index.js";
import { requireRole } from "../plugins/auth.js";
import { HttpError } from "../security/errors.js";
import { parse } from "../security/validate.js";
import { askAi, explain as explainKind, guideAnswer, kindOf } from "../services/explain.js";
import { FarmIn, farmJson, farmingOps, localParts, predictionJson, type Actor } from "../services/farming.js";
import { checkSeason } from "../services/season.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any

export default async function farmerRoutes(app: FastifyInstance): Promise<void> {
  const farmer = { preHandler: requireRole(app, "farmer") };
  const anyUser = { preHandler: app.authenticate };
  const ops = farmingOps(app);
  const me = (req: { principal?: { user: Doc } }): Actor => ({ id: req.principal!.user.id, role: "farmer" });
  const ownFarm = (id: string, userId: string) => ops.ownFarm(id, { id: userId, role: "farmer" });
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;

  app.get("/farms", farmer, async (req) => (await Farm.find({ owner_id: req.principal!.user.id, deleted_at: { $exists: false } }).sort({ created_at: 1 })).map(farmJson));
  app.post("/farms", farmer, async (req, reply) => {
    const b = parse(FarmIn, req.body);
    await ops.checkSoil(b.default_soil_type);
    const f = await Farm.create({ ...Object.fromEntries(Object.entries(b).filter(([, v]) => v != null)), owner_id: req.principal!.user.id });
    return reply.code(201).send(farmJson(f));
  });
  app.get("/farms/:id", farmer, async (req) => farmJson(await ops.ownFarm(id(req), me(req))));
  app.patch("/farms/:id", farmer, async (req) => farmJson(await ops.patchFarm(me(req), id(req), req.body)));
  app.delete("/farms/:id", farmer, async (req, reply) => { await ops.deleteFarm(me(req), id(req)); return reply.code(204).send(); });

  app.get("/farms/:id/lines", farmer, async (req) => {
    const f = await ops.ownFarm(id(req), me(req));
    return Promise.all((await IrrigationLine.find({ farm_id: f.id }).sort({ created_at: 1, name: 1 })).map(ops.lineSummary));
  });
  app.post("/farms/:id/lines", farmer, async (req, reply) => reply.code(201).send(await ops.lineSummary(await ops.createLine(me(req), id(req), req.body))));
  app.get("/lines/:id", farmer, async (req) => ops.lineSummary(await ops.ownLine(id(req), me(req))));
  app.patch("/lines/:id", farmer, async (req) => ops.lineSummary(await ops.patchLine(me(req), id(req), req.body)));
  app.delete("/lines/:id", farmer, async (req, reply) => { await ops.deleteLine(me(req), id(req)); return reply.code(204).send(); });
  app.patch("/lines/:id/mode", farmer, async (req) => { const z = await ops.setMode(me(req), id(req), req.body); return { id: z.id, mode: z.mode }; });

  app.get("/lines/:id/latest", farmer, async (req) => ops.latestReadings(await ops.ownLine(id(req), me(req))));
  app.get("/lines/:id/readings", farmer, async (req) => ops.readings(await ops.ownLine(id(req), me(req)), req.query));

  app.get("/lines/:id/predictions/latest", farmer, async (req) => predictionJson(await ops.latestPrediction((await ops.ownLine(id(req), me(req))).id)));
  app.get("/lines/:id/recommendation", farmer, async (req) => ops.recommendation(await ops.ownLine(id(req), me(req))));

  app.post("/lines/:id/irrigate", farmer, async (req, reply) => reply.code(202).send(await ops.irrigate(me(req), id(req), req.body)));
  app.post("/lines/:id/stop", farmer, async (req, reply) => reply.code(202).send(await ops.stop(me(req), id(req))));
  app.get("/lines/:id/irrigation-events", farmer, async (req) => {
    const z = await ops.ownLine(id(req), me(req));
    const q = parse(zz.object({ limit: zz.coerce.number().int().min(1).max(200).default(30), offset: zz.coerce.number().int().min(0).default(0) }), req.query);
    const rows = await IrrigationEvent.find({ line_id: z.id }).sort({ planned_start: -1, created_at: -1 }).skip(q.offset).limit(q.limit);
    return rows.map((e) => ({ id: e.id, trigger: e.trigger, status: e.status, started_at: e.started_at ?? null, ended_at: e.ended_at ?? null, planned_start: e.planned_start ?? null,
      duration_s: e.duration_s ?? null, planned_volume_l: e.planned_volume_l ?? null, actual_volume_l: e.actual_volume_l ?? null, moisture_before: e.moisture_before ?? null,
      moisture_after: e.moisture_after ?? null, abort_reason: e.abort_reason ?? null }));
  });

  // ---------------------------------------------------------------- water usage
  app.get("/farms/:id/water-usage", farmer, async (req) => ops.waterUsage(await ops.ownFarm(id(req), me(req)), req.query));

  // ---------------------------------------------------------------- alerts, notifications, push tokens
  const alertJson = (a: Doc) => ({ id: a.id, line_id: a.line_id ?? null, kind: a.kind, severity: a.severity, message_ar: a.message_ar, message_en: a.message_en ?? null, created_at: a.created_at, acknowledged_at: a.acknowledged_at ?? null });
  app.get("/farms/:id/alerts", farmer, async (req) => {
    const f = await ownFarm((req.params as any).id, req.principal!.user.id);
    const { limit } = parse(zz.object({ limit: zz.coerce.number().int().min(1).max(200).default(50) }), req.query);
    return (await Alert.find({ farm_id: f.id, kind: { $ne: "help_request" } }).sort({ created_at: -1 }).limit(limit)).map(alertJson);
  });

  const notifJson = (n: Doc) => ({ id: n.id, alert_id: n.alert_id ?? null, title_ar: n.title_ar, body_ar: n.body_ar, title_en: n.title_en ?? null, body_en: n.body_en ?? null, data: n.data ?? null, created_at: n.sent_at ?? n.created_at, read_at: n.read_at ?? null });
  app.get("/notifications", anyUser, async (req) => {
    const uid = req.principal!.user.id;
    const q = parse(zz.object({ unread_only: zz.stringbool().default(false), limit: zz.coerce.number().int().min(1).max(200).default(50), offset: zz.coerce.number().int().min(0).default(0) }), req.query);
    const rows = await Notification.find({ user_id: uid, ...(q.unread_only ? { read_at: { $exists: false } } : {}) }).sort({ sent_at: -1, _id: 1 }).skip(q.offset).limit(q.limit);
    return { items: rows.map(notifJson), unread: await Notification.countDocuments({ user_id: uid, read_at: { $exists: false } }) };
  });
  app.patch("/notifications/:id", anyUser, async (req) => {
    const n = await Notification.findById((req.params as any).id);
    if (!n || n.user_id !== req.principal!.user.id) throw new HttpError(404, "not_found");
    n.read_at = parse(zz.object({ read: zz.boolean().default(true) }), req.body).read ? new Date() : undefined;
    await n.save();
    return notifJson(n);
  });
  app.post("/notifications/read-all", anyUser, async (req, reply) => {
    await Notification.updateMany({ user_id: req.principal!.user.id, read_at: { $exists: false } }, { read_at: new Date() });
    return reply.code(204).send();
  });

  /** A notification row, or an alert shown in the notification list (ids look like `alert:<uuid>`). */
  async function subject(userId: string, rawId: string): Promise<{ id: string; title: string; body: string; data: Record<string, unknown> | null; line_id: string | null }> {
    if (rawId.startsWith("alert:")) {
      const a = await Alert.findById(rawId.slice(6));
      const farm = a ? await Farm.findById(a.farm_id) : null;
      if (!a || !farm || farm.owner_id !== userId) throw new HttpError(404, "not_found");
      return { id: rawId, title: "قطرة", body: a.message_ar, data: { kind: a.kind, line_id: a.line_id ?? null }, line_id: a.line_id ?? null };
    }
    const n = await Notification.findById(rawId);
    if (!n || n.user_id !== userId) throw new HttpError(404, "not_found");
    return { id: rawId, title: n.title_ar, body: n.body_ar, data: n.data ?? null, line_id: (n.data as any)?.line_id ?? null };
  }
  app.get("/notifications/:id/explain", anyUser, async (req) => explainKind((await subject(req.principal!.user.id, (req.params as any).id)).data));

  const asks = new Map<string, number[]>();
  app.post("/notifications/:id/ask", anyUser, async (req) => {
    const uid = req.principal!.user.id;
    const n = await subject(uid, (req.params as any).id);
    const { question } = parse(zz.object({ question: zz.string().min(2).max(300) }), req.body);
    const now = Date.now(), hist = (asks.get(uid) ?? []).filter((t) => now - t < 3_600_000);
    if (hist.length >= 20) throw new HttpError(429, "too_many_requests");
    asks.set(uid, [...hist, now]);
    const cfg = app.config;
    const ai = cfg.AI_API_KEY;
    const answer = ai ? await askAi(ai, cfg.AI_MODEL, n.title, n.body, question) : guideAnswer(question, n.data);
    return { answer, source: answer ? (ai ? "ai" : "guide") : null, resolved: answer != null };
  });
  app.post("/notifications/:id/contact-admin", anyUser, async (req, reply) => {
    const u = req.principal!.user;
    const n = await subject(u.id, (req.params as any).id);
    const line = n.line_id ? await IrrigationLine.findById(n.line_id) : null;
    const farmId = line?.farm_id ?? (await Farm.findOne({ owner_id: u.id, deleted_at: { $exists: false } }))?.id;
    if (!farmId) throw new HttpError(409, "no_farm");   // alerts hang on a farm (schema), so a farmer with no farm cannot file one
    await Alert.create({ farm_id: farmId, line_id: line?.id, kind: "help_request", severity: "medium",
      message_ar: `المزارع ${u.full_name} لم يفهم هذا الإشعار ويطلب مساعدة: «${n.body.slice(0, 300)}»`, message_en: `Farmer ${u.full_name} did not understand a notification and asks for help.`,
      data: { notification_id: n.id, user_id: u.id, kind: kindOf(n.data) } });
    return reply.code(201).send({ sent: true });
  });

  const PushIn = zz.object({ fcm_token: zz.string().min(20).max(400), platform: zz.enum(["android", "ios", "web"]) });
  app.post("/push-tokens", anyUser, async (req, reply) => {
    const b = parse(PushIn, req.body);
    await PushToken.updateOne({ token: b.fcm_token }, { user_id: req.principal!.user.id, platform: b.platform, token: b.fcm_token }, { upsert: true });   // same device, new owner: the token follows the current user
    return reply.code(204).send();
  });
  app.delete("/push-tokens", anyUser, async (req, reply) => {
    const b = parse(PushIn, req.body);
    await PushToken.deleteOne({ token: b.fcm_token, user_id: req.principal!.user.id });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------- catalogue
  app.get("/crops", anyUser, async (req) => {
    const { all } = parse(zz.object({ all: zz.stringbool().default(false) }), req.query);
    const rows = await Crop.find(all ? {} : { is_active: true }).sort({ name_en: 1 });
    return rows.map((c) => ({ id: c.id, code: c.code, is_active: c.is_active, name_ar: c.name_ar, name_en: c.name_en, category: c.category, is_perennial: c.is_perennial,
      p_fraction: c.p_fraction ?? null, root_depth_min_m: c.root_depth_min_m ?? null, root_depth_max_m: c.root_depth_max_m ?? null }));
  });
  app.get("/crops/:id/planting-check", anyUser, async (req) => {
    const crop = await Crop.findById((req.params as any).id);
    if (!crop || !crop.is_active) throw new HttpError(404, "crop_not_found");
    const { on } = parse(zz.object({ on: zz.iso.date().optional() }), req.query);
    const day = on ?? localParts(new Date(), "Africa/Tripoli").day;
    return { crop_id: crop.id, date: day, ...checkSeason(crop.code, crop.name_ar, Number(day.slice(5, 7))) };
  });
  app.get("/soil-types", anyUser, async () => (await SoilType.find().sort({ sa_mm_per_m: -1 })).map((s) => ({ code: s.id, name_ar: s.name_ar, name_en: s.name_en ?? null, sa_mm_per_m: s.sa_mm_per_m })));
}
