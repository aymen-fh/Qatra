import { Badge, Button, Card, ErrorState, Field, Input, Modal, Pager, Select, Spinner, Table, ago } from "@qatra/ui";
import { useState } from "react";
import { List, TRUST_AR, api, useAct, useGet } from "../lib";

type Device = { id: string; farm_id: string; line_id?: string; type: string; hardware_model?: string; mac: string; firmware_version?: string; mqtt_client_id: string; trust_status: string; last_seen_at?: string; rssi?: number };
const TONE: Record<string, "green" | "amber" | "red" | "gray"> = { approved: "green", pending: "amber", quarantined: "red", revoked: "red" };

function RegisterForm({ onClose }: { onClose: () => void }) {
  const farms = useGet<List<{ id: string; name: string }>>([], "/admin/farms", { limit: 200 });
  const [f, setF] = useState({ farm_id: "", type: "sensor_node", mac: "", mqtt_client_id: "", hardware_model: "ESP32 DevKitC 32D", firmware_version: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const save = useAct(() => api.post("/admin/devices", { ...f, firmware_version: f.firmware_version || null }), { ok: "تم تسجيل الجهاز، بانتظار اعتماد مسؤول الأمن", invalidate: ["/admin/devices", "/admin/stats"], onDone: onClose });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.farm_id) e.farm_id = "اختر المزرعة";
    if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(f.mac)) e.mac = "صيغة MAC: AA:BB:CC:00:11:22";
    if (!/^[A-Za-z0-9_.-]{3,100}$/.test(f.mqtt_client_id)) e.mqtt_client_id = "3 أحرف على الأقل (أحرف إنجليزية وأرقام و - _ .)";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title="تسجيل جهاز جديد" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>تسجيل</Button></>}>
      <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">يُسجَّل الجهاز بحالة «بانتظار الاعتماد». لا يتصل بالوسيط حتى يعتمده مسؤول الأمن ويصدر بيانات اعتماده.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="المزرعة" error={errs.farm_id}><Select value={f.farm_id} onChange={(e) => setF({ ...f, farm_id: e.target.value })}><option value="">— اختر —</option>{farms.data?.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
        <Field label="النوع"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="sensor_node">عقدة حساسات</option><option value="pump_controller">متحكم مضخة</option></Select></Field>
        <Field label="عنوان MAC" error={errs.mac}><Input dir="ltr" value={f.mac} onChange={(e) => setF({ ...f, mac: e.target.value })} placeholder="AA:BB:CC:00:11:22" /></Field>
        <Field label="معرّف MQTT" error={errs.mqtt_client_id}><Input dir="ltr" value={f.mqtt_client_id} onChange={(e) => setF({ ...f, mqtt_client_id: e.target.value })} placeholder="qatra-node-1" /></Field>
        <Field label="الموديل"><Input dir="ltr" value={f.hardware_model} onChange={(e) => setF({ ...f, hardware_model: e.target.value })} /></Field>
        <Field label="إصدار البرنامج"><Input dir="ltr" value={f.firmware_version} onChange={(e) => setF({ ...f, firmware_version: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function Devices() {
  const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const [reg, setReg] = useState(false);
  const d = useGet<List<Device>>([], "/admin/devices", { trust_status: status, limit: 20, offset }, { refetchInterval: 30_000 });
  const g = useGet<{ items: any[] }>([], "/admin/gateways", undefined, { refetchInterval: 30_000 });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="البنية التحتية">الأجهزة والبوابات</h1><Button onClick={() => setReg(true)}>+ تسجيل جهاز</Button></div>
      <Card title="البوابات الطرفية (Banana Pi)">
        {g.isLoading ? <Spinner /> : <Table rows={g.data?.items ?? []} rowKey={(x) => x.id} empty="لا توجد بوابات" cols={[
          { header: "البوابة", cell: (x) => <b>{x.name}</b> }, { header: "الموديل", cell: (x) => x.hardware_model ?? "—" }, { header: "الوكيل", cell: (x) => <span dir="ltr">{x.agent_version ?? "—"}</span> },
          { header: "آخر اتصال", cell: (x) => ago(x.last_seen_at) }, { header: "الحالة", cell: (x) => <Badge tone={x.status === "online" ? "green" : "red"}>{x.status === "online" ? "متصلة" : "غير متصلة"}</Badge> }]} />}
      </Card>
      <Card title="الأجهزة" actions={<Select aria-label="تصفية الحالة" className="!w-auto !py-1.5" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">كل الحالات</option>{Object.entries(TRUST_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}>
        {d.isLoading ? <Spinner /> : d.isError ? <ErrorState text="تعذّر تحميل الأجهزة." onRetry={() => d.refetch()} /> : (<>
          <Table rows={d.data!.items} rowKey={(x) => x.id} empty="لا توجد أجهزة" cols={[
            { header: "المعرّف", cell: (x) => <b dir="ltr">{x.mqtt_client_id}</b> }, { header: "النوع", cell: (x) => (x.type === "sensor_node" ? "عقدة حساسات" : "متحكم مضخة") },
            { header: "MAC", cell: (x) => <span dir="ltr">{x.mac}</span> }, { header: "البرنامج", cell: (x) => <span dir="ltr">{x.firmware_version ?? "—"}</span> },
            { header: "حالة الثقة", cell: (x) => <Badge tone={TONE[x.trust_status]}>{TRUST_AR[x.trust_status]}</Badge> }, { header: "آخر ظهور", cell: (x) => ago(x.last_seen_at) }]} />
          <Pager total={d.data!.total} limit={20} offset={offset} onChange={setOffset} />
        </>)}
        <p className="mt-3 text-xs text-slate-500">اعتماد الأجهزة وسحب بياناتها وعزلها من صلاحيات مسؤول الأمن فقط.</p>
      </Card>
      {reg && <RegisterForm onClose={() => setReg(false)} />}
    </div>
  );
}
