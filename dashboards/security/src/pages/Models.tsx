import { Badge, Button, Card, Confirm, ErrorState, Num, Spinner, Table, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { ATTACK_AR, api, useAct, useGet } from "../lib";

function Confusion({ cm }: { cm: { labels: string[]; matrix: number[][] } }) {
  const max = Math.max(1, ...cm.matrix.flat());
  return (
    <div className="overflow-x-auto"><table className="text-xs" dir="ltr"><thead><tr><th className="p-1 text-slate-500">actual \ pred</th>{cm.labels.map((l) => <th key={l} className="p-1 font-medium">{l}</th>)}</tr></thead>
      <tbody>{cm.matrix.map((row, i) => (<tr key={i}><th className="p-1 text-start font-medium">{cm.labels[i]}</th>{row.map((v, j) => (
        <td key={j} className="p-1 text-center" style={{ background: `rgba(${i === j ? "22,163,74" : "220,38,38"},${v ? 0.15 + 0.7 * (v / max) : 0})`, minWidth: 44 }}><Num>{v}</Num></td>))}</tr>))}</tbody></table></div>
  );
}

function ModelCard({ m, onActivate }: { m: any; onActivate: (m: any) => void }) {
  const mm = m.metrics?.model, ds = m.metrics?.dataset;
  return (
    <Card title={<>{m.purpose === "ids_http" ? "نموذج طلبات HTTP" : "نموذج تدفقات الشبكة"} <span className="text-xs font-normal text-slate-500">{m.algorithm} {m.version}</span></>}
      actions={m.is_active ? <Badge tone="green">مفعّل</Badge> : <Button variant="outline" onClick={() => onActivate(m)}>تفعيل</Button>}>
      <div className="mb-2 text-xs text-slate-500">دُرِّب {fmtDateTime(m.trained_at)} · <span className="font-mono" dir="ltr">{m.sha256?.slice(0, 16)}…</span></div>
      {ds && <p className={`mb-3 rounded-xl p-2 text-xs ${ds.real_datasets_used ? "bg-emerald-50 dark:bg-emerald-950" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}`}>
        المصدر: {ds.source}. {ds.real_datasets_used ? "بيانات حقيقية." : "بيانات اصطناعية فقط — المقاييس لا تمثل أداءً على حركة مرور حقيقية."}</p>}
      {mm && (<>
        <div className="mb-3 flex gap-4 text-sm"><span>الدقة <b><Num>{(mm.accuracy * 100).toFixed(1)}%</Num></b></span><span>F1 (macro) <b><Num>{(mm.f1_macro * 100).toFixed(1)}%</Num></b></span>
          {m.metrics.keyword_baseline && <span className="text-slate-500">خط الأساس (كلمات مفتاحية) <Num>{(m.metrics.keyword_baseline.f1_macro * 100).toFixed(1)}%</Num></span>}</div>
        <Table rows={Object.entries(mm.per_class).filter(([k]) => !["accuracy", "macro avg", "weighted avg"].includes(k)) as [string, any][]} rowKey={([k]) => k} cols={[
          { header: "الفئة", cell: ([k]) => ATTACK_AR[k] ?? k }, { header: "Precision", cell: ([, v]) => <Num>{v.precision.toFixed(3)}</Num> }, { header: "Recall", cell: ([, v]) => <Num>{v.recall.toFixed(3)}</Num> },
          { header: "F1", cell: ([, v]) => <Num>{v["f1-score"].toFixed(3)}</Num> }, { header: "العينات", cell: ([, v]) => <Num>{v.support}</Num> }]} />
        {mm.confusion_matrix && <div className="mt-3"><h3 className="mb-1 text-sm font-bold">مصفوفة الالتباس</h3><Confusion cm={mm.confusion_matrix} /></div>}
        {m.metrics.model_seen_families && <p className="mt-3 text-xs text-slate-500">على عائلات payload مرئية أثناء التدريب: F1 <Num>{(m.metrics.model_seen_families.f1_macro * 100).toFixed(1)}%</Num> (الفجوة مع الأرقام أعلاه هي فجوة التعميم).</p>}
      </>)}
      {m.metrics?.limits && <p className="mt-2 text-xs text-slate-500">{m.metrics.limits}</p>}
    </Card>
  );
}

export default function Models() {
  const r = useGet<{ models: any[]; jobs: any[] }>([], "/security/models/ids");
  const [act, setAct] = useState<any>(null);
  const activate = useAct((m: any) => api.post(`/security/models/ids/${m.id}/activate`), { ok: "تم التفعيل", invalidate: ["/security/models", "/security/overview"], onDone: () => setAct(null) });
  const retrain = useAct((p: string) => api.post(`/security/models/ids/retrain?purpose=${p}`), { ok: "أُضيفت مهمة التدريب إلى الطابور", invalidate: ["/security/models"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-extrabold">نماذج الـ IDS</h1>
        <div className="flex gap-2"><Button variant="outline" disabled={retrain.isPending} onClick={() => retrain.mutate("ids_http")}>إعادة تدريب HTTP</Button><Button variant="outline" disabled={retrain.isPending} onClick={() => retrain.mutate("ids_flow")}>إعادة تدريب الشبكة</Button></div></div>
      {r.data.models.length === 0 && <p className="text-sm text-slate-500">لا توجد نماذج مسجّلة. سجّلها بـ <code dir="ltr">make register-ids</code>.</p>}
      <div className="grid gap-4 xl:grid-cols-2">{r.data.models.map((m) => <ModelCard key={m.id} m={m} onActivate={setAct} />)}</div>
      {r.data.jobs.length > 0 && <Card title="مهام التدريب"><Table rows={r.data.jobs} rowKey={(j) => j.id} cols={[{ header: "النموذج", cell: (j) => j.purpose }, { header: "الحالة", cell: (j) => j.status }]} /></Card>}
      <p className="text-xs text-slate-500">مقارنة الأداء بين البوابة والسحابة (benchmarks) ستُضاف في مرحلة الاختبارات والتقوية.</p>
      {act && <Confirm title="تفعيل النموذج" text={`سيحلّ ${act.algorithm} ${act.version} محل النموذج المفعّل حالياً ويُتحقق من هاشه عند التحميل.`} busy={activate.isPending} onConfirm={() => activate.mutate(act)} onClose={() => setAct(null)} />}
    </div>
  );
}
