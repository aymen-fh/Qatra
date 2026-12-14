import { Badge, Button, Card, ErrorState, Input, Num, Pager, Spinner, Table, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { List, api, useAct, useGet } from "../lib";

export default function Audit() {
  const [q, setQ] = useState("");
  const [off, setOff] = useState(0);
  const r = useGet<List<any>>([], "/security/audit-logs", { q, limit: 30, offset: off });
  const [res, setRes] = useState<{ audit?: any; custody?: any }>({});
  const check = useAct(async () => ({ audit: await api.get("/security/audit-logs/verify-chain"), custody: await api.get("/security/custody/verify-chain") }), { onDone: setRes });
  const Chip = ({ name, v }: { name: string; v?: any }) => v ? <Badge tone={v.valid ? "green" : "red"}>{name}: {v.valid ? `✓ سليمة (${v.checked})` : `✗ مكسورة عند #${v.first_bad_id}`}</Badge> : null;
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الحوكمة">سجل التدقيق</h1>
      <Card actions={<><Input aria-label="بحث" placeholder="بحث بالإجراء أو الكيان…" className="!w-56 !py-1.5" value={q} onChange={(e) => { setQ(e.target.value); setOff(0); }} /><Button disabled={check.isPending} onClick={() => check.mutate()}>التحقق من السلاسل</Button></>}>
        <div className="mb-3 flex flex-wrap gap-2"><Chip name="سجل التدقيق" v={res.audit} /><Chip name="سلسلة الحيازة" v={res.custody} /></div>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(a) => String(a.id)} empty="لا توجد سجلات" cols={[
            { header: "#", cell: (a) => <Num>{a.id}</Num> }, { header: "الوقت", cell: (a) => fmtDateTime(a.ts) }, { header: "الدور", cell: (a) => a.actor_role ?? "—" }, { header: "الإجراء", cell: (a) => <span dir="ltr">{a.action}</span> },
            { header: "الكيان", cell: (a) => <span dir="ltr" className="text-xs">{a.entity ?? ""} {a.entity_id ?? ""}</span> }, { header: "IP", cell: (a) => <Num>{a.ip ?? "—"}</Num> },
            { header: "الهاش", cell: (a) => <span className="font-mono text-[10px]" dir="ltr" title={a.hash}>{a.hash.slice(0, 12)}…</span> }]} />
          <Pager total={r.data!.total} limit={30} offset={off} onChange={setOff} /></>)}
      </Card>
      <p className="text-xs text-slate-500">السجل للقراءة فقط؛ كل صف يرتبط بهاش الصف السابق، وأي تعديل أو حذف يكسر السلسلة.</p>
    </div>
  );
}
