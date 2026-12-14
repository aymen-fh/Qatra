import { Badge, Button, Card, ErrorState, Pager, Select, Spinner, Table, ago } from "@qatra/ui";
import { useState } from "react";
import { List, SEVERITY_AR, api, useAct, useGet } from "../lib";

const KIND_AR: Record<string, string> = { low_moisture: "رطوبة منخفضة", sensor_offline: "حساس غير متصل", abnormal_value: "قراءة شاذة", pump_fault: "عطل مضخة", valve_fault: "عطل صمام", irrigation_failed: "فشل ري", help_request: "طلب مساعدة من مزارع" };

export default function Alerts() {
  const [open, setOpen] = useState(true);
  const [sev, setSev] = useState("");
  const [offset, setOffset] = useState(0);
  const r = useGet<List<any>>([], "/admin/alerts", { open_only: open, severity: sev, limit: 25, offset }, { refetchInterval: 20_000 });
  const ack = useAct((id: string) => api.post(`/admin/alerts/${id}/ack`), { ok: "تم إقرار التنبيه", invalidate: ["/admin/alerts", "/admin/stats"] });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الإدارة">التنبيهات</h1>
      <Card actions={<>
        <Select aria-label="الخطورة" className="!w-auto !py-1.5" value={sev} onChange={(e) => { setSev(e.target.value); setOffset(0); }}><option value="">كل المستويات</option>{Object.entries(SEVERITY_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Button variant={open ? "primary" : "outline"} onClick={() => { setOpen(!open); setOffset(0); }}>{open ? "المفتوحة فقط" : "الكل"}</Button></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل التنبيهات." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(a) => a.id} empty="لا توجد تنبيهات" cols={[
            { header: "الخطورة", cell: (a) => <Badge tone={a.severity === "critical" || a.severity === "high" ? "red" : a.severity === "medium" ? "amber" : "gray"}>{SEVERITY_AR[a.severity]}</Badge> },
            { header: "النوع", cell: (a) => KIND_AR[a.kind] ?? a.kind }, { header: "الرسالة", cell: (a) => a.message_ar }, { header: "الوقت", cell: (a) => ago(a.created_at) },
            { header: "", cell: (a) => (a.acknowledged_at ? <Badge tone="green">تم الإقرار</Badge> : <Button variant="outline" disabled={ack.isPending} onClick={() => ack.mutate(a.id)}>إقرار</Button>) }]} />
          <Pager total={r.data!.total} limit={25} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
    </div>
  );
}
