import { generateKeyPairSync, randomBytes } from "node:crypto";
import type { FastifyInstance, InjectOptions } from "fastify";
import { generateSync } from "otplib";
import { join } from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { connectDb, disconnectDb } from "../src/db.js";
import { JWTManager, SecretBox } from "../src/security/crypto.js";
import { seed } from "../src/services/seed.js";

export const PW = { farmer: "Farmer-Pass-123", admin: "Admin-Pass-1234", super_admin: "Secure-Pass-1234" };

export async function startDb(): Promise<MongoMemoryServer> {
  const m = await MongoMemoryServer.create();
  await connectDb(m.getUri("qatra_test"));
  return m;
}

export async function stopDb(m: MongoMemoryServer): Promise<void> {
  await disconnectDb();
  await m.stop();
}

/** Empties every collection but keeps indexes (time-series collections are dropped and recreated by Mongoose). */
export async function resetDb(): Promise<void> {
  const db = mongoose.connection.db!;
  for (const c of await db.collections()) if (!c.collectionName.startsWith("system.")) await c.deleteMany({});
}

/** Builds every model's indexes and collections (time-series, unique) before a test relies on them. */
export async function syncIndexes(): Promise<void> {
  for (const m of Object.values(mongoose.models)) await m.init();
}

export const EMAIL = { farmer: "farmer@example.com", admin: "admin@example.com", super_admin: "security@example.com" };

/** Tests must never touch the real evidence folder or forensics key. */
const TMP = () => ({ EVIDENCE_DIR: join(process.cwd(), "test", ".tmp", `ev-${process.pid}-${Date.now()}`), FORENSICS_KEY_PATH: join(process.cwd(), "test", ".tmp", `fk-${process.pid}.b64`) });

export function makeApp(env: Record<string, string> = {}): FastifyInstance {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwt = new JWTManager(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKey.export({ type: "spki", format: "pem" }).toString());
  const box = new SecretBox(randomBytes(32).toString("base64"));
  return buildApp(loadConfig({ NODE_ENV: "test", ...TMP(), ...env }), { jwt, box });
}

export async function seeded(env: Record<string, string> = {}): Promise<FastifyInstance> {
  await seed(PW);
  const app = makeApp(env);
  await app.ready();
  return app;
}

type Req = Pick<InjectOptions, "method" | "url"> & { json?: unknown; headers?: Record<string, string>; ip?: string };
/** `inject` with JSON in and parsed JSON out. */
export async function call(app: FastifyInstance, r: Req) {
  const res = await app.inject({ method: r.method, url: "/api/v1" + r.url, payload: r.json as object | undefined, headers: r.headers, remoteAddress: r.ip ?? "127.0.0.1" });
  let body: any = null;   // eslint-disable-line @typescript-eslint/no-explicit-any
  try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
  return { status: res.statusCode, body, headers: res.headers };
}
export const bearer = (t: { access_token: string }) => ({ authorization: `Bearer ${t.access_token}` });

export async function login(app: FastifyInstance, role: keyof typeof EMAIL) {
  const r = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL[role], password: PW[role] } });
  if (r.status !== 200 || !r.body.access_token) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as { access_token: string; refresh_token: string };
}

/** super_admin: MFA is mandatory. First call enrols TOTP (setup + enable with the mfa token); later calls just verify a code. */
export async function loginSuperAdmin(app: FastifyInstance, totpSecret?: string) {
  const r = await call(app, { method: "POST", url: "/auth/login", json: { email: EMAIL.super_admin, password: PW.super_admin } });
  const h = { authorization: `Bearer ${r.body.mfa_token}` };
  if (r.body.mfa_setup_required) {
    const s = await call(app, { method: "POST", url: "/auth/mfa/setup", headers: h });
    const done = await call(app, { method: "POST", url: "/auth/mfa/enable", headers: h, json: { code: generateSync({ secret: s.body.secret }) } });
    return { ...done.body, totp_secret: s.body.secret as string };
  }
  const v = await call(app, { method: "POST", url: "/auth/mfa/verify", json: { mfa_token: r.body.mfa_token, code: generateSync({ secret: totpSecret! }) } });
  return { ...v.body, totp_secret: totpSecret! };
}
