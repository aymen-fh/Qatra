import { Icon, Spinner, ago, useTheme } from "@qatra/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ALLOWED, List, SEV_AR, api, useGet } from "./lib";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import Detections from "./pages/Detections";
import { CaseDetail, Cases } from "./pages/Cases";
import BlockedIps from "./pages/BlockedIps";
import Access from "./pages/Access";
import Users from "./pages/Users";
import Devices from "./pages/Devices";
import Audit from "./pages/Audit";
import Models from "./pages/Models";
import Pentest from "./pages/Pentest";
import SecuritySettings from "./pages/SecuritySettings";
import Events from "./pages/Events";
import Evidence from "./pages/Evidence";
import Reports from "./pages/Reports";
import Actions from "./pages/Actions";
import IpProfile from "./pages/IpProfile";
import UserDetail from "./pages/UserDetail";

// Same layout as the admin dashboard (Figma design), grouped for the security officer.
const NAV: { group: string; items: [string, string, string][] }[] = [
  { group: "المراقبة", items: [["/", "النظرة الأمنية", "shield"], ["/detections", "كشوفات الـ IDS", "pulse"], ["/events", "الأحداث والسجلات", "server"], ["/actions", "الاستجابة للحوادث", "spark"], ["/blocked", "عناوين IP المحجوبة", "ban"]] },
  { group: "التحقيق الجنائي", items: [["/cases", "القضايا الأمنية", "alert"], ["/evidence", "خزنة الأدلة", "lock"], ["/reports", "التقارير الجنائية", "file"]] },
  { group: "الهوية والأجهزة", items: [["/access", "الدخول والجلسات", "logout"], ["/users", "أمان المستخدمين", "users"], ["/devices", "ثقة الأجهزة", "cpu"]] },
  { group: "الحوكمة", items: [["/audit", "سجل التدقيق", "clock"], ["/models", "نماذج الـ IDS", "grid"], ["/pentest", "اختبارات الاختراق", "bug"], ["/settings", "إعدادات الأمن", "settings"]] },
];
const TITLES: Record<string, string> = { ...Object.fromEntries(NAV.flatMap((g) => g.items.map(([to, label]) => [to, label]))), "/ip": "ملف العنوان" };
type Ov = { open_cases: number; pending_devices: number; blocked_ips: number; detections_24h: number };
const IDLE_MS = 15 * 60 * 1000; // shorter than the admin dashboard: this console can block IPs and read evidence

function useSession() {
  const user = useSyncExternalStore((cb) => api.onChange(cb), () => api.user);
  const [ready, setReady] = useState(false);
  useEffect(() => { api.restore([...ALLOWED]).finally(() => setReady(true)); }, []);
  return { user, ready };
}

export default function App() {
  const { user, ready } = useSession();
  const { dark, toggle } = useTheme();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  const [bell, setBell] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("qatra-sidebar-collapsed") === "true");
  const loc = useLocation();
  const ov = useGet<Ov>([], "/security/overview", undefined, { enabled: !!user, refetchInterval: 30_000 });
  const cases = useGet<List<{ id: string; case_number: string; title: string; severity: string; status: string; last_seen_at: string }>>([], "/security/cases", { limit: 8 }, { enabled: !!user && bell });
  const openCases = (cases.data?.items ?? []).filter((c) => c.status !== "closed" && c.status !== "false_positive").slice(0, 5);
  const title = TITLES[loc.pathname] ?? TITLES["/" + loc.pathname.split("/")[1]] ?? "النظرة الأمنية";
  useEffect(() => { localStorage.setItem("qatra-sidebar-collapsed", String(collapsed)); }, [collapsed]);
  useEffect(() => setBell(false), [loc.pathname]);
  const toggleSidebar = () => (window.matchMedia("(max-width: 900px)").matches ? setMenu((m) => !m) : setCollapsed((c) => !c));

  useEffect(() => {
    if (!user) return;
    let t = setTimeout(() => api.logout(), IDLE_MS);
    const reset = () => { clearTimeout(t); t = setTimeout(() => api.logout(), IDLE_MS); };
    const ev = ["pointerdown", "keydown", "visibilitychange"] as const;
    ev.forEach((e) => window.addEventListener(e, reset));
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)); };
  }, [user]);

  if (!ready) return <Spinner />;
  if (!user) return <Login />;

  const o = ov.data;
  const count = (to: string) => (to === "/cases" ? o?.open_cases : to === "/devices" ? o?.pending_devices : 0);
  return (
    <div className="app-shell">
      {menu && <div className="sidebar-overlay" onClick={() => setMenu(false)} />}
      <aside className={`app-aside ${menu ? "open" : ""} ${collapsed ? "collapsed" : ""}`}>
        <div className="brand"><span className="brand-mark"><Icon name="shield" size={22} /><i /></span><div><b>قطرة</b><small>لوحة الأمن</small></div></div>
        <nav className="app-nav">{NAV.map((g) => (
          <div className="nav-group" key={g.group}><small>{g.group}</small>
            {g.items.map(([to, label, icon]) => (
              <NavLink key={to} to={to} end={to === "/"} title={label} onClick={() => setMenu(false)} className={({ isActive }) => (isActive ? "active" : "")}>
                <Icon name={icon} /><span>{label}</span>{!!count(to) && <em>{count(to)}</em>}
              </NavLink>))}
          </div>))}
        </nav>
        <div className="side-footer">
          {o && <div className={`system-health ${o.open_cases ? "warn" : ""}`}><span><i />{o.open_cases ? `${o.open_cases} قضايا تحتاج متابعة` : "لا توجد قضايا مفتوحة"}</span>
            <small>كشوفات 24 ساعة: {o.detections_24h} · محجوبة: {o.blocked_ips}</small></div>}
          <div className="profile"><span className="avatar">{user.full_name.trim().charAt(0)}</span><div><b>{user.full_name}</b><small>مشرف الأمن</small></div>
            <button title="تسجيل الخروج" aria-label="تسجيل الخروج" onClick={async () => { await api.logout(); nav("/"); }}><Icon name="logout" size={18} /></button></div>
        </div>
      </aside>
      <div className={`app-main ${collapsed ? "collapsed" : ""}`}>
        <header className="app-header">
          <div className="header-start">
            <button className="menu-btn" aria-label="إظهار أو إخفاء القائمة الجانبية" onClick={toggleSidebar}><Icon name="menu" /></button>
            <div className="breadcrumb"><span>الأمن</span><Icon name="arrow" size={14} /><b>{title}</b></div>
          </div>
          <div className="header-actions">
            <button className="icon-btn notification-btn" aria-label="القضايا المفتوحة" aria-expanded={bell} onClick={() => setBell((b) => !b)}><Icon name="bell" size={19} />{!!o?.open_cases && <i>{o.open_cases}</i>}</button>
            <button className="icon-btn" aria-label="تبديل المظهر" onClick={toggle}><Icon name={dark ? "sun" : "moon"} size={18} /></button>
            <span className="header-separator" />
            <div className="header-profile"><span className="avatar">{user.full_name.trim().charAt(0)}</span><div><b>{user.full_name}</b><small>مشرف الأمن</small></div></div>
            {bell && (
              <div className="notification-popover" role="dialog" aria-label="القضايا المفتوحة">
                <div className="section-head" style={{ marginBottom: 6 }}><div><h2>القضايا المفتوحة</h2></div></div>
                {openCases.map((c) => (
                  <Link key={c.id} to={`/cases/${c.id}`} onClick={() => setBell(false)}><span className={c.severity === "high" || c.severity === "critical" ? "crit" : ""}><Icon name="alert" size={16} /></span>
                    <div><b><bdi>{c.case_number}</bdi> · {c.title}</b><small>{SEV_AR[c.severity]} · {ago(c.last_seen_at)}</small></div></Link>))}
                {cases.data && !openCases.length && <p className="py-4 text-center text-sm text-slate-500">لا توجد قضايا مفتوحة</p>}
                <Link to="/cases" className="mt-2 block text-center text-sm font-bold text-brand-600" onClick={() => setBell(false)}>عرض كل القضايا</Link>
              </div>)}
          </div>
        </header>
        <main className="app-content">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/detections" element={<Detections />} />
            <Route path="/cases" element={<Cases />} />
            <Route path="/cases/:id" element={<CaseDetail />} />
            <Route path="/blocked" element={<BlockedIps />} />
            <Route path="/events" element={<Events />} />
            <Route path="/actions" element={<Actions />} />
            <Route path="/evidence" element={<Evidence />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/ip/:ip" element={<IpProfile />} />
            <Route path="/access" element={<Access />} />
            <Route path="/users" element={<Users />} />
            <Route path="/users/:id" element={<UserDetail />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/models" element={<Models />} />
            <Route path="/pentest" element={<Pentest />} />
            <Route path="/settings" element={<SecuritySettings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
