import { ApiError } from "@qatra/api-client";
import { Badge, Button, Card, ErrorState, Icon, MoistureBar, Num, Select, Spinner, Table, ago, fmtDateTime, fmtNum, fmtTime } from "@qatra/ui";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CartesianGrid, Line as Curve, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DECISION_AR, List, METHOD_AR, MODE_AR, SOIL_AR, STATUS_AR, TRIGGER_AR, api, useAct, useGet, useStop } from "../lib";
import { LineForm } from "./Farms";
import { IrrigateDialog, type Decision, type Line } from "./IrrigateDialog";

const RANGES = [[24, "24 س", "5m"], [168, "7 أيام", "1h"], [720, "30 يوم", "1d"]] as const;
const KINDS = { soil_moisture: ["رطوبة التربة", "%"], air_temperature: ["الحرارة", "°"], air_humidity: ["الرطوبة الجوية", "%"] } as const;
type Ev = { id: string; trigger: string; status: string; started_at?: string | null; planned_start?: string | null; duration_s?: number | null; actual_volume_l?: number | null; planned_volume_l?: number | null; moisture_before?: number | null; moisture_after?: number | null };

/** Everything the app's line screen shows: live values, recommendation with its reason, control, history and forecast. */
export default function LineDetail() {
  const { id } = useParams();
  const r = useGet<Line>([id], `/admin/lines/${id}`, undefined, { refetchInterval: 20_000 });
  const rec = useGet<Decision & { explanation_ar: string }>([id], `/admin/lines/${id}/recommendation`, undefined, { refetchInterval: 60_000 });
  const [range, setRange] = useState(0);
  const [kind, setKind] = useState<keyof typeof KINDS>("soil_moisture");
  const [hours, , interval] = RANGES[range];
  const { from, to } = useMemo(() => { const t = new Date(); return { to: t.toISOString(), from: new Date(t.getTime() - hours * 3600_000).toISOString() }; }, [hours, r.dataUpdatedAt && Math.floor(r.dataUpdatedAt / 300_000)]);
  const hist = useGet<{ points: { t: string; v: number }[] }>([], "/admin/readings", { line_id: id, kind, interval, from, to });
  const ev = useGet<List<Ev>>([], "/admin/irrigation-events", { line_id: id, limit: 10 }, { refetchInterval: 20_000 });
  const [edit, setEdit] = useState(false);
  const [irr, setIrr] = useState(false);
  const stop = useStop();
  const mode = useAct((m: string) => api.patch(`/admin/lines/${id}/mode`, { mode: m }), { ok: "تم تغيير الوضع", invalidate: ["/admin/farms", "/admin/lines"] });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل خط الري." onRetry={() => r.refetch()} />;
  const z = r.data, p = rec.data, noRec = rec.error instanceof ApiError && rec.error.code === "no_prediction";
  const curve = p ? ([["الآن", p.theta_now], ["1 س", p.theta_1h], ["3 س", p.theta_3h], ["6 س", p.theta_6h], ["12 س", p.theta_12h]] as const).filter(([, v]) => v != null).map(([t, v]) => ({ t, v })) : [];
  const [label, unit] = KINDS[kind];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><Link to={`/farms/${z.farm_id}`} className="text-sm text-brand-600">← المزرعة</Link><h1 className="page-title" data-eyebrow="خط ري">{z.name}</h1>
          <p className="text-sm text-slate-500">{z.crop?.name_ar ?? "—"} · <Num>{fmtNum(z.area_m2)}</Num> م² · {SOIL_AR[z.soil_type] ?? z.soil_type} · {METHOD_AR[z.irrigation_method]}</p></div>
        <div className="flex flex-wrap gap-2">
          <Select aria-label="الوضع" className="!w-auto" value={z.mode} onChange={(e) => mode.mutate(e.target.value)}>{Object.entries(MODE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          {z.irrigation ? <Button variant="danger" onClick={() => stop.mutate([z.id])}>إيقاف الري</Button> : <Button disabled={z.mode === "off"} onClick={() => setIrr(true)}><Icon name="drop" size={15} />ري يدوي</Button>}
          <Button variant="outline" onClick={() => setEdit(true)}>تعديل</Button>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="القراءات الحالية" actions={z.irrigation ? <Badge tone="blue">{STATUS_AR[z.irrigation.status] ?? "جاري الري"}</Badge> : <Badge>{z.valve_state === "open" ? "الصمام مفتوح" : z.valve_state ? "الصمام مغلق" : "بلا صمام"}</Badge>}>
          <dl className="mb-3 grid grid-cols-3 text-center">
            {([["رطوبة التربة", z.latest?.soil_moisture_pct, "%"], ["الحرارة", z.latest?.air_temp_c, "°C"], ["الرطوبة الجوية", z.latest?.air_humidity_pct, "%"]] as const).map(([k, v, u]) => (
              <div key={k}><dd className="text-2xl font-extrabold"><Num>{v == null ? "—" : `${fmtNum(v)}${u}`}</Num></dd><dt className="text-xs text-slate-500">{k}</dt></div>))}
          </dl>
          <MoistureBar value={z.latest?.soil_moisture_pct} crit={z.theta_crit} />
          <div className="mt-1 flex justify-between text-xs text-slate-500"><span>الحد الحرج <Num>{fmtNum(z.theta_crit)}%</Num></span><span>{ago(z.latest?.updated_at)}</span></div>
        </Card>
        <Card title="توصية الذكاء الاصطناعي" actions={p && <Badge tone={p.decision === "immediate" ? "red" : p.decision === "within_hours" ? "amber" : "green"}>{DECISION_AR[p.decision] ?? p.decision}</Badge>}>
          {rec.isLoading ? <Spinner /> : !p ? (noRec ? <p className="py-6 text-center text-sm text-slate-500">لا توجد توصية بعد. تظهر بعد وصول قراءات الحساسات.</p> : <ErrorState text="تعذّر تحميل التوصية." onRetry={() => rec.refetch()} />) : (<>
            <p className="text-sm">{p.explanation_ar}</p>
            {p.decision !== "no_need" && <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div><dt className="text-slate-500">الموعد المقترح</dt><dd className="font-bold">{fmtDateTime(p.recommended_start_at)}</dd></div>
              <div><dt className="text-slate-500">الكمية</dt><dd className="font-bold"><Num>{fmtNum(p.recommended_volume_l)}</Num> لتر</dd></div>
              <div><dt className="text-slate-500">المدة</dt><dd className="font-bold"><Num>{fmtNum(p.recommended_duration_min)}</Num> دقيقة</dd></div></dl>}
            <div className="mt-3 flex gap-2"><Badge>{p.used_fallback ? "قواعد زراعية" : "نموذج ذكاء اصطناعي"}</Badge>{!p.used_fallback && p.confidence != null && <Badge tone="blue">الثقة <Num>{Math.round(p.confidence * 100)}%</Num></Badge>}</div>
          </>)}
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="السجل" actions={<><Select aria-label="نوع القراءة" className="!w-auto !py-1" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof KINDS)}>{Object.entries(KINDS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select>
          <div className="segmented whitespace-nowrap">{RANGES.map(([h, l], i) => <button key={h} className={range === i ? "active" : ""} onClick={() => setRange(i)}>{l}</button>)}</div></>}>
          <div className="h-52" dir="ltr">{hist.data?.points.length ? (
            <ResponsiveContainer><LineChart data={hist.data.points} margin={{ left: -18, right: 6, top: 6 }}><CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis dataKey="t" fontSize={10} minTickGap={40} stroke="var(--muted)" tickFormatter={(t) => (hours > 24 ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "numeric", timeZone: "Africa/Tripoli" }) : fmtTime(t))} />
              <YAxis fontSize={10} domain={["auto", "auto"]} stroke="var(--muted)" /><Tooltip labelFormatter={(t) => fmtDateTime(String(t))} formatter={(v: number) => [`${v}${unit}`, label]} />
              {kind === "soil_moisture" && z.theta_crit != null && <ReferenceLine y={z.theta_crit} stroke="#dc2626" strokeDasharray="4 4" />}
              <Curve dataKey="v" type="monotone" stroke="#16845b" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer>
          ) : hist.isError ? <ErrorState text="تعذّر تحميل القراءات." onRetry={() => hist.refetch()} /> : <p className="py-16 text-center text-sm text-slate-500">{hist.isLoading ? "جارٍ التحميل…" : "لا توجد قراءات في هذه الفترة."}</p>}</div>
        </Card>
        <Card title="توقع رطوبة التربة">
          <div className="h-52" dir="ltr">{curve.length > 1 ? (
            <ResponsiveContainer><LineChart data={curve} margin={{ left: -18, right: 6, top: 6 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="t" fontSize={11} stroke="var(--muted)" /><YAxis fontSize={10} unit="%" domain={["auto", "auto"]} stroke="var(--muted)" />
              <Tooltip formatter={(v: number) => [`${fmtNum(v, 1)}%`, "المتوقع"]} />{z.theta_crit != null && <ReferenceLine y={z.theta_crit} stroke="#dc2626" strokeDasharray="4 4" />}
              <Curve dataKey="v" type="monotone" stroke="#2874d8" strokeWidth={2} /></LineChart></ResponsiveContainer>
          ) : <p className="py-16 text-center text-sm text-slate-500">لا يوجد توقع بعد.</p>}</div>
        </Card>
      </div>
      <Card title="آخر عمليات الري">
        {ev.isLoading ? <Spinner /> : ev.isError ? <ErrorState text="تعذّر تحميل السجل." onRetry={() => ev.refetch()} /> : <Table rows={ev.data!.items} rowKey={(e) => e.id} empty="لا توجد عمليات ري بعد" cols={[
          { header: "الوقت", cell: (e) => fmtDateTime(e.started_at ?? e.planned_start) }, { header: "المصدر", cell: (e) => TRIGGER_AR[e.trigger] ?? e.trigger },
          { header: "المدة", cell: (e) => (e.duration_s ? <><Num>{fmtNum(e.duration_s / 60)}</Num> د</> : "—") }, { header: "الكمية", cell: (e) => <><Num>{fmtNum(e.actual_volume_l ?? e.planned_volume_l)}</Num> لتر</> },
          { header: "الرطوبة قبل / بعد", cell: (e) => <Num>{fmtNum(e.moisture_before)}% / {fmtNum(e.moisture_after)}%</Num> }, { header: "الحالة", cell: (e) => <Badge tone={e.status === "completed" ? "green" : e.status === "running" ? "blue" : "gray"}>{STATUS_AR[e.status] ?? e.status}</Badge> }]} />}
      </Card>
      {edit && <LineForm farmId={z.farm_id} line={z} onClose={() => setEdit(false)} />}
      {irr && <IrrigateDialog lines={[z]} onClose={() => setIrr(false)} />}
    </div>
  );
}
