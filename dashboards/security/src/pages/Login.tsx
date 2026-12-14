import { devLogin, devSkip, errorMessage } from "@qatra/api-client";
import { Button, Card, Field, Input, useTheme } from "@qatra/ui";
import { FormEvent, useState } from "react";
import { ALLOWED, api } from "../lib";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfa, setMfa] = useState<{ token: string; setup: boolean; secret?: string; uri?: string } | null>(null);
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
      if (mfa?.setup) await api.enableMfa(mfa.token, code.trim(), [...ALLOWED]);
      else if (mfa) await api.verifyMfa(mfa.token, code.trim(), [...ALLOWED]);
      else {
        const r = await api.login(email.trim(), password, [...ALLOWED]);
        if (r.kind === "mfa" && r.setupRequired) {
          const s = await api.setupMfa(r.mfaToken);
          setMfa({ token: r.mfaToken, setup: true, secret: s.secret, uri: s.otpauth_uri });
        } else if (r.kind === "mfa") setMfa({ token: r.mfaToken, setup: false });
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
        <div className="mb-5 text-center"><div className="text-3xl">💧</div><h1 className="mt-1 text-xl font-extrabold">قطرة | لوحة الأمن</h1><p className="text-sm text-slate-500">تسجيل دخول مشرف الأمن (المصادقة الثنائية إلزامية)</p></div>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {!mfa ? (<>
            <Field label="البريد الإلكتروني"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" /></Field>
            <Field label="كلمة المرور"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></Field>
          </>) : (<>
            {mfa.setup && mfa.secret && (
              <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm dark:bg-slate-800" data-testid="mfa-setup">
                <p className="font-bold">أول دخول: فعّل المصادقة الثنائية</p>
                <ol className="list-decimal space-y-1 ps-5 text-slate-600 dark:text-slate-300">
                  <li>افتح تطبيق المصادقة (Google Authenticator أو Microsoft Authenticator).</li>
                  <li>اختر «إدخال مفتاح الإعداد» واكتب هذا المفتاح:</li>
                </ol>
                <div className="flex items-center gap-2"><code dir="ltr" className="flex-1 select-all break-all rounded-lg bg-white px-2 py-1.5 text-center font-mono tracking-wider dark:bg-slate-900">{mfa.secret.match(/.{1,4}/g)!.join(" ")}</code>
                  <Button type="button" variant="outline" onClick={() => navigator.clipboard?.writeText(mfa.secret!)}>نسخ</Button></div>
                {mfa.uri && <a className="block text-brand-600" href={mfa.uri}>من الهاتف: افتح مباشرة في تطبيق المصادقة</a>}
                <p className="text-slate-600 dark:text-slate-300">3. اكتب الرمز المكوّن من 6 أرقام الذي يظهر في التطبيق.</p>
              </div>)}
            <Field label="رمز التحقق (6 أرقام)">
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} dir="ltr" autoFocus />
            </Field></>)}
          {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
          <Button type="submit" className="w-full" disabled={busy}>{mfa?.setup ? "تفعيل والدخول" : mfa ? "تحقق" : "تسجيل الدخول"}</Button>
        </form>
        {devSkip.enabled && !mfa && <Button variant="outline" className="mt-3 w-full border-dashed" disabled={busy} onClick={skip} data-testid="dev-skip">تخطي تسجيل الدخول (مؤقت للعرض)</Button>}
      </Card>
    </div>
  );
}
