import { Button, Card, ErrorState, Field, Select, Spinner, fmtDateTime, fmtTime, useToast } from "@qatra/ui";
import { errorMessage } from "@qatra/api-client";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { List, api, useGet } from "../lib";

const KINDS: Record<string, [string, string]> = { soil_moisture: ["رطوبة التربة", "%"], air_temperature: ["حرارة الهواء", "°C"], air_humidity: ["رطوبة الهواء", "%"], water_level: ["مستوى خزان المياه", "%"] };
const RANGES: Record<string, number> = { "24": 24, "168": 168, "720": 720 };

export default function Readings() {
  const zones = useGet<List<{ id: string; name: string; farm_id: string }>>([], "/admin/zones", { limit: 200 });
  const farms = useGet<List<{ id: string; name: string }>>([], "/admin/farms", { limit: 200 });
  const [params] = useSearchParams();
  const [zone, setZone] = useState("");
  const [farm, setFarm] = useState("");
  const [kind, setKind] = useState(params.get("kind") && KINDS[params.get("kind")!] ? params.get("kind")! : "soil_moisture");
  const tank = kind === "water_level";
  const farmId = farm || farms.data?.items[0]?.id;
  const [hours, setHours] = useState("24");
  const [interval, setInterval_] = useState("1h");
  const toast = useToast();
  const zoneId = zone || zones.data?.items[0]?.id;
  const target = tank ? { farm_id: farmId } : { zone_id: zoneId };
  const ready = tank ? !!farmId : !!zoneId;
  const { from, to } = useMemo(() => { const t = new Date(); return { to: t.toISOString(), from: new Date(t.getTime() - RANGES[hours] * 3600_000).toISOString() }; }, [hours, zoneId, farmId, kind, interval]);
  const r = useGet<{ points: { t: string; v: number; min?: number; max?: number }[] }>([zoneId, farmId, kind, hours, interval], "/admin/readings", { ...target, kind, interval, from, to }, { enabled: ready });
  const [label, unit] = KINDS[kind];
  const exportCsv = async () => {
    try { await api.download(`/admin/readings?${tank ? `farm_id=${farmId}` : `zone_id=${zoneId}`}&kind=${kind}&interval=${interval}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&format=csv`, `readings-${kind}.csv`); }
    catch (e) { toast(errorMessage(e), "err"); }
  };
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الزراعة">قراءات الحساسات</h1>
      <Card>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          {tank ? <Field label="المزرعة"><Select value={farmId ?? ""} onChange={(e) => setFarm(e.target.value)}>{farms.data?.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
            : <Field label="المنطقة"><Select value={zoneId ?? ""} onChange={(e) => setZone(e.target.value)}>{zones.data?.items.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select></Field>}
          <Field label="القياس"><Select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</Select></Field>
          <Field label="الفترة"><Select value={hours} onChange={(e) => setHours(e.target.value)}><option value="24">24 ساعة</option><option value="168">7 أيام</option><option value="720">30 يوماً</option></Select></Field>
          <Field label="التجميع"><Select value={interval} onChange={(e) => setInterval_(e.target.value)}><option value="raw">خام</option><option value="5m">5 دقائق</option><option value="1h">ساعة</option><option value="1d">يوم</option></Select></Field>
        </div>
        {!ready ? <p className="py-8 text-center text-sm text-slate-500">{tank ? "لا توجد مزارع." : "لا توجد مناطق."}</p> : r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل القراءات." onRetry={() => r.refetch()} /> :
          r.data!.points.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">لا توجد قراءات في هذه الفترة.</p> : (
            <div className="h-72" dir="ltr"><ResponsiveContainer><LineChart data={r.data!.points}><CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis dataKey="t" fontSize={11} tickFormatter={(t) => (hours === "24" ? fmtTime(t) : fmtDateTime(t).split("،")[0])} /><YAxis fontSize={11} unit={unit} domain={["auto", "auto"]} />
              <Tooltip labelFormatter={(t) => fmtDateTime(String(t))} formatter={(v: number) => [`${v}${unit}`, label]} /><Line type="monotone" dataKey="v" stroke="#16845b" dot={false} strokeWidth={2} /></LineChart></ResponsiveContainer></div>)}
        <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>التوقيت: طرابلس (UTC+2)</span><Button variant="outline" disabled={!ready} onClick={exportCsv}>تصدير CSV</Button></div>
      </Card>
    </div>
  );
}
