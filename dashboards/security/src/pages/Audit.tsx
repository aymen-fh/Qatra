import { Badge, Button, Card, ErrorState, Input, Num, Modal, Pager, Select, Spinner, Table, fmtDateTime, useToast } from "@qatra/ui";
import { errorMessage } from "@qatra/api-client";
import { useState } from "react";
import { List, ROLE_AR, api, useAct, useGet } from "../lib";
import { Ip, Json, Row } from "../parts";

const Chip = ({ name, v }: { name: string; v?: any }) => v ? <Badge tone={v.valid ? "green" : "red"}>{name}: {v.valid ? `✓ سليمة (${v.checked})` : `✗ مكسورة عند #${v.first_bad_seq ?? v.first_bad_id}`}</Badge> : null;

export default function Audit() {
  const [q, setQ] = useState("");
  const [off, setOff] = useState(0);
  const [role, setRole] = useState("");
  const [row, setRow] = useState<any>(null);
  const toast = useToast();
  const r = useGet<List<any>>([], "/security/audit-logs", { q, role, limit: 30, offset: off });
  const [res, setRes] = useState<{ audit?: any; custody?: any }>({});
  const check = useAct(async () => ({ audit: await api.get("/security/audit-logs/verify-chain"), custody: await api.get("/security/custody/verify-chain") }), { onDone: setRes });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الحوكمة">سجل التدقيق</h1>
      <Card actions={<><Input aria-label="بحث" placeholder="بحث بالإجراء أو الكيان…" className="!w-56 !py-1.5" value={q} onChange={(e) => { setQ(e.target.value); setOff(0); }} /><Select aria-label="الدور" className="!w-auto !py-1.5" value={role} onChange={(e) => { setRole(e.target.value); setOff(0); }}><option value="">كل الأدوار</option><option value="admin">مشرف</option><option value="super_admin">مشرف أمن</option></Select>
        <Button variant="outline" onClick={() => api.download(`/security/audit-logs/export?q=${encodeURIComponent(q)}&role=${role}`, "audit_log.csv").catch((e) => toast(errorMessage(e), "err"))}>تصدير CSV</Button><Button disabled={check.isPending} onClick={() => check.mutate()}>التحقق من السلاسل</Button></>}>
        <div className="mb-3 flex flex-wrap gap-2"><Chip name="سجل التدقيق" v={res.audit} /><Chip name="سلسلة الحيازة" v={res.custody} /></div>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(a) => String(a.id)} empty="لا توجد سجلات" onRow={setRow} cols={[
            { header: "#", cell: (a) => <Num>{a.id}</Num> }, { header: "الوقت", cell: (a) => fmtDateTime(a.ts) }, { header: "المنفّذ", cell: (a) => a.actor_name ?? ROLE_AR[a.actor_role] ?? "—" }, { header: "الإجراء", cell: (a) => <span dir="ltr">{a.action}</span> },
            { header: "الكيان", cell: (a) => <span dir="ltr" className="text-xs">{a.entity ?? ""} {a.entity_id ?? ""}</span> }, { header: "IP", cell: (a) => <Ip ip={a.ip} /> },
            { header: "الهاش", cell: (a) => <span className="font-mono text-[10px]" dir="ltr" title={a.hash}>{a.hash.slice(0, 12)}…</span> }]} />
          <Pager total={r.data!.total} limit={30} offset={off} onChange={setOff} /></>)}
      </Card>
      {row && <Modal title={`سجل #${row.id}`} onClose={() => setRow(null)} footer={<Button variant="outline" onClick={() => setRow(null)}>إغلاق</Button>}>
        <Row k="الوقت">{fmtDateTime(row.ts)}</Row><Row k="المنفّذ">{row.actor_name ?? "—"} {row.actor_role && <>({ROLE_AR[row.actor_role] ?? row.actor_role})</>}</Row><Row k="الإجراء"><span dir="ltr">{row.action}</span></Row><Row k="الكيان"><span dir="ltr" className="text-xs">{row.entity} {row.entity_id}</span></Row><Row k="IP"><Ip ip={row.ip} /></Row>
        {row.before && <div className="mt-3"><b className="text-sm">قبل</b><Json v={row.before} /></div>}{row.after && <div className="mt-3"><b className="text-sm">بعد</b><Json v={row.after} /></div>}
        <div className="mt-3"><b className="text-sm">ربط السلسلة</b><Json v={{ prev_hash: row.prev_hash, hash: row.hash }} /></div></Modal>}
      <p className="text-xs text-slate-500">السجل للقراءة فقط؛ كل صف يرتبط بهاش الصف السابق، وأي تعديل أو حذف يكسر السلسلة.</p>
    </div>
  );
}
