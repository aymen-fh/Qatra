import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, Pager, Select, Spinner, Table, ago } from "@qatra/ui";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { List, ROLE_AR, api, useAct, useGet } from "../lib";

const ST_AR: Record<string, [string, "green" | "red" | "gray"]> = { active: ["نشط", "green"], locked: ["مقفل", "red"], disabled: ["معطّل", "gray"] };

export default function Users() {
  const nav = useNavigate();
  const [role, setRole] = useState("");
  const [off, setOff] = useState(0);
  const [act, setAct] = useState<{ u: any; kind: "lock" | "unlock" | "disable" | "enable" } | null>(null);
  const [form, setForm] = useState<{ full_name: string; email: string; password: string } | null>(null);
  const r = useGet<List<any>>([], "/security/users", { role, limit: 25, offset: off });
  const run = useAct((a: { u: any; kind: string }) => api.post(`/security/users/${a.u.id}/${a.kind}`), { ok: "تم التنفيذ", invalidate: ["/security/users", "/security/overview"], onDone: () => setAct(null) });
  const create = useAct(() => api.post("/security/users", form), { ok: "أُنشئ حساب المشرف", invalidate: ["/security/users"], onDone: () => setForm(null) });
  const TXT = { lock: "قفل الحساب وإلغاء جلساته", unlock: "فتح الحساب", disable: "تعطيل حساب المشرف وإلغاء جلساته", enable: "إعادة تفعيل حساب المشرف" };
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الهوية والأجهزة">أمان المستخدمين</h1>
      <Card actions={<><Select aria-label="الدور" className="!w-auto !py-1.5" value={role} onChange={(e) => { setRole(e.target.value); setOff(0); }}><option value="">كل الأدوار</option>{Object.entries(ROLE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Button onClick={() => setForm({ full_name: "", email: "", password: "" })}>إنشاء مشرف</Button></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(u) => u.id} empty="لا يوجد مستخدمون" onRow={(u) => nav(`/users/${u.id}`)} cols={[
            { header: "الاسم", cell: (u) => u.full_name }, { header: "البريد / الهاتف", cell: (u) => <span dir="ltr">{u.email ?? u.phone ?? "—"}</span> }, { header: "الدور", cell: (u) => ROLE_AR[u.role] },
            { header: "الحالة", cell: (u) => <Badge tone={ST_AR[u.status][1]}>{ST_AR[u.status][0]}{u.locked_until ? " (مؤقت)" : ""}</Badge> }, { header: "MFA", cell: (u) => (u.mfa_enabled ? "✓" : "—") },
            { header: "آخر دخول", cell: (u) => ago(u.last_login_at) },
            { header: "", cell: (u) => u.role === "super_admin" ? null : (<div className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
              {u.status === "active" ? <Button variant="outline" onClick={() => setAct({ u, kind: "lock" })}>قفل</Button> : u.status === "locked" ? <Button variant="outline" onClick={() => setAct({ u, kind: "unlock" })}>فتح</Button> : null}
              {u.role === "admin" && (u.status === "disabled" ? <Button variant="outline" onClick={() => setAct({ u, kind: "enable" })}>تفعيل</Button> : <Button variant="ghost" onClick={() => setAct({ u, kind: "disable" })}>تعطيل</Button>)}</div>) }]} />
          <Pager total={r.data!.total} limit={25} offset={off} onChange={setOff} /></>)}
      </Card>
      {act && <Confirm title="تأكيد" danger={act.kind === "lock" || act.kind === "disable"} text={<>{TXT[act.kind]}: <b>{act.u.full_name}</b></>} busy={run.isPending} onConfirm={() => run.mutate(act)} onClose={() => setAct(null)} />}
      {form && <Modal title="إنشاء حساب مشرف" onClose={() => setForm(null)} footer={<><Button variant="outline" onClick={() => setForm(null)}>إلغاء</Button><Button disabled={create.isPending || !form.full_name || !form.email || !form.password} onClick={() => create.mutate()}>إنشاء</Button></>}>
        <div className="space-y-3"><Field label="الاسم الكامل"><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
          <Field label="البريد الإلكتروني"><Input dir="ltr" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="كلمة مرور مؤقتة" hint="12 حرفاً على الأقل مع حروف كبيرة وصغيرة وأرقام"><Input dir="ltr" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field></div></Modal>}
    </div>
  );
}
