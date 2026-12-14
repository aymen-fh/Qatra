import { Badge, Button, Card, ErrorState, Input, Num, Pager, Select, Spinner, Table, ago } from "@qatra/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ATTACK_AR, List, SEV_AR, api, sevTone, useAct, useGet } from "../lib";

export default function Detections() {
  const [label, setLabel] = useState("");
  const [detector, setDetector] = useState("");
  const [minc, setMinc] = useState("");
  const [fp, setFp] = useState(false);
  const [offset, setOffset] = useState(0);
  const r = useGet<List<any>>([], "/security/detections", { label, detector, min_confidence: minc, include_false_positives: fp, limit: 25, offset }, { refetchInterval: 20_000 });
  const mark = useAct((id: string) => api.post(`/security/detections/${id}/false-positive`), { ok: "صُنّف إيجابياً كاذباً", invalidate: ["/security/detections"] });
  const open = useAct((id: string) => api.post(`/security/detections/${id}/open-case`), { ok: "فُتحت القضية", invalidate: ["/security/detections", "/security/cases"] });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="المراقبة">كشوفات الـ IDS</h1>
      <Card actions={<>
        <Select aria-label="النوع" className="!w-auto !py-1.5" value={label} onChange={(e) => { setLabel(e.target.value); setOffset(0); }}><option value="">كل الأنواع</option>{Object.entries(ATTACK_AR).filter(([k]) => k !== "normal").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="المصدر" className="!w-auto !py-1.5" value={detector} onChange={(e) => { setDetector(e.target.value); setOffset(0); }}><option value="">كل المصادر</option><option value="rule">قواعد</option><option value="signature">توقيعات</option><option value="http_model">نموذج HTTP</option><option value="flow_model">نموذج الشبكة</option></Select>
        <Input aria-label="أدنى ثقة" className="!w-24 !py-1.5" placeholder="ثقة ≥ 0.9" inputMode="decimal" dir="ltr" value={minc} onChange={(e) => { setMinc(e.target.value); setOffset(0); }} />
        <Button variant={fp ? "primary" : "outline"} onClick={() => setFp(!fp)}>إظهار الإيجابيات الكاذبة</Button></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل الكشوفات." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(d) => d.id} empty="لا توجد كشوفات" cols={[
            { header: "النوع", cell: (d) => <>{ATTACK_AR[d.label] ?? d.label}{d.false_positive && <> <Badge>إيجابي كاذب</Badge></>}</> },
            { header: "الخطورة", cell: (d) => <Badge tone={sevTone(d.severity)}>{SEV_AR[d.severity]}</Badge> },
            { header: "الثقة", cell: (d) => <Num>{Math.round(d.confidence * 100)}%</Num> }, { header: "المصدر", cell: (d) => ({ rule: "قاعدة", signature: "توقيع", http_model: "نموذج HTTP", flow_model: "نموذج الشبكة" } as Record<string, string>)[d.detector] ?? d.detector },
            { header: "العنوان", cell: (d) => <Num>{d.src_ip ?? "—"}</Num> }, { header: "الهدف", cell: (d) => <span className="text-xs">{d.target_ref ?? "—"}</span> }, { header: "الوقت", cell: (d) => ago(d.created_at) },
            { header: "", cell: (d) => (<div className="flex gap-1.5">
              {d.case_id ? <Link className="text-brand-600" to={`/cases/${d.case_id}`}>القضية</Link> : <Button variant="outline" disabled={open.isPending} onClick={() => open.mutate(d.id)}>فتح قضية</Button>}
              {!d.false_positive && <Button variant="ghost" disabled={mark.isPending} onClick={() => mark.mutate(d.id)}>إيجابي كاذب</Button>}</div>) }]} />
          <Pager total={r.data!.total} limit={25} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
    </div>
  );
}
