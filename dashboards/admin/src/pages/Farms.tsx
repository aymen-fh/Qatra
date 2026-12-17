import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, MoistureBar, Num, Pager, Select, Spinner, Table, Toasts, ago, fmtNum } from "@qatra/ui";
import { useContext, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { DECISION_AR, List, METHOD_AR, MODE_AR, SOIL_AR, api, useAct, useGet } from "../lib";

type Farm = { id: string; name: string; location_text?: string; lat?: number; lng?: number; area_m2?: number; owner_id: string; owner_name: string; lines: number; default_soil_type?: string; water_source?: string };
type Line = { id: string; name: string; mode: string; area_m2: number; soil_type: string; irrigation_method: string; flow_rate_lpm?: number; max_runtime_min: number; moisture_target: number; planting_date?: string;
  crop?: { id: string; name_ar: string }; theta_crit?: number; latest?: { soil_moisture_pct?: number; air_temp_c?: number; air_humidity_pct?: number; updated_at?: string };
  decision?: { decision: string; hours_to_threshold?: number }; valve_state?: string; irrigation?: { status: string } | null };

function FarmForm({ onClose }: { onClose: () => void }) {
  const farmers = useGet<List<{ id: string; full_name: string }>>([], "/admin/users", { limit: 200 });
  const [f, setF] = useState({ name: "", owner_id: "", location_text: "", lat: "", lng: "", area_m2: "", default_soil_type: "medium", water_source: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const nav = useNavigate();
  const save = useAct(() => api.post("/admin/farms", { name: f.name.trim(), owner_id: f.owner_id, location_text: f.location_text || null, lat: f.lat ? Number(f.lat) : null, lng: f.lng ? Number(f.lng) : null,
    area_m2: f.area_m2 ? Number(f.area_m2) : null, default_soil_type: f.default_soil_type, water_source: f.water_source || null }), { ok: "تمت إضافة المزرعة", invalidate: ["/admin/farms", "/admin/stats"], onDone: (r) => { onClose(); nav(`/farms/${r.id}`); } });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "اسم المزرعة مطلوب";
    if (!f.owner_id) e.owner_id = "اختر المزارع المالك";
    if (f.lat && (Number(f.lat) < -90 || Number(f.lat) > 90)) e.lat = "خط العرض بين -90 و 90";
    if (f.lng && (Number(f.lng) < -180 || Number(f.lng) > 180)) e.lng = "خط الطول بين -180 و 180";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title="إضافة مزرعة" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="اسم المزرعة" error={errs.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="المالك" error={errs.owner_id}><Select value={f.owner_id} onChange={(e) => setF({ ...f, owner_id: e.target.value })}><option value="">— اختر —</option>{farmers.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select></Field>
        <Field label="الموقع (وصف)"><Input value={f.location_text} onChange={(e) => setF({ ...f, location_text: e.target.value })} /></Field>
        <Field label="المساحة (م²)"><Input dir="ltr" inputMode="decimal" value={f.area_m2} onChange={(e) => setF({ ...f, area_m2: e.target.value })} /></Field>
        <Field label="خط العرض" error={errs.lat}><Input dir="ltr" inputMode="decimal" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></Field>
        <Field label="خط الطول" error={errs.lng}><Input dir="ltr" inputMode="decimal" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} /></Field>
        <Field label="نوع التربة الافتراضي"><Select value={f.default_soil_type} onChange={(e) => setF({ ...f, default_soil_type: e.target.value })}>{Object.entries(SOIL_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="مصدر المياه"><Input value={f.water_source} onChange={(e) => setF({ ...f, water_source: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function Farms() {
  const [sp] = useSearchParams();
  const owner = sp.get("owner") ?? undefined;
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const r = useGet<List<Farm>>([], "/admin/farms", { owner_id: owner, limit: 20, offset });
  const nav = useNavigate();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="الزراعة">المزارع وخطوط الري</h1><Button onClick={() => setAdding(true)}>+ إضافة مزرعة</Button></div>
      <Card>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل المزارع." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(f) => f.id} onRow={(f) => nav(`/farms/${f.id}`)} empty="لا توجد مزارع" cols={[
            { header: "المزرعة", cell: (f) => <b>{f.name}</b> }, { header: "المالك", cell: (f) => f.owner_name }, { header: "الموقع", cell: (f) => f.location_text ?? "—" },
            { header: "المساحة", cell: (f) => <><Num>{fmtNum(f.area_m2)}</Num> م²</> }, { header: "خطوط الري", cell: (f) => <Num>{f.lines}</Num> }]} />
          <Pager total={r.data!.total} limit={20} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
      {adding && <FarmForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function LineForm({ farmId, line, onClose }: { farmId: string; line?: Line; onClose: () => void }) {
  const crops = useGet<{ items: { id: string; name_ar: string; is_active: boolean }[] }>([], "/admin/crops", { include_inactive: false });
  const [f, setF] = useState({ name: line?.name ?? "", crop_id: line?.crop?.id ?? "", area_m2: String(line?.area_m2 ?? ""), soil_type: line?.soil_type ?? "medium", irrigation_method: line?.irrigation_method ?? "drip",
    planting_date: line?.planting_date ?? "", flow_rate_lpm: String(line?.flow_rate_lpm ?? ""), moisture_target: String(line?.moisture_target ?? 90), max_runtime_min: String(line?.max_runtime_min ?? 60) });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const body = () => ({ name: f.name.trim(), crop_id: f.crop_id, area_m2: Number(f.area_m2), soil_type: f.soil_type, irrigation_method: f.irrigation_method, planting_date: f.planting_date || null,
    flow_rate_lpm: f.flow_rate_lpm ? Number(f.flow_rate_lpm) : null, moisture_target: Number(f.moisture_target), max_runtime_min: Number(f.max_runtime_min) });
  const save = useAct(() => line ? api.patch(`/admin/lines/${line.id}`, body()) : api.post(`/admin/farms/${farmId}/lines`, body()), { ok: "تم الحفظ", invalidate: ["/admin/farms", "/admin/lines"], onDone: onClose });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "اسم خط الري مطلوب";
    if (!f.crop_id) e.crop_id = "اختر المحصول";
    if (!(Number(f.area_m2) > 0)) e.area_m2 = "المساحة يجب أن تكون أكبر من صفر";
    if (f.flow_rate_lpm && !(Number(f.flow_rate_lpm) > 0)) e.flow_rate_lpm = "قيمة غير صالحة";
    if (!(Number(f.max_runtime_min) >= 1)) e.max_runtime_min = "دقيقة واحدة على الأقل";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title={line ? "تعديل خط ري" : "إضافة خط ري"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="اسم خط الري" error={errs.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="المحصول" error={errs.crop_id} hint="المحاصيل المفعّلة فقط"><Select value={f.crop_id} onChange={(e) => setF({ ...f, crop_id: e.target.value })}><option value="">— اختر —</option>{crops.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}</Select></Field>
        <Field label="المساحة (م²)" error={errs.area_m2}><Input dir="ltr" inputMode="decimal" value={f.area_m2} onChange={(e) => setF({ ...f, area_m2: e.target.value })} /></Field>
        <Field label="تاريخ الزراعة"><Input dir="ltr" type="date" value={f.planting_date} onChange={(e) => setF({ ...f, planting_date: e.target.value })} /></Field>
        <Field label="نوع التربة"><Select value={f.soil_type} onChange={(e) => setF({ ...f, soil_type: e.target.value })}>{Object.entries(SOIL_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="طريقة الري"><Select value={f.irrigation_method} onChange={(e) => setF({ ...f, irrigation_method: e.target.value })}>{Object.entries(METHOD_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="معدل التدفق (لتر/دقيقة)" error={errs.flow_rate_lpm}><Input dir="ltr" inputMode="decimal" value={f.flow_rate_lpm} onChange={(e) => setF({ ...f, flow_rate_lpm: e.target.value })} /></Field>
        <Field label="رطوبة الهدف (%)"><Input dir="ltr" inputMode="decimal" value={f.moisture_target} onChange={(e) => setF({ ...f, moisture_target: e.target.value })} /></Field>
        <Field label="أقصى مدة تشغيل (دقيقة)" error={errs.max_runtime_min}><Input dir="ltr" inputMode="numeric" value={f.max_runtime_min} onChange={(e) => setF({ ...f, max_runtime_min: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function IrrigateDialog({ line, onClose }: { line: Line; onClose: () => void }) {
  const [min, setMin] = useState("10");
  const go = useAct(() => api.post(`/admin/lines/${line.id}/irrigate`, { duration_min: Number(min), confirm: true }), { ok: "تم إرسال أمر الري إلى البوابة", invalidate: ["/admin/farms", "/admin/irrigation"], onDone: onClose });
  const bad = !(Number(min) > 0) || Number(min) > line.max_runtime_min;
  return (
    <Confirm title={`تشغيل الري يدوياً: ${line.name}`} confirmLabel="بدء الري" busy={go.isPending || bad} onConfirm={() => go.mutate()} onClose={onClose}
      text={<span className="block space-y-3"><span className="block">سيُرسل الأمر إلى البوابة الطرفية وتطبّق عليه قيود السلامة. الحد الأقصى <Num>{line.max_runtime_min}</Num> دقيقة.</span>
        <Field label="المدة (دقيقة)" error={bad ? "مدة غير صالحة" : null}><Input dir="ltr" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></Field></span>} />
  );
}

export function FarmDetail() {
  const { id } = useParams();
  const r = useGet<Farm & { lines: Line[] }>([id], `/admin/farms/${id}`, undefined, { refetchInterval: 20_000 });
  const [lineForm, setLineForm] = useState<Line | "new" | null>(null);
  const [irr, setIrr] = useState<Line | null>(null);
  const [del, setDel] = useState<Line | null>(null);
  const toast = useContext(Toasts);
  const mode = useAct((a: { z: string; m: string }) => api.patch(`/admin/lines/${a.z}/mode`, { mode: a.m }), { ok: "تم تغيير الوضع", invalidate: ["/admin/farms"] });
  const stop = useAct((z: string) => api.post(`/admin/lines/${z}/stop`), { ok: "تم إرسال أمر الإيقاف", invalidate: ["/admin/farms"] });
  const rm = useAct((z: string) => api.del(`/admin/lines/${z}`), { ok: "تم حذف خط الري", invalidate: ["/admin/farms", "/admin/lines"], onDone: () => setDel(null) });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل المزرعة." onRetry={() => r.refetch()} />;
  const farm = r.data;
  void toast;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><Link to="/farms" className="text-sm text-brand-600">← المزارع</Link><h1 className="page-title" data-eyebrow="الزراعة">{farm.name}</h1>
          <p className="text-sm text-slate-500">المالك: {farm.owner_name} · {farm.location_text ?? "—"} · <Num>{fmtNum(farm.area_m2)}</Num> م²</p></div>
        <Button onClick={() => setLineForm("new")}>+ إضافة خط ري</Button>
      </div>
      {farm.lines.length === 0 && <Card><p className="py-6 text-center text-sm text-slate-500">لا توجد خطوط ري في هذه المزرعة بعد.</p></Card>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {farm.lines.map((z) => {
          const m = z.latest?.soil_moisture_pct;
          return (
            <Card key={z.id} title={<span>{z.name} <span className="text-xs font-normal text-slate-500">· {z.crop?.name_ar ?? "—"}</span></span>} actions={z.irrigation ? <Badge tone="blue">جاري الري</Badge> : <Badge tone={z.mode === "auto" ? "green" : z.mode === "off" ? "red" : "amber"}>{MODE_AR[z.mode]}</Badge>}>
              <div className="mb-1 flex items-end justify-between text-sm"><span>رطوبة التربة</span><b className="text-lg"><Num>{m == null ? "—" : `${fmtNum(m, 1)}%`}</Num></b></div>
              <MoistureBar value={m} crit={z.theta_crit} />
              <div className="mt-1 flex justify-between text-xs text-slate-500"><span>الحد الحرج <Num>{fmtNum(z.theta_crit, 0)}%</Num></span><span>{ago(z.latest?.updated_at)}</span></div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                <div><dt className="text-slate-500">حرارة</dt><dd className="font-bold"><Num>{fmtNum(z.latest?.air_temp_c, 1)}°</Num></dd></div>
                <div><dt className="text-slate-500">رطوبة الهواء</dt><dd className="font-bold"><Num>{fmtNum(z.latest?.air_humidity_pct, 0)}%</Num></dd></div>
                <div><dt className="text-slate-500">الصمام</dt><dd className="font-bold">{z.valve_state === "open" ? "مفتوح" : z.valve_state === "closed" ? "مغلق" : z.valve_state ?? "—"}</dd></div>
              </dl>
              <p className="mt-2 text-xs">قرار الذكاء الاصطناعي: <b>{z.decision ? DECISION_AR[z.decision.decision] : "لا توجد توقعات بعد"}</b></p>
              <p className="mt-1 text-xs text-slate-500"><Num>{fmtNum(z.area_m2)}</Num> م² · {SOIL_AR[z.soil_type]} · {METHOD_AR[z.irrigation_method]} · <Num>{fmtNum(z.flow_rate_lpm, 1)}</Num> ل/د</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Select aria-label="الوضع" className="!w-auto !py-1.5" value={z.mode} onChange={(e) => mode.mutate({ z: z.id, m: e.target.value })}>{Object.entries(MODE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                {z.irrigation ? <Button variant="danger" onClick={() => stop.mutate(z.id)}>إيقاف الري</Button> : <Button variant="outline" disabled={z.mode === "off"} onClick={() => setIrr(z)}>ري يدوي</Button>}
                <Button variant="ghost" onClick={() => setLineForm(z)}>تعديل</Button><Button variant="ghost" onClick={() => setDel(z)}>حذف</Button>
              </div>
            </Card>);
        })}
      </div>
      {lineForm && <LineForm farmId={farm.id} line={lineForm === "new" ? undefined : lineForm} onClose={() => setLineForm(null)} />}
      {irr && <IrrigateDialog line={irr} onClose={() => setIrr(null)} />}
      {del && <Confirm danger title="حذف خط الري" text={`سيتم حذف خط الري «${del.name}» وإيقاف استقبال بياناتها. هل أنت متأكد؟`} confirmLabel="حذف" busy={rm.isPending} onConfirm={() => rm.mutate(del.id)} onClose={() => setDel(null)} />}
    </div>
  );
}
