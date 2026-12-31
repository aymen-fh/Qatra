/** Small fetch client shared by both dashboards.
 *  - access token lives in memory only (never localStorage); refresh token is an httpOnly SameSite=Strict cookie set by the API (X-Client: web)
 *  - one in-flight refresh at a time; a 401 triggers a single refresh + retry, then `onSessionEnd`
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, public body?: unknown) {
    super(code);
  }
}

export interface Principal { id: string; full_name: string; email: string; role: "farmer" | "admin" | "super_admin"; mfa_enabled: boolean }
export type LoginResult = { kind: "ok" } | { kind: "mfa"; mfaToken: string; setupRequired: boolean };

const MESSAGES: Record<string, string> = {
  invalid_credentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
  invalid_token: "انتهت الجلسة، سجّل الدخول من جديد.",
  not_authenticated: "انتهت الجلسة، سجّل الدخول من جديد.",
  forbidden: "ليس لديك صلاحية لهذا الإجراء.",
  not_found: "العنصر غير موجود.",
  email_exists: "هذا البريد مستخدم بالفعل.",
  phone_exists: "رقم الهاتف مستخدم بالفعل.",
  invalid_phone: "رقم هاتف غير صالح.",
  phone_required: "رقم الهاتف مطلوب.",
  device_exists: "الجهاز (MAC أو المعرّف) مسجّل مسبقاً.",
  crop_in_use: "لا يمكن تعطيل محصول تستخدمه خطوط ري حالياً.",
  unknown_crop: "المحصول غير مفعّل في الكتالوج.",
  unknown_owner: "المالك يجب أن يكون مزارعاً.",
  unknown_farm: "المزرعة غير موجودة.",
  unknown_line: "خط الري غير موجود.",
  confirmation_required: "يلزم تأكيد العملية.",
  line_off: "خط الري متوقف.",
  already_irrigating: "الري جارٍ بالفعل في هذا الخط.",
  not_irrigating: "لا يوجد ري جارٍ.",
  flow_rate_unknown: "معدل تدفق خط الري غير معروف.",
  exceeds_max_runtime: "المدة تتجاوز الحد الأقصى المسموح للخط.",
  too_soon: "انتظر لحظات قبل إرسال أمر جديد.",
  too_many_commands: "تجاوزت الحد المسموح من الأوامر في الساعة.",
  training_already_queued: "توجد مهمة تدريب قيد الانتظار.",
  model_has_no_file: "هذا النموذج بلا ملف موثّق، لا يمكن تفعيله.",
  invalid_range: "النطاق الزمني غير صالح.",
  root_depth_range: "عمق الجذور الأدنى يجب ألا يتجاوز الأقصى.",
  invalid_days: "أيام الأسبوع غير صالحة.",
  fixed_schedule_needs_days_start_and_duration_or_volume: "الجدول الثابت يحتاج أياماً ووقت بدء ومدة أو حجماً (واحداً فقط).",
  protected_ip: "هذا العنوان محمي (loopback أو ضمن القائمة المسموحة).",
  cannot_block_own_ip: "لا يمكن حجب عنوانك الحالي.",
  invalid_ip: "عنوان IP غير صالح.",
  invalid_status_transition: "لا يمكن الانتقال إلى هذه الحالة من الحالة الحالية.",
  last_super_admin: "لا يمكن قفل آخر مشرف أمن.",
  device_not_approved: "اعتمد الجهاز أولاً.",
  device_revoked: "الجهاز مسحوب نهائياً؛ يُستبدل بجهاز جديد.",
  assignee_must_be_super_admin: "المكلَّف يجب أن يكون مشرف أمن.",
  only_admin_accounts: "هذا الإجراء لحسابات المشرفين فقط.",
  cannot_lock_super_admin: "لا يمكن قفل حساب مشرف أمن.",
  use_logout_for_own_sessions: "لإنهاء جلستك استعمل تسجيل الخروج.",
  cannot_reset_super_admin: "حساب مشرف الأمن لا يُعاد تعيينه من هنا؛ يغيّر كلمة مروره بنفسه.",
  not_reversible: "لا يمكن التراجع عن هذا الإجراء.",
  "integrity_failure:cipher_hash_mismatch": "فشل فحص السلامة: الملف المشفّر تغيّر.",
  integrity_failure: "فشل فحص السلامة.",
  weak_password: "كلمة المرور ضعيفة.",
  line_name_exists: "اسم خط الري مستخدم في هذه المزرعة.",
  line_id_required: "اختر خط الري.",
  irrigation_in_progress: "الري جارٍ؛ أوقفه أولاً.",
  no_valve_or_pump: "لا يوجد صمام أو مضخة لهذا الخط.",
  farm_has_no_gateway: "لا يوجد خادم (بوابة) مسجّل لهذه المزرعة.",
  unknown_soil_type: "نوع التربة غير معروف.",
  invalid_code: "رمز التحقق غير صحيح.",
  invalid_credentials_or_code: "بيانات الدخول أو الرمز غير صحيحة.",
  too_many_requests: "طلبات كثيرة؛ حاول بعد قليل.",
  network: "تعذّر الاتصال بالخادم.",
};
export const errorMessage = (e: unknown): string => {
  if (e instanceof ApiError) {
    if (e.status === 422 && e.code === "validation_error") return "بيانات غير صالحة، راجع الحقول.";
    if (e.code.startsWith("integrity_failure")) return "فشل فحص سلامة الدليل: تم رفض العملية وتسجيلها.";
    return MESSAGES[e.code] ?? (e.status >= 500 ? "خطأ في الخادم." : "تعذّر إتمام العملية.");
  }
  return MESSAGES.network;
};

type Listener = () => void;

export class Api {
  private token: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private listeners = new Set<Listener>();
  user: Principal | null = null;
  /** For the WebSocket handshake only (browsers cannot set headers on WS). Never persisted. */
  get accessToken() { return this.token; }
  constructor(private base = "/api/v1") {}

  onChange(l: Listener) { this.listeners.add(l); return () => this.listeners.delete(l); }
  private emit() { this.listeners.forEach((l) => l()); }

  private async raw(path: string, init: RequestInit & { json?: unknown; auth?: boolean } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("X-Client", "web");
    if (init.json !== undefined) headers.set("Content-Type", "application/json");
    if (init.auth !== false && this.token) headers.set("Authorization", `Bearer ${this.token}`);
    try {
      return await fetch(this.base + path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body, credentials: "same-origin" });
    } catch {
      throw new ApiError(0, "network");
    }
  }

  private async toError(r: Response): Promise<ApiError> {
    let body: any = null;
    try { body = await r.json(); } catch { /* empty */ }
    const d = body?.detail;
    const code = typeof d === "string" ? d : d?.error ?? (Array.isArray(d) ? "validation_error" : "error");
    return new ApiError(r.status, code, body);
  }

  async request<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
    let r = await this.raw(path, init);
    if (r.status === 401 && path !== "/auth/refresh" && path !== "/auth/login") {
      if (await this.refresh()) r = await this.raw(path, init);
    }
    if (!r.ok) {
      const err = await this.toError(r);
      if (r.status === 401) this.end();
      throw err;
    }
    if (r.status === 204) return undefined as T;
    const ct = r.headers.get("content-type") ?? "";
    return (ct.includes("json") ? r.json() : r.text()) as Promise<T>;
  }

  get<T = any>(path: string, params?: Record<string, string | number | boolean | undefined | null>) {
    const q = params ? Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&") : "";
    return this.request<T>(path + (q ? `?${q}` : ""));
  }
  post<T = any>(path: string, json?: unknown) { return this.request<T>(path, { method: "POST", json: json ?? {} }); }
  patch<T = any>(path: string, json: unknown) { return this.request<T>(path, { method: "PATCH", json }); }
  del<T = any>(path: string) { return this.request<T>(path, { method: "DELETE" }); }

  /** Downloads a protected file (CSV/PDF) with the in-memory token. */
  async download(path: string, filename: string) {
    let r = await this.raw(path);
    if (r.status === 401 && (await this.refresh())) r = await this.raw(path);
    if (!r.ok) throw await this.toError(r);
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /** POST that returns a file (evidence download needs a mandatory reason, so it cannot be a GET link). */
  async downloadPost(path: string, json: unknown, filename: string) {
    let r = await this.raw(path, { method: "POST", json });
    if (r.status === 401 && (await this.refresh())) r = await this.raw(path, { method: "POST", json });
    if (!r.ok) throw await this.toError(r);
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  refresh(): Promise<boolean> {
    this.refreshing ??= (async () => {
      try {
        const r = await this.raw("/auth/refresh", { method: "POST", json: {}, auth: false });
        if (!r.ok) return false;
        this.token = (await r.json()).access_token;
        return true;
      } catch { return false; } finally { setTimeout(() => (this.refreshing = null), 0); }
    })();
    return this.refreshing;
  }

  private end() { this.token = null; this.user = null; this.emit(); }

  private async finish(allowed: Principal["role"][]): Promise<void> {
    const me = await this.get<Principal>("/auth/me");
    if (!allowed.includes(me.role)) { await this.post("/auth/logout", { all_devices: false }).catch(() => {}); this.end(); throw new ApiError(403, "forbidden"); }
    this.user = me;
    this.emit();
  }

  async login(email: string, password: string, allowed: Principal["role"][]): Promise<LoginResult> {
    const r = await this.raw("/auth/login", { method: "POST", json: { email, password }, auth: false });
    if (!r.ok) throw await this.toError(r);
    const b = await r.json();
    if (b.mfa_required || b.mfa_setup_required) return { kind: "mfa", mfaToken: b.mfa_token, setupRequired: !!b.mfa_setup_required };
    this.token = b.access_token;
    await this.finish(allowed);
    return { kind: "ok" };
  }

  async verifyMfa(mfaToken: string, code: string, allowed: Principal["role"][]) {
    const r = await this.raw("/auth/mfa/verify", { method: "POST", json: { mfa_token: mfaToken, code }, auth: false });
    if (!r.ok) throw await this.toError(r);
    this.token = (await r.json()).access_token;
    await this.finish(allowed);
  }

  /** First login of an account that must use MFA: get a TOTP secret with the short-lived mfa token. */
  async setupMfa(mfaToken: string): Promise<{ secret: string; otpauth_uri: string }> {
    const r = await this.raw("/auth/mfa/setup", { method: "POST", json: {}, auth: false, headers: { Authorization: `Bearer ${mfaToken}` } });
    if (!r.ok) throw await this.toError(r);
    return r.json();
  }

  /** Confirms the first code from the authenticator app; this also finishes the login. */
  async enableMfa(mfaToken: string, code: string, allowed: Principal["role"][]) {
    const r = await this.raw("/auth/mfa/enable", { method: "POST", json: { code }, auth: false, headers: { Authorization: `Bearer ${mfaToken}` } });
    if (!r.ok) throw await this.toError(r);
    this.token = (await r.json()).access_token;
    await this.finish(allowed);
  }

  /** Restores a session after a page reload from the refresh cookie. */
  async restore(allowed: Principal["role"][]): Promise<boolean> {
    if (!(await this.refresh())) return false;
    try { await this.finish(allowed); return true; } catch { return false; }
  }

  async logout() {
    try { await this.post("/auth/logout", { all_devices: false }); } catch { /* ignore */ }
    this.end();
  }
}

export { devLogin, devSkip, totp } from "./devSkip";
