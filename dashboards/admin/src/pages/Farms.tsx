import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, MoistureBar, Num, Pager, Select, Spinner, Table, ago, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { DECISION_AR, List, METHOD_AR, MODE_AR, SOIL_AR, api, useAct, useGet, useStop } from "../lib";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FlowDiagram } from "./FlowDiagram";
import { IrrigateDialog, type Line } from "./IrrigateDialog";

export type Farm = { id: string; name: string; location_text?: string; lat?: number; lng?: number; area_m2?: number; owner_id: string; owner_name: string; lines: number; default_soil_type?: string; water_source?: string };
type Usage = { total_l: number; saved_l: number | null; series: { t: string; liters: number }[] };
const iso = (d?: string | null) => (d ? d.slice(0, 10) : "");

/** Add a farm (optionally for a fixed owner) or edit one. The owner of an existing farm does not change here. */
export function FarmForm({ farm, ownerId, onClose }: { farm?: Omit<Farm, "lines">; ownerId?: string; onClose: () => void }) {
  const farmers = useGet<List<{ id: string; full_name: string }>>([], "/admin/users", { limit: 200 }, { enabled: !farm });
  const str = (v?: number | null) => (v == null ? "" : String(v));
  const [f, setF] = useState({ name: farm?.name ?? "", owner_id: farm?.owner_id ?? ownerId ?? "", location_text: farm?.location_text ?? "", lat: str(farm?.lat), lng: str(farm?.lng), area_m2: str(farm?.area_m2),
    default_soil_type: farm?.default_soil_type ?? "medium", water_source: farm?.water_source ?? "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const nav = useNavigate();
  const save = useAct(() => {
    const body = { name: f.name.trim(), location_text: f.location_text.trim() || null, lat: f.lat ? Number(f.lat) : null, lng: f.lng ? Number(f.lng) : null, area_m2: f.area_m2 ? Number(f.area_m2) : null,
      default_soil_type: f.default_soil_type, water_source: f.water_source.trim() || null };
    return farm ? api.patch(`/admin/farms/${farm.id}`, body) : api.post("/admin/farms", { ...body, owner_id: f.owner_id });
  }, { ok: farm ? "تم الحفظ" : "تمت إضافة المزرعة", invalidate: ["/admin/farms", "/admin/users", "/admin/stats"], onDone: (r) => { onClose(); if (!farm) nav(`/farms/${r.id}`); } });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "اسم المزرعة مطلوب";
    if (!f.owner_id) e.owner_id = "اختر المزارع المالك";
    if (f.area_m2 && !(Number(f.area_m2) > 0)) e.area_m2 = "المساحة يجب أن تكون أكبر من صفر";
    if (f.lat && !(Number(f.lat) >= -90 && Number(f.lat) <= 90)) e.lat = "خط العرض بين -90 و 90";
    if (f.lng && !(Number(f.lng) >= -180 && Number(f.lng) <= 180)) e.lng = "خط الطول بين -180 و 180";
    setErrs(e);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <Modal title={farm ? "تعديل مزرعة" : "إضافة مزرعة"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={save.isPending} onClick={submit}>حفظ</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="اسم المزرعة" error={errs.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!farm && <Field label="المالك" error={errs.owner_id}><Select disabled={!!ownerId} value={f.owner_id} onChange={(e) => setF({ ...f, owner_id: e.target.value })}><option value="">— اختر —</option>{farmers.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select></Field>}
        <Field label="الموقع (وصف)"><Input value={f.location_text} onChange={(e) => setF({ ...f, location_text: e.target.value })} /></Field>
        <Field label="المساحة (م²)" error={errs.area_m2}><Input dir="ltr" inputMode="decimal" value={f.area_m2} onChange={(e) => setF({ ...f, area_m2: e.target.value })} /></Field>
        <Field label="خط العرض" error={errs.lat}><Input dir="ltr" inputMode="decimal" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value })} /></Field>
        <Field label="خط الطول" error={errs.lng}><Input dir="ltr" inputMode="decimal" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value })} /></Field>
        <Field label="نوع التربة الافتراضي"><Select value={f.default_soil_type} onChange={(e) => setF({ ...f, default_soil_type: e.target.value })}>{Object.entries(SOIL_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="مصدر المياه"><Input value={f.water_source} onChange={(e) => setF({ ...f, water_source: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function Farms() {
  const [sp, setSp] = useSearchParams();
  const owner = sp.get("owner") ?? "";
  const farmers = useGet<List<{ id: string; full_name: string }>>([], "/admin/users", { limit: 200 });
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const r = useGet<List<Farm>>([], "/admin/farms", { owner_id: owner, q, limit: 20, offset });
  const nav = useNavigate();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="page-title" data-eyebrow="الزراعة">المزارع وخطوط الري</h1><Button onClick={() => setAdding(true)}>+ إضافة مزرعة</Button></div>
      <Card>
        <div className="mb-3 grid max-w-xl gap-2 sm:grid-cols-2">
          <Input aria-label="بحث" placeholder="بحث باسم المزرعة" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
          <Select aria-label="المالك" value={owner} onChange={(e) => { setSp(e.target.value ? { owner: e.target.value } : {}); setOffset(0); }}><option value="">كل المزارعين</option>{farmers.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select>
        </div>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل المزارع." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(f) => f.id} onRow={(f) => nav(`/farms/${f.id}`)} empty="لا توجد مزارع" cols={[
            { header: "المزرعة", cell: (f) => <b>{f.name}</b> }, { header: "المالك", cell: (f) => f.owner_name }, { header: "الموقع", cell: (f) => f.location_text ?? "—" },
            { header: "المساحة", cell: (f) => <><Num>{fmtNum(f.area_m2)}</Num> م²</> }, { header: "خطوط الري", cell: (f) => <Num>{f.lines}</Num> }]} />
          <Pager total={r.data!.total} limit={20} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
      {adding && <FarmForm ownerId={owner || undefined} onClose={() => setAdding(false)} />}
    </div>
  );
}

export function LineForm({ farmId, line, onClose }: { farmId: string; line?: Line; onClose: () => void }) {
  const crops = useGet<{ items: { id: string; name_ar: string; is_active: boolean }[] }>([], "/admin/crops", { include_inactive: false });
  const [f, setF] = useState({ name: line?.name ?? "", crop_id: line?.crop?.id ?? "", area_m2: String(line?.area_m2 ?? ""), soil_type: line?.soil_type ?? "medium", irrigation_method: line?.irrigation_method ?? "drip",
    planting_date: iso(line?.planting_date), flow_rate_lpm: String(line?.flow_rate_lpm ?? ""), moisture_target: String(line?.moisture_target ?? 90), max_runtime_min: String(line?.max_runtime_min ?? 60) });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [em, setEm] = useState({ count: String(line?.emitters_count ?? ""), lph: String(line?.emitter_lph ?? "") });
  const emitters = (count: string, lph: string) => { setEm({ count, lph }); if (Number(count) > 0 && Number(lph) > 0) setF((x) => ({ ...x, flow_rate_lpm: String(Math.round((Number(count) * Number(lph) / 60) * 1000) / 1000) })); };
  const season = useGet<{ status: string; suitable: boolean | null; message_ar: string }>([], `/crops/${f.crop_id}/planting-check`, { on: f.planting_date || undefined }, { enabled: !!f.crop_id });
  const body = () => ({ name: f.name.trim(), crop_id: f.crop_id, area_m2: Number(f.area_m2), soil_type: f.soil_type, irrigation_method: f.irrigation_method, planting_date: f.planting_date || null,
    flow_rate_lpm: f.flow_rate_lpm ? Number(f.flow_rate_lpm) : null, moisture_target: Number(f.moisture_target), max_runtime_min: Number(f.max_runtime_min),
    emitters_count: em.count ? Number(em.count) : null, emitter_lph: em.lph ? Number(em.lph) : null });
  const save = useAct(() => line ? api.patch(`/admin/lines/${line.id}`, body()) : api.post(`/admin/farms/${farmId}/lines`, body()), { ok: "تم الحفظ", invalidate: ["/admin/farms", "/admin/lines"], onDone: onClose });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "اسم خط الري مطلوب";
    if (!f.crop_id) e.crop_id = "اختر المحصول";
    if (!(Number(f.area_m2) > 0)) e.area_m2 = "المساحة يجب أن تكون أكبر من صفر";
    if (f.flow_rate_lpm && !(Number(f.flow_rate_lpm) > 0)) e.flow_rate_lpm = "قيمة غير صالحة";
    if (!(Number(f.max_runtime_min) >= 1)) e.max_runtime_min = "دقيقة واحدة على الأقل";
    if (em.count && !(Number.isInteger(Number(em.count)) && Number(em.count) > 0)) e.count = "عدد صحيح أكبر من صفر";
    if (em.lph && !(Number(em.lph) > 0)) e.lph = "قيمة غير صالحة";
    if (!(Number(f.moisture_target) >= 30 && Number(f.moisture_target) <= 100)) e.moisture_target = "بين 30 و 100";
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
        {season.data?.message_ar && <p role="status" className={`rounded-xl p-3 text-xs sm:col-span-2 ${season.data.suitable === false ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>{season.data.message_ar}</p>}
        <Field label="نوع التربة"><Select value={f.soil_type} onChange={(e) => setF({ ...f, soil_type: e.target.value })}>{Object.entries(SOIL_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="طريقة الري"><Select value={f.irrigation_method} onChange={(e) => setF({ ...f, irrigation_method: e.target.value })}>{Object.entries(METHOD_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="عدد النقاطات (اختياري)" error={errs.count}><Input dir="ltr" inputMode="numeric" value={em.count} onChange={(e) => emitters(e.target.value, em.lph)} /></Field>
        <Field label="تصريف النقاط (لتر/ساعة)" error={errs.lph}><Input dir="ltr" inputMode="decimal" value={em.lph} onChange={(e) => emitters(em.count, e.target.value)} /></Field>
        <Field label="معدل التدفق (لتر/دقيقة)" error={errs.flow_rate_lpm}><Input dir="ltr" inputMode="decimal" value={f.flow_rate_lpm} onChange={(e) => setF({ ...f, flow_rate_lpm: e.target.value })} /></Field>
        <Field label="رطوبة الهدف (%)" error={errs.moisture_target}><Input dir="ltr" inputMode="decimal" value={f.moisture_target} onChange={(e) => setF({ ...f, moisture_target: e.target.value })} /></Field>
        <Field label="أقصى مدة تشغيل (دقيقة)" error={errs.max_runtime_min}><Input dir="ltr" inputMode="numeric" value={f.max_runtime_min} onChange={(e) => setF({ ...f, max_runtime_min: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function FarmDetail() {
  const { id } = useParams();
  const r = useGet<Omit<Farm, "lines"> & { lines: Line[] }>([id], `/admin/farms/${id}`, undefined, { refetchInterval: 20_000 });
  const [lineForm, setLineForm] = useState<Line | "new" | null>(null);
  const [irr, setIrr] = useState<Line | null>(null);
  const [del, setDel] = useState<Line | null>(null);
  const [edit, setEdit] = useState(false);
  const [delFarm, setDelFarm] = useState(false);
  const [period, setPeriod] = useState("week");
  const nav = useNavigate();
  const usage = useGet<Usage>([], `/admin/farms/${id}/water-usage`, { period });
  const alerts = useGet<List<{ id: string; message_ar: string; severity: string; created_at: string }>>([], "/admin/alerts", { farm_id: id, open_only: true, limit: 5 });
  const rmFarm = useAct(() => api.del(`/admin/farms/${id}`), { ok: "تم حذف المزرعة", onDone: () => nav("/farms"), invalidate: ["/admin/users", "/admin/stats", "/admin/lines"] });
  const mode = useAct((a: { z: string; m: string }) => api.patch(`/admin/lines/${a.z}/mode`, { mode: a.m }), { ok: "تم تغيير الوضع", invalidate: ["/admin/farms"] });
  const stop = useStop();
  const rm = useAct((z: string) => api.del(`/admin/lines/${z}`), { ok: "تم حذف خط الري", invalidate: ["/admin/farms", "/admin/lines"], onDone: () => setDel(null) });
  if (r.isLoading) return <Spinner />;
  if (r.isError || !r.data) return <ErrorState text="تعذّر تحميل المزرعة." onRetry={() => r.refetch()} />;
  const farm = r.data;
  const mean = (k: "soil_moisture_pct" | "air_temp_c" | "air_humidity_pct") => { const v = farm.lines.map((l) => l.latest?.[k]).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><Link to="/farms" className="text-sm text-brand-600">← المزارع</Link><h1 className="page-title" data-eyebrow="الزراعة">{farm.name}</h1>
          <p className="text-sm text-slate-500">المالك: <Link className="text-brand-600" to={`/farmers/${farm.owner_id}`}>{farm.owner_name}</Link> · {farm.location_text ?? "—"} · <Num>{fmtNum(farm.area_m2)}</Num> م²</p></div>
        <div className="flex flex-wrap gap-2"><Button variant="ghost" onClick={() => setDelFarm(true)}>حذف المزرعة</Button><Button variant="outline" onClick={() => setEdit(true)}>تعديل المزرعة</Button><Button onClick={() => setLineForm("new")}>+ إضافة خط ري</Button></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="مخطط التدفق"><FlowDiagram lines={farm.lines} onAdd={() => setLineForm("new")} /></Card>
        <div className="space-y-4">
          <Card title="تفاصيل المزرعة"><dl className="grid grid-cols-3 text-center">
            {([["رطوبة التربة", mean("soil_moisture_pct"), "%"], ["الحرارة", mean("air_temp_c"), "°C"], ["الرطوبة الجوية", mean("air_humidity_pct"), "%"]] as const).map(([k, v, u]) => (
              <div key={k}><dd className="text-2xl font-extrabold"><Num>{v == null ? "—" : `${fmtNum(v)}${u}`}</Num></dd><dt className="text-xs text-slate-500">{k}</dt></div>))}</dl></Card>
          <Card title="استهلاك المياه" actions={<div className="segmented">{[["day", "يوم"], ["week", "أسبوع"], ["month", "شهر"]].map(([k, l]) => <button key={k} className={period === k ? "active" : ""} onClick={() => setPeriod(k)}>{l}</button>)}</div>}>
            {usage.isError ? <ErrorState text="تعذّر تحميل الاستهلاك." onRetry={() => usage.refetch()} /> : <>
              <p className="text-sm">الإجمالي <b><Num>{fmtNum(usage.data?.total_l)}</Num></b> لتر{usage.data?.saved_l != null && <> · التوفير <b><Num>{fmtNum(usage.data.saved_l)}</Num></b> لتر</>}</p>
              <div className="h-32" dir="ltr"><ResponsiveContainer><BarChart data={usage.data?.series ?? []} margin={{ left: -18, top: 6 }}><XAxis dataKey="t" fontSize={10} minTickGap={16} stroke="var(--muted)" tickFormatter={(t: string) => (t.includes("T") ? t.slice(11) : t.slice(5))} /><YAxis fontSize={10} stroke="var(--muted)" />
                <Tooltip formatter={(v: number) => [`${fmtNum(v)} لتر`, "المياه"]} /><Bar dataKey="liters" fill="#2874d8" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></>}
          </Card>
          {!!alerts.data?.items.length && <Card title="تنبيهات مفتوحة" actions={<Link className="text-sm text-brand-600" to="/alerts">الكل</Link>}><ul className="space-y-2 text-sm">{alerts.data.items.map((a) => <li key={a.id} className="flex justify-between gap-2"><span>{a.message_ar}</span><small className="shrink-0 text-slate-500">{ago(a.created_at)}</small></li>)}</ul></Card>}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {farm.lines.map((z) => {
          const m = z.latest?.soil_moisture_pct;
          return (
            <Card key={z.id} title={<span><Link to={`/lines/${z.id}`}>{z.name}</Link> <span className="text-xs font-normal text-slate-500">· {z.crop?.name_ar ?? "—"}</span></span>} actions={z.irrigation ? <Badge tone="blue">جاري الري</Badge> : <Badge tone={z.mode === "auto" ? "green" : z.mode === "off" ? "red" : "amber"}>{MODE_AR[z.mode]}</Badge>}>
              <div className="mb-1 flex items-end justify-between text-sm"><span>رطوبة التربة</span><b className="text-lg"><Num>{m == null ? "—" : `${fmtNum(m, 1)}%`}</Num></b></div>
              <MoistureBar value={m} crit={z.theta_crit} />
              <div className="mt-1 flex justify-between text-xs text-slate-500"><span>الحد الحرج <Num>{fmtNum(z.theta_crit, 0)}%</Num></span><span>{ago(z.latest?.updated_at)}</span></div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                <div><dt className="text-slate-500">حرارة</dt><dd className="font-bold"><Num>{fmtNum(z.latest?.air_temp_c, 1)}°</Num></dd></div>
                <div><dt className="text-slate-500">رطوبة الهواء</dt><dd className="font-bold"><Num>{fmtNum(z.latest?.air_humidity_pct, 0)}%</Num></dd></div>
                <div><dt className="text-slate-500">الصمام</dt><dd className="font-bold">{z.valve_state === "open" ? "مفتوح" : z.valve_state === "closed" ? "مغلق" : z.valve_state ?? "—"}</dd></div>
              </dl>
              <p className="mt-2 text-xs">قرار الذكاء الاصطناعي: <b>{z.decision ? DECISION_AR[z.decision.decision] ?? "—" : "لا توجد توقعات بعد"}</b></p>
              <p className="mt-1 text-xs text-slate-500"><Num>{fmtNum(z.area_m2)}</Num> م² · {SOIL_AR[z.soil_type]} · {METHOD_AR[z.irrigation_method]} · <Num>{fmtNum(z.flow_rate_lpm, 1)}</Num> ل/د</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Select aria-label="الوضع" className="!w-auto !py-1.5" value={z.mode} onChange={(e) => mode.mutate({ z: z.id, m: e.target.value })}>{Object.entries(MODE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                {z.irrigation ? <Button variant="danger" onClick={() => stop.mutate([z.id])}>إيقاف الري</Button> : <Button variant="outline" disabled={z.mode === "off"} onClick={() => setIrr(z)}>ري يدوي</Button>}
                <Button variant="ghost" onClick={() => nav(`/lines/${z.id}`)}>التفاصيل</Button><Button variant="ghost" onClick={() => setLineForm(z)}>تعديل</Button><Button variant="ghost" onClick={() => setDel(z)}>حذف</Button>
              </div>
            </Card>);
        })}
      </div>
      {lineForm && <LineForm farmId={farm.id} line={lineForm === "new" ? undefined : lineForm} onClose={() => setLineForm(null)} />}
      {irr && <IrrigateDialog lines={[irr]} onClose={() => setIrr(null)} />}
      {edit && <FarmForm farm={farm} onClose={() => setEdit(false)} />}
      {delFarm && <Confirm danger title="حذف المزرعة" text={`سيتم حذف «${farm.name}» وتختفي من تطبيق ${farm.owner_name} مع خطوط الري التابعة لها. هل أنت متأكد؟`} confirmLabel="حذف" busy={rmFarm.isPending} onConfirm={() => rmFarm.mutate()} onClose={() => setDelFarm(false)} />}
      {del && <Confirm danger title="حذف خط الري" text={`سيتم حذف خط الري «${del.name}» وإيقاف استقبال بياناتها. هل أنت متأكد؟`} confirmLabel="حذف" busy={rm.isPending} onConfirm={() => rm.mutate(del.id)} onClose={() => setDel(null)} />}
    </div>
  );
}
