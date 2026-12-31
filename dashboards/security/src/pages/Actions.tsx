import { Badge, Button, Card, Confirm, ErrorState, Num, Pager, Select, Spinner, Table, ago, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ACTION_AR, ACTION_STATUS_AR, List, REVERSIBLE, actionTone, human, api, useAct, useGet } from "../lib";
import { Ip } from "../parts";

export default function Actions() {
  const [f, setF] = useState({ action: "", status: "", automatic: "" });
  const [off, setOff] = useState(0);
  const [rev, setRev] = useState<any>(null);
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setOff(0); };
  const r = useGet<List<any>>([], "/security/actions", { ...f, limit: 25, offset: off }, { refetchInterval: 20_000 });
  const doRev = useAct((id: string) => api.post(`/security/actions/${id}/revert`), { ok: "تم التراجع", invalidate: ["/security/"], onDone: () => setRev(null) });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="المراقبة">الاستجابة للحوادث</h1>
      <Card actions={<>
        <Select aria-label="الإجراء" className="!w-auto !py-1.5" value={f.action} onChange={(e) => set("action", e.target.value)}><option value="">كل الإجراءات</option>{Object.entries(ACTION_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="الحالة" className="!w-auto !py-1.5" value={f.status} onChange={(e) => set("status", e.target.value)}><option value="">كل الحالات</option>{Object.entries(ACTION_STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="المنفّذ" className="!w-auto !py-1.5" value={f.automatic} onChange={(e) => set("automatic", e.target.value)}><option value="">تلقائي ويدوي</option><option value="true">تلقائي</option><option value="false">يدوي</option></Select></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(a) => a.id} empty="لا توجد إجراءات" cols={[
            { header: "الإجراء", cell: (a) => <b className="font-semibold">{ACTION_AR[a.action] ?? a.action}</b> }, { header: "الهدف", cell: (a) => (a.params?.ip ? <Ip ip={a.params.ip} /> : <span className="text-xs"><bdi>{a.target ?? "—"}</bdi></span>) },
            { header: "القضية", cell: (a) => <Link className="text-brand-600" to={`/cases/${a.case_id}`}><Num>{a.case_number ?? "—"}</Num></Link> }, { header: "نفّذه", cell: (a) => (a.automatic ? "تلقائي" : a.executed_by_name ?? "يدوي") },
            { header: "الحالة", cell: (a) => <Badge tone={actionTone(a.status)}>{ACTION_STATUS_AR[a.status] ?? a.status}</Badge> }, { header: "النتيجة", cell: (a) => <span className="text-xs">{human(a.result)}</span> }, { header: "الوقت", cell: (a) => ago(a.executed_at) }, { header: "ينتهي", cell: (a) => (a.expires_at && a.status === "done" ? fmtDateTime(a.expires_at) : "—") },
            { header: "", cell: (a) => (a.status === "done" && REVERSIBLE.includes(a.action) ? <Button variant="outline" onClick={() => setRev(a)}>تراجع</Button> : null) }]} />
          <Pager total={r.data!.total} limit={25} offset={off} onChange={setOff} /></>)}
      </Card>
      {rev && <Confirm title="التراجع عن إجراء" text={`سيتم التراجع عن «${ACTION_AR[rev.action] ?? rev.action}» في ${rev.case_number}.`} busy={doRev.isPending} onConfirm={() => doRev.mutate(rev.id)} onClose={() => setRev(null)} />}
    </div>
  );
}
