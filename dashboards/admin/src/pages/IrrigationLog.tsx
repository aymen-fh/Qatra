import { Badge, Card, ErrorState, Num, Pager, Select, Spinner, Table, fmtDateTime, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { List, STATUS_AR, TRIGGER_AR, useGet } from "../lib";

export default function IrrigationLog() {
  const [status, setStatus] = useState("");
  const [trigger, setTrigger] = useState("");
  const [offset, setOffset] = useState(0);
  const r = useGet<List<any>>([], "/admin/irrigation-events", { status, trigger, limit: 25, offset }, { refetchInterval: 15_000 });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الزراعة">سجل الري</h1>
      <Card actions={<>
        <Select aria-label="الحالة" className="!w-auto !py-1.5" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">كل الحالات</option>{Object.entries(STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="المصدر" className="!w-auto !py-1.5" value={trigger} onChange={(e) => { setTrigger(e.target.value); setOffset(0); }}><option value="">كل المصادر</option>{Object.entries(TRIGGER_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل السجل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(e) => e.id} empty="لا توجد عمليات ري" cols={[
            { header: "المنطقة", cell: (e) => <b>{e.zone_name}</b> }, { header: "المصدر", cell: (e) => TRIGGER_AR[e.trigger] },
            { header: "الحالة", cell: (e) => <Badge tone={e.status === "completed" ? "green" : e.status === "failed" ? "red" : e.status === "aborted" ? "amber" : "blue"}>{STATUS_AR[e.status]}</Badge> },
            { header: "البدء", cell: (e) => fmtDateTime(e.started_at ?? e.planned_start) }, { header: "المدة (د)", cell: (e) => <Num>{e.duration_s != null ? fmtNum(e.duration_s / 60, 1) : "—"}</Num> },
            { header: "الحجم (ل)", cell: (e) => <Num>{fmtNum(e.actual_volume_l ?? e.planned_volume_l, 1)}</Num> },
            { header: "الرطوبة", cell: (e) => <Num>{e.moisture_before != null ? `${fmtNum(e.moisture_before, 0)}% ← ${fmtNum(e.moisture_after, 0)}%` : "—"}</Num> },
            { header: "السبب", cell: (e) => <span className="text-xs text-slate-500">{e.abort_reason ?? ""}</span> }]} />
          <Pager total={r.data!.total} limit={25} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
    </div>
  );
}
