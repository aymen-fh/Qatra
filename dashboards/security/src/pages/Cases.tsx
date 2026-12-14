import { errorMessage } from "@qatra/api-client";
import { Badge, Button, Card, Confirm, ErrorState, Field, Input, Modal, Num, Pager, Select, Spinner, Table, ago, fmtDateTime, useToast } from "@qatra/ui";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ACTION_AR, ATTACK_AR, CASE_STATUS_AR, EVIDENCE_KIND_AR, List, NEXT_STATUS, SEV_AR, api, sevTone, useAct, useGet } from "../lib";

export function Cases() {
  const [status, setStatus] = useState("");
  const [sev, setSev] = useState("");
  const [offset, setOffset] = useState(0);
  const nav = useNavigate();
  const r = useGet<List<any>>([], "/security/cases", { status, severity: sev, limit: 25, offset }, { refetchInterval: 20_000 });
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="المراقبة">القضايا الأمنية</h1>
      <Card actions={<>
        <Select aria-label="الحالة" className="!w-auto !py-1.5" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">كل الحالات</option>{Object.entries(CASE_STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="الخطورة" className="!w-auto !py-1.5" value={sev} onChange={(e) => { setSev(e.target.value); setOffset(0); }}><option value="">كل المستويات</option>{Object.entries(SEV_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></>}>
        {r.isLoading ? <Spinner /> : r.isError ? <ErrorState text="تعذّر تحميل القضايا." onRetry={() => r.refetch()} /> : (<>
          <Table rows={r.data!.items} rowKey={(c) => c.id} empty="لا توجد قضايا" onRow={(c) => nav(`/cases/${c.id}`)} cols={[
            { header: "الرقم", cell: (c) => <Num>{c.case_number}</Num> }, { header: "العنوان", cell: (c) => c.title }, { header: "النوع", cell: (c) => ATTACK_AR[c.attack_type] ?? c.attack_type },
            { header: "الخطورة", cell: (c) => <Badge tone={sevTone(c.severity)}>{SEV_AR[c.severity]}</Badge> }, { header: "الحالة", cell: (c) => <Badge tone={c.status === "closed" || c.status === "false_positive" ? "gray" : "blue"}>{CASE_STATUS_AR[c.status]}</Badge> },
            { header: "آخر ظهور", cell: (c) => ago(c.last_seen_at) }]} />
          <Pager total={r.data!.total} limit={25} offset={offset} onChange={setOffset} />
        </>)}
      </Card>
    </div>
  );
}

function ReasonModal({ title, label, onSubmit, onClose, busy }: { title: string; label: string; onSubmit: (reason: string) => void; onClose: () => void; busy?: boolean }) {
  const [v, setV] = useState("");
  return (
    <Modal title={title} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={busy || v.trim().length < 5} onClick={() => onSubmit(v.trim())}>تأكيد</Button></>}>
      <Field label={label} hint="يُسجَّل في سلسلة الحيازة (5 أحرف على الأقل)."><Input value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function Custody({ ev, onClose }: { ev: any; onClose: () => void }) {
  const r = useGet<{ items: any[] }>([], `/security/evidence/${ev.id}/custody`);
  return (
    <Modal title={`سلسلة الحيازة · ${ev.evidence_number}`} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>إغلاق</Button>}>
      {r.isLoading ? <Spinner /> : (
        <ol className="space-y-2 text-xs">{r.data?.items.map((c) => (
          <li key={c.id} className="rounded-xl border border-slate-200 p-2 dark:border-slate-800">
            <div className="flex items-center justify-between"><b>{c.action}</b>{c.integrity_ok === false ? <Badge tone="red">فشل السلامة</Badge> : c.integrity_ok ? <Badge tone="green">سليم</Badge> : null}</div>
            <div className="text-slate-500">{fmtDateTime(c.ts)} · <Num>{c.actor_ip ?? "system"}</Num></div>
            {c.note && <div>{c.note}</div>}
            <div className="mt-1 break-all font-mono text-[10px] text-slate-500" dir="ltr">hash {c.entry_hash.slice(0, 24)}… ← {c.prev_entry_hash ? c.prev_entry_hash.slice(0, 12) + "…" : "genesis"}</div>
          </li>))}</ol>)}
    </Modal>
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
  const [dl, setDl] = useState<any>(null);
  const [cust, setCust] = useState<any>(null);
  const [revert, setRevert] = useState<any>(null);
  const [verdict, setVerdict] = useState<Record<string, boolean>>({});
  const [blk, setBlk] = useState<string | null>(null);
  const inv = [`/security/cases/${id}`, "/security/overview"];
  const patch = useAct((b: any) => api.patch(`/security/cases/${id}`, b), { ok: "تم تحديث القضية", invalidate: ["/security/cases"] });
  const addNote = useAct((t: string) => api.post(`/security/cases/${id}/notes`, { text: t }), { invalidate: inv, onDone: () => setNote("") });
  const doRevert = useAct((a: string) => api.post(`/security/actions/${a}/revert`), { ok: "تم التراجع", invalidate: ["/security/cases", "/security/blocked"], onDone: () => setRevert(null) });
  const manual = useAct((ip: string) => api.post(`/security/cases/${id}/actions`, { action: "block_ip", ip, hours: 24, confirm: true }), { ok: "تم الحجب", invalidate: inv, onDone: () => setBlk(null) });
  const collect = useAct(() => api.post(`/security/cases/${id}/evidence/collect`), { ok: "تم جمع أدلة إضافية", invalidate: ["/security/cases"] });
  const genRep = useAct(() => api.post(`/security/cases/${id}/report`), { ok: "تم توليد التقرير", invalidate: ["/security/cases"] });
  const verify = useAct((e: any) => api.post(`/security/evidence/${e.id}/verify`).then((r) => ({ r, e })), {
    onDone: ({ r, e }) => { setVerdict((v) => ({ ...v, [e.id]: r.integrity_ok })); toast(r.integrity_ok ? `✓ ${e.evidence_number} سليم` : `✗ ${e.evidence_number}: فشل فحص السلامة (${r.reason})`, r.integrity_ok ? "ok" : "err"); } });
  const download = useAct((a: { e: any; reason: string }) => api.downloadPost(`/security/evidence/${a.e.id}/download`, { reason: a.reason }, `${a.e.evidence_number}.jsonl`), { ok: "تم التنزيل وتسجيله في سلسلة الحيازة", onDone: () => setDl(null) });
  if (c.isLoading) return <Spinner />;
  if (c.isError || !c.data) return <ErrorState text="تعذّر تحميل القضية." onRetry={() => c.refetch()} />;
  const d = c.data;
  const closed = d.status === "closed" || d.status === "false_positive";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Link to="/cases" className="text-sm text-brand-600">← القضايا</Link><h1 className="page-title" data-eyebrow="المراقبة"><Num>{d.case_number}</Num> · {d.title}</h1></div>
      <div className="flex flex-wrap gap-2"><Badge tone={sevTone(d.severity)}>{SEV_AR[d.severity]}</Badge><Badge tone="blue">{CASE_STATUS_AR[d.status]}</Badge><Badge>{ATTACK_AR[d.attack_type] ?? d.attack_type}</Badge>
        {d.ai_confidence != null && <Badge>ثقة الذكاء الاصطناعي <Num>{Math.round(d.ai_confidence * 100)}%</Num></Badge>}{d.src_ips.map((ip: string) => <Badge key={ip}><Num>{ip}</Num></Badge>)}</div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="سير العمل" className="lg:col-span-1">
          <div className="flex flex-wrap gap-2">{NEXT_STATUS[d.status].map((s) => <Button key={s} variant={s === "false_positive" ? "outline" : "primary"} disabled={patch.isPending} onClick={() => patch.mutate({ status: s })}>{CASE_STATUS_AR[s]}</Button>)}
            {closed && <p className="text-sm text-slate-500">القضية مغلقة {fmtDateTime(d.closed_at)}</p>}</div>
          <Field label="المكلَّف بالتحقيق"><Select value={d.assigned_to ?? ""} onChange={(e) => e.target.value && patch.mutate({ assigned_to: e.target.value })}><option value="">— غير مُكلَّف —</option>{admins.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</Select></Field>
          <dl className="mt-3 space-y-1 text-sm"><div>أول ظهور: {fmtDateTime(d.first_seen_at)}</div><div>آخر ظهور: {fmtDateTime(d.last_seen_at)}</div><div>الهدف: {d.target_kind ?? "—"} {d.target_ref ?? ""}</div></dl>
        </Card>
        <Card title="الملخص والاستنتاجات" className="lg:col-span-2">
          {(["summary", "root_cause", "lessons_learned"] as const).map((k) => (
            <Field key={k} label={{ summary: "الملخص", root_cause: "السبب الجذري", lessons_learned: "الدروس المستفادة" }[k]}>
              <textarea className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" rows={2} defaultValue={d[k] ?? ""} disabled={closed} onBlur={(e) => e.target.value !== (d[k] ?? "") && patch.mutate({ [k]: e.target.value })} /></Field>))}
        </Card>
      </div>
      <Card title="الإجراءات المتخذة" actions={!closed && <Button variant="outline" onClick={() => setBlk("")}>حجب IP يدوياً</Button>}>
        <Table rows={d.actions} rowKey={(a: any) => a.id} empty="لا توجد إجراءات" cols={[
          { header: "الإجراء", cell: (a: any) => ACTION_AR[a.action] ?? a.action }, { header: "النوع", cell: (a: any) => (a.automatic ? "تلقائي" : "يدوي") },
          { header: "الحالة", cell: (a: any) => <Badge tone={a.status === "done" ? "green" : a.status === "failed" ? "red" : "gray"}>{({ done: "تم", failed: "فشل", pending: "قيد التنفيذ", reverted: "تم التراجع" } as Record<string, string>)[a.status] ?? a.status}</Badge> }, { header: "النتيجة", cell: (a: any) => a.result ?? "—" },
          { header: "الوقت", cell: (a: any) => ago(a.executed_at) }, { header: "", cell: (a: any) => a.status === "done" && ["block_ip", "lock_account", "rate_limit_ip", "quarantine_device", "notify"].includes(a.action) ? <Button variant="outline" onClick={() => setRevert(a)}>تراجع</Button> : null }]} />
      </Card>
      <Card title="خزنة الأدلة" actions={<Button variant="outline" disabled={collect.isPending} onClick={() => collect.mutate()}>جمع أدلة إضافية</Button>}>
        <Table rows={ev.data?.items ?? []} rowKey={(e) => e.id} empty="لا توجد أدلة" cols={[
          { header: "الرقم", cell: (e) => <Num>{e.evidence_number}</Num> }, { header: "النوع", cell: (e) => EVIDENCE_KIND_AR[e.kind] ?? e.kind }, { header: "الحجم", cell: (e) => <Num>{e.size_bytes} B</Num> },
          { header: "SHA-256", cell: (e) => <span className="font-mono text-[10px]" dir="ltr" title={e.sha256_plain}>{e.sha256_plain.slice(0, 16)}…</span> },
          { header: "السلامة", cell: (e) => (e.id in verdict ? <Badge tone={verdict[e.id] ? "green" : "red"}>{verdict[e.id] ? "✓ سليم" : "✗ تالف"}</Badge> : "—") },
          { header: "", cell: (e) => (<div className="flex gap-1.5"><Button variant="outline" disabled={verify.isPending} onClick={() => verify.mutate(e)}>فحص السلامة</Button><Button variant="outline" onClick={() => setDl(e)}>تنزيل</Button><Button variant="ghost" onClick={() => setCust(e)}>الحيازة</Button></div>) }]} />
        <p className="mt-2 text-xs text-slate-500">كل عرض أو فحص أو تنزيل يُسجَّل في سلسلة حيازة مترابطة بالهاش. التشفير: AES-256-GCM.</p>
      </Card>
      <Card title="التقارير الجنائية" actions={<Button disabled={genRep.isPending} onClick={() => genRep.mutate()}>توليد تقرير جديد</Button>}>
        <Table rows={reps.data?.items ?? []} rowKey={(r) => r.id} empty="لا توجد تقارير" cols={[
          { header: "النسخة", cell: (r) => <Num>v{r.version}</Num> }, { header: "التاريخ", cell: (r) => fmtDateTime(r.generated_at) }, { header: "SHA-256", cell: (r) => <span className="font-mono text-[10px]" dir="ltr">{r.sha256.slice(0, 24)}…</span> },
          { header: "", cell: (r) => <Button variant="outline" onClick={() => api.download(`/security/reports/${r.id}/pdf`, `${d.case_number}-v${r.version}.pdf`).catch((x) => toast(errorMessage(x), "err"))}>تنزيل PDF</Button> }]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="الخط الزمني">
          <ol className="space-y-2 text-sm">{d.timeline.map((t: any) => <li key={t.id} className="border-s-2 border-brand-500 ps-3"><div className="text-xs text-slate-500">{fmtDateTime(t.ts)} · {t.kind}</div>{t.description}</li>)}</ol>
          {!closed && <div className="mt-3 flex gap-2"><Input aria-label="ملاحظة" placeholder="أضف ملاحظة تحقيق…" value={note} onChange={(e) => setNote(e.target.value)} /><Button disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate(note.trim())}>إضافة</Button></div>}
        </Card>
        <Card title="الكشوفات المرتبطة">
          <Table rows={d.detections} rowKey={(x: any) => x.id} empty="لا توجد" cols={[{ header: "النوع", cell: (x: any) => ATTACK_AR[x.label] ?? x.label }, { header: "المصدر", cell: (x: any) => x.detector }, { header: "الثقة", cell: (x: any) => <Num>{Math.round(x.confidence * 100)}%</Num> }, { header: "الوقت", cell: (x: any) => ago(x.created_at) }]} />
        </Card>
      </div>
      {dl && <ReasonModal title={`تنزيل ${dl.evidence_number}`} label="سبب الوصول للدليل" busy={download.isPending} onClose={() => setDl(null)} onSubmit={(reason) => download.mutate({ e: dl, reason })} />}
      {cust && <Custody ev={cust} onClose={() => setCust(null)} />}
      {revert && <Confirm title="التراجع عن إجراء" text={`سيتم التراجع عن «${ACTION_AR[revert.action] ?? revert.action}». هل أنت متأكد؟`} busy={doRevert.isPending} onConfirm={() => doRevert.mutate(revert.id)} onClose={() => setRevert(null)} />}
      {blk !== null && (
        <Modal title="حجب IP يدوياً (24 ساعة)" onClose={() => setBlk(null)} footer={<><Button variant="outline" onClick={() => setBlk(null)}>إلغاء</Button><Button variant="danger" disabled={!blk || manual.isPending} onClick={() => manual.mutate(blk)}>حجب</Button></>}>
          <Field label="عنوان IP"><Input dir="ltr" value={blk} onChange={(e) => setBlk(e.target.value.trim())} list="case-ips" /></Field>
          <datalist id="case-ips">{d.src_ips.map((ip: string) => <option key={ip} value={ip} />)}</datalist>
        </Modal>)}
    </div>
  );
}
