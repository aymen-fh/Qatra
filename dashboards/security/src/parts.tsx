/** Pieces shared by the security pages. */
import { Badge, Button, Field, Input, Modal, Num, Select, Spinner, Table, fmtDateTime, useToast } from "@qatra/ui";
import { ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { ATTACK_AR, CUSTODY_AR, DETECTOR_AR, SEV_AR, api, sevTone, useAct, useGet } from "./lib";

/** A source address is always a link to its profile. */
export const Ip = ({ ip }: { ip?: string | null }) => (ip ? <Link className="text-brand-600" to={`/ip/${encodeURIComponent(ip)}`} onClick={(e) => e.stopPropagation()}><Num>{ip}</Num></Link> : <>—</>);
export const Sev = ({ s }: { s: string }) => <Badge tone={sevTone(s)}>{SEV_AR[s] ?? s}</Badge>;
export const Seg = <T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) => (
  <div className="segmented" role="group" aria-label={label}>{options.map(([k, t]) => <button key={k} type="button" className={k === value ? "active" : ""} aria-pressed={k === value} onClick={() => onChange(k)}>{t}</button>)}</div>);
export const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-sm last:border-0 dark:border-slate-800"><span className="shrink-0 text-slate-500">{k}</span><span className="min-w-0 break-words text-end">{children}</span></div>;
export const Json = ({ v }: { v: unknown }) => <pre dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-slate-100 p-3 text-start font-mono text-[11px] dark:bg-slate-800">{typeof v === "string" ? v : JSON.stringify(v, null, 2)}</pre>;

export function ReasonModal({ title, label, onSubmit, onClose, busy }: { title: string; label: string; onSubmit: (reason: string) => void; onClose: () => void; busy?: boolean }) {
  const [v, setV] = useState("");
  return (
    <Modal title={title} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button disabled={busy || v.trim().length < 5} onClick={() => onSubmit(v.trim())}>تأكيد</Button></>}>
      <Field label={label} hint="يُسجَّل في سلسلة الحيازة (5 أحرف على الأقل)."><Input value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

export function Custody({ ev, onClose }: { ev: any; onClose: () => void }) {
  const r = useGet<{ items: any[] }>([], `/security/evidence/${ev.id}/custody`);
  return (
    <Modal title={`سلسلة الحيازة · ${ev.evidence_number}`} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>إغلاق</Button>}>
      {r.isLoading ? <Spinner /> : (
        <ol className="space-y-2 text-xs">{r.data?.items.map((c) => (
          <li key={c.id} className="rounded-xl border border-slate-200 p-2 dark:border-slate-800">
            <div className="flex items-center justify-between"><b>{CUSTODY_AR[c.action] ?? c.action}</b>{c.integrity_ok === false ? <Badge tone="red">فشل السلامة</Badge> : c.integrity_ok ? <Badge tone="green">سليم</Badge> : null}</div>
            <div className="text-slate-500">{fmtDateTime(c.ts)} · {c.actor_name ?? "النظام"}{c.actor_ip && <> · <Num>{c.actor_ip}</Num></>}</div>
            {c.note && <div className="break-words"><bdi>{c.note}</bdi></div>}
            <div className="mt-1 break-all font-mono text-[10px] text-slate-500" dir="ltr">hash {c.entry_hash.slice(0, 24)}… ← {c.prev_entry_hash ? c.prev_entry_hash.slice(0, 12) + "…" : "genesis"}</div>
          </li>))}</ol>)}
    </Modal>
  );
}

/** Verify / download / custody for any evidence table; returns the action buttons and the modals to mount once. */
export function useEvidence() {
  const toast = useToast();
  const [dl, setDl] = useState<any>(null);
  const [cust, setCust] = useState<any>(null);
  const [verdict, setVerdict] = useState<Record<string, boolean>>({});
  const verify = useAct((e: any) => api.post(`/security/evidence/${e.id}/verify`).then((r) => ({ r, e })), { invalidate: ["/security/evidence"],
    onDone: ({ r, e }) => { setVerdict((v) => ({ ...v, [e.id]: r.integrity_ok })); toast(r.integrity_ok ? `✓ ${e.evidence_number} سليم` : `✗ ${e.evidence_number}: فشل فحص السلامة (${r.reason})`, r.integrity_ok ? "ok" : "err"); } });
  const download = useAct((a: { e: any; reason: string }) => api.downloadPost(`/security/evidence/${a.e.id}/download`, { reason: a.reason }, `${a.e.evidence_number}.jsonl`), { ok: "تم التنزيل وتسجيله في سلسلة الحيازة", onDone: () => setDl(null) });
  return {
    verdict,
    integrity: (e: any) => { const ok = verdict[e.id] ?? e.last_verified_ok; return ok == null ? <span className="text-slate-500">لم يُفحص</span> : <Badge tone={ok ? "green" : "red"}>{ok ? "✓ سليم" : "✗ تالف"}</Badge>; },
    actions: (e: any) => <div className="flex gap-1.5"><Button variant="outline" disabled={verify.isPending} onClick={() => verify.mutate(e)}>فحص السلامة</Button><Button variant="outline" onClick={() => setDl(e)}>تنزيل</Button><Button variant="ghost" onClick={() => setCust(e)}>الحيازة</Button></div>,
    modals: <>
      {dl && <ReasonModal title={`تنزيل ${dl.evidence_number}`} label="سبب الوصول للدليل" busy={download.isPending} onClose={() => setDl(null)} onSubmit={(reason) => download.mutate({ e: dl, reason })} />}
      {cust && <Custody ev={cust} onClose={() => setCust(null)} />}
    </>,
  };
}

export function DetectionModal({ d, onClose }: { d: any; onClose: () => void }) {
  const { excerpt, probs, false_positive: _fp, ...rest } = d.features ?? {};
  const top = Object.entries((probs ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return (
    <Modal title={`تفاصيل الكشف · ${ATTACK_AR[d.label] ?? d.label}`} onClose={onClose} footer={<>{d.case_id && <Link className="q-btn q-btn-primary inline-flex items-center justify-center rounded-xl px-3.5 py-2 text-sm font-semibold" to={`/cases/${d.case_id}`}>فتح القضية</Link>}<Button variant="outline" onClick={onClose}>إغلاق</Button></>}>
      <Row k="الخطورة"><Sev s={d.severity} /></Row><Row k="الثقة"><Num>{Math.round(d.confidence * 100)}%</Num></Row><Row k="كاشفه">{DETECTOR_AR[d.detector] ?? d.detector}</Row>
      <Row k="المصدر"><Ip ip={d.src_ip} /></Row><Row k="الهدف"><bdi>{d.target_ref ?? "—"}</bdi></Row><Row k="الوقت">{fmtDateTime(d.created_at)}</Row>
      {excerpt && <div className="mt-3"><b className="text-sm">نص الطلب (الحقول السرية مخفية)</b><Json v={excerpt} /></div>}
      {top.length > 0 && <div className="mt-3"><b className="text-sm">احتمالات النموذج</b>{top.map(([k, v]) => <Row key={k} k={ATTACK_AR[k] ?? k}><Num>{(v * 100).toFixed(1)}%</Num></Row>)}</div>}
      {Object.keys(rest).length > 0 && <div className="mt-3"><b className="text-sm">بيانات الكاشف</b><Json v={rest} /></div>}
    </Modal>
  );
}

const MANUAL: Record<string, string> = { block_ip: "حجب IP", unblock_ip: "فك حجب IP", rate_limit_ip: "تقييد معدل IP", lock_account: "قفل حساب مؤقتاً", unlock_account: "فتح حساب", revoke_sessions: "إلغاء جلسات حساب", quarantine_device: "عزل جهاز", revoke_device_credentials: "سحب بيانات اعتماد جهاز" };
/** Manual incident-response action on a case. The last step is always an explicit confirmation button naming the action. */
export function ActionModal({ c, onClose }: { c: any; onClose: () => void }) {
  const [action, setAction] = useState("block_ip");
  const kind = action.endsWith("_ip") ? "ip" : ["quarantine_device", "revoke_device_credentials"].includes(action) ? "device" : "user";
  const [ip, setIp] = useState<string>(c.src_ips[0] ?? "");
  const [user, setUser] = useState<string>(c.target_kind === "account" ? c.target_ref ?? "" : "");
  const [device, setDevice] = useState<string>(c.target_kind === "device" ? c.target_ref ?? "" : "");
  const [hours, setHours] = useState("24");
  const [minutes, setMinutes] = useState("15");
  const users = useGet<{ items: any[] }>([], "/security/users", { limit: 200 }, { enabled: kind === "user" });
  const devices = useGet<{ items: any[] }>([], "/security/devices", { limit: 200 }, { enabled: kind === "device" });
  const run = useAct(() => api.post(`/security/cases/${c.id}/actions`, { action, confirm: true, ...(kind === "ip" ? { ip: ip.trim() } : kind === "user" ? { user_id: user } : { device_id: device }),
    ...(action === "block_ip" ? { hours: Number(hours) } : {}), ...(["rate_limit_ip", "lock_account"].includes(action) ? { minutes: Number(minutes) } : {}) }), { ok: "نُفّذ الإجراء وسُجّل في القضية", invalidate: ["/security/"], onDone: onClose });
  const target = kind === "ip" ? ip.trim() : kind === "user" ? user : device;
  const time = action === "block_ip" ? Number(hours) > 0 : ["rate_limit_ip", "lock_account"].includes(action) ? Number(minutes) > 0 : true;
  return (
    <Modal title="إجراء استجابة يدوي" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button variant="danger" disabled={!target || !time || run.isPending} onClick={() => run.mutate()}>تنفيذ: {MANUAL[action]}</Button></>}>
      <div className="space-y-3">
        <Field label="الإجراء"><Select value={action} onChange={(e) => setAction(e.target.value)}>{Object.entries(MANUAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        {kind === "ip" && <Field label="عنوان IP"><Input dir="ltr" value={ip} onChange={(e) => setIp(e.target.value)} list="case-ips" /></Field>}
        <datalist id="case-ips">{c.src_ips.map((x: string) => <option key={x} value={x} />)}</datalist>
        {kind === "user" && <Field label="الحساب"><Select value={user} onChange={(e) => setUser(e.target.value)}><option value="">— اختر —</option>{users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.full_name} · {u.email ?? u.phone}</option>)}</Select></Field>}
        {kind === "device" && <Field label="الجهاز" hint={action === "revoke_device_credentials" ? "سحب نهائي: الجهاز يُستبدل ولا يرجع." : undefined}><Select value={device} onChange={(e) => setDevice(e.target.value)}><option value="">— اختر —</option>{devices.data?.items.map((d) => <option key={d.id} value={d.id}>{d.mqtt_client_id}</option>)}</Select></Field>}
        {action === "block_ip" && <Field label="المدة بالساعات"><Input dir="ltr" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>}
        {["rate_limit_ip", "lock_account"].includes(action) && <Field label="المدة بالدقائق"><Input dir="ltr" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

export const LoginTable = ({ rows, showWho = true }: { rows: any[]; showWho?: boolean }) => (
  <Table rows={rows} rowKey={(a) => String(a.id)} empty="لا توجد محاولات" cols={[
    ...(showWho ? [{ header: "البريد / الهاتف", cell: (a: any) => <span dir="ltr">{a.email_tried}</span> }] : [{ header: "العنوان", cell: (a: any) => <Ip ip={a.ip} /> }]),
    { header: "النتيجة", cell: (a) => <LoginResult a={a} /> }, { header: "الوقت", cell: (a) => fmtDateTime(a.created_at) }]} />);
const FAIL: Record<string, string> = { bad_password: "كلمة مرور خاطئة", unknown_user: "حساب غير موجود", locked: "الحساب مقفل", status_locked: "الحساب مقفل", status_disabled: "الحساب معطّل", mfa_invalid: "رمز تحقق خاطئ" };
export const LoginResult = ({ a }: { a: any }) => (a.failure_reason === "register" ? <Badge tone="blue">حساب جديد من التطبيق</Badge> : a.success ? <Badge tone="green">نجاح</Badge> : <Badge tone="red">{FAIL[a.failure_reason] ?? a.failure_reason ?? "فشل"}</Badge>);
