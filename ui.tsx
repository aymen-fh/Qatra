import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import type { Copy } from "./copy";
import { liters } from "./crops";

export type Tab = "home" | "farms" | "irrigation" | "alerts" | "more";
export type Panel =
  | "farm" | "sensors" | "water" | "system" | "ai" | "history"
  | "alert" | "profile" | "settings" | "notifications" | "support"
  | "workflow" | "about" | "logout" | "crops" | "addFarm" | "addCropRoute"
  | "privacy" | "terms" | "licenses" | null;

export type IconName = "eye" | "eyeOff"
  | "home" | "farm" | "drop" | "bell" | "menu" | "chevron" | "leaf"
  | "thermometer" | "humidity" | "wifi" | "cpu" | "sensor" | "spark"
  | "water" | "clock" | "shield" | "user" | "settings" | "help"
  | "globe" | "logout" | "moon" | "sun" | "arrow" | "check" | "map"
  | "pump" | "activity" | "close" | "plus" | "alert"
  | "tomato" | "cucumber" | "pepper" | "lettuce";

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
    farm: <><path d="M3 20h18M5 20V9l7-5 7 5v11"/><path d="M9 20v-6h6v6M3 9h18"/></>,
    drop: <path d="M12 3s6 6.2 6 11a6 6 0 0 1-12 0c0-4.8 6-11 6-11Z"/>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    leaf: <><path d="M4 18C4 9 9 4 20 4c0 11-5 16-14 16"/><path d="M5 19c4-5 8-8 13-11"/></>,
    thermometer: <><path d="M14 14.8V5a4 4 0 0 0-8 0v9.8a6 6 0 1 0 8 0Z"/><path d="M10 8v9"/></>,
    humidity: <><path d="M12 3s6 6 6 11a6 6 0 1 1-12 0c0-5 6-11 6-11Z"/><path d="M9 15c.7 1.3 1.7 2 3 2"/></>,
    wifi: <><path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><path d="M12 20h.01"/></>,
    cpu: <><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v5m6-5v5M9 18v5m6-5v5M1 9h5m-5 6h5m12-6h5m-5 6h5"/><rect x="9" y="9" width="6" height="6"/></>,
    sensor: <><circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/></>,
    spark: <><path d="m12 3 1.4 5.6L19 10l-5.6 1.4L12 17l-1.4-5.6L5 10l5.6-1.4L12 3Z"/><path d="m19 16 .6 2.4L22 19l-2.4.6L19 22l-.6-2.4L16 19l2.4-.6L19 16Z"/></>,
    water: <><path d="M4 19c3-3 5-3 8 0s5 3 8 0M4 14c3-3 5-3 8 0s5 3 8 0M4 9c3-3 5-3 8 0s5 3 8 0"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    shield: <><path d="M12 3 4 6v5c0 5.5 3.4 9 8 10 4.6-1 8-4.5 8-10V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19 13.5v-3l-2-.7-.7-1.7.9-1.9-2.1-2.1-1.9.9-1.7-.7L10.5 2h-3l-.7 2.3-1.7.7-1.9-.9-2.1 2.1.9 1.9-.7 1.7-2 .7v3l2 .7.7 1.7-.9 1.9 2.1 2.1 1.9-.9 1.7.7.7 2.3h3l.7-2.3 1.7-.7 1.9.9 2.1-2.1-.9-1.9.7-1.7 2-.7Z" transform="translate(2) scale(.83)"/></>,
    help: <><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.7 2.7 0 0 1 5.2 1c0 2-2.7 2-2.7 4M12 18h.01"/></>,
    globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></>,
    logout: <><path d="M10 4H4v16h6M14 8l4 4-4 4M8 12h10"/></>,
    moon: <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z"/>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/></>,
    arrow: <path d="m5 12 5 5 9-10"/>,
    check: <path d="m5 12 4 4L19 6"/>,
    map: <><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15m6-12v15"/></>,
    pump: <><path d="M6 20V8h9v12M9 8V4h4v4M15 11h3a3 3 0 0 1 3 3v3M3 20h15"/></>,
    activity: <path d="M3 12h4l2-6 4 12 2-6h6"/>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    plus: <path d="M12 5v14M5 12h14"/>,
    alert: <><path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/></>,
    tomato: <><path d="M12 7.5c-4.4 0-8 2.6-8 6.5s3.6 6 8 6 8-2.1 8-6-3.6-6.5-8-6.5Z"/><path d="M12 7.5V4M8.5 9.5 12 8l3.5 1.5M9 7l3 1.5L15 7"/></>,
    cucumber: <><rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-35 12 12)"/><path d="m8 14.5.8.6M11 12l.8.6M14 9.6l.8.6"/></>,
    pepper: <><path d="M9 8.5c-3 1-4.5 5-3.5 9 .5 2 2.5 3 4.5 2 3-1.5 5-5 5-9V8.5"/><path d="M9 8.5C9 7 10.5 6 12 6s3 1 3 2.5"/><path d="M12 6c0-1.3.6-2.3 1.8-3"/></>,
    lettuce: <><path d="M12 20c-4.5 0-8-2.5-8-6.5C4 9 8 5 12 5s8 4 8 8.5c0 4-3.5 6.5-8 6.5Z"/><path d="M12 20V10M12 15.5 9 12.5M12 13l3-3"/></>,
    eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
    eyeOff: <><path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.2-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></>,
  };
  return <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

/* ---------- Language + toast contexts ---------- */

export type Lang = { t: Copy; isArabic: boolean; ar: (arabic: string, english: string) => string };
export const LangContext = createContext<Lang>(null as unknown as Lang);
export const useLang = () => useContext(LangContext);

type ToastTone = "success" | "error";
const ToastContext = createContext<(message: string, tone?: ToastTone) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; tone: ToastTone } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((message: string, tone: ToastTone = "success") => {
    window.clearTimeout(timer.current);
    setToast({ message, tone });
    timer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);
  return <ToastContext.Provider value={show}>
    {children}
    {toast && <div className={`toast ${toast.tone}`} role="status" aria-live="polite"><Icon name={toast.tone === "error" ? "alert" : "check"} size={18}/>{toast.message}</div>}
  </ToastContext.Provider>;
}

/* ---------- Primitives ---------- */

export type Tone = "green" | "amber" | "blue" | "red" | "teal" | "gray";

export function Chevron() {
  return <span className="chev" aria-hidden="true"><Icon name="chevron" size={18}/></span>;
}

export function Button({ children, variant = "secondary", icon, full, loading, disabled, onClick, className = "" }: {
  children: ReactNode; variant?: "primary" | "secondary" | "danger" | "ghost"; icon?: IconName; full?: boolean;
  loading?: boolean; disabled?: boolean; onClick?: () => void; className?: string;
}) {
  return <button type="button" className={`btn btn-${variant} ${full ? "btn-full" : ""} ${className}`} disabled={disabled || loading} onClick={onClick}>
    {loading ? <span className="spinner" aria-hidden="true"/> : icon && <Icon name={icon} size={18}/>}{children}
  </button>;
}

export function Pill({ children, tone = "green", dot }: { children: ReactNode; tone?: Tone; dot?: boolean }) {
  return <span className={`pill pill-${tone}`}>{dot && <i/>}{children}</span>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

export function SectionTitle({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
  return <div className="section-title"><h2>{children}</h2>{action && <button type="button" className="link-btn" onClick={onAction}>{action}</button>}</div>;
}

export function Stat({ icon, label, value, tone }: { icon: IconName; label: string; value: string; tone: Tone }) {
  return <div className="stat"><span className={`ico tone-${tone}`}><Icon name={icon}/></span><small>{label}</small><strong>{value}</strong></div>;
}

/** A row inside a list card. Interactive when onClick is set; becomes a switch when `on` is set. */
export function Row({ icon, tone = "green", title, subtitle, trailing, onClick, on, unread, meta }: {
  icon: IconName; tone?: Tone; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode;
  onClick?: () => void; on?: boolean; unread?: boolean; meta?: ReactNode;
}) {
  const body = <>
    <span className={`ico tone-${tone}`}><Icon name={icon}/></span>
    <span className="row-text">{meta && <small className="row-meta">{meta}</small>}<strong>{unread && <i className="unread-dot"/>}{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    {on !== undefined ? <span className={`switch ${on ? "on" : ""}`} aria-hidden="true"><i/></span> : trailing}
    {onClick && on === undefined && !trailing && <Chevron/>}
  </>;
  if (!onClick) return <div className="row">{body}</div>;
  return <button type="button" className={`row row-action ${unread ? "is-unread" : ""}`} onClick={onClick} role={on !== undefined ? "switch" : undefined} aria-checked={on}>{body}</button>;
}

export function List({ children }: { children: ReactNode }) {
  return <div className="card list">{children}</div>;
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map((o) => <button type="button" key={o.value} aria-pressed={o.value === value} className={o.value === value ? "active" : ""} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}

export function EmptyState({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: ReactNode }) {
  return <div className="empty"><span className="ico tone-gray"><Icon name={icon} size={26}/></span><h3>{title}</h3><p>{text}</p>{action}</div>;
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return <label className={`field ${error ? "has-error" : ""}`}><span className="field-label">{label}</span>{children}{error ? <small className="field-error" role="alert"><Icon name="alert" size={14}/>{error}</small> : hint && <small className="field-hint">{hint}</small>}</label>;
}

/* ---------- Tank level (water drop) ---------- */

export function TankLevel({ level, compact = false, onOpen }: { level: number; compact?: boolean; onOpen?: () => void }) {
  const { isArabic, ar } = useLang();
  const liquidY = 124 - level * 1.08;
  const id = useId().replace(/:/g, "");
  const clipId = `tank-clip-${id}`;
  const fillId = `tank-fill-${id}`;
  const shape = "M50 5C42 19 12 48 12 79a38 38 0 0 0 76 0C88 48 58 19 50 5Z";
  const inner = <>
    <div className="tank-drop" aria-hidden="true">
      <svg viewBox="0 0 100 130">
        <defs>
          <clipPath id={clipId}><path d={shape}/></clipPath>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#79b6ff"/><stop offset="1" stopColor="#2877d4"/></linearGradient>
        </defs>
        <path className="tank-shell" d={shape}/>
        <g clipPath={`url(#${clipId})`}>
          <path className="tank-water" style={{ fill: `url(#${fillId})` }} d={`M0 ${liquidY} Q12 ${liquidY - 5} 25 ${liquidY} T50 ${liquidY} T75 ${liquidY} T100 ${liquidY} V130 H0Z`}/>
          <path className="tank-shine" d="M29 41C23 50 20 60 20 68"/>
        </g>
      </svg>
      <strong>{level}%</strong>
    </div>
    <div className="tank-copy">
      <small>{ar("مستوى مياه الخزان", "Tank water level")}</small>
      <h2>{ar("المياه المتبقية", "Water remaining")}</h2>
      <p><strong>{liters("3,400", isArabic)}</strong> {ar("من أصل 5,000 لتر", "of 5,000 L")}</p>
      <span className="tank-status"><i/>{ar("مستوى جيد", "Good level")}</span>
    </div>
    {onOpen && <span className="tank-more">{ar("تفاصيل المياه", "Water details")}<Chevron/></span>}
  </>;
  const label = isArabic ? `مستوى مياه الخزان ${level}%` : `Tank water level ${level}%`;
  return onOpen
    ? <button type="button" className={`tank ${compact ? "compact" : ""} tank-action`} aria-label={label} onClick={onOpen}>{inner}</button>
    : <section className={`tank ${compact ? "compact" : ""}`} aria-label={label}>{inner}</section>;
}
