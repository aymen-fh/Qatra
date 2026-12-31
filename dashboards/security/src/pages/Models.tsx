import { Badge, Button, Card, Confirm, ErrorState, Num, Spinner, Table, fmtDateTime, useToast } from "@qatra/ui";
import { ChangeEvent, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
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

const MODEL_AR: Record<string, string> = { ids_http: "نموذج HTTP", ids_flow: "نموذج الشبكة" };

function Benchmarks() {
  const r = useGet<{ items: any[] }>([], "/security/benchmarks", { purpose: "ids" });
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const up = useAct((b: unknown) => api.post("/security/benchmarks", b), { ok: "استُوردت النتائج", invalidate: ["/security/benchmarks"] });
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try { up.mutate(JSON.parse(await f.text())); } catch { toast("الملف ليس JSON صالحاً", "err"); }
  };
  const items = r.data?.items ?? [];
  // latest run per (model, location)
  const latest = new Map<string, any>();
  for (const b of items) if (!latest.has(`${b.model_purpose}|${b.location}`)) latest.set(`${b.model_purpose}|${b.location}`, b);
  const chart = Object.keys(MODEL_AR).map((p) => ({ name: MODEL_AR[p], "السحابة": latest.get(`${p}|cloud`)?.latency_ms_p50 ?? null, "البوابة": latest.get(`${p}|edge`)?.latency_ms_p50 ?? null }));
  const hasEdge = [...latest.values()].some((b) => b.location === "edge");
  return (
    <Card title="مقارنة الأداء: البوابة مقابل السحابة" actions={<><input ref={file} type="file" accept="application/json,.json" hidden aria-label="ملف نتائج القياس" onChange={pick} /><Button variant="outline" disabled={up.isPending} onClick={() => file.current?.click()}>استيراد JSON</Button><Button variant="outline" disabled={!items.length} onClick={() => api.download("/security/benchmarks/export?purpose=ids", "ids_benchmarks.csv")}>تصدير CSV</Button></>}>
      {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : items.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">لا توجد نتائج بعد. شغّل <code dir="ltr">ml/benchmarks/run_benchmark.py</code> ثم استورد الملف.</p> : (<>
        <div className="h-52" dir="ltr"><ResponsiveContainer><BarChart data={chart}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} unit=" ms" /><Tooltip /><Legend />
          <Bar dataKey="السحابة" fill="#0ea5e9" radius={[6, 6, 0, 0]} /><Bar dataKey="البوابة" fill="#16a34a" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
        {!hasEdge && <p className="mt-2 rounded-xl bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">لا توجد نتائج من البوابة (Banana Pi) بعد — يلزم تشغيل السكربت على الجهاز نفسه واستيراد النتيجة.</p>}
        <Table rows={[...latest.values()]} rowKey={(b) => b.id} cols={[
          { header: "النموذج", cell: (b) => MODEL_AR[b.model_purpose] ?? b.model_purpose }, { header: "الموقع", cell: (b) => (b.location === "edge" ? "البوابة" : "السحابة") },
          { header: "p50 (ms)", cell: (b) => <Num>{b.latency_ms_p50}</Num> }, { header: "p95 (ms)", cell: (b) => <Num>{b.latency_ms_p95}</Num> }, { header: "F1", cell: (b) => <Num>{b.f1_macro ?? "—"}</Num> },
          { header: "CPU %", cell: (b) => <Num>{b.cpu_pct ?? "—"}</Num> }, { header: "RAM (MB)", cell: (b) => <Num>{b.ram_mb ?? "—"}</Num> }, { header: "ملاحظات", cell: (b) => <span className="text-xs">{b.notes}</span> }]} />
      </>)}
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
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="الحوكمة">نماذج الـ IDS</h1>
        <div className="flex gap-2"><Button variant="outline" disabled={retrain.isPending} onClick={() => retrain.mutate("ids_http")}>إعادة تدريب HTTP</Button><Button variant="outline" disabled={retrain.isPending} onClick={() => retrain.mutate("ids_flow")}>إعادة تدريب الشبكة</Button></div></div>
      {r.data.models.length === 0 && <p className="text-sm text-slate-500">لا توجد نماذج مسجّلة. سجّلها بـ <code dir="ltr">make register-ids</code>.</p>}
      <div className="grid gap-4 xl:grid-cols-2">{r.data.models.map((m) => <ModelCard key={m.id} m={m} onActivate={setAct} />)}</div>
      {r.data.jobs.length > 0 && <Card title="مهام التدريب"><Table rows={r.data.jobs} rowKey={(j) => j.id} cols={[{ header: "النموذج", cell: (j) => j.purpose }, { header: "الحالة", cell: (j) => j.status }]} /></Card>}
      <Benchmarks />
      {act && <Confirm title="تفعيل النموذج" text={`سيحلّ ${act.algorithm} ${act.version} محل النموذج المفعّل حالياً ويُتحقق من هاشه عند التحميل.`} busy={activate.isPending} onConfirm={() => activate.mutate(act)} onClose={() => setAct(null)} />}
    </div>
  );
}
