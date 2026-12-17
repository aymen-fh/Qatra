/**
 * Reversible incident-response actions. Every action is recorded in `response_actions`, has an expiry where it makes sense, and an inverse.
 * Guard rails: loopback/allowlisted IPs are never auto-blocked; the last active super_admin is never locked.
 */
import { isIP } from "node:net";
import { BlockedIP, Device, DeviceCredential, IrrigationLine, ResponseAction, Session, User } from "../models/index.js";
import type { SecurityEngine } from "./engine.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

export function isProtectedIp(ip: string | null | undefined, allowlist: string[]): boolean {
  if (!ip || !isIP(ip)) return true;
  return LOOPBACK.test(ip) || ip === "0.0.0.0" || ip === "::" || allowlist.includes(ip);
}

async function record(caseId: string, action: string, params: object, automatic: boolean, userId: string | null | undefined, status: string, result: string, expires?: Date): Promise<Doc> {
  return ResponseAction.create({ case_id: caseId, action, automatic, params, status, result, executed_by: userId ?? undefined, executed_at: new Date(), expires_at: expires });
}
const hours = (h: number) => new Date(Date.now() + h * 3_600_000);

export async function blockIp(eng: SecurityEngine, caseId: string, ip: string, h: number | null, reason: string, o: { automatic?: boolean; userId?: string | null; scope?: string } = {}) {
  const automatic = o.automatic ?? true;
  if (isProtectedIp(ip, eng.cfg("admin_ip_allowlist"))) return record(caseId, "block_ip", { ip }, automatic, o.userId, "failed", "protected_ip");
  const exp = h ? hours(h) : undefined;
  await BlockedIP.updateOne({ ip }, { ip, reason: reason.slice(0, 500), case_id: caseId, blocked_by: o.userId ?? undefined, expires_at: exp ?? null, scope: o.scope ?? "cloud" }, { upsert: true });
  eng.blocked.set(ip, exp ?? null);
  return record(caseId, "block_ip", { ip, hours: h, scope: o.scope ?? "cloud" }, automatic, o.userId, "done", exp ? `blocked until ${exp.toISOString()}` : "blocked permanently", exp);
}
export async function unblockIp(eng: SecurityEngine, caseId: string, ip: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  await BlockedIP.deleteOne({ ip });
  eng.blocked.delete(ip);
  return record(caseId, "unblock_ip", { ip }, o.automatic ?? false, o.userId, "done", "unblocked");
}
export async function lockAccount(caseId: string, target: string, minutes: number, o: { automatic?: boolean; userId?: string | null } = {}) {
  const automatic = o.automatic ?? true;
  const u = await User.findById(target);
  if (!u || u.deleted_at) return record(caseId, "lock_account", { user_id: target }, automatic, o.userId, "failed", "unknown_user");
  if (u.role === "super_admin" && (await User.countDocuments({ role: "super_admin", status: "active", deleted_at: { $exists: false } })) <= 1) return record(caseId, "lock_account", { user_id: u.id }, automatic, o.userId, "failed", "last_super_admin");
  const until = new Date(Date.now() + minutes * 60_000);
  u.locked_until = until;
  await u.save();
  await Session.updateMany({ user_id: u.id, revoked_at: { $exists: false } }, { revoked_at: new Date(), revoked_reason: "admin" });
  return record(caseId, "lock_account", { user_id: u.id, minutes }, automatic, o.userId, "done", `locked until ${until.toISOString()}`, until);
}
export async function unlockAccount(caseId: string, target: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  const u = await User.findById(target);
  if (!u) return record(caseId, "unlock_account", { user_id: target }, o.automatic ?? false, o.userId, "failed", "unknown_user");
  u.locked_until = undefined; u.failed_login_count = 0;
  if (u.status === "locked") u.status = "active";
  await u.save();
  return record(caseId, "unlock_account", { user_id: u.id }, o.automatic ?? false, o.userId, "done", "unlocked");
}
export async function revokeSessions(caseId: string, target: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  const r = await Session.updateMany({ user_id: target, revoked_at: { $exists: false } }, { revoked_at: new Date(), revoked_reason: "admin" });
  return record(caseId, "revoke_sessions", { user_id: target }, o.automatic ?? true, o.userId, "done", `${r.modifiedCount} sessions revoked`);
}
export async function quarantineDevice(caseId: string, deviceId: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  const d = await Device.findById(deviceId);
  if (!d) return record(caseId, "quarantine_device", { device_id: deviceId }, o.automatic ?? true, o.userId, "failed", "unknown_device");
  const prev = d.trust_status;
  d.trust_status = "quarantined";
  await d.save();
  return record(caseId, "quarantine_device", { device_id: d.id, previous: prev }, o.automatic ?? true, o.userId, "done", "quarantined");
}
export async function revokeDeviceCredentials(caseId: string, deviceId: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  const d = await Device.findById(deviceId);
  if (!d) return record(caseId, "revoke_device_credentials", { device_id: deviceId }, o.automatic ?? true, o.userId, "failed", "unknown_device");
  const r = await DeviceCredential.updateMany({ device_id: d.id, revoked_at: { $exists: false } }, { revoked_at: new Date() });
  const prev = d.trust_status;
  d.trust_status = "revoked";
  await d.save();
  return record(caseId, "revoke_device_credentials", { device_id: d.id, previous: prev }, o.automatic ?? true, o.userId, "done", `${r.modifiedCount} credentials revoked`);
}
export async function rateLimitIp(eng: SecurityEngine, caseId: string, ip: string, minutes: number, o: { automatic?: boolean; userId?: string | null } = {}) {
  const automatic = o.automatic ?? true;
  if (isProtectedIp(ip, eng.cfg("admin_ip_allowlist"))) return record(caseId, "rate_limit_ip", { ip }, automatic, o.userId, "failed", "protected_ip");
  const exp = new Date(Date.now() + minutes * 60_000);
  eng.penalty.set(ip, exp);
  return record(caseId, "rate_limit_ip", { ip, minutes }, automatic, o.userId, "done", `limited until ${exp.toISOString()}`, exp);
}
/** sensor_tampering: stop AI auto-irrigation for the line (mode auto -> manual). Reverted by restoring the previous mode. */
export async function setLineSafeMode(caseId: string, lineId: string, o: { automatic?: boolean; userId?: string | null } = {}) {
  const z = await IrrigationLine.findById(lineId);
  if (!z || z.mode !== "auto") return null;
  z.mode = "manual";
  await z.save();
  return record(caseId, "notify", { line_id: z.id, safe_mode: true, previous_mode: "auto" }, o.automatic ?? true, o.userId, "done", "line switched to manual (safe mode)");
}

/** Applies the inverse of a done action. Throws Error("not_reversible") when there is nothing to revert. */
export async function revert(eng: SecurityEngine, ra: Doc, userId: string): Promise<void> {
  if (ra.status !== "done") throw new Error("not_reversible");
  const p = ra.params ?? {};
  if (ra.action === "block_ip") await unblockIp(eng, ra.case_id, p.ip, { userId });
  else if (ra.action === "lock_account") await unlockAccount(ra.case_id, p.user_id, { userId });
  else if (ra.action === "rate_limit_ip") eng.penalty.delete(p.ip);
  else if (ra.action === "quarantine_device") {   // revoked credentials are NOT restored: a revoked device must be re-issued by the super admin
    const d = await Device.findById(p.device_id);
    if (d) { d.trust_status = p.previous ?? "pending"; await d.save(); }
  } else if (ra.action === "notify" && p.safe_mode) {
    const z = await IrrigationLine.findById(p.line_id);
    if (z && z.mode === "manual") { z.mode = p.previous_mode ?? "auto"; await z.save(); }
  } else throw new Error("not_reversible");
  ra.status = "reverted"; ra.reverted_at = new Date(); ra.reverted_by = userId;
  await ra.save();
}
