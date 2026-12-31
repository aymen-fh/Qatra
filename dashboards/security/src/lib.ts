import { Api, errorMessage } from "@qatra/api-client";
import { fmtDateTime, useToast } from "@qatra/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const api = new Api("/api/v1");
export const ALLOWED = ["super_admin"] as const; // admins use the admin dashboard; farmers the mobile app

export const useGet = <T,>(key: unknown[], path: string, params?: Record<string, any>, opts: { refetchInterval?: number; enabled?: boolean } = {}) =>
  useQuery<T>({ queryKey: [path, params, ...key], queryFn: () => api.get<T>(path, params), ...opts });

export function useAct<A = void, R = any>(fn: (a: A) => Promise<R>, opts: { ok?: string; invalidate?: string[]; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (opts.ok) toast(opts.ok);
      opts.invalidate?.forEach((p) => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(p) }));
      opts.onDone?.(r);
    },
    onError: (e) => toast(errorMessage(e), "err"),
  });
}

export type List<T> = { total: number; items: T[] };
export const SEV_AR: Record<string, string> = { info: "معلومة", low: "منخفضة", medium: "متوسطة", high: "عالية", critical: "حرجة" };
export const sevTone = (s: string) => (s === "critical" || s === "high" ? "red" : s === "medium" ? "amber" : "gray") as "red" | "amber" | "gray";
export const ATTACK_AR: Record<string, string> = { normal: "طبيعي", sql_injection: "حقن SQL", xss: "XSS", suspicious_api: "طلب API مشبوه", port_scan: "مسح منافذ", dos: "حجب خدمة (DoS)", ddos: "حجب خدمة موزع (DDoS)",
  brute_force: "تخمين كلمات المرور", unauthorized_access: "وصول غير مصرح", sensor_tampering: "تلاعب بالحساسات" };
export const CASE_STATUS_AR: Record<string, string> = { open: "مفتوحة", investigating: "قيد التحقيق", contained: "تم الاحتواء", eradicated: "تم الاستئصال", recovered: "تمت الاستعادة", closed: "مغلقة", false_positive: "إيجابي كاذب" };
export const NEXT_STATUS: Record<string, string[]> = { open: ["investigating", "contained", "false_positive", "closed"], investigating: ["contained", "eradicated", "false_positive", "closed"],
  contained: ["eradicated", "investigating", "false_positive", "closed"], eradicated: ["recovered", "closed"], recovered: ["closed"], closed: [], false_positive: [] };
export const ACTION_AR: Record<string, string> = { block_ip: "حجب IP", unblock_ip: "فك حجب IP", lock_account: "قفل حساب", unlock_account: "فتح حساب", revoke_sessions: "إلغاء الجلسات", quarantine_device: "عزل جهاز",
  revoke_device_credentials: "سحب بيانات اعتماد الجهاز", rate_limit_ip: "تقييد معدل IP", notify: "إشعار" };
export const TRUST_AR: Record<string, string> = { pending: "بانتظار الاعتماد", approved: "معتمد", quarantined: "معزول", revoked: "مسحوب" };
export const EVIDENCE_KIND_AR: Record<string, string> = { api_log: "سجل API", app_log: "سجل التطبيق", gateway_log: "سجل البوابة", db_log: "سجل قاعدة البيانات", network_capture: "مدخلات الشبكة", user_info: "معلومات المستخدمين",
  device_info: "معلومات الأجهزة", timeline: "الخط الزمني", system_log: "سجل النظام", mqtt_log: "سجل MQTT", esp32_log: "سجل ESP32", other: "أخرى" };

/** Live security feed: subscribes to the `security` channel; reconnects with backoff. Returns a disposer. */
export function connectFeed(onMsg: (m: any) => void, onState?: (up: boolean) => void): () => void {
  let ws: WebSocket | null = null, stop = false, delay = 1000;
  const open = () => {
    const tok = api.accessToken;
    if (!tok || stop) return;
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?token=${encodeURIComponent(tok)}`);
    ws.onopen = () => { delay = 1000; onState?.(true); ws!.send(JSON.stringify({ subscribe: ["security"] })); };
    ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onclose = (e) => {
      onState?.(false);
      if (stop) return;
      const again = () => setTimeout(open, (delay = Math.min(delay * 2, 15000)));
      if (e.code === 4401) void api.refresh().finally(again); else again(); // expired token: renew it before reconnecting
    };
  };
  open();
  return () => { stop = true; ws?.close(); };
}

export const ROLE_AR: Record<string, string> = { farmer: "مزارع", admin: "مشرف", super_admin: "مشرف أمن" };
export const DETECTOR_AR: Record<string, string> = { rule: "قاعدة", signature: "توقيع", http_model: "نموذج HTTP", flow_model: "نموذج الشبكة" };
export const ACTION_STATUS_AR: Record<string, string> = { done: "تم", failed: "فشل", pending: "قيد التنفيذ", reverted: "تم التراجع" };
export const actionTone = (s: string) => (s === "done" ? "green" : s === "failed" ? "red" : "gray") as "green" | "red" | "gray";
export const REVERSIBLE = ["block_ip", "lock_account", "rate_limit_ip", "quarantine_device", "notify"];
export const CUSTODY_AR: Record<string, string> = { collected: "جُمع", sealed: "خُتم وشُفّر", viewed: "عُرض", downloaded: "نُزّل", verified: "فُحصت سلامته", exported: "صُدّر", transferred: "نُقل", decrypted: "فُك تشفيره" };
export const TIMELINE_AR: Record<string, string> = { detection: "كشف", action: "إجراء", evidence: "دليل", note: "ملاحظة", status_change: "تغيير حالة" };
export const SOURCE_AR: Record<string, string> = { api: "الواجهة API", app: "التطبيق", system: "النظام", mqtt: "MQTT", iot: "الأجهزة", gateway: "البوابة", network: "الشبكة", db: "قاعدة البيانات", auth: "المصادقة" };
const EVENTS: Record<string, string> = { login_failed: "دخول فاشل", login_success: "دخول ناجح", refresh_token_reuse: "إعادة استعمال رمز جلسة", mqtt_unknown_client: "جهاز MQTT غير معروف", mqtt_acl_denied: "رفض صلاحية MQTT", unauthorized_mqtt_client: "جهاز MQTT غير مصرح",
  revoked_gateway_attempt: "محاولة من بوابة مسحوبة", evidence_integrity_failure: "فشل سلامة دليل" };
export const eventAr = (t: string) => EVENTS[t] ?? (t.startsWith("ids_") ? `كشف: ${ATTACK_AR[t.slice(4)] ?? t.slice(4)}` : t);
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Response guide per attack type: MITRE ATT&CK technique and the steps an analyst should take after the automatic playbook ran. */
export const GUIDE: Record<string, { mitre: string; steps: string[] }> = {
  sql_injection: { mitre: "T1190 · Exploit Public-Facing Application", steps: ["راجع نص الطلب وحالة الرد: هل رُفض؟", "ابحث في سجل الطلبات عن طلبات أخرى من نفس العنوان", "تأكد أن الحقل المستهدف يمر على تحقق Zod", "افحص سجل التدقيق عن أي تغيير غير متوقع"] },
  xss: { mitre: "T1059.007 · JavaScript", steps: ["حدّد الحقل الذي أُرسل فيه السكربت", "تأكد أن القيمة لم تُخزَّن في قاعدة البيانات", "راجع جلسات المستخدمين الذين فتحوا الصفحة", "ألغِ الجلسات المشبوهة"] },
  suspicious_api: { mitre: "T1595 · Active Scanning", steps: ["راجع المسارات المطلوبة: هل بينها ملفات حساسة؟", "تأكد أن كل الردود 4xx", "احجب العنوان إذا استمر الفحص"] },
  port_scan: { mitre: "T1046 · Network Service Discovery", steps: ["راجع المنافذ المكشوفة على البوابة", "تأكد أن 8883 و443 فقط متاحان", "تابع العنوان بعد انتهاء الحجب"] },
  dos: { mitre: "T1499 · Endpoint Denial of Service", steps: ["راقب زمن استجابة الواجهة", "ارفع التقييد إلى حجب إذا استمر الفيض", "راجع حد الطلبات في إعدادات الأمن"] },
  ddos: { mitre: "T1498 · Network Denial of Service", steps: ["فعّل الحجب على مستوى nginx أو مزوّد الشبكة", "تأكد أن الري المحلي يعمل بدون السحابة", "وثّق العناوين المشاركة"] },
  brute_force: { mitre: "T1110 · Brute Force", steps: ["تأكد أنه لا يوجد دخول ناجح بعد المحاولات", "تواصل مع صاحب الحساب", "أعد تعيين كلمة المرور إذا كان هناك شك", "فعّل المصادقة الثنائية للحساب"] },
  unauthorized_access: { mitre: "T1078 · Valid Accounts", steps: ["حدّد الجهاز أو الجلسة المستعملة", "ألغِ الجلسات واسحب بيانات اعتماد الجهاز عند الشك", "راجع سجل التدقيق لنفس الفترة"] },
  sensor_tampering: { mitre: "T0856 · Spoof Reporting Message (ICS)", steps: ["قارن القراءة ببقية الحساسات في نفس المزرعة", "اعزل الجهاز إذا تكررت القراءة", "اطلب فحصاً ميدانياً للحساس", "أعد الري التلقائي بعد التأكد"] },
};

const WORDS: [RegExp, string][] = [[/blocked until/g, "محجوب حتى"], [/blocked permanently/g, "محجوب دائماً"], [/locked until/g, "مقفل حتى"], [/limited until/g, "مقيّد حتى"], [/protected_ip/g, "عنوان محمي لا يُحجب"], [/last_super_admin/g, "آخر مشرف أمن"], [/unknown_(user|device)/g, "غير موجود"],
  [/(\d+) sessions revoked/g, "أُلغيت $1 جلسة"], [/(\d+) credentials revoked/g, "سُحبت $1 بيانات اعتماد"], [/\bunblocked\b/g, "فُك الحجب"], [/\bunlocked\b/g, "فُتح الحساب"], [/\bquarantined\b/g, "عُزل الجهاز"], [/line switched to manual \(safe mode\)/g, "حُوّل الخط إلى الوضع اليدوي"]];
/** The API writes result/timeline text for the forensic record (stable English keys); this only changes how it reads on screen. */
export const human = (t?: string | null): string => {
  if (!t) return "—";
  let s = t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (d) => fmtDateTime(d));
  for (const [k, v] of Object.entries(ACTION_AR)) s = s.replace(new RegExp(`\\b${k}\\b`, "g"), v);
  for (const [k, v] of Object.entries(ACTION_STATUS_AR)) s = s.replace(`(${k})`, `(${v})`);
  for (const [k, v] of WORDS) s = s.replace(k, v);
  for (const [k, v] of Object.entries(EVIDENCE_KIND_AR)) s = s.replace(`(${k})`, `(${v})`);
  return s.replace(/^(rule|signature|http_model|flow_model): (\w+)/, (_m, d, l) => `${DETECTOR_AR[d]}: ${ATTACK_AR[l] ?? l}`);
};
