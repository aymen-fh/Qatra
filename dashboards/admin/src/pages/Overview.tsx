import { ago, Badge, Button, ErrorState, fmtNum, fmtTime, Icon, LivePill, Num, PageIntro, SectionHead, Spinner, StatCard } from "@qatra/ui";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { List, useGet } from "../lib";

type Overview = { farmers: number; farms: number; lines: number; devices: number; devices_online: number; devices_pending: number; crops: number; water_today_l: number;
  irrigation_events_today: number; running_now: number; open_alerts: number; farm_map: { id: string; name: string; lat: number; lng: number }[];
  self_signups_7d?: number; tanks?: Tank[] };
type Tank = { farm_id: string; farm_name: string; level_pct: number | null; updated_at: string | null; status: "ok" | "low" | "empty" | "stale" | "unknown" };
const TANK_AR: Record<Tank["status"], [string, "green" | "amber" | "red" | "gray"]> = {
  ok: ["المستوى جيد", "green"], low: ["المستوى منخفض", "amber"], empty: ["فارغ تقريباً", "red"], stale: ["لا قراءة حديثة", "gray"], unknown: ["لا توجد قراءة", "gray"] };

/** Water tank as a drop that fills to the level-sensor reading (same look as the farmer app). */
function TankDrop({ pct }: { pct: number | null }) {
  const level = Math.max(0, Math.min(100, pct ?? 0));
  const top = 118 - level * 1.1;
  const drop = "M50 4 C52 30 94 56 94 84 C94 108 74 120 50 120 C26 120 6 108 6 84 C6 56 48 30 50 4 Z";
  return (
    <svg viewBox="0 0 100 124" className="h-28 w-24 shrink-0" role="img" aria-label={`مستوى الخزان ${pct == null ? "غير معروف" : Math.round(level) + "%"}`}>
      <defs><clipPath id="tank-clip"><path d={drop} /></clipPath></defs>
      <path d={drop} className="fill-sky-50 dark:fill-slate-800" />
      <g clipPath="url(#tank-clip)">
        <g className="tank-wave"><path d={`M-100 ${top} q25 -6 50 0 t50 0 t50 0 t50 0 t50 0 t50 0 V130 H-100 Z`} className="fill-sky-500/80" /></g>
      </g>
      <path d={drop} fill="none" strokeWidth="3" className="stroke-sky-500" />
      <text x="50" y="96" textAnchor="middle" className={level >= 45 ? "fill-white text-[20px] font-extrabold" : "fill-slate-700 text-[20px] font-extrabold dark:fill-slate-200"}>{pct == null ? "—" : `${Math.round(level)}%`}</text>
    </svg>
  );
}

/** Offline farm map: plain SVG scatter of farm coordinates (no tile server needed on a farm network). */
function FarmMap({ farms }: { farms: Overview["farm_map"] }) {
  if (!farms.length) return <p className="py-8 text-center text-sm text-slate-500">لا توجد إحداثيات للمزارع بعد.</p>;
  const lats = farms.map((f) => f.lat), lngs = farms.map((f) => f.lng);
  const [minLa, maxLa, minLo, maxLo] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const px = (v: number, a: number, b: number, size: number) => (b === a ? size / 2 : 20 + ((v - a) / (b - a)) * (size - 40));
  return (
    <svg viewBox="0 0 400 220" role="img" aria-label="خريطة المزارع" className="w-full rounded-xl bg-emerald-50 dark:bg-slate-800">
      {farms.map((f) => (
        <g key={f.id}><circle cx={px(f.lng, minLo, maxLo, 400)} cy={220 - px(f.lat, minLa, maxLa, 220)} r="7" className="fill-brand-600" />
          <text x={px(f.lng, minLo, maxLo, 400)} y={220 - px(f.lat, minLa, maxLa, 220) - 11} textAnchor="middle" className="fill-slate-700 text-[11px] dark:fill-slate-200">{f.name}</text></g>))}
    </svg>
  );
}

type Line = { id: string; farm_id: string; name: string; valve_state?: string; theta_crit?: number | null; crop?: { name_ar: string } | null;
  latest?: { soil_moisture_pct?: number | null; air_temp_c?: number | null; air_humidity_pct?: number | null; updated_at?: string | null } | null;
  decision?: { decision: "immediate" | "within_hours" | "no_need" | "postpone_rain"; theta_now?: number; theta_6h?: number; hours_to_threshold?: number | null; recommended_volume_l?: number | null;
    recommended_duration_min?: number | null; confidence?: number | null } | null; irrigation?: unknown };
const DECISION: Record<string, [string, "red" | "amber" | "green"]> = { immediate: ["ري فوري", "red"], within_hours: ["خلال ساعات", "amber"], no_need: ["لا يحتاج", "green"], postpone_rain: ["تأجيل للمطر", "green"] };
const RANK = { immediate: 0, within_hours: 1, no_need: 2, postpone_rain: 2 } as const;
const avg = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/** The design's "Real-time sensor overview": averages across lines + soil-moisture curve of the most urgent line. */
function SensorOverview({ lines, water }: { lines: Line[]; water: number }) {
  const [hours, setHours] = useState(24);
  const focus = lines[0];
  const { from, to } = useMemo(() => { const t = new Date(); return { to: t.toISOString(), from: new Date(t.getTime() - hours * 3600_000).toISOString() }; }, [hours, focus?.id]);
  const r = useGet<{ points: { t: string; v: number }[] }>([focus?.id, hours], "/admin/readings", { line_id: focus?.id, kind: "soil_moisture", interval: hours > 24 ? "1h" : "5m", from, to }, { enabled: !!focus });
  const soil = avg(lines.map((z) => z.latest?.soil_moisture_pct)), temp = avg(lines.map((z) => z.latest?.air_temp_c)), hum = avg(lines.map((z) => z.latest?.air_humidity_pct));
  const updated = lines.map((z) => z.latest?.updated_at).filter(Boolean).sort().at(-1);
  return (
    <section className="card">
      <SectionHead title="القراءات المباشرة" subtitle={focus ? <>متوسط كل خطوط الري · المنحنى: {focus.name}{updated ? <> · {ago(updated)}</> : null}</> : "لا توجد خطوط ري"}
        action={<div className="segmented">{[[24, "24س"], [168, "7أيام"]].map(([h, l]) => <button key={h} className={hours === h ? "active" : ""} onClick={() => setHours(h as number)}>{l}</button>)}</div>} />
      <div className="sensor-summary">
        <div><span className="sensor-dot green"><Icon name="drop" size={17} /></span><p>رطوبة التربة</p><strong>{soil == null ? "—" : <Num>{Math.round(soil)}%</Num>}</strong><small>متوسط خطوط الري</small></div>
        <div><span className="sensor-dot amber"><Icon name="pulse" size={17} /></span><p>الحرارة</p><strong>{temp == null ? "—" : <Num>{temp.toFixed(1)}°C</Num>}</strong><small>هواء</small></div>
        <div><span className="sensor-dot blue"><Icon name="waves" size={17} /></span><p>رطوبة الجو</p><strong>{hum == null ? "—" : <Num>{Math.round(hum)}%</Num>}</strong><small>هواء</small></div>
        <div><span className="sensor-dot purple"><Icon name="drop" size={17} /></span><p>مياه اليوم</p><strong><Num>{fmtNum(water)}</Num> ل</strong><small>كل المزارع</small></div>
      </div>
      <div className="h-40" dir="ltr">
        {r.data?.points.length ? (
          <ResponsiveContainer><AreaChart data={r.data.points} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
            <defs><linearGradient id="soil-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#16845b" stopOpacity={0.25} /><stop offset="100%" stopColor="#16845b" stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="t" fontSize={10} tickFormatter={(t) => fmtTime(t)} minTickGap={40} stroke="var(--muted)" /><YAxis fontSize={10} unit="%" domain={["auto", "auto"]} stroke="var(--muted)" />
            <Tooltip labelFormatter={(t) => fmtTime(String(t))} formatter={(v: number) => [`${v}%`, "رطوبة التربة"]} />
            <Area type="monotone" dataKey="v" stroke="#16845b" strokeWidth={2} fill="url(#soil-grad)" /></AreaChart></ResponsiveContainer>
        ) : <p className="py-14 text-center text-sm text-slate-500">{r.isLoading ? "جارٍ التحميل…" : "لا توجد قراءات في هذه الفترة."}</p>}
      </div>
    </section>
  );
}

/** The design's "Edge AI prediction" card, filled with the most urgent line's latest decision. */
function AiCard({ line }: { line?: Line }) {
  const nav = useNavigate();
  const d = line?.decision;
  const conf = Math.round((d?.confidence ?? 0) * 100);
  const head = !d ? "لا توجد توصية بعد" : d.decision === "immediate" ? `${line!.name} تحتاج ري الآن` : d.decision === "within_hours" ? `${line!.name} ستحتاج ري قريباً` : "كل خطوط الري بحالة جيدة";
  return (
    <section className="card ai-card">
      <div className="ai-heading"><span><Icon name="spark" /></span><div><small>توصية الذكاء الاصطناعي</small><h2>{head}</h2></div></div>
      {d && <>
        <p>{d.decision === "no_need" ? "رطوبة التربة فوق الحد المناسب، لا حاجة للري الآن." : d.hours_to_threshold ? <>ستصل رطوبة التربة إلى الحد الحرج خلال <b><Num>{d.hours_to_threshold}</Num> ساعات</b> تقريباً.</> : "رطوبة التربة تحت الحد الحرج الآن."}</p>
        <div className="prediction-ring" style={{ background: `conic-gradient(var(--green) 0 ${conf}%, var(--line) ${conf}% 100%)` }}><div><strong><Num>{conf}%</Num></strong><small>الثقة</small></div></div>
        <div className="prediction-data"><div><span>الآن</span><b><Num>{d.theta_now ?? "—"}%</Num></b></div><Icon name="arrow" /><div><span>بعد 6 ساعات</span><b><Num>{d.theta_6h ?? "—"}%</Num></b></div></div>
        {d.recommended_volume_l ? <div className="recommendation"><Icon name="drop" size={18} /><span>الكمية المقترحة <b><Num>{d.recommended_volume_l}</Num> لتر</b>{d.recommended_duration_min ? <> · <Num>{d.recommended_duration_min}</Num> دقيقة</> : null}</span></div> : null}
      </>}
      <Button className="relative z-10 w-full" onClick={() => nav("/ai")}>تفاصيل نموذج الري</Button>
    </section>
  );
}

export default function OverviewPage() {
  const nav = useNavigate();
  const o = useGet<Overview>([], "/admin/stats/overview", undefined, { refetchInterval: 30_000 });
  const linesQ = useGet<List<Line>>([], "/admin/lines", { limit: 200 }, { refetchInterval: 60_000 });
  const alerts = useGet<List<any>>([], "/admin/alerts", { open_only: true, limit: 4 });
  const ev = useGet<List<any>>([], "/admin/irrigation-events", { limit: 8 });
  const lines = useMemo(() => [...(linesQ.data?.items ?? [])].sort((a, b) => RANK[a.decision?.decision ?? "no_need"] - RANK[b.decision?.decision ?? "no_need"]), [linesQ.data]);
  if (o.isLoading) return <Spinner />;
  if (o.isError || !o.data) return <ErrorState text="تعذّر تحميل النظرة العامة." onRetry={() => o.refetch()} />;
  const d = o.data;
  const urgent = lines.filter((z) => z.decision?.decision === "immediate").length, soon = lines.filter((z) => z.decision?.decision === "within_hours").length;
  const tank = d.tanks?.[0];
  const byLine = (ev.data?.items ?? []).filter((e) => e.actual_volume_l ?? e.planned_volume_l).map((e) => ({ name: e.line_name, liters: e.actual_volume_l ?? e.planned_volume_l }));
  return (
    <>
      <PageIntro eyebrow="نظرة مباشرة على العمليات" title="لوحة الزراعة الذكية" description="راقب المزارع والحساسات وقرارات الري عبر شبكة المزارع المتصلة.">
        <LivePill>آخر تحديث <Num>{fmtTime(new Date(o.dataUpdatedAt))}</Num></LivePill>
        <Button variant="outline" onClick={() => nav("/reports")}><Icon name="download" size={15} />تقارير المياه</Button>
        <Button onClick={() => nav("/valves")}><Icon name="drop" size={15} />التحكم بالري</Button>
      </PageIntro>
      <div className="stats-grid">
        <StatCard icon="leaf" label="المزارع" value={<Num>{d.farms}</Num>} note={<><Num>{d.lines}</Num> خطوط ري مزروعة</>} />
        <StatCard icon="users" label="المزارعون" value={<Num>{d.farmers}</Num>} chip={d.self_signups_7d ? <>+<Num>{d.self_signups_7d}</Num> من التطبيق</> : undefined} note="حسابات نشطة" />
        <StatCard icon="cpu" tone="blue" label="الأجهزة المتصلة" value={<Num>{d.devices_online}/{d.devices}</Num>} chip={d.devices ? <Num>{Math.round((d.devices_online / d.devices) * 100)}%</Num> : undefined}
          note={d.devices_pending ? <Link className="text-amber-600" to="/devices"><Num>{d.devices_pending}</Num> بانتظار اعتماد الأمن</Link> : "كل الأجهزة معتمدة"} />
        <StatCard icon="drop" tone="blue" label="عمليات الري اليوم" value={<Num>{d.irrigation_events_today}</Num>} note={d.running_now ? <>الجارية الآن: <Num>{d.running_now}</Num></> : "لا يوجد ري جارٍ"} />
        <StatCard icon="waves" label="مياه اليوم" value={<><Num>{fmtNum(d.water_today_l)}</Num> لتر</>} note="في كل المزارع" />
        <StatCard icon="alert" tone="red" label="تنبيهات مفتوحة" value={<Num>{d.open_alerts}</Num>} note={<Link className="text-brand-600" to="/alerts">عرض التنبيهات</Link>} />
        <StatCard icon="spark" tone="purple" label="توصيات الذكاء الاصطناعي" value={<Num>{lines.filter((z) => z.decision).length}</Num>} chip={urgent ? <><Num>{urgent}</Num> فوري</> : undefined}
          note={<><Num>{urgent}</Num> ري فوري · <Num>{soon}</Num> خلال ساعات</>} />
        <StatCard icon="drop" tone={tank?.status === "empty" ? "red" : tank?.status === "low" ? "amber" : "blue"} label="خزان المياه" value={tank?.level_pct == null ? "—" : <Num>{Math.round(tank.level_pct)}%</Num>}
          note={tank ? <>{TANK_AR[tank.status][0]} · {tank.farm_name}</> : "لا يوجد حساس مستوى"} />
        <StatCard icon="leaf" tone="amber" label="المحاصيل المفعّلة" value={<Num>{d.crops}</Num>} note={<Link className="text-brand-600" to="/crops">كتالوج المحاصيل</Link>} />
      </div>
      <div className="dashboard-grid">
        <SensorOverview lines={lines} water={d.water_today_l} />
        <AiCard line={lines[0]} />
      </div>
      <section className="card">
        <SectionHead title="حالة خطوط الري" subtitle="الحالة المباشرة لكل خطوط الري المزروعة" action={<Button variant="ghost" onClick={() => nav("/farms")}>كل المزارع <Icon name="arrow" size={14} /></Button>} />
        <div className="q-table-wrap overflow-x-auto"><table className="q-table w-full text-sm"><thead><tr><th className="text-start">خط الري</th><th className="text-start">رطوبة التربة</th><th className="text-start">الجو</th><th className="text-start">قرار الري</th><th className="text-start">الصمام</th><th /></tr></thead>
          <tbody>{lines.map((z) => { const m = z.latest?.soil_moisture_pct; const dec = DECISION[z.decision?.decision ?? ""];
            return (
              <tr key={z.id} className="cursor-pointer" onClick={() => nav(`/lines/${z.id}`)}>
                <td><div className="primary-cell"><span className="table-icon"><Icon name="leaf" size={16} /></span><span><b>{z.name}</b><small>{z.crop?.name_ar ?? "—"}</small></span></div></td>
                <td><div className="min-w-[90px]"><b><Num>{m == null ? "—" : `${Math.round(m)}%`}</Num></b><div className={`progress ${dec?.[1] === "red" ? "red" : dec?.[1] === "amber" ? "amber" : ""}`}><i style={{ width: `${Math.min(100, m ?? 0)}%` }} /></div></div></td>
                <td><b><Num>{z.latest?.air_temp_c ?? "—"}°C</Num></b><small className="block text-xs text-slate-500">رطوبة <Num>{z.latest?.air_humidity_pct ?? "—"}%</Num></small></td>
                <td>{dec ? <Badge tone={dec[1]}>{dec[0]}</Badge> : "—"}</td>
                <td><Badge tone={z.valve_state === "open" ? "blue" : "gray"}>{z.valve_state === "open" ? "مفتوح" : "مغلق"}</Badge></td>
                <td className="text-slate-400"><Icon name="arrow" size={14} /></td>
              </tr>); })}
          </tbody></table></div>
      </section>
      <div className="bottom-grid">
        <section className="card">
          <SectionHead title="آخر عمليات الري" subtitle="الكمية بالتر لكل عملية" action={<Button variant="ghost" onClick={() => nav("/irrigation")}>السجل <Icon name="arrow" size={14} /></Button>} />
          {byLine.length ? <div className="h-52" dir="ltr"><ResponsiveContainer><BarChart data={byLine} margin={{ left: -18 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="name" fontSize={11} stroke="var(--muted)" /><YAxis fontSize={11} stroke="var(--muted)" /><Tooltip formatter={(v: number) => [`${v} لتر`, "الكمية"]} /><Bar dataKey="liters" fill="#16845b" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
            : <p className="py-8 text-center text-sm text-slate-500">لا توجد عمليات ري بعد.</p>}
        </section>
        <section className="card">
          <SectionHead title="آخر التنبيهات" subtitle="تنبيهات الزراعة والأجهزة المفتوحة" />
          <div className="mb-3">{(alerts.data?.items ?? []).map((a) => (
            <div className="alert-item" key={a.id}><span className={`alert-symbol ${a.severity === "high" || a.severity === "critical" ? "critical" : a.severity === "medium" ? "warning" : ""}`}><Icon name="alert" size={16} /></span>
              <div><b>{a.message_ar}</b><small>{ago(a.created_at)}</small></div></div>))}
            {alerts.data && !alerts.data.items.length && <p className="py-6 text-center text-sm text-slate-500">لا توجد تنبيهات مفتوحة 👍</p>}</div>
          <Button variant="outline" className="w-full" onClick={() => nav("/alerts")}>كل التنبيهات</Button>
        </section>
      </div>
      <div className="dashboard-grid mt-3.5" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <section className="card">
          <SectionHead title="خزانات المياه" subtitle="من حساس مستوى الماء" action={<Button variant="ghost" onClick={() => nav("/readings?kind=water_level")}>السجل <Icon name="arrow" size={14} /></Button>} />
          <div className="grid gap-3 sm:grid-cols-2">{(d.tanks ?? []).map((t) => (
            <div key={t.farm_id} className="flex items-center gap-4 rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
              <TankDrop pct={t.level_pct} />
              <div className="space-y-1"><div className="font-bold">{t.farm_name}</div><Badge tone={TANK_AR[t.status][1]}>{TANK_AR[t.status][0]}</Badge>
                <div className="text-xs text-slate-500">{t.updated_at ? <>آخر قراءة {ago(t.updated_at)}</> : "لا توجد قراءة"}</div></div>
            </div>))}
            {!d.tanks?.length && <p className="py-6 text-sm text-slate-500">لا توجد خزانات بحساس مستوى.</p>}</div>
        </section>
        <section className="card"><SectionHead title="خريطة المزارع" subtitle="مواقع المزارع المسجّلة" /><FarmMap farms={d.farm_map} /></section>
      </div>
    </>
  );
}
