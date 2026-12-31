import { errorMessage } from "@qatra/api-client";
import { Button, Card, ErrorState, Num, Pager, Spinner, Table, fmtDateTime, useToast } from "@qatra/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { List, api, useGet } from "../lib";

export default function Reports() {
  const toast = useToast();
  const [off, setOff] = useState(0);
  const r = useGet<List<any>>([], "/security/reports", { limit: 25, offset: off });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="التحقيق الجنائي">التقارير الجنائية</h1>
      <Card>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر التحميل." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(x) => x.id} empty="لا توجد تقارير. افتح قضية واضغط «توليد تقرير جديد»." cols={[
            { header: "القضية", cell: (x) => <Link className="text-brand-600" to={`/cases/${x.case_id}`}><Num>{x.case_number}</Num></Link> }, { header: "العنوان", cell: (x) => x.case_title }, { header: "النسخة", cell: (x) => <Num>v{x.version}</Num> },
            { header: "أعدّه", cell: (x) => x.generated_by_name ?? "—" }, { header: "التاريخ", cell: (x) => fmtDateTime(x.generated_at) }, { header: "SHA-256", cell: (x) => <span className="font-mono text-[10px]" dir="ltr" title={x.sha256}>{x.sha256.slice(0, 20)}…</span> },
            { header: "", cell: (x) => <Button variant="outline" onClick={() => api.download(`/security/reports/${x.id}/pdf`, `${x.case_number}-v${x.version}.pdf`).catch((e) => toast(errorMessage(e), "err"))}>تنزيل PDF</Button> }]} />
          <Pager total={r.data!.total} limit={25} offset={off} onChange={setOff} /></>)}
        <p className="mt-2 text-xs text-slate-500">يُقارَن هاش الملف بالهاش المسجّل قبل كل تنزيل، ويُرفض التنزيل إذا تغيّر.</p>
      </Card>
    </div>
  );
}
