import { errorMessage } from "@qatra/api-client";
import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Num, Pager, Select, Spinner, Table, ago, fmtDateTime, useToast } from "@qatra/ui";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ACTION_AR, ACTION_STATUS_AR, ATTACK_AR, CASE_STATUS_AR, DETECTOR_AR, EVIDENCE_KIND_AR, GUIDE, List, NEXT_STATUS, REVERSIBLE, SEV_AR, human, TIMELINE_AR, actionTone, api, fmtBytes, sevTone, useAct, useGet } from "../lib";
import { ActionModal, DetectionModal, Ip, useEvidence } from "../parts";

export function Cases() {
  const [status, setStatus] = useState("");
  const [sev, setSev] = useState("");
  const [q, setQ] = useState("");
  const [assigned, setAssigned] = useState("");
  const [offset, setOffset] = useState(0);
  const nav = useNavigate();
  const r = useGet<List<any>>([], "/security/cases", { status, severity: sev, q: q.trim(), assigned, limit: 25, offset }, { refetchInterval: 20_000 });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="التحقيق الجنائي">القضايا الأمنية</h1>
      <Card actions={<>
        <Input aria-label="بحث" className="!w-52 !py-1.5" placeholder="رقم القضية، العنوان، IP…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        <Select aria-label="التكليف" className="!w-auto !py-1.5" value={assigned} onChange={(e) => { setAssigned(e.target.value); setOffset(0); }}><option value="">كل التكليفات</option><option value="me">قضاياي</option><option value="none">بلا مكلَّف</option></Select>
        <Select aria-label="الحالة" className="!w-auto !py-1.5" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">كل الحالات</option>{Object.entries(CASE_STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="الخطورة" className="!w-auto !py-1.5" value={sev} onChange={(e) => { setSev(e.target.value); setOffset(0); }}><option value="">كل المستويات</option>{Object.entries(SEV_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل القضايا." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(c) => c.id} empty="لا توجد قضايا" onRow={(c) => nav(`/cases/${c.id}`)} cols={[
            { header: "الرقم", cell: (c) => <Num>{c.case_number}</Num> }, { header: "العنوان", cell: (c) => c.title }, { header: "النوع", cell: (c) => ATTACK_AR[c.attack_type] ?? c.attack_type },
            { header: "الخطورة", cell: (c) => <Badge tone={sevTone(c.severity)}>{SEV_AR[c.severity]}</Badge> }, { header: "الحالة", cell: (c) => <Badge tone={c.status === "closed" || c.status === "false_positive" ? "gray" : "blue"}>{CASE_STATUS_AR[c.status]}</Badge> },
            { header: "المكلَّف", cell: (c) => c.assigned_name ?? <span className="text-slate-500">—</span> }, { header: "آخر ظهور", cell: (c) => ago(c.last_seen_at) }]} />
          <Pager total={r.data!.total} limit={25} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
    </div>
  );
}

export function CaseDetail() {
  const { id } = useParams();
  const toast = useToast();
  const c = useGet<any>([], `/security/cases/${id}`, undefined, { refetchInterval: 15_000 });
  const ev = useGet<{ items: any[] }>([], `/security/cases/${id}/evidence`);
  const reps = useGet<{ items: any[] }>([], `/security/cases/${id}/reports`);
  const admins = useGet<List<any>>([], "/security/users", { role: "super_admin" });
  const [note, setNote] = useState("");
  const vault = useEvidence();
  const [det, setDet] = useState<any>(null);
  const [acting, setActing] = useState(false);
  const [revert, setRevert] = useState<any>(null);
  const inv = [`/security/cases/${id}`, "/security/overview"];
  const patch = useAct((b: any) => api.patch(`/security/cases/${id}`, b), { ok: "تم تحديث القضية", invalidate: ["/security/cases"] });
  const addNote = useAct((t: string) => api.post(`/security/cases/${id}/notes`, { text: t }), { invalidate: inv, onDone: () => setNote("") });
  const doRevert = useAct((a: string) => api.post(`/security/actions/${a}/revert`), { ok: "تم التراجع", invalidate: ["/security/"], onDone: () => setRevert(null) });
  const collect = useAct(() => api.post(`/security/cases/${id}/evidence/collect`), { ok: "تم جمع أدلة إضافية", invalidate: ["/security/cases"] });
  const genRep = useAct(() => api.post(`/security/cases/${id}/report`), { ok: "تم توليد التقرير", invalidate: ["/security/cases"] });
  if (c.isLoading) return <Spinner />;
  if (c.isError || !c.data) return <ErrorState text="تعذّر تحميل القضية." onRetry={() => c.refetch()} />;
  const d = c.data;
  const guide = GUIDE[d.attack_type];
  const closed = d.status === "closed" || d.status === "false_positive";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Link to="/cases" className="text-sm text-brand-600">← القضايا</Link><h1 className="page-title" data-eyebrow="التحقيق الجنائي"><Num>{d.case_number}</Num> · {d.title}</h1></div>
      <div className="flex flex-wrap gap-2"><Badge tone={sevTone(d.severity)}>{SEV_AR[d.severity]}</Badge><Badge tone="blue">{CASE_STATUS_AR[d.status]}</Badge><Badge>{ATTACK_AR[d.attack_type] ?? d.attack_type}</Badge>
        {d.ai_confidence != null && <Badge>ثقة الذكاء الاصطناعي <Num>{Math.round(d.ai_confidence * 100)}%</Num></Badge>}{d.src_ips.map((ip: string) => <Badge key={ip}><Ip ip={ip} /></Badge>)}</div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="سير العمل" className="lg:col-span-1">
          <div className="mb-4 flex flex-wrap gap-2">{NEXT_STATUS[d.status].map((s) => <Button key={s} variant={s === "false_positive" || s === "closed" ? "outline" : "primary"} disabled={patch.isPending} onClick={() => patch.mutate({ status: s })}>{s === "closed" ? "إغلاق القضية" : CASE_STATUS_AR[s]}</Button>)}
            {closed && <p className="text-sm text-slate-500">القضية مغلقة {fmtDateTime(d.closed_at)}</p>}</div>
          <Field label="المكلَّف بالتحقيق"><Select value={d.assigned_to ?? ""} onChange={(e) => e.target.value && patch.mutate({ assigned_to: e.target.value })}><option value="">— غير مُكلَّف —</option>{admins.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select></Field>
          <dl className="mt-3 space-y-1 text-sm"><div>أول ظهور: {fmtDateTime(d.first_seen_at)}</div><div>آخر ظهور: {fmtDateTime(d.last_seen_at)}</div><div>الهدف: {d.target_name ? <Link className="text-brand-600" to={`/users/${d.target_ref}`}>{d.target_name}</Link> : <bdi>{d.target_ref ?? "—"}</bdi>}</div></dl>
        </Card>
        <Card title="الملخص والاستنتاجات" className="lg:col-span-2">
          {(["summary", "root_cause", "lessons_learned"] as const).map((k) => (
            <Field key={k} label={{ summary: "الملخص", root_cause: "السبب الجذري", lessons_learned: "الدروس المستفادة" }[k]}>
              <textarea className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" rows={2} defaultValue={d[k] ?? ""} disabled={closed} onBlur={(e) => e.target.value !== (d[k] ?? "") && patch.mutate({ [k]: e.target.value })} /></Field>))}
        </Card>
      </div>
      {guide && !closed && <Card title="دليل الاستجابة" actions={<Badge tone="blue"><span dir="ltr">MITRE {guide.mitre}</span></Badge>}>
        <ol className="list-decimal space-y-1.5 ps-5 text-sm">{guide.steps.map((t) => <li key={t}>{t}</li>)}</ol></Card>}
      <Card title="الإجراءات المتخذة" actions={!closed && <Button variant="outline" onClick={() => setActing(true)}>إجراء يدوي</Button>}>
        <Table rows={d.actions} rowKey={(a: any) => a.id} empty="لا توجد إجراءات" cols={[
          { header: "الإجراء", cell: (a: any) => ACTION_AR[a.action] ?? a.action }, { header: "النوع", cell: (a: any) => (a.automatic ? "تلقائي" : d.names?.[a.executed_by] ?? "يدوي") },
          { header: "الحالة", cell: (a: any) => <Badge tone={actionTone(a.status)}>{ACTION_STATUS_AR[a.status] ?? a.status}</Badge> }, { header: "النتيجة", cell: (a: any) => <span className="text-xs">{human(a.result)}</span> },
          { header: "الوقت", cell: (a: any) => ago(a.executed_at) }, { header: "", cell: (a: any) => a.status === "done" && REVERSIBLE.includes(a.action) ? <Button variant="outline" onClick={() => setRevert(a)}>تراجع</Button> : null }]} />
      </Card>
      <Card title="خزنة الأدلة" actions={<Button variant="outline" disabled={collect.isPending} onClick={() => collect.mutate()}>جمع أدلة إضافية</Button>}>
        <Table rows={ev.data?.items ?? []} rowKey={(e) => e.id} empty="لا توجد أدلة" cols={[
          { header: "الرقم", cell: (e) => <Num>{e.evidence_number}</Num> }, { header: "النوع", cell: (e) => EVIDENCE_KIND_AR[e.kind] ?? e.kind }, { header: "الحجم", cell: (e) => <Num>{fmtBytes(e.size_bytes)}</Num> },
          { header: "SHA-256", cell: (e) => <span className="font-mono text-[10px]" dir="ltr" title={e.sha256_plain}>{e.sha256_plain.slice(0, 16)}…</span> },
          { header: "السلامة", cell: vault.integrity }, { header: "", cell: vault.actions }]} />
        <p className="mt-2 text-xs text-slate-500">كل عرض أو فحص أو تنزيل يُسجَّل في سلسلة حيازة مترابطة بالهاش. التشفير: AES-256-GCM.</p>
      </Card>
      <Card title="التقارير الجنائية" actions={<Button disabled={genRep.isPending} onClick={() => genRep.mutate()}>توليد تقرير جديد</Button>}>
        <Table rows={reps.data?.items ?? []} rowKey={(r) => r.id} empty="لا توجد تقارير" cols={[
          { header: "النسخة", cell: (r) => <Num>v{r.version}</Num> }, { header: "التاريخ", cell: (r) => fmtDateTime(r.generated_at) }, { header: "SHA-256", cell: (r) => <span className="font-mono text-[10px]" dir="ltr">{r.sha256.slice(0, 24)}…</span> },
          { header: "", cell: (r) => <Button variant="outline" onClick={() => api.download(`/security/reports/${r.id}/pdf`, `${d.case_number}-v${r.version}.pdf`).catch((x) => toast(errorMessage(x), "err"))}>تنزيل PDF</Button> }]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="الخط الزمني">
          <ol className="space-y-2 text-sm">{d.timeline.map((t: any) => <li key={t.id} className="border-s-2 border-brand-500 ps-3"><div className="text-xs text-slate-500">{fmtDateTime(t.ts)} · {TIMELINE_AR[t.kind] ?? t.kind}{d.names?.[t.actor_id] && <> · {d.names[t.actor_id]}</>}</div><span className="break-words">{t.kind === "status_change" ? String(t.description).split(" ← ").map((x: string) => CASE_STATUS_AR[x] ?? x).join(" ← ") : human(t.description)}</span></li>)}</ol>
          {!closed && <div className="mt-3 flex gap-2"><Input aria-label="ملاحظة" placeholder="أضف ملاحظة تحقيق…" value={note} onChange={(e) => setNote(e.target.value)} /><Button disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate(note.trim())}>إضافة</Button></div>}
        </Card>
        <Card title="الكشوفات المرتبطة">
          <Table rows={d.detections} rowKey={(x: any) => x.id} empty="لا توجد" onRow={setDet} cols={[{ header: "النوع", cell: (x: any) => ATTACK_AR[x.label] ?? x.label }, { header: "المصدر", cell: (x: any) => DETECTOR_AR[x.detector] ?? x.detector }, { header: "الثقة", cell: (x: any) => <Num>{Math.round(x.confidence * 100)}%</Num> }, { header: "الوقت", cell: (x: any) => ago(x.created_at) }]} />
        </Card>
      </div>
      {vault.modals}
      {det && <DetectionModal d={det} onClose={() => setDet(null)} />}
      {acting && <ActionModal c={d} onClose={() => setActing(false)} />}
      {revert && <Confirm title="التراجع عن إجراء" text={`سيتم التراجع عن «${ACTION_AR[revert.action] ?? revert.action}». هل أنت متأكد؟`} busy={doRevert.isPending} onConfirm={() => doRevert.mutate(revert.id)} onClose={() => setRevert(null)} />}
    </div>
  );
}
