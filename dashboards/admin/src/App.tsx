import { Button, Spinner, useTheme } from "@qatra/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { ALLOWED, api } from "./lib";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import { FarmDetail, Farms } from "./pages/Farms";
import Farmers from "./pages/Farmers";
import Crops from "./pages/Crops";
import Devices from "./pages/Devices";
import ValvesPumps from "./pages/ValvesPumps";
import Schedules from "./pages/Schedules";
import IrrigationLog from "./pages/IrrigationLog";
import Readings from "./pages/Readings";
import AiModel from "./pages/AiModel";
import Reports from "./pages/Reports";
import Alerts from "./pages/Alerts";
import Broadcast from "./pages/Broadcast";
import Settings from "./pages/Settings";

const NAV: [string, string][] = [
  ["/", "نظرة عامة"], ["/farmers", "المزارعون"], ["/farms", "المزارع والمناطق"], ["/crops", "كتالوج المحاصيل"], ["/devices", "الأجهزة والبوابات"],
  ["/valves", "الصمامات والمضخات"], ["/schedules", "الجداول"], ["/irrigation", "سجل الري"], ["/readings", "قراءات الحساسات"], ["/ai", "نموذج الري الذكي"],
  ["/reports", "تقارير المياه"], ["/alerts", "التنبيهات"], ["/broadcast", "إشعارات عامة"], ["/settings", "الإعدادات"],
];
const IDLE_MS = 30 * 60 * 1000;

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

  // session timeout: any input resets the timer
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

  return (
    <div className="flex min-h-screen">
      <aside className={`fixed inset-y-0 start-0 z-40 w-60 shrink-0 overflow-y-auto border-e border-slate-200 bg-white p-3 transition-transform dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${menu ? "translate-x-0" : "max-lg:translate-x-full rtl:max-lg:translate-x-full"}`}>
        <div className="mb-4 flex items-center gap-2 px-2 py-2 text-lg font-extrabold text-brand-600">💧 قطرة <span className="text-xs font-medium text-slate-500">الإدارة</span></div>
        <nav className="space-y-0.5">{NAV.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === "/"} onClick={() => setMenu(false)}
            className={({ isActive }) => `block rounded-xl px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-50 text-brand-700 dark:bg-brand-700/20 dark:text-brand-100" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>{label}</NavLink>))}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 py-2.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
          <Button variant="ghost" className="lg:hidden" aria-label="القائمة" onClick={() => setMenu((m) => !m)}>☰</Button>
          <div className="flex-1" />
          <Button variant="ghost" aria-label="تبديل المظهر" onClick={toggle}>{dark ? "☀️" : "🌙"}</Button>
          <span className="hidden text-sm sm:inline">{user.full_name}</span>
          <Button variant="outline" onClick={async () => { await api.logout(); nav("/"); }}>خروج</Button>
        </header>
        <main className="mx-auto max-w-7xl p-4 lg:p-6">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/farmers" element={<Farmers />} />
            <Route path="/farms" element={<Farms />} />
            <Route path="/farms/:id" element={<FarmDetail />} />
            <Route path="/crops" element={<Crops />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/valves" element={<ValvesPumps />} />
            <Route path="/schedules" element={<Schedules />} />
            <Route path="/irrigation" element={<IrrigationLog />} />
            <Route path="/readings" element={<Readings />} />
            <Route path="/ai" element={<AiModel />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/broadcast" element={<Broadcast />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
