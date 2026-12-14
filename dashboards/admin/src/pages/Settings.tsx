import { errorMessage } from "@qatra/api-client";
import { Badge, Button, Card, Field, Input, useToast } from "@qatra/ui";
import { useState } from "react";
import { api } from "../lib";

const PW = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/;

function Password() {
  const toast = useToast();
  const [f, setF] = useState({ cur: "", next: "", again: "" });
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!PW.test(f.next)) return setErr("12 حرفاً على الأقل مع حرف كبير وصغير ورقم");
    if (f.next !== f.again) return setErr("كلمتا المرور غير متطابقتين");
    setErr(null);
    try { await api.post("/auth/password/change", { current_password: f.cur, new_password: f.next }); toast("تم تغيير كلمة المرور"); setF({ cur: "", next: "", again: "" }); }
    catch (e) { setErr(errorMessage(e)); }
  };
  return (
    <Card title="تغيير كلمة المرور"><div className="max-w-sm space-y-3">
      <Field label="كلمة المرور الحالية"><Input dir="ltr" type="password" autoComplete="current-password" value={f.cur} onChange={(e) => setF({ ...f, cur: e.target.value })} /></Field>
      <Field label="الجديدة"><Input dir="ltr" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
      <Field label="تأكيد الجديدة" error={err}><Input dir="ltr" type="password" autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} /></Field>
      <Button onClick={submit}>تغيير</Button></div></Card>
  );
}

function Mfa() {
  const toast = useToast();
  const [enabled, setEnabled] = useState(!!api.user?.mfa_enabled);
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const start = async () => { try { setSetup(await api.post("/auth/mfa/setup")); setErr(null); } catch (e) { setErr(errorMessage(e)); } };
  const enable = async () => { try { await api.post("/auth/mfa/enable", { code }); setEnabled(true); setSetup(null); setCode(""); toast("تم تفعيل المصادقة الثنائية"); } catch (e) { setErr(errorMessage(e)); } };
  const disable = async () => { try { await api.post("/auth/mfa/disable", { password: pw, code }); setEnabled(false); setCode(""); setPw(""); toast("تم تعطيل المصادقة الثنائية"); } catch (e) { setErr(errorMessage(e)); } };
  return (
    <Card title="المصادقة الثنائية (TOTP)" actions={<Badge tone={enabled ? "green" : "amber"}>{enabled ? "مفعّلة" : "غير مفعّلة"}</Badge>}>
      <div className="max-w-sm space-y-3">
        {!enabled && !setup && <Button onClick={start}>إعداد التطبيق</Button>}
        {setup && (<>
          <p className="text-sm">أضف هذا المفتاح إلى تطبيق المصادقة (Google Authenticator أو مشابه) ثم أدخل الرمز:</p>
          <code className="block break-all rounded-xl bg-slate-100 p-2 text-xs dark:bg-slate-800" dir="ltr">{setup.secret}</code>
          <Field label="رمز التحقق" error={err}><Input dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
          <Button disabled={code.length !== 6} onClick={enable}>تفعيل</Button></>)}
        {enabled && (<>
          <Field label="كلمة المرور"><Input dir="ltr" type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="رمز التحقق الحالي" error={err}><Input dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
          <Button variant="outline" disabled={code.length !== 6 || !pw} onClick={disable}>تعطيل</Button></>)}
      </div>
    </Card>
  );
}

export default function Settings() {
  const u = api.user;
  return (
    <div className="space-y-4">
      <h1 className="page-title" data-eyebrow="الإدارة">الإعدادات</h1>
      <Card title="الملف الشخصي"><dl className="grid max-w-md grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"><dt className="text-slate-500">الاسم</dt><dd>{u?.full_name}</dd><dt className="text-slate-500">البريد</dt><dd dir="ltr" className="text-start">{u?.email}</dd><dt className="text-slate-500">الدور</dt><dd>مشرف (Admin)</dd></dl></Card>
      <Password />
      <Mfa />
    </div>
  );
}
