import { generateSecret, generateURI, verifySync } from "otplib";
import type { Config } from "../config.js";
import { LoginAttempt, PasswordReset, Session, User } from "../models/index.js";
import { JWTManager, SecretBox, newOpaqueToken, sha256Hex } from "../security/crypto.js";
import { HttpError, generic401 } from "../security/errors.js";
import { hashPassword, passwordPolicyErrors, verifyPassword } from "../security/passwords.js";
import { normalizePhone } from "../security/phone.js";
import { recordAudit } from "./audit.js";
import { logEvent } from "./events.js";

type Doc = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const PRIVILEGED = ["admin", "super_admin"];
const DAY = 86_400_000;
const totpOk = (secret: string, code: string): boolean => verifySync({ secret, token: code, epochTolerance: 30 }).valid;

export interface TokenPair { access_token: string; refresh_token: string; token_type: "bearer"; expires_in: number }

export class AuthService {
  constructor(private jwt: JWTManager, private box: SecretBox, private cfg: Config, private ip: string, private ua?: string) {}

  private async attempt(who: string, user: Doc | null, ok: boolean, reason?: string): Promise<void> {
    await LoginAttempt.create({ email_tried: who.slice(0, 320), user_id: user?.id, ip: this.ip, user_agent: this.ua?.slice(0, 400), success: ok, failure_reason: reason });
  }

  /** Counts the failure, locks with exponential backoff, records everything, then raises the same generic 401. */
  private async fail(who: string, user: Doc | null, reason: string): Promise<never> {
    if (user && ["bad_password", "mfa_invalid"].includes(reason)) {
      user.failed_login_count += 1;
      if (user.failed_login_count >= this.cfg.LOCKOUT_THRESHOLD) {
        const over = user.failed_login_count - this.cfg.LOCKOUT_THRESHOLD;
        user.locked_until = new Date(Date.now() + Math.min(60 * 2 ** over, 86_400) * 1000);
        await logEvent({ source: "auth", event_type: "account_locked", severity: "medium", ip: this.ip, user_id: user.id, raw: { failed: user.failed_login_count } });
      }
      await user.save();
    }
    await this.attempt(who, user, false, reason);
    await logEvent({ source: "auth", event_type: "login_failed", severity: "low", ip: this.ip, user_id: user?.id, raw: { reason, email: who.toLowerCase().slice(0, 320) } });
    throw generic401();
  }

  private async newSession(user: Doc, family?: string): Promise<{ sess: Doc; refresh: string }> {
    const refresh = newOpaqueToken();
    const sess = await Session.create({ user_id: user.id, refresh_token_hash: sha256Hex(refresh), family_id: family ?? crypto.randomUUID(),
      user_agent: this.ua?.slice(0, 400), ip: this.ip, expires_at: new Date(Date.now() + this.cfg.REFRESH_TTL_DAYS * DAY) });
    return { sess, refresh };
  }

  private async pair(user: Doc, sess: Doc, refresh: string): Promise<TokenPair> {
    return { access_token: await this.jwt.access(user.id, user.role, sess.id), refresh_token: refresh, token_type: "bearer", expires_in: this.cfg.ACCESS_TTL_MIN * 60 };
  }

  async complete(user: Doc): Promise<TokenPair> {
    user.failed_login_count = 0; user.locked_until = undefined; user.last_login_at = new Date(); user.last_login_ip = this.ip;
    await user.save();
    const { sess, refresh } = await this.newSession(user);
    await this.attempt(user.email ?? user.phone ?? "", user, true);
    if (PRIVILEGED.includes(user.role)) await recordAudit({ actor_id: user.id, actor_role: user.role, action: "auth.login", entity: "users", entity_id: user.id, ip: this.ip, user_agent: this.ua });
    return this.pair(user, sess, refresh);
  }

  private checkPolicy(pw: string): void {
    const rules = passwordPolicyErrors(pw);
    if (rules.length) throw new HttpError(422, { error: "weak_password", rules });
  }

  // ---------- farmer self sign-up (phone) ----------
  async register(fullName: string, phone: string, password: string): Promise<TokenPair> {
    const recent = await LoginAttempt.countDocuments({ ip: this.ip, failure_reason: "register", created_at: { $gte: new Date(Date.now() - 3_600_000) } });
    if (recent >= this.cfg.REGISTER_PER_IP_HOUR) throw new HttpError(429, "too_many_signups");
    const norm = normalizePhone(phone);
    if (!norm) throw new HttpError(422, "invalid_phone");
    this.checkPolicy(password);
    if (await User.exists({ phone: norm })) throw new HttpError(409, "phone_exists");
    const user = await User.create({ full_name: fullName.trim(), phone: norm, role: "farmer", password_hash: await hashPassword(password) });   // role is never read from the request
    await LoginAttempt.create({ email_tried: norm, user_id: user.id, ip: this.ip, user_agent: this.ua?.slice(0, 400), success: true, failure_reason: "register" });
    await logEvent({ source: "auth", event_type: "account_registered", severity: "info", ip: this.ip, user_id: user.id, raw: { phone_tail: norm.slice(-3) } });
    return this.complete(user);
  }

  // ---------- login / MFA ----------
  async login(email: string | undefined, password: string, phone?: string): Promise<TokenPair | { mfa_required: true; mfa_setup_required: boolean; mfa_token: string }> {
    let who: string, query: Record<string, unknown>;
    if (phone !== undefined) { who = normalizePhone(phone) ?? phone.trim().slice(0, 40); query = { phone: who }; }
    else { who = (email ?? "").trim().toLowerCase(); query = { email: who }; }
    const user = await User.findOne({ ...query, deleted_at: { $exists: false } });
    const pwOk = await verifyPassword(user?.password_hash ?? null, password);   // constant work either way
    if (!user) return this.fail(who, null, "unknown_user");
    if (user.status !== "active") return this.fail(who, user, `status_${user.status}`);
    if (user.locked_until && user.locked_until > new Date()) return this.fail(who, user, "locked");
    if (!pwOk) return this.fail(who, user, "bad_password");
    if (user.role === "super_admin" || user.mfa_enabled) {
      const setup = !user.mfa_enabled;
      return { mfa_required: true, mfa_setup_required: setup, mfa_token: await this.jwt.mfa(user.id, user.role, setup) };
    }
    return this.complete(user);
  }

  async mfaVerify(mfaToken: string, code: string): Promise<TokenPair> {
    const user = await this.userFromMfaToken(mfaToken);
    if (!user.mfa_enabled || !user.mfa_secret_enc) throw new HttpError(409, "mfa_not_enabled");
    if (user.locked_until && user.locked_until > new Date()) throw generic401();
    if (!totpOk(this.box.decrypt(user.mfa_secret_enc), code)) return this.fail(user.email ?? user.phone ?? "", user, "mfa_invalid");
    return this.complete(user);
  }

  async userFromMfaToken(token: string): Promise<Doc> {
    let sub: string;
    try { sub = (await this.jwt.decode(token, "mfa")).sub; } catch { throw new HttpError(401, "invalid_token"); }
    const user = await User.findById(sub);
    if (!user || user.status !== "active") throw new HttpError(401, "invalid_token");
    return user;
  }

  async mfaSetup(user: Doc): Promise<{ secret: string; otpauth_uri: string }> {
    if (user.mfa_enabled) throw new HttpError(409, "mfa_already_enabled");
    const secret = generateSecret();
    user.mfa_secret_enc = this.box.encrypt(secret);
    await user.save();
    return { secret, otpauth_uri: generateURI({ issuer: "Qatra", label: user.email ?? user.phone ?? user.id, secret }) };
  }

  async mfaEnable(user: Doc, code: string): Promise<void> {
    if (!user.mfa_secret_enc) throw new HttpError(409, "mfa_setup_first");
    if (!totpOk(this.box.decrypt(user.mfa_secret_enc), code)) throw new HttpError(400, "invalid_code");
    user.mfa_enabled = true;
    await user.save();
    await recordAudit({ actor_id: user.id, actor_role: user.role, action: "auth.mfa_enable", entity: "users", entity_id: user.id, ip: this.ip, user_agent: this.ua });
  }

  async mfaDisable(user: Doc, password: string, code: string): Promise<void> {
    if (user.role === "super_admin") throw new HttpError(403, "mfa_mandatory_for_role");
    const ok = user.mfa_enabled && (await verifyPassword(user.password_hash, password)) && totpOk(this.box.decrypt(user.mfa_secret_enc), code);
    if (!ok) throw new HttpError(400, "invalid_credentials_or_code");
    user.mfa_enabled = false; user.mfa_secret_enc = undefined;
    await user.save();
    await recordAudit({ actor_id: user.id, actor_role: user.role, action: "auth.mfa_disable", entity: "users", entity_id: user.id, ip: this.ip, user_agent: this.ua });
  }

  // ---------- refresh / logout ----------
  async refresh(token: string): Promise<TokenPair> {
    const sess = await Session.findOne({ refresh_token_hash: sha256Hex(token) });
    if (!sess) throw new HttpError(401, "invalid_refresh_token");
    if (sess.revoked_at) {
      if (sess.revoked_reason === "rotated") {   // an already-used token came back: theft suspected
        await this.revokeFamily(sess.family_id, "reuse_detected");
        await logEvent({ source: "auth", event_type: "refresh_token_reuse", severity: "high", ip: this.ip, user_id: sess.user_id, raw: { family_id: sess.family_id } });
      }
      throw new HttpError(401, "invalid_refresh_token");
    }
    if (sess.expires_at <= new Date()) throw new HttpError(401, "invalid_refresh_token");
    const user = await User.findById(sess.user_id);
    if (!user || user.status !== "active") throw new HttpError(401, "invalid_refresh_token");
    // atomic rotation: only one concurrent caller can flip the session from active to rotated
    const flipped = await Session.updateOne({ _id: sess.id, revoked_at: { $exists: false } }, { revoked_at: new Date(), revoked_reason: "rotated" });
    if (flipped.modifiedCount !== 1) throw new HttpError(401, "invalid_refresh_token");
    const { sess: next, refresh } = await this.newSession(user, sess.family_id);
    return this.pair(user, next, refresh);
  }

  async revokeFamily(familyId: string, reason: string): Promise<void> {
    await Session.updateMany({ family_id: familyId, revoked_at: { $exists: false } }, { revoked_at: new Date(), revoked_reason: reason });
  }

  async revokeUserSessions(userId: string, reason: string, exceptId?: string): Promise<void> {
    const q: Record<string, unknown> = { user_id: userId, revoked_at: { $exists: false } };
    if (exceptId) q._id = { $ne: exceptId };
    await Session.updateMany(q, { revoked_at: new Date(), revoked_reason: reason });
  }

  // ---------- passwords ----------
  async changePassword(user: Doc, current: string, next: string, keepSession: string): Promise<void> {
    if (!(await verifyPassword(user.password_hash, current))) throw new HttpError(400, "invalid_credentials");
    this.checkPolicy(next);
    user.password_hash = await hashPassword(next); user.password_changed_at = new Date();
    await user.save();
    await this.revokeUserSessions(user.id, "password_change", keepSession);
    if (PRIVILEGED.includes(user.role)) await recordAudit({ actor_id: user.id, actor_role: user.role, action: "auth.password_change", entity: "users", entity_id: user.id, ip: this.ip, user_agent: this.ua });
  }

  async forgot(email: string, log: (msg: string) => void): Promise<void> {
    const user = await User.findOne({ email: email.trim().toLowerCase(), status: "active" });
    if (!user) return;   // same response either way (no account enumeration)
    const token = newOpaqueToken();
    await PasswordReset.create({ user_id: user.id, token_hash: sha256Hex(token), expires_at: new Date(Date.now() + 3_600_000) });
    if (this.cfg.EMAIL_BACKEND === "console") log(`[MOCK EMAIL] password reset for ${user.email}: token=${token}`);   // dev only
  }

  async reset(token: string, next: string): Promise<void> {
    const pr = await PasswordReset.findOne({ token_hash: sha256Hex(token) });
    if (!pr || pr.used_at || pr.expires_at <= new Date()) throw new HttpError(400, "invalid_or_expired_token");
    this.checkPolicy(next);
    const used = await PasswordReset.updateOne({ _id: pr.id, used_at: { $exists: false } }, { used_at: new Date() });   // single use, even under a race
    if (used.modifiedCount !== 1) throw new HttpError(400, "invalid_or_expired_token");
    const user = await User.findById(pr.user_id);
    if (!user) throw new HttpError(400, "invalid_or_expired_token");
    user.password_hash = await hashPassword(next); user.failed_login_count = 0; user.locked_until = undefined; user.password_changed_at = new Date();
    await user.save();
    await this.revokeUserSessions(user.id, "password_change");
    if (PRIVILEGED.includes(user.role)) await recordAudit({ actor_id: user.id, actor_role: user.role, action: "auth.password_reset", entity: "users", entity_id: user.id, ip: this.ip, user_agent: this.ua });
  }
}
