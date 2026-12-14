import { devLogin, devSkip, errorMessage } from "@qatra/api-client";
import { Button, Card, Field, Input, useTheme } from "@qatra/ui";
import { FormEvent, useState } from "react";
import { ALLOWED, api } from "../lib";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfa, setMfa] = useState<{ token: string; setup: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { dark, toggle } = useTheme();
  const skip = async () => {  // TEMPORARY (see devSkip): remove before release
    setErr(null);
    setBusy(true);
    try { await devLogin(api, [...ALLOWED]); } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!mfa && (!/^\S+@\S+\.\S+$/.test(email) || !password)) return setErr("أدخل بريداً إلكترونياً صحيحاً وكلمة المرور.");
    setBusy(true);
    try {
      if (mfa) await api.verifyMfa(mfa.token, code.trim(), [...ALLOWED]);
      else {
        const r = await api.login(email.trim(), password, [...ALLOWED]);
        if (r.kind === "mfa") setMfa({ token: r.mfaToken, setup: r.setupRequired });
      }
    } catch (x) {
      setErr(errorMessage(x));
      if (mfa) setCode("");
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Button variant="ghost" className="fixed end-3 top-3" aria-label="تبديل المظهر" onClick={toggle}>{dark ? "☀️" : "🌙"}</Button>
      <Card className="w-full max-w-sm">
        <div className="mb-5 text-center"><div className="text-3xl">💧</div><h1 className="mt-1 text-xl font-extrabold">قطرة | لوحة الإدارة</h1><p className="text-sm text-slate-500">تسجيل دخول المشرفين</p></div>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {!mfa ? (<>
            <Field label="البريد الإلكتروني"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" /></Field>
            <Field label="كلمة المرور"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></Field>
          </>) : (
            <Field label="رمز التحقق (6 أرقام)" hint={mfa.setup ? "هذا الحساب يحتاج إعداد المصادقة الثنائية أولاً." : undefined}>
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} dir="ltr" autoFocus />
            </Field>)}
          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          <Button type="submit" className="w-full" disabled={busy}>{mfa ? "تحقق" : "تسجيل الدخول"}</Button>
        </form>
        {devSkip.enabled && !mfa && <Button variant="outline" className="mt-3 w-full border-dashed" disabled={busy} onClick={skip} data-testid="dev-skip">تخطي تسجيل الدخول (مؤقت للعرض)</Button>}
      </Card>
    </div>
  );
}
