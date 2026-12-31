import { Badge, Button, Card, Confirm, ErrorState, Num, Spinner, StatCard, Table, ago, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ATTACK_AR, CASE_STATUS_AR, DETECTOR_AR, api, useAct, useGet } from "../lib";
import { DetectionModal, LoginTable, Sev } from "../parts";

export default function IpProfile() {
  const { ip = "" } = useParams();
  const nav = useNavigate();
  const r = useGet<any>([], `/security/ip/${encodeURIComponent(ip)}`);
  const [ask, setAsk] = useState(false);
  const [det, setDet] = useState<any>(null);
  const toggle = useAct((block: boolean) => (block ? api.post("/security/blocked-ips", { ip, hours: 24, reason: "حجب يدوي من ملف العنوان", scope: "both" }) : api.del(`/security/blocked-ips/${encodeURIComponent(ip)}`)), { ok: "تم التنفيذ", invalidate: ["/security/"], onDone: () => setAsk(false) });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل ملف العنوان." onRetry={() => r.refetch()} />;
  const d = r.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2"><h1 className="page-title" data-eyebrow="ملف العنوان"><Num>{d.ip}</Num></h1>
          {d.blocked ? <Badge tone="red">محجوب {d.blocked.expires_at ? <>حتى {fmtDateTime(d.blocked.expires_at)}</> : "دائماً"}</Badge> : <Badge tone="green">غير محجوب</Badge>}{d.protected && <Badge tone="blue">محمي من الحجب</Badge>}{d.is_you && <Badge tone="amber">هذا عنوانك</Badge>}</div>
        {(d.blocked || (!d.protected && !d.is_you)) && <Button variant={d.blocked ? "outline" : "danger"} onClick={() => setAsk(true)}>{d.blocked ? "فك الحجب" : "حجب 24 ساعة"}</Button>}
      </div>
      <div className="stats-grid !mb-0 lg:!grid-cols-4">
        <StatCard icon="pulse" tone="red" label="كشوفات" value={<Num>{d.counts.detections}</Num>} note={d.first_seen_at ? <>أول ظهور {ago(d.first_seen_at)}</> : undefined} />
        <StatCard icon="file" tone="amber" label="قضايا" value={<Num>{d.counts.cases}</Num>} />
        <StatCard icon="lock" tone="purple" label="دخول فاشل" value={<Num>{d.counts.failed_logins}</Num>} />
        <StatCard icon="server" tone="blue" label="طلبات (14 يوماً)" value={<Num>{d.counts.requests}</Num>} note={d.last_seen_at ? <>آخر ظهور {ago(d.last_seen_at)}</> : undefined} />
      </div>
      <Card title="القضايا"><Table rows={d.cases as any[]} rowKey={(c) => c.id} empty="لا توجد قضايا" onRow={(c) => nav(`/cases/${c.id}`)} cols={[{ header: "الرقم", cell: (c) => <Num>{c.case_number}</Num> }, { header: "العنوان", cell: (c) => c.title }, { header: "الخطورة", cell: (c) => <Sev s={c.severity} /> }, { header: "الحالة", cell: (c) => CASE_STATUS_AR[c.status] }]} /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="آخر الكشوفات"><Table rows={d.detections as any[]} rowKey={(x) => x.id} empty="لا توجد كشوفات" onRow={setDet} cols={[{ header: "النوع", cell: (x) => ATTACK_AR[x.label] ?? x.label }, { header: "كاشفه", cell: (x) => DETECTOR_AR[x.detector] }, { header: "الثقة", cell: (x) => <Num>{Math.round(x.confidence * 100)}%</Num> }, { header: "الوقت", cell: (x) => ago(x.created_at) }]} /></Card>
        <Card title="محاولات الدخول"><LoginTable rows={d.logins} /></Card>
      </div>
      <Card title="آخر الطلبات"><Table rows={d.requests as any[]} rowKey={(x) => x.id} empty="لا توجد طلبات" cols={[{ header: "الوقت", cell: (x) => fmtDateTime(x.created_at) }, { header: "الطلب", cell: (x) => <span dir="ltr" className="text-xs"><b>{x.method}</b> {x.path}</span> }, { header: "الرد", cell: (x) => <Num>{x.status}</Num> }, { header: "العميل", cell: (x) => <span dir="ltr" className="text-xs">{x.user_agent || "—"}</span> }]} /></Card>
      {ask && <Confirm title={d.blocked ? "فك الحجب" : "حجب العنوان"} danger={!d.blocked} text={d.blocked ? <>سيتمكن <Num>{ip}</Num> من الوصول مجدداً.</> : <>سيُمنع <Num>{ip}</Num> من الوصول للواجهة والبوابة 24 ساعة.</>} busy={toggle.isPending} onConfirm={() => toggle.mutate(!d.blocked)} onClose={() => setAsk(false)} />}
      {det && <DetectionModal d={det} onClose={() => setDet(null)} />}
    </div>
  );
}
