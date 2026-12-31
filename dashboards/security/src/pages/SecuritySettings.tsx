import { Badge, Button, Card, ErrorState, Field, Input, Select, Spinner } from "@qatra/ui";
import { useEffect, useState } from "react";
import { ATTACK_AR, SEV_AR, api, useAct, useGet } from "../lib";

const NUM_LABELS: Record<string, string> = { http_min_confidence: "أدنى ثقة لنموذج HTTP", flow_min_confidence: "أدنى ثقة لنموذج الشبكة", brute_force_threshold: "عتبة تخمين كلمات المرور (محاولات)", brute_force_window_s: "نافذة التخمين (ثانية)",
  dos_rps: "حد الطلبات في الثانية لكل IP", auth_rate_limit: "حد طلبات /auth لكل 10 ثوانٍ", invalid_token_threshold: "عتبة التوكنات غير الصالحة (5 د)", sensor_jump_soil: "قفزة رطوبة التربة المسموحة (%)",
  sensor_jump_temp: "قفزة الحرارة المسموحة (°م)", sensor_jump_humidity: "قفزة الرطوبة الجوية (%)", sensor_jump_window_s: "نافذة القفزة (ثانية)", lock_minutes: "مدة قفل الحساب (دقيقة)",
  block_hours_brute_force: "حجب التخمين (ساعة)", block_hours_injection: "حجب الحقن (ساعة)", block_hours_scan: "حجب مسح المنافذ (ساعة)", block_hours_dos: "حجب DoS (ساعة)", rate_limit_minutes: "مدة تقييد المعدل (دقيقة)" };

function ChangePassword() {
  const [f, setF] = useState({ cur: "", next: "", again: "" });
  const save = useAct(() => api.post("/auth/password/change", { current_password: f.cur, new_password: f.next }), { ok: "تغيّرت كلمة المرور وأُلغيت جلساتك الأخرى", onDone: () => setF({ cur: "", next: "", again: "" }) });
  const mismatch = !!f.again && f.again !== f.next;
  return (
    <Card title="كلمة مرورك">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="الحالية"><Input dir="ltr" type="password" autoComplete="current-password" value={f.cur} onChange={(e) => setF({ ...f, cur: e.target.value })} /></Field>
        <Field label="الجديدة" hint="12 حرفاً على الأقل مع حروف كبيرة وصغيرة وأرقام"><Input dir="ltr" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
        <Field label="تأكيد الجديدة" error={mismatch ? "غير متطابقة" : null}><Input dir="ltr" type="password" autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} /></Field></div>
      <Button className="mt-3" variant="outline" disabled={!f.cur || !f.next || f.next !== f.again || save.isPending} onClick={() => save.mutate()}>تغيير كلمة المرور</Button>
    </Card>
  );
}

export default function SecuritySettings() {
  const r = useGet<{ settings: Record<string, any>; defaults: Record<string, any> }>([], "/security/settings");
  const [v, setV] = useState<Record<string, any>>({});
  const [allow, setAllow] = useState("");
  useEffect(() => { if (r.data) { setV(r.data.settings); setAllow((r.data.settings.admin_ip_allowlist ?? []).join("\n")); } }, [r.data]);
  const save = useAct(() => {
    const changed: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) if (k !== "mfa_required_super_admin" && JSON.stringify(val) !== JSON.stringify(r.data!.settings[k])) changed[k] = val;
    const list = allow.split(/[\s,]+/).filter(Boolean);
    if (JSON.stringify(list) !== JSON.stringify(r.data!.settings.admin_ip_allowlist)) changed.admin_ip_allowlist = list;
    return api.request("/security/settings", { method: "PUT", json: { values: changed } });
  }, { ok: "حُفظت الإعدادات", invalidate: ["/security/settings"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} />;
  const playbooks = Object.keys(r.data.defaults).filter((k) => k.startsWith("playbook."));
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="الحوكمة">إعدادات الأمن</h1><Button disabled={save.isPending} onClick={() => save.mutate()}>حفظ التغييرات</Button></div>
      <Card title="العتبات والمدد"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(NUM_LABELS).map(([k, label]) => <Field key={k} label={label}><Input dir="ltr" inputMode="decimal" value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value === "" ? "" : Number(e.target.value) })} /></Field>)}
        <Field label="أدنى خطورة للإشعار"><Select value={v.notify_min_severity ?? "high"} onChange={(e) => setV({ ...v, notify_min_severity: e.target.value })}>{["low", "medium", "high", "critical"].map((s) => <option key={s} value={s}>{SEV_AR[s]}</option>)}</Select></Field></div></Card>
      <Card title="الاستجابة التلقائية (Playbooks)"><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{playbooks.map((k) => {
        const name = k.slice(9);
        return <label key={k} className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5 text-sm dark:border-slate-800"><span>{ATTACK_AR[name] ?? name}</span>
          <input type="checkbox" aria-label={ATTACK_AR[name] ?? name} checked={!!v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} /></label>;
      })}</div></Card>
      <Card title="قائمة IP المسموحة للإدارة" actions={<Badge>لا تُحجب تلقائياً أبداً</Badge>}>
        <textarea aria-label="قائمة IP" className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950" dir="ltr" rows={4} placeholder="عنوان في كل سطر" value={allow} onChange={(e) => setAllow(e.target.value)} /></Card>
      <Card title="المصادقة الثنائية"><p className="text-sm">المصادقة الثنائية (TOTP) <b>إلزامية</b> لمشرف الأمن ولا يمكن تعطيلها من الواجهة.</p></Card>
      <ChangePassword />
    </div>
  );
}
