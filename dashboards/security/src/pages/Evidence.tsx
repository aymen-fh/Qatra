import { Badge, Button, Card, ErrorState, Icon, Input, Num, Pager, Select, Spinner, StatCard, Table, ago, fmtDateTime, useToast } from "@qatra/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { EVIDENCE_KIND_AR, List, api, fmtBytes, useAct, useGet } from "../lib";
import { useEvidence } from "../parts";

export default function Evidence() {
  const toast = useToast();
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [off, setOff] = useState(0);
  const ev = useEvidence();
  const r = useGet<List<any> & { total_items: number; total_bytes: number }>([], "/security/evidence", { kind, q: q.trim(), limit: 25, offset: off });
  const [chain, setChain] = useState<any>(null);
  const all = useAct(async () => ({ items: await api.post("/security/evidence/verify-all"), chain: await api.get("/security/custody/verify-chain") }), { invalidate: ["/security/evidence"],
    onDone: (x) => { setChain(x); const bad = x.items.failed.length; toast(bad ? `✗ ${bad} دليل فشل فحص سلامته` : `✓ كل الأدلة سليمة (${x.items.checked})`, bad ? "err" : "ok"); } });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="page-title" data-eyebrow="التحقيق الجنائي">خزنة الأدلة</h1>
        <Button disabled={all.isPending || !r.data?.total_items} onClick={() => all.mutate()}><Icon name="shield" size={15} />{all.isPending ? "جارٍ الفحص…" : "فحص سلامة الكل"}</Button></div>
      <div className="stats-grid !mb-0">
        <StatCard icon="lock" label="أدلة مختومة" value={<Num>{r.data?.total_items ?? "—"}</Num>} note="AES-256-GCM لكل دليل" />
        <StatCard icon="server" tone="blue" label="الحجم الكلي" value={<Num>{r.data ? fmtBytes(r.data.total_bytes) : "—"}</Num>} note="قبل التشفير" />
        <StatCard icon="shield" tone={!chain ? "slate" : chain.chain.valid && !chain.items.failed.length ? "green" : "red"} label="آخر فحص شامل" value={!chain ? "—" : chain.items.failed.length ? "يوجد تلف" : "سليمة"}
          note={!chain ? "اضغط «فحص سلامة الكل»" : chain.items.failed.length ? <bdi>{chain.items.failed.map((f: any) => f.evidence_number).join("، ")}</bdi> : chain.chain.valid ? "سلسلة الحيازة سليمة" : "سلسلة الحيازة مكسورة"} />
      </div>
      <Card actions={<>
        <Input aria-label="بحث" className="!w-56 !py-1.5" placeholder="رقم الدليل أو SHA-256…" value={q} onChange={(e) => { setQ(e.target.value); setOff(0); }} />
        <Select aria-label="النوع" className="!w-auto !py-1.5" value={kind} onChange={(e) => { setKind(e.target.value); setOff(0); }}><option value="">كل الأنواع</option>{Object.entries(EVIDENCE_KIND_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(e) => e.id} empty="لا توجد أدلة" cols={[
            { header: "الرقم", cell: (e) => <Num>{e.evidence_number}</Num> }, { header: "القضية", cell: (e) => <Link className="text-brand-600" to={`/cases/${e.case_id}`}><Num>{e.case_number ?? "—"}</Num></Link> }, { header: "النوع", cell: (e) => <Badge>{EVIDENCE_KIND_AR[e.kind] ?? e.kind}</Badge> },
            { header: "الحجم", cell: (e) => <Num>{fmtBytes(e.size_bytes)}</Num> }, { header: "SHA-256", cell: (e) => <span className="font-mono text-[10px]" dir="ltr" title={e.sha256_plain}>{e.sha256_plain.slice(0, 14)}…</span> },
            { header: "جُمع", cell: (e) => <span title={fmtDateTime(e.collected_at)}>{ago(e.collected_at)}</span> }, { header: "السلامة", cell: ev.integrity }, { header: "", cell: ev.actions }]} />
          <Pager total={r.data!.total} limit={25} offset={off} onChange={setOff} /></>)}
        <p className="mt-2 text-xs text-slate-500">الأدلة لا تُعدَّل ولا تُحذف من الواجهة. كل فحص أو تنزيل يُكتب في سلسلة حيازة مترابطة بالهاش.</p>
      </Card>
      {ev.modals}
    </div>
  );
}
