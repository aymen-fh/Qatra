import { Badge, Card, ErrorState, Input, Num, Pager, Select, Spinner, Table, ago, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { List, SEV_AR, SOURCE_AR, eventAr, useGet } from "../lib";
import { Ip, Seg, Sev } from "../parts";

function EventsTab() {
  const [f, setF] = useState({ source: "", severity: "", src_ip: "" });
  const [off, setOff] = useState(0);
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setOff(0); };
  const r = useGet<List<any>>([], "/security/events", { ...f, src_ip: f.src_ip.trim(), limit: 30, offset: off }, { refetchInterval: 20_000 });
  return (
    <Card title="الأحداث الأمنية" actions={<>
      <Select aria-label="المصدر" className="!w-auto !py-1.5" value={f.source} onChange={(e) => set("source", e.target.value)}><option value="">كل المصادر</option>{Object.entries(SOURCE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Select aria-label="الخطورة" className="!w-auto !py-1.5" value={f.severity} onChange={(e) => set("severity", e.target.value)}><option value="">كل المستويات</option>{Object.entries(SEV_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Input aria-label="عنوان IP" className="!w-40 !py-1.5" dir="ltr" placeholder="203.0.113.7" value={f.src_ip} onChange={(e) => set("src_ip", e.target.value)} /></>}>
      {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
        <Table rows={r.data!.items} rowKey={(e) => e.id} empty="لا توجد أحداث" cols={[
          { header: "الحدث", cell: (e) => <b className="font-semibold">{eventAr(e.event_type)}</b> }, { header: "الخطورة", cell: (e) => <Sev s={e.severity} /> }, { header: "المصدر", cell: (e) => SOURCE_AR[e.source] ?? e.source },
          { header: "العنوان", cell: (e) => <Ip ip={e.src_ip} /> }, { header: "المستخدم", cell: (e) => e.user_name ?? "—" },
          { header: "التفاصيل", cell: (e) => <span dir="ltr" className="block max-w-xs truncate text-xs" title={e.payload_excerpt ?? e.endpoint ?? ""}>{e.payload_excerpt ?? e.endpoint ?? "—"}</span> }, { header: "الوقت", cell: (e) => ago(e.created_at) }]} />
        <Pager total={r.data!.total} limit={30} offset={off} onChange={setOff} /></>)}
    </Card>
  );
}

function RequestsTab() {
  const [f, setF] = useState({ ip: "", path: "", method: "", status: "" });
  const [off, setOff] = useState(0);
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setOff(0); };
  const r = useGet<List<any>>([], "/security/requests", { ...f, ip: f.ip.trim(), path: f.path.trim(), limit: 30, offset: off });
  return (
    <Card title="سجل طلبات الواجهة" actions={<>
      <Select aria-label="الطريقة" className="!w-auto !py-1.5" value={f.method} onChange={(e) => set("method", e.target.value)}><option value="">كل الطرق</option>{["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m}>{m}</option>)}</Select>
      <Select aria-label="حالة الرد" className="!w-auto !py-1.5" value={f.status} onChange={(e) => set("status", e.target.value)}><option value="">كل الردود</option>{["2xx", "3xx", "4xx", "5xx"].map((m) => <option key={m}>{m}</option>)}</Select>
      <Input aria-label="المسار" className="!w-40 !py-1.5" dir="ltr" placeholder="/auth/login" value={f.path} onChange={(e) => set("path", e.target.value)} />
      <Input aria-label="عنوان IP" className="!w-36 !py-1.5" dir="ltr" placeholder="203.0.113.7" value={f.ip} onChange={(e) => set("ip", e.target.value)} /></>}>
      {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
        <Table rows={r.data!.items} rowKey={(e) => e.id} empty="لا توجد طلبات" cols={[
          { header: "الوقت", cell: (e) => fmtDateTime(e.created_at) }, { header: "العنوان", cell: (e) => <Ip ip={e.ip} /> }, { header: "الطلب", cell: (e) => <span dir="ltr" className="block max-w-md truncate text-xs" title={e.path + (e.query ? `?${e.query}` : "")}><b>{e.method}</b> {e.path}{e.query ? `?${e.query}` : ""}</span> },
          { header: "الرد", cell: (e) => <Badge tone={e.status < 400 ? "green" : e.status < 500 ? "amber" : "red"}><Num>{e.status}</Num></Badge> }, { header: "الزمن", cell: (e) => <Num>{e.latency_ms} ms</Num> },
          { header: "العميل", cell: (e) => <span dir="ltr" className="block max-w-[10rem] truncate text-xs" title={e.user_agent ?? ""}>{e.user_agent || "—"}</span> }]} />
        <Pager total={r.data!.total} limit={30} offset={off} onChange={setOff} /></>)}
      <p className="mt-2 text-xs text-slate-500">يُحفظ 14 يوماً. محتوى الطلبات لا يُخزَّن هنا، والتوكنات تُخفى.</p>
    </Card>
  );
}

export default function Events() {
  const [tab, setTab] = useState<"events" | "requests">("events");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="page-title" data-eyebrow="المراقبة">الأحداث والسجلات</h1>
        <Seg label="نوع السجل" value={tab} onChange={setTab} options={[["events", "الأحداث الأمنية"], ["requests", "طلبات الواجهة"]]} /></div>
      {tab === "events" ? <EventsTab /> : <RequestsTab />}
    </div>
  );
}
