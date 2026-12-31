import { Badge, Button, Card, ErrorState, Field, Input, Modal, Num, Pager, Spinner, Table, ago, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { List, PHONE, api, useAct, useGet } from "../lib";
import { FarmForm, type Farm } from "./Farms";

type Farmer = { id: string; full_name: string; email?: string | null; phone?: string | null; status: string; farms: number; last_login_at?: string; self_signup?: boolean };
const PW = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/;

function FarmerForm({ farmer, onClose }: { farmer?: Farmer; onClose: () => void }) {
  const nav = useNavigate();
  const [f, setF] = useState({ full_name: farmer?.full_name ?? "", email: farmer?.email ?? "", phone: farmer?.phone ?? "", password: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = useAct(() => farmer ? api.patch(`/admin/users/${farmer.id}`, { full_name: f.full_name, ...(f.phone.trim() ? { phone: f.phone.trim() } : {}) }) : api.post("/admin/users", { ...f, email: f.email.trim() || null, phone: f.phone.trim() || null }),
    { ok: farmer ? "تم الحفظ" : "تمت إضافة المزارع", invalidate: ["/admin/users", "/admin/stats"], onDone: (r) => { onClose(); if (!farmer) nav(`/farmers/${r.id}`); } });
  const submit = () => {
    const e: Record<string, string> = {};
    if (f.full_name.trim().length < 2) e.full_name = "الاسم مطلوب";
    const phone = f.phone.replace(/[\s\-()]/g, "");
    if (!phone && !farmer) e.phone = "رقم الهاتف مطلوب: المزارع يدخل به إلى التطبيق";
    else if (phone && !PHONE.test(phone)) e.phone = "رقم هاتف غير صالح (مثال: 0912345678)";
    if (!farmer && f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email)) e.email = "بريد إلكتروني غير صالح";
    if (!farmer && !PW.test(f.password)) e.password = "12 حرفاً على الأقل مع حرف كبير وصغير ورقم";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title={farmer ? "تعديل مزارع" : "إضافة مزارع"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="space-y-3">
        <Field label="الاسم الكامل" error={errs.full_name}><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="رقم الهاتف" error={errs.phone} hint="يدخل به المزارع إلى التطبيق."><Input dir="ltr" inputMode="tel" placeholder="0912345678" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        {!farmer && <Field label="البريد الإلكتروني (اختياري)" error={errs.email}><Input dir="ltr" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>}
        {!farmer && <Field label="كلمة مرور مبدئية" error={errs.password} hint="يسلّمها المشرف للمزارع، ويغيّرها من التطبيق."><Input dir="ltr" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>}
      </div>
    </Modal>
  );
}

export function Farmers() {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState<Farmer | "new" | null>(null);
  const nav = useNavigate();
  const r = useGet<List<Farmer>>([], "/admin/users", { q, limit: 20, offset });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="page-title" data-eyebrow="الإدارة">المزارعون</h1><Button onClick={() => setEdit("new")}>+ إضافة مزارع</Button></div>
      <Card>
        <div className="mb-3 max-w-xs"><Input placeholder="بحث بالاسم أو الهاتف أو البريد" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} aria-label="بحث" /></div>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل المزارعين." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(u) => u.id} onRow={(u) => nav(`/farmers/${u.id}`)} empty="لا يوجد مزارعون" cols={[
            { header: "الاسم", cell: (u) => <span className="flex items-center gap-2"><b>{u.full_name}</b>{u.self_signup && <Badge tone="blue">سجّل من التطبيق</Badge>}</span> },
            { header: "الهاتف", cell: (u) => <span dir="ltr">{u.phone ?? "—"}</span> }, { header: "البريد", cell: (u) => <span dir="ltr">{u.email ?? "—"}</span> },
            { header: "المزارع", cell: (u) => <Num>{u.farms}</Num> },
            { header: "الحالة", cell: (u) => <Badge tone={u.status === "active" ? "green" : "red"}>{u.status === "active" ? "نشط" : u.status === "locked" ? "مقفل" : "معطّل"}</Badge> },
            { header: "آخر دخول", cell: (u) => ago(u.last_login_at) }, { header: "", cell: (u) => <Button variant="ghost" onClick={(e) => { e.stopPropagation(); setEdit(u); }}>تعديل</Button> }]} />
          <Pager total={r.data!.total} limit={20} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
      <p className="text-xs text-slate-500">المزارعون يستطيعون أيضاً إنشاء حساباتهم بأنفسهم من التطبيق برقم الهاتف. قفل الحسابات وتعطيلها من صلاحيات مسؤول الأمن.</p>
      {edit && <FarmerForm farmer={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** One user with all of their farms: the place to add as many farms as they own. */
export function FarmerDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const u = useGet<Farmer>([], `/admin/users/${id}`);
  const farms = useGet<List<Farm>>([], "/admin/farms", { owner_id: id, limit: 200 });
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  if (u.isLoading) return <Spinner />;
  if (u.isError || !u.data) return <ErrorState text="تعذّر تحميل بيانات المزارع." onRetry={() => u.refetch()} />;
  const f = u.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><Link to="/farmers" className="text-sm text-brand-600">← المزارعون</Link><h1 className="page-title" data-eyebrow="مزارع">{f.full_name}</h1>
          <p className="text-sm text-slate-500"><span dir="ltr">{f.phone ?? f.email ?? "—"}</span> · آخر دخول: {f.last_login_at ? ago(f.last_login_at) : "لم يدخل بعد"}</p></div>
        <div className="flex gap-2"><Button variant="outline" onClick={() => setEdit(true)}>تعديل البيانات</Button><Button onClick={() => setAdding(true)}>+ إضافة مزرعة</Button></div>
      </div>
      {farms.isLoading ? <Spinner /> : farms.isError ? <ErrorState text="تعذّر تحميل المزارع." onRetry={() => farms.refetch()} /> : !farms.data!.items.length
        ? <Card><p className="py-6 text-center text-sm text-slate-500">لا توجد مزارع لهذا المزارع بعد. أضف أول مزرعة وستظهر في تطبيقه.</p></Card>
        : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{farms.data!.items.map((x) => (
          <Card key={x.id} title={x.name}>
            <p className="text-sm text-slate-500">{x.location_text ?? "بلا موقع"}</p>
            <p className="my-3 text-sm">خطوط الري: <b><Num>{x.lines}</Num></b> · المساحة: <b><Num>{fmtNum(x.area_m2)}</Num></b> م²</p>
            <Button variant="outline" className="w-full" onClick={() => nav(`/farms/${x.id}`)}>فتح المزرعة</Button>
          </Card>))}</div>}
      {edit && <FarmerForm farmer={f} onClose={() => setEdit(false)} />}
      {adding && <FarmForm ownerId={f.id} onClose={() => setAdding(false)} />}
    </div>
  );
}
