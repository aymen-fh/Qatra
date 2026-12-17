import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Num, Spinner, Table, ago, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { api, useAct, useGet } from "../lib";

export default function ValvesPumps() {
  const v = useGet<{ items: any[] }>([], "/admin/valves", undefined, { refetchInterval: 10_000 });
  const p = useGet<{ items: any[] }>([], "/admin/pumps", undefined, { refetchInterval: 10_000 });
  const [test, setTest] = useState<any | null>(null);
  const [min, setMin] = useState("1");
  const run = useAct(() => api.post(`/admin/valves/${test.id}/test`, { confirm: true, duration_min: Number(min) }), { ok: "تم إرسال أمر الاختبار إلى البوابة", invalidate: ["/admin/valves", "/admin/irrigation"], onDone: () => setTest(null) });
  const bad = !(Number(min) > 0 && Number(min) <= 5);
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="البنية التحتية">الصمامات والمضخات</h1>
      <Card title="الصمامات">
        {v.isLoading ? <Spinner /> : v.isError ? <ErrorState text="تعذّر تحميل الصمامات." onRetry={() => v.refetch()} /> : <Table rows={v.data!.items} rowKey={(x) => x.id} empty="لا توجد صمامات" cols={[
          { header: "خط الري", cell: (x) => <b>{x.line_name}</b> }, { header: "المشغّل", cell: (x) => (x.driver === "gateway_gpio" ? "GPIO البوابة" : "ESP32") },
          { header: "قناة الريلاي", cell: (x) => <Num>{x.relay_channel ?? "—"}</Num> }, { header: "النوع", cell: (x) => (x.normally_closed ? "مغلق عادةً" : "مفتوح عادةً") },
          { header: "الحالة", cell: (x) => <Badge tone={x.state === "open" ? "blue" : x.state === "fault" ? "red" : "gray"}>{x.state === "open" ? "مفتوح" : x.state === "closed" ? "مغلق" : "عطل"}</Badge> },
          { header: "آخر تغيير", cell: (x) => ago(x.last_changed_at) }, { header: "", cell: (x) => <Button variant="outline" onClick={() => { setMin("1"); setTest(x); }}>اختبار</Button> }]} />}
      </Card>
      <Card title="المضخات">
        <Table rows={p.data?.items ?? []} rowKey={(x) => x.id} empty="لا توجد مضخات" cols={[
          { header: "المضخة", cell: (x) => <b dir="ltr">{String(x.id).slice(0, 8)}</b> }, { header: "التدفق (ل/د)", cell: (x) => <Num>{fmtNum(x.flow_rate_lpm, 1)}</Num> },
          { header: "القدرة (واط)", cell: (x) => <Num>{fmtNum(x.power_w)}</Num> }, { header: "أقصى تشغيل (د)", cell: (x) => <Num>{x.max_runtime_min}</Num> },
          { header: "الحالة", cell: (x) => <Badge tone={x.state === "on" ? "blue" : "gray"}>{x.state === "on" ? "تعمل" : "متوقفة"}</Badge> }, { header: "آخر تغيير", cell: (x) => ago(x.last_changed_at) }]} />
        <p className="mt-3 text-xs text-slate-500">المضخة تعمل فقط عبر البوابة بعد فتح صمام، ولا يمكن تشغيلها مباشرة من هنا.</p>
      </Card>
      {test && (
        <Confirm title={`اختبار صمام: ${test.line_name}`} confirmLabel="تشغيل الاختبار" busy={run.isPending || bad} onConfirm={() => run.mutate()} onClose={() => setTest(null)}
          text={<span className="block space-y-3"><span className="block">سيفتح الصمام لفترة قصيرة (حتى 5 دقائق) عبر طابور الأوامر نفسه وبكل قيود السلامة. تأكد أن لا أحد قرب الشبكة.</span>
            <Field label="المدة (دقيقة، 5 كحد أقصى)" error={bad ? "من 0 إلى 5 دقائق" : null}><Input dir="ltr" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field></span>} />)}
    </div>
  );
}
