/**
 * TEMPORARY "skip login" for presenting/reviewing the dashboards (user request; remove before release, like mobile/lib/features/auth/dev_skip.dart).
 * It only exists on the Vite dev server (import.meta.env.DEV) and only when the local file .env.development.local (git-ignored) sets
 * VITE_DEV_LOGIN_EMAIL + VITE_DEV_LOGIN_PASSWORD (+ VITE_DEV_MFA_SECRET for the security dashboard). A production build never contains it.
 */
import type { Api, Principal } from "./index";

export const devSkip = {
  enabled: !!(import.meta.env.DEV && import.meta.env.VITE_DEV_LOGIN_EMAIL && import.meta.env.VITE_DEV_LOGIN_PASSWORD),
  email: (import.meta.env.VITE_DEV_LOGIN_EMAIL as string | undefined) ?? "",
  password: (import.meta.env.VITE_DEV_LOGIN_PASSWORD as string | undefined) ?? "",
  mfaSecret: (import.meta.env.VITE_DEV_MFA_SECRET as string | undefined) ?? "",
};

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret, with Web Crypto. */
export async function totp(base32: string, now = Date.now()): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32.replace(/[\s=]/g, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = new Uint8Array(Math.floor(bits.length / 8)).map((_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
  const counter = new DataView(new ArrayBuffer(8));
  counter.setUint32(4, Math.floor(now / 1000 / 30));
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, counter.buffer));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

/** Logs in with the dev account, answering the MFA step with the dev secret when the account asks for it. */
export async function devLogin(api: Api, allowed: Principal["role"][]): Promise<void> {
  const r = await api.login(devSkip.email, devSkip.password, allowed);
  if (r.kind !== "mfa") return;
  if (!devSkip.mfaSecret || r.setupRequired) throw new Error("dev_mfa_secret_missing");
  await api.verifyMfa(r.mfaToken, await totp(devSkip.mfaSecret), allowed);
}
