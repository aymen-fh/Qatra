import { Badge, Button, Card, Confirm, ErrorState, Modal, Pager, Select, Spinner, Table, ago } from "@qatra/ui";
import { useState } from "react";
import { List, TRUST_AR, api, useAct, useGet } from "../lib";

export default function Devices() {
  const [st, setSt] = useState("pending");
  const [off, setOff] = useState(0);
  const [conf, setConf] = useState<{ d: any; kind: "quarantine" | "revoke" } | null>(null);
  const [secret, setSecret] = useState<any>(null);
  const r = useGet<List<any>>([], "/security/devices", { trust_status: st, limit: 25, offset: off });
  const inv = ["/security/devices", "/security/overview"];
  const approve = useAct((d: any) => api.post(`/security/devices/${d.id}/approve`), { ok: "اعتُمد الجهاز", invalidate: inv });
  const issue = useAct((d: any) => api.post(`/security/devices/${d.id}/credentials`), { invalidate: inv, onDone: setSecret });
  const act = useAct((a: { d: any; kind: string }) => api.post(`/security/devices/${a.d.id}/${a.kind}`), { ok: "تم التنفيذ", invalidate: inv, onDone: () => setConf(null) });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الهوية والأجهزة">ثقة الأجهزة</h1>
      <Card actions={<Select aria-label="الحالة" className="!w-auto !py-1.5" value={st} onChange={(e) => { setSt(e.target.value); setOff(0); }}><option value="">الكل</option>{Object.entries(TRUST_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(d) => d.id} empty="لا توجد أجهزة بهذه الحالة" cols={[
            { header: "المعرّف", cell: (d) => <span dir="ltr">{d.mqtt_client_id}</span> }, { header: "النوع", cell: (d) => d.type }, { header: "MAC", cell: (d) => <span dir="ltr" className="text-xs">{d.mac ?? "—"}</span> },
            { header: "الحالة", cell: (d) => <Badge tone={d.trust_status === "approved" ? "green" : d.trust_status === "pending" ? "amber" : "red"}>{TRUST_AR[d.trust_status]}</Badge> }, { header: "آخر اتصال", cell: (d) => ago(d.last_seen_at) },
            { header: "", cell: (d) => (<div className="flex flex-wrap gap-1.5">
              {d.trust_status !== "approved" && d.trust_status !== "revoked" && <Button disabled={approve.isPending} onClick={() => approve.mutate(d)}>اعتماد</Button>}
              {d.trust_status === "approved" && <Button variant="outline" disabled={issue.isPending} onClick={() => issue.mutate(d)}>إصدار بيانات اعتماد MQTT</Button>}
              {d.trust_status === "approved" && <Button variant="outline" onClick={() => setConf({ d, kind: "quarantine" })}>عزل</Button>}
              {d.trust_status !== "revoked" && <Button variant="ghost" onClick={() => setConf({ d, kind: "revoke" })}>سحب</Button>}</div>) }]} />
          <Pager total={r.data!.total} limit={25} offset={off} onChange={setOff} /></>)}
      </Card>
      {conf && <Confirm title={conf.kind === "revoke" ? "سحب الجهاز" : "عزل الجهاز"} danger text={conf.kind === "revoke" ? "سيُسحب الجهاز وتُلغى بيانات اعتماده نهائياً؛ يُستبدل بجهاز جديد." : "سيُعزل الجهاز ولن تُقبل بياناته حتى يُعاد اعتماده."} busy={act.isPending} onConfirm={() => act.mutate({ d: conf.d, kind: conf.kind })} onClose={() => setConf(null)} />}
      {secret && <Modal title="بيانات اعتماد MQTT" onClose={() => setSecret(null)} footer={<Button onClick={() => setSecret(null)}>تم الحفظ</Button>}>
        <p className="mb-2 text-sm text-amber-700 dark:text-amber-400">تُعرض مرة واحدة فقط ولا يمكن استرجاعها لاحقاً. أي إصدار جديد يُبطل السابق.</p>
        <dl className="space-y-1 text-sm" dir="ltr"><div>user: <code>{secret.mqtt_username}</code></div><div>password: <code className="break-all">{secret.mqtt_password}</code></div></dl></Modal>}
    </div>
  );
}
