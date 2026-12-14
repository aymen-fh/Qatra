import { Button, Card, Confirm, Field, Input, Select } from "@qatra/ui";
import { useState } from "react";
import { List, api, useAct, useGet } from "../lib";

export default function Broadcast() {
  const farms = useGet<List<{ id: string; name: string }>>([], "/admin/farms", { limit: 200 });
  const [f, setF] = useState({ title_ar: "", body_ar: "", farm_id: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState(false);
  const send = useAct(() => api.post("/admin/notifications/broadcast", { title_ar: f.title_ar.trim(), body_ar: f.body_ar.trim(), farm_id: f.farm_id || null }),
    { onDone: (r) => { setAsk(false); setF({ title_ar: "", body_ar: "", farm_id: "" }); alert(`تم الإرسال إلى ${r.recipients} مزارع`); } });
  const go = () => {
    const e: Record<string, string> = {};
    if (!f.title_ar.trim()) e.title_ar = "العنوان مطلوب";
    if (!f.body_ar.trim()) e.body_ar = "نص الرسالة مطلوب";
    setErrs(e);
    if (!Object.keys(e).length) setAsk(true);
  };
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الإدارة">إشعارات عامة</h1>
      <Card className="max-w-2xl"><div className="space-y-3">
        <Field label="الجمهور"><Select value={f.farm_id} onChange={(e) => setF({ ...f, farm_id: e.target.value })}><option value="">كل المزارعين</option>{farms.data?.items.map((x) => <option key={x.id} value={x.id}>مالك مزرعة: {x.name}</option>)}</Select></Field>
        <Field label="العنوان" error={errs.title_ar}><Input maxLength={300} value={f.title_ar} onChange={(e) => setF({ ...f, title_ar: e.target.value })} /></Field>
        <Field label="النص" error={errs.body_ar}><textarea rows={4} maxLength={2000} value={f.body_ar} onChange={(e) => setF({ ...f, body_ar: e.target.value })} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" /></Field>
        <Button onClick={go}>إرسال</Button>
      </div></Card>
      {ask && <Confirm title="إرسال الإشعار" text={f.farm_id ? "سيُرسل الإشعار إلى مالك المزرعة المحددة." : "سيُرسل الإشعار إلى جميع المزارعين النشطين، ولا يمكن التراجع."} confirmLabel="إرسال" busy={send.isPending} onConfirm={() => send.mutate()} onClose={() => setAsk(false)} />}
    </div>
  );
}
