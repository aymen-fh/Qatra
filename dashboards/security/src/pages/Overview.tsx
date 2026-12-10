import { Badge, Card, ErrorState, Num, Spinner, Stat, Table, ago, fmtDuration } from "@qatra/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ATTACK_AR, SEV_AR, connectFeed, sevTone, useGet } from "../lib";

type Ov = { users_by_role: Record<string, number>; active_sessions: number; failed_logins_24h: number; security_events_24h: number; open_cases: number; detections_24h: number;
  detections_by_label: Record<string, number>; detections_by_severity: Record<string, number>; top_source_ips: { ip: string; count: number }[]; blocked_ips: number; pending_devices: number;
  mttd_s: number | null; mttr_s: number | null; ids_models: { http: string | null; flow: string | null } };
type Live = { id: string; label: string; severity: string; confidence: number; src_ip: string | null; case_id: string | null; at: number };

export default function Overview() {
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
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between"><h1 className="text-xl font-extrabold">النظرة الأمنية</h1>
        <Badge tone={up ? "green" : "gray"}>{up ? "البث المباشر متصل" : "البث المباشر غير متصل"}</Badge></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="قضايا مفتوحة" value={<Link to="/cases"><Num>{d.open_cases}</Num></Link>} />
        <Stat label="كشوفات آخر 24 ساعة" value={<Num>{d.detections_24h}</Num>} />
        <Stat label="IP محجوبة" value={<Link to="/blocked"><Num>{d.blocked_ips}</Num></Link>} />
        <Stat label="أجهزة بانتظار الاعتماد" value={<Link to="/devices"><Num>{d.pending_devices}</Num></Link>} />
        <Stat label="محاولات دخول فاشلة (24س)" value={<Num>{d.failed_logins_24h}</Num>} />
        <Stat label="أحداث أمنية (24س)" value={<Num>{d.security_events_24h}</Num>} />
        <Stat label="متوسط زمن الكشف (MTTD)" value={d.mttd_s == null ? "—" : fmtDuration(d.mttd_s)} />
        <Stat label="متوسط زمن الاستجابة (MTTR)" value={d.mttr_s == null ? "—" : fmtDuration(d.mttr_s)} hint="للقضايا المغلقة" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="الهجمات حسب النوع (24 ساعة)">
          {bars.length ? <div className="h-56" dir="ltr"><ResponsiveContainer><BarChart data={bars}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" fontSize={10} interval={0} angle={-15} height={50} /><YAxis allowDecimals={false} fontSize={11} /><Tooltip /><Bar dataKey="count" fill="#dc2626" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
            : <p className="py-10 text-center text-sm text-slate-500">لا توجد كشوفات في آخر 24 ساعة 👍</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(d.detections_by_severity).map(([k, v]) => <Badge key={k} tone={sevTone(k)}>{SEV_AR[k]}: <Num>{v}</Num></Badge>)}</div>
        </Card>
        <Card title="الكشوفات المباشرة">
          <Table rows={live} rowKey={(l) => l.id} empty="بانتظار كشوفات جديدة…" cols={[
            { header: "النوع", cell: (l) => ATTACK_AR[l.label] ?? l.label }, { header: "الخطورة", cell: (l) => <Badge tone={sevTone(l.severity)}>{SEV_AR[l.severity]}</Badge> },
            { header: "المصدر", cell: (l) => <Num>{l.src_ip ?? "—"}</Num> }, { header: "الثقة", cell: (l) => <Num>{Math.round(l.confidence * 100)}%</Num> },
            { header: "", cell: (l) => (l.case_id ? <Link className="text-brand-600" to={`/cases/${l.case_id}`}>القضية</Link> : null) }, { header: "الوقت", cell: (l) => ago(new Date(l.at)) }]} />
        </Card>
      </div>
      <Card title="أكثر المصادر نشاطاً">
        <Table rows={d.top_source_ips} rowKey={(r) => r.ip} empty="لا توجد بيانات" cols={[{ header: "العنوان", cell: (r) => <Num>{r.ip}</Num> }, { header: "عدد الكشوفات", cell: (r) => <Num>{r.count}</Num> }]} />
      </Card>
      <p className="text-xs text-slate-500">نماذج الـ IDS المفعّلة: HTTP {d.ids_models.http ?? "—"} · Flow {d.ids_models.flow ?? "—"}</p>
    </div>
  );
}
