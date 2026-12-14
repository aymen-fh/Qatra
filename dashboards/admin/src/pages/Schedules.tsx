import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, Select, Spinner, Table } from "@qatra/ui";
import { useState } from "react";
import { DAYS_AR, List, api, useAct, useGet } from "../lib";

type Sched = { id: string; zone_id: string; kind: string; days_of_week?: number[]; start_time?: string; duration_min?: number; volume_l?: number; enabled: boolean };
const KIND: Record<string, string> = { ai: "ذكي", fixed: "ثابت", threshold: "عتبة" };

function Form({ zones, onClose }: { zones: { id: string; name: string }[]; onClose: () => void }) {
  const [f, setF] = useState({ zone_id: "", kind: "fixed", days: [0, 2, 4] as number[], start_time: "06:00", mode: "duration", amount: "20" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = useAct(() => api.post("/admin/schedules", { zone_id: f.zone_id, kind: f.kind, days_of_week: f.kind === "fixed" ? f.days : null, start_time: f.kind === "fixed" ? f.start_time : null,
    duration_min: f.kind === "fixed" && f.mode === "duration" ? Number(f.amount) : null, volume_l: f.kind === "fixed" && f.mode === "volume" ? Number(f.amount) : null }), { ok: "تمت إضافة الجدول", invalidate: ["/admin/schedules"], onDone: onClose });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.zone_id) e.zone_id = "اختر المنطقة";
    if (f.kind === "fixed") {
      if (!f.days.length) e.days = "اختر يوماً واحداً على الأقل";
      if (!(Number(f.amount) > 0)) e.amount = "قيمة غير صالحة";
    }
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title="إضافة جدول ري" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="space-y-3">
        <Field label="المنطقة" error={errs.zone_id}><Select value={f.zone_id} onChange={(e) => setF({ ...f, zone_id: e.target.value })}><option value="">— اختر —</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select></Field>
        <Field label="النوع"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="fixed">ثابت (أيام ووقت)</option><option value="ai">ذكي (قرار النموذج)</option><option value="threshold">عتبة رطوبة</option></Select></Field>
        {f.kind === "fixed" && (<>
          <Field label="الأيام" error={errs.days}><div className="flex flex-wrap gap-2">{DAYS_AR.map((d, i) => (
            <label key={d} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={f.days.includes(i)} onChange={() => setF({ ...f, days: f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i].sort() })} />{d}</label>))}</div></Field>
          <Field label="وقت البدء"><Input dir="ltr" type="time" value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="يُحدَّد بـ"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="duration">المدة (دقيقة)</option><option value="volume">الحجم (لتر)</option></Select></Field>
            <Field label="القيمة" error={errs.amount}><Input dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field></div>
        </>)}
      </div>
    </Modal>
  );
}

export default function Schedules() {
  const s = useGet<{ items: Sched[] }>([], "/admin/schedules");
  const z = useGet<List<{ id: string; name: string }>>([], "/admin/zones", { limit: 200 });
  const [add, setAdd] = useState(false);
  const [del, setDel] = useState<Sched | null>(null);
  const toggle = useAct((x: Sched) => api.patch(`/admin/schedules/${x.id}`, { enabled: !x.enabled }), { invalidate: ["/admin/schedules"] });
  const rm = useAct((id: string) => api.del(`/admin/schedules/${id}`), { ok: "تم حذف الجدول", invalidate: ["/admin/schedules"], onDone: () => setDel(null) });
  const zname = (id: string) => z.data?.items.find((x) => x.id === id)?.name ?? "—";
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="البنية التحتية">جداول الري</h1><Button onClick={() => setAdd(true)}>+ إضافة جدول</Button></div>
      <Card>
        {s.isLoading ? <Spinner /> : s.isError ? <ErrorState text="تعذّر تحميل الجداول." onRetry={() => s.refetch()} /> : <Table rows={s.data!.items} rowKey={(x) => x.id} empty="لا توجد جداول" cols={[
          { header: "المنطقة", cell: (x) => <b>{zname(x.zone_id)}</b> }, { header: "النوع", cell: (x) => KIND[x.kind] },
          { header: "الأيام", cell: (x) => x.days_of_week?.map((d) => DAYS_AR[d]).join("، ") ?? "—" }, { header: "الوقت", cell: (x) => <span dir="ltr">{x.start_time ?? "—"}</span> },
          { header: "الكمية", cell: (x) => (x.duration_min ? `${x.duration_min} دقيقة` : x.volume_l ? `${x.volume_l} لتر` : "—") },
          { header: "الحالة", cell: (x) => <button onClick={() => toggle.mutate(x)} aria-label="تبديل التفعيل"><Badge tone={x.enabled ? "green" : "gray"}>{x.enabled ? "مفعّل" : "متوقف"}</Badge></button> },
          { header: "", cell: (x) => <Button variant="ghost" onClick={() => setDel(x)}>حذف</Button> }]} />}
      </Card>
      <p className="text-xs text-slate-500">الجداول الثابتة تُخزَّن وتُزامن مع البوابة؛ يظل قرار الذكاء الاصطناعي وقيود السلامة هي الحاكمة عند التنفيذ.</p>
      {add && <Form zones={z.data?.items ?? []} onClose={() => setAdd(false)} />}
      {del && <Confirm danger title="حذف الجدول" text="هل أنت متأكد من حذف هذا الجدول؟" confirmLabel="حذف" busy={rm.isPending} onConfirm={() => rm.mutate(del.id)} onClose={() => setDel(null)} />}
    </div>
  );
}
