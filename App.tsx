import { useEffect, useMemo, useRef, useState } from "react";
import { copy } from "./copy";
import { INITIAL_CROPS, activePreset, cropName, liters, type Crop } from "./crops";
import { INITIAL_FARMS, INITIAL_HISTORY, farmName, type Farm, type IrrigationRecord } from "./farms";
import { DetailPanel } from "./details";
import { PumpProvider } from "./control";
import { Alerts, Farms, Home, Irrigation, More, Navigation, TopBar } from "./screens";
import { Button, Card, Field, Icon, LangContext, ToastProvider, useLang, useToast, type Panel, type Tab } from "./ui";

/* ---------- Login ---------- */

function LoginScreen({ onLanguage, onLogin }: { onLanguage: () => void; onLogin: () => void }) {
  const { t, ar, isArabic } = useLang();
  const [mode, setMode] = useState<"signin" | "recover" | "signup">("signin");
  const [email, setEmail] = useState("wajdi@agrifarm.ly");
  const [password, setPassword] = useState("password123");
  const [confirm, setConfirm] = useState("");
  const [name, setName] = useState("");
  const [shown, setShown] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const titles = { signin: ar("مرحباً بعودتك", "Welcome back"), recover: ar("استعادة كلمة المرور", "Reset your password"), signup: ar("إنشاء حساب جديد", "Create your account") };
  const subs = { signin: ar("أدر مزرعتك بذكاء وأمان.", "Manage your farm intelligently and securely."), recover: ar("سنرسل رابط الاستعادة إلى بريدك الإلكتروني.", "We'll send a recovery link to your email."), signup: ar("انضم إلى قطرة وابدأ بإدارة مزرعتك بذكاء.", "Join Qatra and start managing your farm smartly.") };
  const go = (next: typeof mode) => { setMode(next); setErrors({}); setSent(false); if (next === "signup") { setEmail(""); setPassword(""); } if (next === "signin") { setEmail("wajdi@agrifarm.ly"); setPassword("password123"); } };
  const submit = () => {
    const next: Record<string, string> = {};
    if (mode === "signup" && !name.trim()) next.name = ar("الاسم مطلوب", "Name is required");
    if (!/^\S+@\S+\.\S+$/.test(email)) next.email = ar("أدخل بريداً إلكترونياً صحيحاً", "Enter a valid email address");
    if (mode !== "recover" && password.length < 6) next.password = ar("كلمة المرور 6 أحرف على الأقل", "Password must be at least 6 characters");
    if (mode === "signup" && confirm !== password) next.confirm = ar("كلمتا المرور غير متطابقتين", "Passwords do not match");
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    window.setTimeout(() => { setBusy(false); if (mode === "recover") setSent(true); else onLogin(); }, 800);
  };
  const password_input = (value: string, set: (v: string) => void, label: string, error?: string) => (
    <Field label={label} error={error}><div className="password"><input type={shown ? "text" : "password"} value={value} onChange={(e) => set(e.target.value)} autoComplete={mode === "signin" ? "current-password" : "new-password"}/>
      <button type="button" className="eye" aria-label={shown ? ar("إخفاء كلمة المرور", "Hide password") : ar("إظهار كلمة المرور", "Show password")} onClick={() => setShown(!shown)}><Icon name={shown ? "eyeOff" : "eye"} size={20}/></button></div></Field>
  );
  return <main className="login" dir={isArabic ? "rtl" : "ltr"}>
    <form className="card login-card" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="login-brand"><span className="brand-mark big"><Icon name="leaf" size={28}/></span><strong>{ar("قطرة", "Qatra")}</strong><small>SECURE SMART AGRICULTURE</small></div>
      <div className="login-copy"><h1>{titles[mode]}</h1><p>{subs[mode]}</p></div>
      {sent && <div className="banner tone-green" role="status"><Icon name="check"/><p><strong>{ar("تم إرسال الرابط", "Link sent")}</strong>{ar("تحقق من بريدك الإلكتروني.", "Check your email inbox.")}</p></div>}
      {mode === "signup" && <Field label={ar("الاسم الكامل", "Full name")} error={errors.name}><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"/></Field>}
      <Field label={ar("البريد الإلكتروني", "Email address")} error={errors.email}><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email"/></Field>
      {mode !== "recover" && password_input(password, setPassword, ar("كلمة المرور", "Password"), errors.password)}
      {mode === "signup" && password_input(confirm, setConfirm, ar("تأكيد كلمة المرور", "Confirm password"), errors.confirm)}
      {mode === "signin" && <div className="login-options"><label className="check"><input type="checkbox" defaultChecked/>{ar("تذكرني", "Remember me")}</label><button type="button" className="link-btn" onClick={() => go("recover")}>{ar("نسيت كلمة المرور؟", "Forgot password?")}</button></div>}
      <button type="submit" className="btn btn-primary btn-full" disabled={busy}>{busy && <span className="spinner" aria-hidden="true"/>}{mode === "recover" ? ar("إرسال رابط الاستعادة", "Send recovery link") : mode === "signup" ? ar("إنشاء حساب", "Create account") : ar("تسجيل الدخول", "Sign in")}</button>
      {mode === "signin" && <p className="switch-mode">{ar("ليس لدي حساب؟", "Don't have an account?")} <button type="button" className="link-btn inline" onClick={() => go("signup")}>{ar("سجّل الآن", "Sign up now")}</button></p>}
      {mode === "signup" && <p className="switch-mode">{ar("لديك حساب بالفعل؟", "Already have an account?")} <button type="button" className="link-btn inline" onClick={() => go("signin")}>{ar("تسجيل الدخول", "Sign in")}</button></p>}
      {mode === "recover" && <p className="switch-mode"><button type="button" className="link-btn inline" onClick={() => go("signin")}>{ar("العودة إلى تسجيل الدخول", "Back to sign in")}</button></p>}
      <button type="button" className="chip-btn center" onClick={onLanguage}><Icon name="globe" size={18}/>{isArabic ? "English" : "العربية"}</button>
      <p className="secure-note"><Icon name="shield" size={14}/>{t.secure}</p>
    </form>
  </main>;
}

/* ---------- Start irrigation confirmation ---------- */

function ConfirmDialog({ crop, farm, onClose, onDone }: { crop: Crop; farm: Farm; onClose: () => void; onDone: () => void }) {
  const { t, ar, isArabic } = useLang();
  const preset = activePreset(crop);
  const [state, setState] = useState<"idle" | "sending" | "error">("idle");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && state !== "sending" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, state]);
  const send = () => {
    if (!navigator.onLine) { setState("error"); return; }
    setState("sending");
    window.setTimeout(onDone, 1000);
  };
  const rows: [string, string][] = [[t.currentFarm, farmName(farm, isArabic)], [ar("المحصول", "Crop"), cropName(crop, isArabic)], [t.water, liters(preset.liters, isArabic)], [t.duration, `${preset.minutes} ${ar("دقيقة", "min")}`]];
  return <div className="backdrop" onMouseDown={() => state !== "sending" && onClose()}>
    <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onMouseDown={(e) => e.stopPropagation()}>
      <span className="ico tone-green big"><Icon name="drop" size={28}/></span>
      <h2 id="confirm-title">{t.confirmTitle}</h2>
      <p className="muted">{t.confirmText}</p>
      <dl className="summary-list">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {state === "error" && <div className="banner tone-red" role="alert"><Icon name="alert"/><p><strong>{ar("تعذر إرسال الأمر", "Couldn't send the command")}</strong>{ar("لا يوجد اتصال بالإنترنت. تحقق من الاتصال ثم أعد المحاولة.", "You appear to be offline. Check your connection and try again.")}</p></div>}
      <div className="btn-row">
        <Button onClick={onClose} disabled={state === "sending"}>{t.cancel}</Button>
        <Button variant="primary" icon={state === "error" ? undefined : "drop"} loading={state === "sending"} onClick={send}>{state === "sending" ? ar("جارٍ الإرسال…", "Sending…") : state === "error" ? ar("إعادة المحاولة", "Try again") : t.confirm}</Button>
      </div>
    </section>
  </div>;
}

/* ---------- App shell ---------- */

function loadCrops(): Crop[] {
  try {
    const saved: Crop[] | null = JSON.parse(localStorage.getItem("qatra-crops") ?? "null");
    if (Array.isArray(saved) && saved.length) {
      const crops = saved.filter((crop) => !(crop.id === "c3" && crop.key === "wheat" && crop.area === 3000 && crop.preset === "balanced" && !crop.custom));
      return crops.length ? crops : saved;
    }
  } catch { /* use defaults */ }
  return INITIAL_CROPS;
}

function loadList<T>(key: string, fallback: T[]): T[] {
  try { const saved = JSON.parse(localStorage.getItem(key) ?? "null"); if (Array.isArray(saved) && saved.length) return saved; } catch { /* use defaults */ }
  return fallback;
}

function Shell() {
  const [tab, setTab] = useState<Tab>("home");
  const [language, setLanguage] = useState<"en" | "ar">(() => localStorage.getItem("agrisecure-language") === "ar" ? "ar" : "en");
  const [isDark, setIsDark] = useState(() => localStorage.getItem("agrisecure-theme") === "dark");
  const [confirm, setConfirm] = useState(false);
  const [irrigating, setIrrigating] = useState(false);
  const [unread, setUnread] = useState<number[]>([0, 1, 2]);
  const [panel, setPanel] = useState<Panel>(null);
  const [alertId, setAlertId] = useState(0);
  const [loggedIn, setLoggedIn] = useState(true);
  const [crops, setCrops] = useState<Crop[]>(loadCrops);
  const [activeCropId, setActiveCropId] = useState(() => localStorage.getItem("qatra-crop-active") ?? "");
  const [farms, setFarms] = useState<Farm[]>(() => loadList("qatra-farms", INITIAL_FARMS));
  const [activeFarmId, setActiveFarmId] = useState(() => localStorage.getItem("qatra-farm-active") ?? "");
  const [selectedFarmId, setSelectedFarmId] = useState("");
  const [history, setHistory] = useState<IrrigationRecord[]>(() => loadList("qatra-history", INITIAL_HISTORY));
  const irrigationTimer = useRef<number | undefined>(undefined);
  const toast = useToast();
  const t = copy[language];
  const lang = useMemo(() => ({ t, isArabic: language === "ar", ar: (a: string, e: string) => language === "ar" ? a : e }), [t, language]);
  const { ar } = lang;
  const crop = crops.find((c) => c.id === activeCropId) ?? crops[0];
  const farm = farms.find((item) => item.id === activeFarmId) ?? farms[0];
  const selectedFarm = farms.find((item) => item.id === selectedFarmId) ?? farm;

  useEffect(() => { document.documentElement.classList.toggle("dark", isDark); localStorage.setItem("agrisecure-theme", isDark ? "dark" : "light"); }, [isDark]);
  useEffect(() => { document.documentElement.lang = language; document.documentElement.dir = language === "ar" ? "rtl" : "ltr"; localStorage.setItem("agrisecure-language", language); }, [language]);
  useEffect(() => { localStorage.setItem("qatra-crops", JSON.stringify(crops)); }, [crops]);
  useEffect(() => { localStorage.setItem("qatra-crop-active", crop.id); }, [crop.id]);
  useEffect(() => { localStorage.setItem("qatra-farms", JSON.stringify(farms)); }, [farms]);
  useEffect(() => { localStorage.setItem("qatra-farm-active", farm.id); }, [farm.id]);
  useEffect(() => { localStorage.setItem("qatra-history", JSON.stringify(history)); }, [history]);
  useEffect(() => () => window.clearTimeout(irrigationTimer.current), []);
  useEffect(() => { document.body.style.overflow = panel || confirm ? "hidden" : ""; }, [panel, confirm]);

  const toggleLanguage = () => setLanguage(language === "en" ? "ar" : "en");
  const goHome = () => { setPanel(null); setTab("home"); };
  const goTab = (next: Tab) => { setPanel(null); setTab(next); window.scrollTo({ top: 0 }); };
  const startDone = () => {
    const preset = activePreset(crop);
    const now = new Date();
    setHistory((records) => [{ id: `r${Date.now()}`, dayAr: "اليوم", dayEn: "Today", time: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }), liters: preset.liters, kind: "manual", minutes: preset.minutes }, ...records]);
    setConfirm(false);
    setIrrigating(true);
    toast(ar("تم إرسال أمر الري بنجاح", "Irrigation command sent successfully"));
    window.clearTimeout(irrigationTimer.current);
    irrigationTimer.current = window.setTimeout(() => { setIrrigating(false); toast(ar("اكتمل الري", "Irrigation completed")); }, preset.minutes * 60000);
  };

  if (!loggedIn) return <LangContext.Provider value={lang}><LoginScreen onLanguage={toggleLanguage} onLogin={() => setLoggedIn(true)}/></LangContext.Provider>;
  return <LangContext.Provider value={lang}>
    <div className="app" dir={language === "ar" ? "rtl" : "ltr"}>
      <div className="shell">
        <TopBar onHome={goHome} onProfile={() => setPanel("profile")}/>
        <main className="content" key={tab}>
          {tab === "home" && <Home setTab={goTab} open={setPanel} crops={crops} crop={crop} farm={farm} onStart={() => setConfirm(true)} irrigating={irrigating}/>}
          {tab === "farms" && <Farms open={setPanel} farms={farms} activeFarmId={farm.id} onSelect={(id) => { setActiveFarmId(id); toast(ar("تم تغيير المزرعة الحالية", "Current farm changed")); }} onView={(id) => { setSelectedFarmId(id); setPanel("farm"); }}/>}
          {tab === "irrigation" && <Irrigation open={setPanel} crops={crops} crop={crop} history={history} onStart={() => setConfirm(true)} irrigating={irrigating}/>}
          {tab === "alerts" && <Alerts unread={unread} open={(id) => { setAlertId(id); setPanel("alert"); }} markRead={(id) => setUnread((u) => u.filter((x) => x !== id))} markAllRead={() => { setUnread([]); toast(ar("تم تحديد الكل كمقروء", "All marked as read")); }}/>}
          {tab === "more" && <More isDark={isDark} toggleTheme={() => setIsDark(!isDark)} onLanguage={toggleLanguage} open={setPanel}/>}
        </main>
        <div className="nav-bottom"><Navigation tab={tab} setTab={goTab} unreadCount={unread.length}/></div>
      </div>
      {confirm && <ConfirmDialog crop={crop} farm={farm} onClose={() => setConfirm(false)} onDone={startDone}/>}
      {panel && <DetailPanel panel={panel} setPanel={setPanel} onHome={goHome} onLogout={() => { setPanel(null); setLoggedIn(false); }} crops={crops} setCrops={setCrops} activeCropId={crop.id} setActiveCropId={setActiveCropId} alertId={alertId} isDark={isDark} toggleTheme={() => setIsDark(!isDark)} onLanguage={toggleLanguage} farms={farms} setFarms={setFarms} selectedFarm={selectedFarm} setActiveFarmId={setActiveFarmId} history={history}/>}
    </div>
  </LangContext.Provider>;
}

export default function App() {
  return <ToastProvider><PumpProvider><Shell/></PumpProvider></ToastProvider>;
}
