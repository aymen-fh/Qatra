import { Badge, Button, Card, Confirm, ErrorState, Modal, Num, Spinner, Table, ago, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CASE_STATUS_AR, ROLE_AR, api, useAct, useGet } from "../lib";
import { Ip, LoginTable, Row, Sev } from "../parts";

type Kind = "lock" | "unlock" | "disable" | "enable" | "revoke-sessions" | "force-password-reset";
const TXT: Record<Kind, [string, string]> = { lock: ["قفل الحساب", "لن يقدر يدخل حتى تفتحه، وتُلغى جلساته الآن."], unlock: ["فتح الحساب", "يرجع الحساب نشطاً ويُصفَّر عداد المحاولات."], disable: ["تعطيل الحساب", "يُعطّل حساب المشرف وتُلغى جلساته."], enable: ["تفعيل الحساب", "يرجع حساب المشرف نشطاً."],
  "revoke-sessions": ["إلغاء كل الجلسات", "يُسجَّل خروجه من كل الأجهزة."], "force-password-reset": ["إعادة تعيين كلمة المرور", "كلمة المرور الحالية تتوقف فوراً، وتُلغى الجلسات، وتظهر لك كلمة مؤقتة مرة واحدة."] };
const ST: Record<string, [string, "green" | "red" | "gray"]> = { active: ["نشط", "green"], locked: ["مقفل", "red"], disabled: ["معطّل", "gray"] };

export default function UserDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const r = useGet<any>([], `/security/users/${id}`);
  const [ask, setAsk] = useState<Kind | null>(null);
  const [temp, setTemp] = useState<any>(null);
  const run = useAct((k: Kind) => api.post(`/security/users/${id}/${k}`), { ok: "تم التنفيذ", invalidate: ["/security/users", "/security/sessions", "/security/overview"], onDone: (x) => { setAsk(null); if (x?.temporary_password) setTemp(x); } });
  const end = useAct((s: string) => api.del(`/security/sessions/${s}`), { ok: "أُلغيت الجلسة", invalidate: ["/security/users", "/security/sessions"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل الحساب." onRetry={() => r.refetch()} />;
  const u = r.data, sup = u.role === "super_admin", tempLock = u.locked_until && new Date(u.locked_until) > new Date();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Link to="/users" className="text-sm text-brand-600">← المستخدمون</Link><h1 className="page-title" data-eyebrow="أمان المستخدمين">{u.full_name}</h1><Badge tone={ST[u.status][1]}>{ST[u.status][0]}</Badge><Badge tone="blue">{ROLE_AR[u.role]}</Badge>{tempLock && <Badge tone="red">مقفل مؤقتاً حتى {fmtDateTime(u.locked_until)}</Badge>}</div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="بيانات الأمان" className="lg:col-span-2">
          <Row k="الدخول بـ"><span dir="ltr">{u.email ?? u.phone}</span></Row><Row k="المصادقة الثنائية">{u.mfa_enabled ? <Badge tone="green">مفعّلة</Badge> : <Badge tone="amber">غير مفعّلة</Badge>}</Row>
          <Row k="آخر دخول">{u.last_login_at ? <>{fmtDateTime(u.last_login_at)} · <Ip ip={u.last_login_ip} /></> : "لم يدخل بعد"}</Row><Row k="محاولات فاشلة متتالية"><Num>{u.failed_login_count}</Num></Row>
          <Row k="آخر تغيير لكلمة المرور">{fmtDateTime(u.password_changed_at)}</Row><Row k="أُنشئ الحساب">{fmtDateTime(u.created_at)}{u.created_by_name && <> · {u.created_by_name}</>}</Row>
        </Card>
        <Card title="الإجراءات">
          {sup ? <p className="text-sm text-slate-500">حساب مشرف الأمن محمي: لا يُقفل ولا يُعاد تعيينه من الواجهة.</p> : <div className="grid gap-2">
            {u.status === "active" && !tempLock && <Button variant="outline" onClick={() => setAsk("lock")}>قفل الحساب</Button>}{(u.status === "locked" || tempLock) && <Button onClick={() => setAsk("unlock")}>فتح الحساب</Button>}
            <Button variant="outline" disabled={!u.sessions.length} onClick={() => setAsk("revoke-sessions")}>إلغاء كل الجلسات</Button><Button variant="outline" onClick={() => setAsk("force-password-reset")}>إعادة تعيين كلمة المرور</Button>
            {u.role === "admin" && (u.status === "disabled" ? <Button onClick={() => setAsk("enable")}>تفعيل الحساب</Button> : <Button variant="danger" onClick={() => setAsk("disable")}>تعطيل الحساب</Button>)}</div>}
        </Card>
      </div>
      <Card title="الجلسات النشطة"><Table rows={u.sessions as any[]} rowKey={(s) => s.id} empty="لا توجد جلسات" cols={[{ header: "العنوان", cell: (s) => <Ip ip={s.ip} /> }, { header: "الجهاز", cell: (s) => <span dir="ltr" className="block max-w-xs truncate text-xs" title={s.user_agent ?? ""}>{s.user_agent || "—"}</span> }, { header: "بدأت", cell: (s) => ago(s.created_at) }, { header: "تنتهي", cell: (s) => fmtDateTime(s.expires_at) },
        { header: "", cell: (s) => <Button variant="outline" disabled={end.isPending} onClick={() => end.mutate(s.id)}>إلغاء</Button> }]} /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="محاولات الدخول"><LoginTable rows={u.attempts} showWho={false} /></Card>
        <Card title="قضايا استهدفت الحساب"><Table rows={u.cases as any[]} rowKey={(c) => c.id} empty="لا توجد قضايا" onRow={(c) => nav(`/cases/${c.id}`)} cols={[{ header: "الرقم", cell: (c) => <Num>{c.case_number}</Num> }, { header: "الخطورة", cell: (c) => <Sev s={c.severity} /> }, { header: "الحالة", cell: (c) => CASE_STATUS_AR[c.status] }]} /></Card>
      </div>
      {ask && <Confirm title={TXT[ask][0]} danger={!["unlock", "enable"].includes(ask)} text={<><b>{u.full_name}</b>: {TXT[ask][1]}</>} busy={run.isPending} onConfirm={() => run.mutate(ask)} onClose={() => setAsk(null)} />}
      {temp && <Modal title="كلمة المرور المؤقتة" onClose={() => setTemp(null)} footer={<Button onClick={() => setTemp(null)}>تم الحفظ</Button>}>
        <p className="mb-2 text-sm text-amber-700 dark:text-amber-400">تُعرض مرة واحدة فقط. سلّمها لصاحب الحساب مباشرة واطلب منه تغييرها بعد الدخول.</p>
        <dl className="space-y-1 text-sm" dir="ltr"><div>login: <code>{temp.login}</code></div><div>password: <code className="select-all break-all">{temp.temporary_password}</code></div></dl></Modal>}
    </div>
  );
}
