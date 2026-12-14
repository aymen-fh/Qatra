import { Api, errorMessage } from "@qatra/api-client";
import { useToast } from "@qatra/ui";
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
