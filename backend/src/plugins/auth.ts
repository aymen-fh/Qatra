import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { Session, User } from "../models/index.js";
import type { JWTManager, SecretBox } from "../security/crypto.js";
import { HttpError } from "../security/errors.js";

export interface Principal { user: any; session: any }   // eslint-disable-line @typescript-eslint/no-explicit-any

declare module "fastify" {
  interface FastifyInstance { jwt: JWTManager; box: SecretBox }
  interface FastifyRequest { principal?: Principal; ip_: string }
}

export const bearer = (req: FastifyRequest): string | null => {
  const h = req.headers.authorization;
  return h?.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
};

/** Validates an access token against its session and user (used by REST and WebSocket). */
export async function resolvePrincipal(jwt: JWTManager, token: string): Promise<Principal> {
  const claims = await jwt.tryAccess(token);
  const [sess, user] = claims?.sid ? await Promise.all([Session.findById(claims.sid), User.findById(claims.sub)]) : [null, null];
  if (!claims || !sess || sess.revoked_at || sess.expires_at <= new Date() || !user || user.status !== "active" || user.deleted_at) throw new HttpError(401, "invalid_token");
  return { user, session: sess };
}

export default fp(async (app: FastifyInstance) => {
  app.decorateRequest("principal", undefined);

  app.decorate("authenticate", async (req: FastifyRequest) => {
    const token = bearer(req);
    if (!token) throw new HttpError(401, "not_authenticated");
    req.principal = await resolvePrincipal(app.jwt, token);
  });
});

declare module "fastify" {
  interface FastifyInstance { authenticate: (req: FastifyRequest, reply?: FastifyReply) => Promise<void> }
}

/** RBAC guard: the role is checked on the server for every route (hiding menu items is never the control). */
export const requireRole = (app: FastifyInstance, ...roles: string[]) => async (req: FastifyRequest): Promise<void> => {
  await app.authenticate(req);
  if (!roles.includes(req.principal!.user.role)) throw new HttpError(403, "forbidden");
};
