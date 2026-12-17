import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { Session } from "../models/index.js";
import { HttpError } from "../security/errors.js";
import { AuthService } from "../services/auth.js";
import { resolvePrincipal } from "../plugins/auth.js";

const COOKIE = "qatra_refresh";
const code = z.string().min(6).max(8);
const pw = z.string().max(256);
const Login = z.object({ email: z.email().optional(), phone: z.string().max(40).optional(), password: pw })
  .refine((b) => (b.email === undefined) !== (b.phone === undefined), "give email or phone");
const Register = z.object({ full_name: z.string().min(2).max(200), phone: z.string().min(6).max(40), password: pw });

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  const svc = (req: FastifyRequest) => new AuthService(app.jwt, app.box, app.config, req.ip, req.headers["user-agent"]);
  const parse = <T extends z.ZodType>(schema: T, body: unknown): z.infer<T> => {
    const r = schema.safeParse(body ?? {});
    if (!r.success) throw new HttpError(422, r.error.issues.map((i) => ({ loc: i.path, msg: i.message })));
    return r.data;
  };
  /** Dashboards send `X-Client: web` and get the refresh token as an httpOnly cookie instead of in the body. */
  const webCookie = <T extends Record<string, unknown>>(req: FastifyRequest, reply: FastifyReply, result: T): T => {
    if (req.headers["x-client"] === "web" && "refresh_token" in result) {
      reply.setCookie(COOKIE, String(result.refresh_token), { httpOnly: true, secure: true, sameSite: "strict", path: "/api/v1/auth", maxAge: 7 * 86400 });
      const { refresh_token: _drop, ...rest } = result;
      return rest as unknown as T;
    }
    return result;
  };
  const mfaOrAccessUser = async (req: FastifyRequest): Promise<{ user: any; viaMfaToken: boolean }> => {   // eslint-disable-line @typescript-eslint/no-explicit-any
    const auth = req.headers.authorization;
    if (!auth?.toLowerCase().startsWith("bearer ")) throw new HttpError(401, "not_authenticated");
    const token = auth.slice(7).trim();
    try { return { user: await svc(req).userFromMfaToken(token), viaMfaToken: true }; }
    catch (e) { if (!(e instanceof HttpError) || e.detail !== "invalid_token") throw e; }
    return { user: (await resolvePrincipal(app.jwt, token)).user, viaMfaToken: false };
  };

  app.post("/auth/login", async (req, reply) => {
    const b = parse(Login, req.body);
    return webCookie(req, reply, await svc(req).login(b.email, b.password, b.phone) as Record<string, unknown>);
  });

  app.post("/auth/register", async (req, reply) => {
    const b = parse(Register, req.body);
    reply.code(201);
    return webCookie(req, reply, await svc(req).register(b.full_name, b.phone, b.password) as unknown as Record<string, unknown>);
  });

  app.post("/auth/mfa/verify", async (req, reply) => {
    const b = parse(z.object({ mfa_token: z.string(), code }), req.body);
    return webCookie(req, reply, await svc(req).mfaVerify(b.mfa_token, b.code) as unknown as Record<string, unknown>);
  });

  app.post("/auth/mfa/setup", async (req) => svc(req).mfaSetup((await mfaOrAccessUser(req)).user));

  app.post("/auth/mfa/enable", async (req, reply) => {
    const b = parse(z.object({ code }), req.body);
    const { user, viaMfaToken } = await mfaOrAccessUser(req);
    const s = svc(req);
    await s.mfaEnable(user, b.code);
    return viaMfaToken ? webCookie(req, reply, await s.complete(user) as unknown as Record<string, unknown>) : { mfa_enabled: true };   // first login of a super_admin finishes here
  });

  app.post("/auth/mfa/disable", { preHandler: app.authenticate }, async (req) => {
    const b = parse(z.object({ password: pw, code }), req.body);
    await svc(req).mfaDisable(req.principal!.user, b.password, b.code);
    return { mfa_enabled: false };
  });

  app.post("/auth/refresh", async (req, reply) => {
    const b = (req.body ?? {}) as { refresh_token?: string };
    const token = b.refresh_token ?? req.cookies[COOKIE];
    if (!token) throw new HttpError(401, "invalid_refresh_token");
    return webCookie(req, reply, await svc(req).refresh(token) as unknown as Record<string, unknown>);
  });

  app.post("/auth/logout", { preHandler: app.authenticate }, async (req, reply) => {
    const p = req.principal!;
    if ((req.body as { all_devices?: boolean } | undefined)?.all_devices) await svc(req).revokeUserSessions(p.user.id, "logout");
    else await svc(req).revokeFamily(p.session.family_id, "logout");
    reply.clearCookie(COOKIE, { path: "/api/v1/auth" });
    return reply.code(204).send();
  });

  app.get("/auth/me", { preHandler: app.authenticate }, async (req) => {
    const u = req.principal!.user;
    return { id: u.id, full_name: u.full_name, email: u.email ?? null, phone: u.phone ?? null, role: u.role, mfa_enabled: u.mfa_enabled, preferred_lang: u.preferred_lang };
  });

  app.post("/auth/password/change", { preHandler: app.authenticate }, async (req, reply) => {
    const b = parse(z.object({ current_password: pw, new_password: pw }), req.body);
    const p = req.principal!;
    await svc(req).changePassword(p.user, b.current_password, b.new_password, p.session.id);
    return reply.code(204).send();
  });

  app.post("/auth/password/forgot", async (req, reply) => {
    const b = parse(z.object({ email: z.email() }), req.body);
    await svc(req).forgot(b.email, (m) => req.log.warn(m));
    return reply.code(202).send({ status: "if the account exists, a reset message was sent" });
  });

  app.post("/auth/password/reset", async (req, reply) => {
    const b = parse(z.object({ token: z.string(), new_password: pw }), req.body);
    await svc(req).reset(b.token, b.new_password);
    return reply.code(204).send();
  });

  app.get("/auth/sessions", { preHandler: app.authenticate }, async (req) => {
    const p = req.principal!;
    const rows = await Session.find({ user_id: p.user.id, revoked_at: { $exists: false }, expires_at: { $gt: new Date() } }).sort({ created_at: -1 });
    return rows.map((s) => ({ id: s.id, user_agent: s.user_agent, ip: s.ip, created_at: s.created_at, current: s.family_id === p.session.family_id }));
  });

  app.delete("/auth/sessions/:id", { preHandler: app.authenticate }, async (req, reply) => {
    const s = await Session.findById((req.params as { id: string }).id);
    if (!s || s.user_id !== req.principal!.user.id) throw new HttpError(404, "not_found");   // object-level check: only own sessions
    await svc(req).revokeFamily(s.family_id, "logout");
    return reply.code(204).send();
  });
}


