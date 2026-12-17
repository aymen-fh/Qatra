import { errorMessage } from "@qatra/api-client";
import { Button, Card, ErrorState, Field, Input, Num, Select, Spinner, Table, fmtNum, useToast } from "@qatra/ui";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { List, api, useGet } from "../lib";

const iso = (d: Date) => d.toISOString().slice(0, 10);

export default function Reports() {
  const [to, setTo] = useState(iso(new Date()));
  const [from, setFrom] = useState(iso(new Date(Date.now() - 29 * 86400_000)));
  const [farm, setFarm] = useState("");
  const toast = useToast();
  const farms = useGet<List<{ id: string; name: string }>>([], "/admin/farms", { limit: 200 });
  const bad = from > to;
  const r = useGet<{ items: any[]; total_used_l: number; total_saved_l: number }>([], "/admin/reports/water-usage", { from, to, farm_id: farm }, { enabled: !bad });
  const csv = async () => { try { await api.download(`/admin/reports/water-usage?from=${from}&to=${to}&format=csv${farm ? `&farm_id=${farm}` : ""}`, `water-usage-${from}-${to}.csv`); } catch (e) { toast(errorMessage(e), "err"); } };
  const crops = Object.values((r.data?.items ?? []).reduce<Record<string, { crop: string; used_l: number; baseline_l: number }>>((acc, i) => {
    const k = i.crop ?? "—"; acc[k] ??= { crop: k, used_l: 0, baseline_l: 0 }; acc[k].used_l += i.used_l; acc[k].baseline_l += i.baseline_l ?? 0; return acc; }, {}));
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الزراعة">تقارير استهلاك المياه</h1>
      <Card>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="من" error={bad ? "تاريخ البداية بعد النهاية" : null}><Input dir="ltr" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى"><Input dir="ltr" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="المزرعة"><Select value={farm} onChange={(e) => setFarm(e.target.value)}><option value="">كل المزارع</option>{farms.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
          <div className="flex items-end"><Button variant="outline" disabled={bad} onClick={csv}>تصدير CSV</Button></div>
        </div>
      </Card>
      {bad ? null : r.isLoading ? <Spinner /> : r.isError || !r.data ? <ErrorState text="تعذّر تحميل التقرير." onRetry={() => r.refetch()} /> : (<>
        <div className="grid grid-cols-2 gap-3"><Card><div className="text-xs text-slate-500">إجمالي المستهلك</div><div className="text-2xl font-extrabold"><Num>{fmtNum(r.data.total_used_l)}</Num> لتر</div></Card>
          <Card><div className="text-xs text-slate-500">الموفَّر مقابل جدول ثابت</div><div className="text-2xl font-extrabold text-brand-600"><Num>{fmtNum(r.data.total_saved_l)}</Num> لتر</div></Card></div>
        <Card title="حسب المحصول (المستهلك مقابل خط الأساس)">
          {crops.length ? <div className="h-60" dir="ltr"><ResponsiveContainer><BarChart data={crops}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="crop" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend />
            <Bar dataKey="used_l" name="مستهلك" fill="#16845b" radius={[4, 4, 0, 0]} /><Bar dataKey="baseline_l" name="خط الأساس" fill="#94a3b8" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div> : <p className="py-6 text-center text-sm text-slate-500">لا توجد بيانات.</p>}
        </Card>
        <Card title="حسب خط الري">
          <Table rows={r.data.items} rowKey={(i) => i.line_id} empty="لا توجد خطوط ري" cols={[
            { header: "المزرعة", cell: (i) => i.farm }, { header: "خط الري", cell: (i) => <b>{i.line}</b> }, { header: "المحصول", cell: (i) => i.crop ?? "—" }, { header: "العمليات", cell: (i) => <Num>{i.events}</Num> },
            { header: "المستهلك (ل)", cell: (i) => <Num>{fmtNum(i.used_l, 1)}</Num> }, { header: "خط الأساس (ل)", cell: (i) => <Num>{fmtNum(i.baseline_l, 1)}</Num> }, { header: "الموفَّر (ل)", cell: (i) => <Num>{fmtNum(i.saved_l, 1)}</Num> }]} />
          <p className="mt-3 text-xs text-slate-500">خط الأساس = جدول ثابت يعوّض الاحتياج المائي اليومي للمحصول (ETc ÷ الكفاءة × المساحة). يظهر «—» عندما لا توجد توقعات كافية، ولا نخمّن رقماً.</p>
        </Card></>)}
    </div>
  );
}
