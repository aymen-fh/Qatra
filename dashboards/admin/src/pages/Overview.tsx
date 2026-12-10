import { Badge, Card, ErrorState, Num, Spinner, Stat, Table, ago, fmtNum } from "@qatra/ui";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { List, SEVERITY_AR, useGet } from "../lib";

type Overview = { farmers: number; farms: number; zones: number; devices: number; devices_online: number; devices_pending: number; crops: number; water_today_l: number;
  irrigation_events_today: number; running_now: number; open_alerts: number; farm_map: { id: string; name: string; lat: number; lng: number }[] };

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

export default function OverviewPage() {
  const o = useGet<Overview>([], "/admin/stats/overview", undefined, { refetchInterval: 30_000 });
  const alerts = useGet<List<any>>([], "/admin/alerts", { open_only: true, limit: 5 });
  const ev = useGet<List<any>>([], "/admin/irrigation-events", { limit: 8 });
  if (o.isLoading) return <Spinner />;
  if (o.isError || !o.data) return <ErrorState text="تعذّر تحميل النظرة العامة." onRetry={() => o.refetch()} />;
  const d = o.data;
  const byZone = (ev.data?.items ?? []).filter((e) => e.actual_volume_l ?? e.planned_volume_l).map((e) => ({ name: e.zone_name, liters: e.actual_volume_l ?? e.planned_volume_l }));
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-extrabold">نظرة عامة</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="المزارعون" value={<Num>{d.farmers}</Num>} />
        <Stat label="المزارع" value={<Num>{d.farms}</Num>} />
        <Stat label="المناطق" value={<Num>{d.zones}</Num>} />
        <Stat label="الأجهزة المتصلة" value={<Num>{d.devices_online}/{d.devices}</Num>} hint={d.devices_pending ? <Link className="text-amber-600" to="/devices"><Num>{d.devices_pending}</Num> بانتظار اعتماد الأمن</Link> : undefined} />
        <Stat label="مياه اليوم (لتر)" value={<Num>{fmtNum(d.water_today_l)}</Num>} />
        <Stat label="عمليات الري اليوم" value={<Num>{d.irrigation_events_today}</Num>} hint={d.running_now ? <>الجارية الآن: <Num>{d.running_now}</Num></> : undefined} />
        <Stat label="تنبيهات مفتوحة" value={<Num>{d.open_alerts}</Num>} />
        <Stat label="المحاصيل المفعّلة" value={<Num>{d.crops}</Num>} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="خريطة المزارع"><FarmMap farms={d.farm_map} /></Card>
        <Card title="آخر عمليات الري (لتر)">
          {byZone.length ? <div className="h-52" dir="ltr"><ResponsiveContainer><BarChart data={byZone}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Bar dataKey="liters" fill="#16a34a" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
            : <p className="py-8 text-center text-sm text-slate-500">لا توجد عمليات ري بعد.</p>}
        </Card>
      </div>
      <Card title="تنبيهات مفتوحة" actions={<Link className="text-sm text-brand-600" to="/alerts">عرض الكل</Link>}>
        <Table rows={alerts.data?.items ?? []} rowKey={(a) => a.id} empty="لا توجد تنبيهات مفتوحة 👍" cols={[
          { header: "الخطورة", cell: (a) => <Badge tone={a.severity === "critical" || a.severity === "high" ? "red" : "amber"}>{SEVERITY_AR[a.severity]}</Badge> },
          { header: "الرسالة", cell: (a) => a.message_ar }, { header: "الوقت", cell: (a) => ago(a.created_at) }]} />
      </Card>
    </div>
  );
}
