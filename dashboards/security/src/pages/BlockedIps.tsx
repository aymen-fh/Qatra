import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, Num, Select, Spinner, Table, fmtDateTime } from "@qatra/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Ip } from "../parts";
import { api, useAct, useGet } from "../lib";

export default function BlockedIps() {
  const r = useGet<{ items: any[] }>([], "/security/blocked-ips", undefined, { refetchInterval: 20_000 });
  const [add, setAdd] = useState(false);
  const [ip, setIp] = useState("");
  const [hours, setHours] = useState("24");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState("cloud");
  const [rm, setRm] = useState<string | null>(null);
  const block = useAct(() => api.post("/security/blocked-ips", { ip: ip.trim(), hours: hours === "" ? null : Number(hours), reason: reason || "manual", scope }), { ok: "تم الحجب", invalidate: ["/security/blocked-ips", "/security/overview"], onDone: () => { setAdd(false); setIp(""); setReason(""); } });
  const unblock = useAct((i: string) => api.del(`/security/blocked-ips/${i}`), { ok: "تم فك الحجب", invalidate: ["/security/blocked-ips", "/security/overview"], onDone: () => setRm(null) });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="المراقبة">عناوين IP المحجوبة</h1>
      <Card actions={<Button onClick={() => setAdd(true)}>حجب عنوان</Button>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (
          <Table rows={r.data!.items} rowKey={(b) => b.ip} empty="لا توجد عناوين محجوبة" cols={[
            { header: "العنوان", cell: (b) => <Ip ip={b.ip} /> }, { header: "السبب", cell: (b) => b.reason }, { header: "النوع", cell: (b) => <Badge tone={b.automatic ? "amber" : "blue"}>{b.automatic ? "تلقائي" : "يدوي"}</Badge> },
            { header: "النطاق", cell: (b) => ({ cloud: "السحابة", edge: "البوابة", both: "الاثنان" } as any)[b.scope] }, { header: "ينتهي", cell: (b) => (b.expires_at ? fmtDateTime(b.expires_at) : "دائم") },
            { header: "القضية", cell: (b) => (b.case_id ? <Link className="text-brand-600" to={`/cases/${b.case_id}`}>فتح</Link> : "—") }, { header: "", cell: (b) => <Button variant="outline" onClick={() => setRm(b.ip)}>فك الحجب</Button> }]} />)}
      </Card>
      {add && <Modal title="حجب عنوان IP" onClose={() => setAdd(false)} footer={<><Button variant="outline" onClick={() => setAdd(false)}>إلغاء</Button><Button variant="danger" disabled={!ip.trim() || block.isPending} onClick={() => block.mutate()}>حجب</Button></>}>
        <div className="space-y-3"><Field label="العنوان"><Input dir="ltr" value={ip} onChange={(e) => setIp(e.target.value)} /></Field>
          <Field label="المدة بالساعات" hint="اتركه فارغاً للحجب الدائم"><Input dir="ltr" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
          <Field label="النطاق"><Select value={scope} onChange={(e) => setScope(e.target.value)}><option value="cloud">السحابة</option><option value="edge">البوابة</option><option value="both">الاثنان</option></Select></Field>
          <Field label="السبب"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div></Modal>}
      {rm && <Confirm title="فك الحجب" text={<>سيتمكن العنوان <Num>{rm}</Num> من الوصول مجدداً.</>} busy={unblock.isPending} onConfirm={() => unblock.mutate(rm)} onClose={() => setRm(null)} />}
    </div>
  );
}
