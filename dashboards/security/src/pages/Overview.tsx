import { Badge, Button, ErrorState, Icon, LivePill, Num, PageIntro, SectionHead, Spinner, StatCard, Table, ago, fmtDuration } from "@qatra/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ATTACK_AR, SEV_AR, connectFeed, sevTone, useGet } from "../lib";
import { Ip, Seg } from "../parts";

type Ov = { users_by_role: Record<string, number>; active_sessions: number; failed_logins_24h: number; security_events_24h: number; open_cases: number; detections_24h: number;
  detections_by_label: Record<string, number>; detections_by_severity: Record<string, number>; top_source_ips: { ip: string; count: number }[]; blocked_ips: number; pending_devices: number;
  mttd_s: number | null; mttr_s: number | null; ids_models: { http: string | null; flow: string | null } };
type Live = { id: string; label: string; severity: string; confidence: number; src_ip: string | null; case_id: string | null; at: number };

const ROLE_AR: Record<string, string> = { farmer: "مزارع", admin: "مشرف", super_admin: "أمن" };

type Range = "24h" | "7d" | "30d";
type Point = { t: string; total: number; failed_logins: number; low: number; medium: number; high: number; critical: number };
const SEV_COLOR: Record<string, string> = { low: "#94a3b8", medium: "#f59e0b", high: "#ef4444", critical: "#7f1d1d" };
function Trend() {
  const [range, setRange] = useState<Range>("7d");
  const r = useGet<{ points: Point[]; by_label: Record<string, number> }>([], "/security/trends", { range }, { refetchInterval: 60_000 });
  const pts = (r.data?.points ?? []).map((p) => ({ ...p, name: range === "24h" ? `${p.t.slice(11)}:00` : `${p.t.slice(8)}/${p.t.slice(5, 7)}` }));
  const total = pts.reduce((a, p) => a + p.total, 0), failed = pts.reduce((a, p) => a + p.failed_logins, 0);
  const labels = Object.entries(r.data?.by_label ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <section className="card">
      <SectionHead title="الهجمات عبر الزمن" subtitle={r.data ? <><Num>{total}</Num> كشف · <Num>{failed}</Num> دخول فاشل</> : "…"} action={<Seg label="المدة" value={range} onChange={setRange} options={[["24h", "24 ساعة"], ["7d", "7 أيام"], ["30d", "30 يوماً"]]} />} />
      {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل الرسم." onRetry={() => r.refetch()} /> : total === 0 ? <p className="py-20 text-center text-sm text-slate-500">لا توجد كشوفات في هذه المدة</p> : (
        <div className="h-60" dir="ltr"><ResponsiveContainer><BarChart data={pts} margin={{ left: -18 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="name" fontSize={10} stroke="var(--muted)" minTickGap={12} /><YAxis allowDecimals={false} fontSize={11} stroke="var(--muted)" />
          <Tooltip cursor={{ fill: "var(--surface-soft)" }} contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }} /><Legend iconSize={9} wrapperStyle={{ fontSize: 11 }} />
          {(["low", "medium", "high", "critical"] as const).filter((k) => pts.some((p) => p[k])).map((k) => <Bar key={k} dataKey={k} name={SEV_AR[k]} stackId="s" fill={SEV_COLOR[k]} maxBarSize={34} />)}</BarChart></ResponsiveContainer></div>)}
      <div className="mt-2 flex flex-wrap gap-1.5">{labels.map(([k, v]) => <Badge key={k}>{ATTACK_AR[k] ?? k}: <Num>{v}</Num></Badge>)}</div>
    </section>
  );
}

type Check = { key: string; ok: boolean; value: number; of: number | null };
const CHECKS: Record<string, [string, string, string]> = {   // [when ok, when not, page that fixes it]
  super_admin_mfa: ["مشرف الأمن محمي بالمصادقة الثنائية", "مشرف أمن بلا مصادقة ثنائية", "/users"], admin_mfa: ["كل المشرفين محميون بالمصادقة الثنائية", "مشرفون بلا مصادقة ثنائية", "/users"],
  playbooks: ["كل الاستجابات التلقائية مفعّلة", "استجابات تلقائية متوقفة", "/settings"], ids_models: ["نموذجا الـ IDS يعملان", "نموذج IDS غير محمّل", "/models"], devices: ["كل الأجهزة معتمدة", "أجهزة تنتظر الاعتماد أو معزولة", "/devices"],
  unassigned_cases: ["لا توجد قضايا خطيرة بلا مكلَّف", "قضايا خطيرة بلا مكلَّف", "/cases"], pentest_findings: ["لا توجد ثغرات عالية مفتوحة", "ثغرات عالية مفتوحة", "/pentest"] };
function Posture() {
  const r = useGet<{ score: number; checks: Check[] }>([], "/security/posture", undefined, { refetchInterval: 60_000 });
  return (
    <section className="card">
      <SectionHead title="وضع الحماية" subtitle="محسوب من حالة النظام الآن" action={r.data && <Badge tone={r.data.score >= 85 ? "green" : r.data.score >= 60 ? "amber" : "red"}><Num>{r.data.score}%</Num></Badge>} />
      {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر الحساب." onRetry={() => r.refetch()} /> : <ul className="space-y-1">{r.data!.checks.map((c) => (
        <li key={c.key}><Link to={CHECKS[c.key]?.[2] ?? "/"} className="flex items-center gap-2 rounded-lg px-1 py-1.5 text-sm"><span aria-hidden className={c.ok ? "text-emerald-600" : "text-red-600"}>{c.ok ? "✓" : "✗"}</span>
          <span className="flex-1">{CHECKS[c.key]?.[c.ok ? 0 : 1] ?? c.key}</span>{(c.of != null || !c.ok) && <Num>{c.of != null ? `${c.value}/${c.of}` : c.value}</Num>}</Link></li>))}</ul>}
    </section>
  );
}

export default function Overview() {
  const nav = useNavigate();
  const o = useGet<Ov>([], "/security/overview", undefined, { refetchInterval: 30_000 });
  const qc = useQueryClient();
  const [live, setLive] = useState<Live[]>([]);
  const [up, setUp] = useState(false);
  useEffect(() => connectFeed((m) => {
    if (m.type !== "detection") return;
    setLive((x) => [{ ...m, at: Date.now() }, ...x].slice(0, 12));
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/security/overview") });
  }, setUp), [qc]);
  if (o.isLoading) return <Spinner />;
  if (o.isError || !o.data) return <ErrorState text="تعذّر تحميل النظرة العامة." onRetry={() => o.refetch()} />;
  const d = o.data;
  const bars = Object.entries(d.detections_by_label).map(([k, v]) => ({ name: ATTACK_AR[k] ?? k, count: v }));
  const sevTotal = Object.values(d.detections_by_severity).reduce((a, b) => a + b, 0);
  const severe = (d.detections_by_severity.high ?? 0) + (d.detections_by_severity.critical ?? 0);
  const pct = sevTotal ? Math.round((severe / sevTotal) * 100) : 0;
  const maxIp = Math.max(1, ...d.top_source_ips.map((r) => r.count));
  return (
    <>
      <PageIntro eyebrow="مركز العمليات الأمنية" title="النظرة الأمنية" description="الكشوفات والقضايا والدخول وثقة الأجهزة في منصة قطرة، لحظة بلحظة.">
        <LivePill danger={!up}>{up ? "البث المباشر متصل" : "البث المباشر غير متصل"}</LivePill>
        <Button variant="outline" onClick={() => nav("/audit")}><Icon name="clock" size={15} />سجل التدقيق</Button>
        <Button onClick={() => nav("/cases")}><Icon name="file" size={15} />القضايا</Button>
      </PageIntro>
      <div className="stats-grid">
        <StatCard icon="file" tone="red" label="قضايا مفتوحة" value={<Num>{d.open_cases}</Num>} note={<Link className="text-brand-600" to="/cases">متابعة القضايا</Link>} />
        <StatCard icon="pulse" tone="amber" label="كشوفات آخر 24 ساعة" value={<Num>{d.detections_24h}</Num>} chip={severe ? <><Num>{severe}</Num> عالية</> : undefined} note="من الـ IDS (HTTP و Flow)" />
        <StatCard icon="ban" tone="purple" label="عناوين IP محجوبة" value={<Num>{d.blocked_ips}</Num>} note={<Link className="text-brand-600" to="/blocked">إدارة الحجب</Link>} />
        <StatCard icon="cpu" tone="blue" label="أجهزة بانتظار الاعتماد" value={<Num>{d.pending_devices}</Num>} note={d.pending_devices ? <Link className="text-amber-600" to="/devices">مراجعة واعتماد</Link> : "كل الأجهزة معتمدة"} />
        <StatCard icon="lock" tone="amber" label="محاولات دخول فاشلة (24س)" value={<Num>{d.failed_logins_24h}</Num>} note={<Link className="text-brand-600" to="/access">سجل الدخول</Link>} />
        <StatCard icon="users" tone="green" label="جلسات نشطة" value={<Num>{d.active_sessions}</Num>} note={<>{Object.entries(d.users_by_role).map(([r, n], i) => <span key={r}>{i ? " · " : ""}{ROLE_AR[r] ?? r} <Num>{n}</Num></span>)}</>} />
        <StatCard icon="alert" tone="blue" label="أحداث أمنية (24س)" value={<Num>{d.security_events_24h}</Num>} note="من محرك القواعد" />
        <StatCard icon="clock" label="متوسط زمن الكشف (MTTD)" value={d.mttd_s == null ? "—" : fmtDuration(d.mttd_s)} note="من أول حدث إلى فتح القضية" />
        <StatCard icon="shield" label="متوسط زمن الاستجابة (MTTR)" value={d.mttr_s == null ? "—" : fmtDuration(d.mttr_s)} note="للقضايا المغلقة" />
      </div>
      <div className="dashboard-grid"><Trend /><Posture /></div>
      <div className="dashboard-grid">
        <section className="card">
          <SectionHead title="الهجمات حسب النوع" subtitle="آخر 24 ساعة" action={<Button variant="ghost" onClick={() => nav("/detections")}>كل الكشوفات <Icon name="arrow" size={14} /></Button>} />
          {bars.length ? <div className="h-60" dir="ltr"><ResponsiveContainer><BarChart data={bars} margin={{ left: -18 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="name" fontSize={10} interval={0} angle={-15} height={50} stroke="var(--muted)" /><YAxis allowDecimals={false} fontSize={11} stroke="var(--muted)" /><Tooltip formatter={(v: number) => [v, "كشوفات"]} /><Bar dataKey="count" fill="#4f46e5" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
            : <p className="py-10 text-center text-sm text-slate-500">لا توجد كشوفات في آخر 24 ساعة 👍</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(d.detections_by_severity).map(([k, v]) => <Badge key={k} tone={sevTone(k)}>{SEV_AR[k]}: <Num>{v}</Num></Badge>)}</div>
        </section>
        <section className="card ai-card">
          <div className="ai-heading"><span><Icon name="shield" /></span><div><small>مستوى التهديد</small><h2>{!sevTotal ? "لا توجد كشوفات" : pct >= 50 ? "تهديد مرتفع" : pct >= 20 ? "تهديد متوسط" : "تهديد منخفض"}</h2></div></div>
          <p>نسبة الكشوفات عالية الخطورة من كل كشوفات آخر 24 ساعة.</p>
          <div className="prediction-ring" style={{ background: `conic-gradient(var(--red) 0 ${pct}%, var(--line) ${pct}% 100%)` }}><div><strong><Num>{pct}%</Num></strong><small>عالية/حرجة</small></div></div>
          <div className="prediction-data"><div><span>كل الكشوفات</span><b><Num>{sevTotal}</Num></b></div><div><span>عالية وحرجة</span><b><Num>{severe}</Num></b></div></div>
          <div className="recommendation"><Icon name="spark" size={18} /><span>نماذج الـ IDS: HTTP <bdi>{d.ids_models.http ?? "—"}</bdi> · Flow <bdi>{d.ids_models.flow ?? "—"}</bdi></span></div>
          <Button className="relative z-10 w-full" onClick={() => nav("/models")}>نماذج الـ IDS</Button>
        </section>
      </div>
      <div className="bottom-grid" style={{ marginTop: 0 }}>
        <section className="card">
          <SectionHead title="الكشوفات المباشرة" subtitle="تصل عبر البث المباشر دون تحديث الصفحة" action={<LivePill danger={!up}>{up ? "متصل" : "غير متصل"}</LivePill>} />
          <Table rows={live} rowKey={(l) => l.id} empty="بانتظار كشوفات جديدة…" cols={[
            { header: "النوع", cell: (l) => ATTACK_AR[l.label] ?? l.label }, { header: "الخطورة", cell: (l) => <Badge tone={sevTone(l.severity)}>{SEV_AR[l.severity]}</Badge> },
            { header: "المصدر", cell: (l) => <Ip ip={l.src_ip} /> }, { header: "الثقة", cell: (l) => <Num>{Math.round(l.confidence * 100)}%</Num> },
            { header: "", cell: (l) => (l.case_id ? <Link className="text-brand-600" to={`/cases/${l.case_id}`}>القضية</Link> : null) }, { header: "الوقت", cell: (l) => ago(new Date(l.at)) }]} />
        </section>
        <section className="card">
          <SectionHead title="أكثر المصادر نشاطاً" subtitle="عناوين IP حسب عدد الكشوفات" />
          {d.top_source_ips.map((r) => (
            <div className="alert-item" key={r.ip}><span className="alert-symbol critical"><Icon name="server" size={16} /></span>
              <div><b><Ip ip={r.ip} /></b><div className="progress red"><i style={{ width: `${(r.count / maxIp) * 100}%` }} /></div></div><b><Num>{r.count}</Num></b></div>))}
          {!d.top_source_ips.length && <p className="py-6 text-center text-sm text-slate-500">لا توجد بيانات</p>}
          <Button variant="outline" className="mt-3 w-full" onClick={() => nav("/blocked")}>عناوين IP المحجوبة</Button>
        </section>
      </div>
    </>
  );
}
