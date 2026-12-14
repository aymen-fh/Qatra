import { Badge, Button, Card, Confirm, ErrorState, Num, Spinner, Table, fmtDateTime, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, useAct, useGet } from "../lib";

type Model = { id: string; algorithm: string; version: string; sha256?: string; metrics?: any; trained_at?: string; is_active: boolean; deployed_targets?: string[]; training_data_info?: any };
const HORIZONS = ["+1h", "+3h", "+6h", "+12h"];
const REG_NAMES: Record<string, string> = { rule_based_fao: "قاعدة FAO", linear_regression: "انحدار خطي", random_forest: "غابة عشوائية" };
const CLS_NAMES: Record<string, string> = { rule_based_fao: "قاعدة FAO", logistic_regression: "انحدار لوجستي", random_forest_classifier: "غابة عشوائية", hybrid_rf_forecast_plus_fao_rule: "هجين (RF + FAO)" };
const COLORS = ["#94a3b8", "#0ea5e9", "#16845b", "#f59e0b"];

export default function AiModel() {
  const r = useGet<{ models: Model[]; jobs: any[] }>([], "/admin/models/irrigation", undefined, { refetchInterval: 20_000 });
  const b = useGet<{ items: any[] }>([], "/admin/benchmarks", { purpose: "irrigation" });
  const [act, setAct] = useState<Model | null>(null);
  const activate = useAct((id: string) => api.post(`/admin/models/irrigation/${id}/activate`), { ok: "تم تفعيل النموذج، ستنزّله البوابة بعد التحقق من البصمة", invalidate: ["/admin/models"], onDone: () => setAct(null) });
  const retrain = useAct(() => api.post("/admin/models/irrigation/retrain"), { ok: "أُضيفت مهمة تدريب إلى الطابور", invalidate: ["/admin/models"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل النماذج." onRetry={() => r.refetch()} />;
  const { models, jobs } = r.data;
  const current = models.find((m) => m.is_active) ?? models[0];
  const reg = current?.metrics?.regression;
  const cls = current?.metrics?.classification;
  const regData = reg ? HORIZONS.map((h) => ({ h, ...Object.fromEntries(Object.keys(reg).map((k) => [REG_NAMES[k] ?? k, reg[k][h]?.mae])) })) : [];
  const fi = current?.metrics?.feature_importance_rf_regressor as Record<string, number> | undefined;
  const fiData = fi ? Object.entries(fi).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, v]) => ({ name, v })) : [];
  const benchData = (b.data?.items ?? []).map((x) => ({ name: `${x.model} · ${x.location === "edge" ? "الطرف" : "السحابة"}`, p50: x.latency_ms_p50, p95: x.latency_ms_p95 }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="page-title" data-eyebrow="الزراعة">نموذج الري الذكي</h1>
        <Button disabled={retrain.isPending} onClick={() => retrain.mutate()}>إعادة التدريب</Button></div>
      <Card title="النماذج">
        <Table rows={models} rowKey={(m) => m.id} empty="لا توجد نماذج مسجّلة. شغّل make train-irrigation ثم make register-model." cols={[
          { header: "الخوارزمية", cell: (m) => <b>{m.algorithm}</b> }, { header: "الإصدار", cell: (m) => <span dir="ltr">{m.version}</span> }, { header: "تاريخ التدريب", cell: (m) => fmtDateTime(m.trained_at) },
          { header: "البصمة SHA-256", cell: (m) => <span className="text-xs" dir="ltr">{m.sha256 ? `${m.sha256.slice(0, 12)}…` : "—"}</span> },
          { header: "البيانات", cell: (m) => <span className="text-xs text-slate-500">{m.metrics?.dataset?.source ?? m.training_data_info?.source ?? "—"}</span> },
          { header: "الحالة", cell: (m) => (m.is_active ? <Badge tone="green">مفعّل</Badge> : <Badge>غير مفعّل</Badge>) },
          { header: "", cell: (m) => (!m.is_active ? <Button variant="outline" onClick={() => setAct(m)}>تفعيل</Button> : null) }]} />
        {jobs.length > 0 && <p className="mt-3 text-xs text-slate-500">مهام التدريب: {jobs.map((j) => `${j.status === "queued" ? "بالانتظار" : j.status === "running" ? "جارية" : j.status === "done" ? "منتهية" : "فشلت"}`).join("، ")} — التدريب يعمل خارج الخادم عبر <span dir="ltr">make train-irrigation</span>.</p>}
      </Card>
      {current?.metrics?.dataset && <Card title="تنبيه صدق البيانات"><p className="text-sm text-amber-700 dark:text-amber-300">النموذج مُدرَّب على بيانات محاكاة فقط ({String(current.metrics.dataset.source ?? "simulated")}). الأرقام أدناه تقيس الأداء على المحاكاة وليست على حقل حقيقي.</p></Card>}
      {reg && (
        <Card title="مقارنة التنبؤ بالرطوبة (MAE، أقل أفضل)">
          <div className="h-64" dir="ltr"><ResponsiveContainer><BarChart data={regData}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="h" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend />
            {Object.keys(reg).map((k, i) => <Bar key={k} dataKey={REG_NAMES[k] ?? k} fill={COLORS[i % 4]} radius={[4, 4, 0, 0]} />)}</BarChart></ResponsiveContainer></div>
        </Card>)}
      {cls && (
        <Card title="تصنيف قرار الري: الانحدار اللوجستي مقابل الغابة العشوائية">
          <Table rows={Object.entries<any>(cls)} rowKey={([k]) => k} cols={[
            { header: "النموذج", cell: ([k]) => <b>{CLS_NAMES[k] ?? k}</b> }, { header: "الدقة", cell: ([, v]) => <Num>{fmtNum(v.accuracy * 100, 1)}%</Num> }, { header: "F1 (macro)", cell: ([, v]) => <Num>{fmtNum(v.f1_macro, 3)}</Num> }]} />
        </Card>)}
      {fiData.length > 0 && (
        <Card title="أهمية الخصائص (الغابة العشوائية)">
          <div className="h-64" dir="ltr"><ResponsiveContainer><BarChart data={fiData} layout="vertical"><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis type="number" fontSize={11} /><YAxis type="category" dataKey="name" fontSize={11} width={110} /><Tooltip /><Bar dataKey="v" fill="#16845b" radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer></div>
        </Card>)}
      <Card title="الاستدلال: الطرف مقابل السحابة (زمن الاستجابة بالميلي ثانية)">
        {benchData.length ? <div className="h-64" dir="ltr"><ResponsiveContainer><BarChart data={benchData}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" fontSize={10} /><YAxis fontSize={11} /><Tooltip /><Legend /><Bar dataKey="p50" name="p50" fill="#0ea5e9" /><Bar dataKey="p95" name="p95" fill="#f59e0b" /></BarChart></ResponsiveContainer></div>
          : <p className="py-6 text-center text-sm text-slate-500">لم تُسجَّل قياسات أداء بعد (تُنفَّذ في المرحلة 9).</p>}
      </Card>
      {act && <Confirm title="تفعيل النموذج" text={`سيصبح «${act.algorithm} ${act.version}» النموذج المعتمد، وتنزّله البوابات بعد التحقق من بصمته، وعند أي فشل تحتفظ بالنموذج السابق أو قاعدة FAO.`} confirmLabel="تفعيل" busy={activate.isPending} onConfirm={() => activate.mutate(act.id)} onClose={() => setAct(null)} />}
    </div>
  );
}
