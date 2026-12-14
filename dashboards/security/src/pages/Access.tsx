import { Badge, Button, Card, Confirm, ErrorState, Num, Pager, Spinner, Table, ago, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { List, api, useAct, useGet } from "../lib";

const FAIL_AR: Record<string, string> = { bad_password: "كلمة مرور خاطئة", unknown_user: "حساب غير موجود", locked: "الحساب مقفل", status_locked: "الحساب مقفل", status_disabled: "الحساب معطّل", mfa_invalid: "رمز تحقق خاطئ" };

export default function Access() {
  const [off, setOff] = useState(0);
  const [offS, setOffS] = useState(0);
  const [failed, setFailed] = useState(true);
  const [rev, setRev] = useState<any>(null);
  const la = useGet<List<any>>([], "/security/login-attempts", { limit: 20, offset: off, success: failed ? false : undefined }, { refetchInterval: 20_000 });
  const ss = useGet<List<any>>([], "/security/sessions", { limit: 20, offset: offS });
  const revoke = useAct((id: string) => api.del(`/security/sessions/${id}`), { ok: "أُلغيت الجلسة", invalidate: ["/security/sessions", "/security/overview"], onDone: () => setRev(null) });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الهوية والأجهزة">الدخول والجلسات</h1>
      <Card title="محاولات تسجيل الدخول" actions={<Button variant={failed ? "primary" : "outline"} onClick={() => { setFailed(!failed); setOff(0); }}>{failed ? "الفاشلة فقط" : "الكل"}</Button>}>
        {la.isLoading ? <Spinner /> : la.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => la.refetch()} /> : (<>
          <Table rows={la.data!.items} rowKey={(a) => String(a.id)} empty="لا توجد محاولات" cols={[
            { header: "البريد / الهاتف", cell: (a) => <span dir="ltr">{a.email_tried}</span> }, { header: "العنوان", cell: (a) => <Num>{a.ip ?? "—"}</Num> },
            { header: "النتيجة", cell: (a) => (a.failure_reason === "register" ? <Badge tone="blue">حساب جديد من التطبيق</Badge> : a.success ? <Badge tone="green">نجاح</Badge> : <Badge tone="red">{FAIL_AR[a.failure_reason] ?? a.failure_reason ?? "فشل"}</Badge>) }, { header: "الوقت", cell: (a) => ago(a.created_at) }]} />
          <Pager total={la.data!.total} limit={20} offset={off} onChange={setOff} /></>)}
      </Card>
      <Card title="الجلسات النشطة">
        {ss.isLoading ? <Spinner /> : ss.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => ss.refetch()} /> : (<>
          <Table rows={ss.data!.items} rowKey={(s) => s.id} empty="لا توجد جلسات" cols={[
            { header: "المستخدم", cell: (s) => <span dir="ltr">{s.email}</span> }, { header: "الدور", cell: (s) => s.role }, { header: "العنوان", cell: (s) => <Num>{s.ip ?? "—"}</Num> },
            { header: "بدأت", cell: (s) => fmtDateTime(s.created_at) }, { header: "", cell: (s) => <Button variant="outline" onClick={() => setRev(s)}>إلغاء</Button> }]} />
          <Pager total={ss.data!.total} limit={20} offset={offS} onChange={setOffS} /></>)}
      </Card>
      {rev && <Confirm title="إلغاء الجلسة" danger text={<>سيُسجَّل خروج <span dir="ltr">{rev.email}</span> من هذا الجهاز.</>} busy={revoke.isPending} onConfirm={() => revoke.mutate(rev.id)} onClose={() => setRev(null)} />}
    </div>
  );
}
