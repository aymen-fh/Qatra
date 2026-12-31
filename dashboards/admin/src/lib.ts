import { Api, errorMessage } from "@qatra/api-client";
import { useToast } from "@qatra/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const api = new Api("/api/v1");
export const ALLOWED = ["admin"] as const; // super_admin uses the security dashboard; farmers use the mobile app

export const useGet = <T,>(key: unknown[], path: string, params?: Record<string, any>, opts: { refetchInterval?: number; enabled?: boolean } = {}) =>
  useQuery<T>({ queryKey: [path, params, ...key], queryFn: () => api.get<T>(path, params), ...opts });

/** Mutation with a success toast, an Arabic error toast and cache invalidation of the listed path prefixes. */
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

export const MODE_AR: Record<string, string> = { auto: "تلقائي", manual: "يدوي", off: "متوقف" };
export const DECISION_AR: Record<string, string> = { no_need: "لا تحتاج ري", within_hours: "تحتاج ري قريباً", immediate: "تحتاج ري فوري", postpone_rain: "تأجيل بسبب المطر" };
export const TRIGGER_AR: Record<string, string> = { ai: "الذكاء الاصطناعي", schedule: "جدول", threshold: "عتبة", manual: "يدوي", emergency_stop: "إيقاف طارئ" };
export const STATUS_AR: Record<string, string> = { queued: "بانتظار الإرسال", running: "جارٍ", completed: "مكتمل", aborted: "أُوقف", failed: "فشل" };
export const TRUST_AR: Record<string, string> = { pending: "بانتظار الاعتماد", approved: "معتمد", quarantined: "معزول", revoked: "مسحوب" };
export const SEVERITY_AR: Record<string, string> = { info: "معلومة", low: "منخفضة", medium: "متوسطة", high: "عالية", critical: "حرجة" };
export const SOIL_AR: Record<string, string> = { fine: "طينية", medium: "متوسطة", coarse: "رملية" };
export const METHOD_AR: Record<string, string> = { drip: "تنقيط", sprinkler: "رش", surface: "سطحي" };
export const DAYS_AR = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
export type List<T> = { total: number; items: T[] };
export const PHONE = /^(0?9\d{8}|(\+|00)?2189\d{8}|\+[1-9]\d{7,14})$/;

/** Stops the running irrigation of one or more lines. */
export const useStop = () => useAct((ids: string[]) => Promise.all(ids.map((id) => api.post(`/admin/lines/${id}/stop`))), { ok: "تم إرسال أمر الإيقاف", invalidate: ["/admin/farms", "/admin/lines", "/admin/irrigation"] });
