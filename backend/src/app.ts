import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { type Config } from "./config.js";
import { dbReady } from "./db.js";
import authPlugin from "./plugins/auth.js";
import adminRoutes from "./routes/admin.js";
import securityRoutes from "./routes/security.js";
import authRoutes from "./routes/auth.js";
import farmerRoutes from "./routes/farmer.js";
import wsRoutes from "./routes/ws.js";
import { Hub } from "./services/hub.js";
import { SecurityEngine } from "./ids/engine.js";
import { Vault } from "./forensics/vault.js";
import { logStream } from "./forensics/applog.js";
import { ModelRegistry } from "./ml/registry.js";
import { WeatherService } from "./services/weather.js";
import { AiEngine } from "./services/ai-engine.js";
import { onSecurityEvent } from "./services/events.js";
import { JWTManager, SecretBox } from "./security/crypto.js";
import { HttpError } from "./security/errors.js";
import { recordAudit } from "./services/audit.js";

export interface AppDeps { jwt?: JWTManager; box?: SecretBox }

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const AUDITED = ["/api/v1/admin", "/api/v1/security"];
const UUID = /^[0-9a-fA-F-]{36}$/;

export function buildApp(cfg: Config, deps: AppDeps = {}): FastifyInstance {
  const app = Fastify({ logger: cfg.NODE_ENV === "test" ? false : { level: "info", stream: logStream() }, bodyLimit: cfg.MAX_BODY_BYTES, trustProxy: cfg.TRUST_PROXY === "" ? false : cfg.TRUST_PROXY === "true" ? true : cfg.TRUST_PROXY.split(",").map((x) => x.trim()) });
  app.register(helmet);
  app.register(cors, { origin: cfg.CORS_ORIGINS.split(","), credentials: true });
  app.register(cookie);
  app.decorate("config", cfg);
  app.decorate("jwt", deps.jwt ?? JWTManager.fromFiles(cfg.JWT_PRIVATE_KEY_PATH ?? "secrets/jwt_private.pem", cfg.JWT_PUBLIC_KEY_PATH ?? "secrets/jwt_public.pem", cfg.ACCESS_TTL_MIN, cfg.MFA_TOKEN_TTL_MIN));
  app.decorate("box", deps.box ?? new SecretBox(cfg.MFA_ENC_KEY));
  app.decorate("hub", new Hub());
  app.decorate("vault", new Vault(cfg));
  app.decorate("security", new SecurityEngine(app));
  app.decorate("models", new ModelRegistry(app.log));
  app.security.setClassifier(app.models.classifier());   // returns null until a model is loaded: signatures + rules keep working
  app.decorate("weather", new WeatherService(cfg, app.log));
  app.decorate("ai", new AiEngine({ cfg, log: app.log, hub: app.hub, models: app.models, weather: app.weather }));
  app.register(authPlugin);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ detail: err.detail });
    if (err instanceof ZodError) return reply.code(422).send({ detail: err.issues.map((i) => ({ loc: i.path, msg: i.message })) });
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.code === "FST_ERR_CTP_BODY_TOO_LARGE") return reply.code(413).send({ detail: "payload_too_large" });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ detail: e.message });
    app.log.error(err);
    return reply.code(500).send({ detail: "internal_error" });
  });

  // cheap inline defences first: blocked IP -> 403, request flood -> 429 (no DB per request once the caches are warm)
  app.addHook("onRequest", async (req, reply) => {
    await app.security.ensureLoaded();
    const path = req.url.split("?")[0]!;
    const r = app.security.inlineCheck(req.ip, path);
    app.security.flushPending();
    if (r) return reply.code(r[0]).send({ detail: r[1] });
  });
  onSecurityEvent((e) => { app.security.spawn(app.security.onEvent(e)); });
  // analysis happens after the response is sent: it never adds latency to the request
  app.addHook("onResponse", async (req, reply) => {
    const [path, rawQuery] = req.url.split("?") as [string, string | undefined];
    const query = rawQuery?.replace(/(^|&)(token|access_token|refresh_token|mfa_token|password|code|secret)=[^&]*/gi, "$1$2=[masked]");   // the WebSocket handshake carries a token: never store it
    if (reply.statusCode === 403 && reply.getHeader("content-type")?.toString().includes("json") && app.security.blocked.has(req.ip)) return;   // already-blocked traffic is not re-analysed
    const principal = (req as { principal?: { user?: { id: string } } }).principal;
    let body: string | null = null;
    if (req.body && typeof req.body === "object") { try { body = JSON.stringify(req.body).slice(0, 2000); } catch { body = null; } }
    const info = { ip: req.ip, user_id: principal?.user?.id, method: req.method, path, query, status: reply.statusCode, latency_ms: Math.round(reply.elapsedTime),
      req_bytes: Number(req.headers["content-length"] ?? 0), res_bytes: Number(reply.getHeader("content-length") ?? 0), user_agent: req.headers["user-agent"], request_id: String(req.id), body };
    app.security.spawn(app.security.onRequest(info));
  });

  // every privileged write is audited, including the denied or invalid ones
  app.addHook("onResponse", async (req, reply) => {
    const path = req.url.split("?")[0]!;
    if (!WRITE.has(req.method) || !AUDITED.some((p) => path.startsWith(p))) return;
    const token = req.headers.authorization?.slice(7);
    const claims = token ? await app.jwt.tryAccess(token) : null;
    const parts = path.split("/");   // ['', 'api', 'v1', 'security', 'users', '<id>', 'lock']
    await recordAudit({
      actor_id: claims?.sub, actor_role: claims?.role,
      action: `${req.method} ${parts.map((x) => (UUID.test(x) ? "{id}" : x)).join("/")}`.slice(0, 60),   // audit_logs.action is 60 chars max
      entity: (parts[4] ?? "api").slice(0, 40), entity_id: parts.slice(5).find((x) => UUID.test(x)), after: { status: reply.statusCode },
      ip: req.ip, user_agent: req.headers["user-agent"],
    });
  });

  app.register(async (api) => {
    api.get("/health", async (_req, reply) => {
      const ok = dbReady();
      return reply.code(ok ? 200 : 503).send({ status: ok ? "ok" : "degraded", db: ok });
    });
    await api.register(authRoutes);
    await api.register(farmerRoutes);
    await api.register(adminRoutes);
    await api.register(securityRoutes);
  }, { prefix: "/api/v1" });

  app.register(websocket);
  app.register(wsRoutes, { prefix: "/api/v1" });
  app.register(wsRoutes);   // same endpoint at /ws: the path the dashboards, the Flutter app and nginx use
  return app;
}

declare module "fastify" {
  interface FastifyInstance { config: Config; hub: Hub; security: SecurityEngine; vault: Vault; models: ModelRegistry; weather: WeatherService; ai: AiEngine }
}
