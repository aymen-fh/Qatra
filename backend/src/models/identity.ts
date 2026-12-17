import mongoose, { type Model } from "mongoose";
const { model, models } = mongoose;
import { makeLogSchema, makeSchema, oneOf, ref, ROLES } from "./base.js";

const userSchema = makeSchema({
  full_name: { type: String, required: true, maxlength: 120 },
  email: { type: String, maxlength: 160, lowercase: true, trim: true },
  phone: { type: String, maxlength: 20 },                       // E.164, farmers sign up with it
  password_hash: { type: String, required: true },
  role: oneOf(ROLES, { required: true }),
  status: oneOf(["active", "locked", "disabled"], { default: "active" }),
  mfa_enabled: { type: Boolean, default: false },
  mfa_secret_enc: { type: String },                             // AES-256-GCM (base64), never returned by the API
  failed_login_count: { type: Number, default: 0 },
  locked_until: Date,
  last_login_at: Date,
  last_login_ip: String,
  preferred_lang: { type: String, default: "ar" },
  password_changed_at: Date,
  created_by: ref("User"),
  deleted_at: Date,
});
userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string" } } });
userSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: "string" } } });
// at least one identifier; super_admin must have MFA before the first login completes (same rules as the SQL CHECKs)
userSchema.pre("validate", function () {
  if (!this.email && !this.phone) throw new Error("email_or_phone_required");
  if (this.role === "super_admin" && !this.mfa_enabled && this.last_login_at) throw new Error("super_admin_requires_mfa");
});
export const User: Model<any> = models.User ?? model("User", userSchema);

export const Session: Model<any> = models.Session ?? model("Session", makeSchema({
  user_id: ref("User", { required: true, index: true }),
  refresh_token_hash: { type: String, required: true, unique: true },
  family_id: { type: String, required: true, index: true },      // one family per login; a replayed rotated token revokes the whole family
  ip: String, user_agent: String,
  expires_at: { type: Date, required: true },
  revoked_at: Date, revoked_reason: String,
}));

export const LoginAttempt: Model<any> = models.LoginAttempt ?? model("LoginAttempt", makeLogSchema({
  email_tried: String, user_id: ref("User"), ip: { type: String, required: true, index: true },
  user_agent: String, success: { type: Boolean, required: true }, failure_reason: String,
}));

export const PasswordReset: Model<any> = models.PasswordReset ?? model("PasswordReset", makeLogSchema({
  user_id: ref("User", { required: true }), token_hash: { type: String, required: true, unique: true },
  expires_at: { type: Date, required: true }, used_at: Date,
}));

export const PushToken: Model<any> = models.PushToken ?? model("PushToken", makeSchema({
  user_id: ref("User", { required: true, index: true }),
  token: { type: String, required: true, unique: true },
  platform: oneOf(["android", "ios", "web"], { required: true }),
}));
