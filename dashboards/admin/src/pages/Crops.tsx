import { Badge, Button, Card, ErrorState, Field, Input, Modal, Num, Spinner, Table, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { api, useAct, useGet } from "../lib";

type Crop = Record<string, any> & { id: string; code: string; name_ar: string; name_en: string; is_active: boolean };
const NUM_FIELDS: [string, string][] = [["kc_ini", "Kc ini"], ["kc_mid_humid", "Kc mid (رطب)"], ["kc_mid_arid", "Kc mid (جاف)"], ["kc_end_humid", "Kc end (رطب)"], ["kc_end_arid", "Kc end (جاف)"],
  ["stage_ini_days", "أيام البداية"], ["stage_dev_days", "أيام النمو"], ["stage_mid_days", "أيام المنتصف"], ["stage_late_days", "أيام النهاية"], ["root_depth_min_m", "عمق الجذور الأدنى (م)"],
  ["root_depth_max_m", "عمق الجذور الأقصى (م)"], ["p_fraction", "كسر الاستنزاف p"], ["raw_fine", "RAW طينية (مم/م)"], ["raw_medium", "RAW متوسطة (مم/م)"], ["raw_coarse", "RAW رملية (مم/م)"]];

function CropForm({ crop, onClose }: { crop: Crop; onClose: () => void }) {
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(NUM_FIELDS.map(([k]) => [k, crop[k] == null ? "" : String(crop[k])])));
  const [text, setText] = useState({ name_ar: crop.name_ar, name_en: crop.name_en, notes: crop.notes ?? "", source: crop.source ?? "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = useAct((body: object) => api.patch(`/admin/crops/${crop.id}`, body), { ok: "تم حفظ معاملات المحصول", invalidate: ["/admin/crops"], onDone: onClose });
  const submit = () => {
    const e: Record<string, string> = {};
    const body: Record<string, unknown> = { ...text };
    for (const [k] of NUM_FIELDS) {
      if (f[k] === "") continue;
      const n = Number(f[k]);
      if (!Number.isFinite(n) || n < 0) e[k] = "رقم غير صالح";
      body[k] = n;
    }
    if (body.p_fraction !== undefined && !(Number(body.p_fraction) > 0 && Number(body.p_fraction) < 1)) e.p_fraction = "بين 0 و 1";
    if (Number(f.root_depth_min_m) > Number(f.root_depth_max_m)) e.root_depth_min_m = "أكبر من الحد الأقصى";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate(body);
  };
  return (
    <Modal title={`معاملات FAO: ${crop.name_ar}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="الاسم بالعربية"><Input value={text.name_ar} onChange={(e) => setText({ ...text, name_ar: e.target.value })} /></Field>
        <Field label="الاسم بالإنجليزية"><Input dir="ltr" value={text.name_en} onChange={(e) => setText({ ...text, name_en: e.target.value })} /></Field>
        {NUM_FIELDS.map(([k, label]) => <Field key={k} label={label} error={errs[k]}><Input dir="ltr" inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
      </div>
      <div className="mt-3 space-y-3">
        <Field label="المصدر"><Input value={text.source} onChange={(e) => setText({ ...text, source: e.target.value })} /></Field>
        <Field label="ملاحظات"><Input value={text.notes} onChange={(e) => setText({ ...text, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function Crops() {
  const r = useGet<{ items: Crop[] }>([], "/admin/crops");
  const [edit, setEdit] = useState<Crop | null>(null);
  const toggle = useAct((c: Crop) => api.patch(`/admin/crops/${c.id}`, { is_active: !c.is_active }), { ok: "تم تحديث حالة المحصول", invalidate: ["/admin/crops", "/admin/stats"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل الكتالوج." onRetry={() => r.refetch()} />;
  const active = r.data.items.filter((c) => c.is_active);
  const inactive = r.data.items.filter((c) => !c.is_active);
  const cols = (c: Crop) => [c];
  void cols;
  const mk = (rows: Crop[], empty: string) => (
    <Table rows={rows} rowKey={(c) => c.id} empty={empty} cols={[
      { header: "المحصول", cell: (c) => <span><b>{c.name_ar}</b> <span className="text-xs text-slate-500" dir="ltr">{c.name_en}</span></span> },
      { header: "Kc (ini → mid → end)", cell: (c) => <Num>{fmtNum(c.kc_ini, 2)} → {fmtNum(c.kc_mid_arid, 2)} → {fmtNum(c.kc_end_arid, 2)}</Num> },
      { header: "عمق الجذور (م)", cell: (c) => <Num>{fmtNum(c.root_depth_min_m, 2)}–{fmtNum(c.root_depth_max_m, 2)}</Num> }, { header: "p", cell: (c) => <Num>{fmtNum(c.p_fraction, 2)}</Num> },
      { header: "المصدر", cell: (c) => <span className="text-xs text-slate-500">{c.source ?? "—"}</span> },
      { header: "", cell: (c) => <div className="flex gap-1"><Button variant="ghost" onClick={() => setEdit(c)}>تعديل</Button><Button variant="outline" disabled={toggle.isPending} onClick={() => toggle.mutate(c)}>{c.is_active ? "تعطيل" : "تفعيل"}</Button></div> }]} />
  );
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الزراعة">كتالوج المحاصيل (FAO-24 / FAO-56)</h1>
      <Card title={<>المحاصيل المفعّلة <Badge tone="green">{active.length}</Badge></>}>{mk(active, "لا توجد محاصيل مفعّلة")}</Card>
      <Card title={<>محاصيل مرجعية غير مفعّلة <Badge>{inactive.length}</Badge></>}>
        <p className="mb-2 text-xs text-slate-500">مفعّل حالياً ما لديه أجهزة فعلية فقط. المحصول غير المفعّل لا يظهر للمزارع ولا يُرسل للبوابة ولا يمكن استخدامه لمنطقة.</p>
        {mk(inactive, "—")}
      </Card>
      {edit && <CropForm crop={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
