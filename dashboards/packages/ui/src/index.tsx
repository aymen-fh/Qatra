/** Shared presentational pieces for both dashboards: Arabic/RTL, Western digits, Africa/Tripoli time. */
import { createContext, useContext, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---- formatting ----------------------------------------------------------------------------------------------------------------------
const TZ = "Africa/Tripoli";
export const fmtDateTime = (d?: string | Date | null) => (d ? new Intl.DateTimeFormat("ar-LY-u-nu-latn", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(d)) : "—");
export const fmtDate = (d?: string | Date | null) => (d ? new Intl.DateTimeFormat("ar-LY-u-nu-latn", { timeZone: TZ, dateStyle: "medium" }).format(new Date(d)) : "—");
export const fmtTime = (d?: string | Date | null) => (d ? new Intl.DateTimeFormat("ar-LY-u-nu-latn", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(d)) : "—");
export const fmtNum = (n?: number | null, digits = 0) => (n === null || n === undefined || Number.isNaN(n) ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(n));
export const ago = (d?: string | Date | null, now = Date.now()) => {
  if (!d) return "لا توجد بيانات";
  const s = Math.max(0, Math.round((now - new Date(d).getTime()) / 1000));
  if (s < 45) return "الآن";
  if (s < 3600) return `منذ ${Math.round(s / 60)} د`;
  if (s < 86400) return `منذ ${Math.round(s / 3600)} س`;
  return `منذ ${Math.round(s / 86400)} يوم`;
};
export const fmtDuration = (sec: number) => (sec < 90 ? `${Math.round(sec)} ث` : sec < 5400 ? `${Math.round(sec / 60)} د` : `${(sec / 3600).toFixed(1)} س`);
export const Num = ({ children }: { children: ReactNode }) => <bdi className="num">{children}</bdi>;

// ---- theme ---------------------------------------------------------------------------------------------------------------------------
export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* private mode */ }
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

// ---- primitives ----------------------------------------------------------------------------------------------------------------------
export const Card = ({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cx("q-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900", className)}>
    {(title || actions) && <header className="mb-3 flex items-center justify-between gap-2"><h2 className="font-bold">{title}</h2><div className="flex gap-2">{actions}</div></header>}
    {children}
  </section>
);

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "outline" };
export const Button = ({ variant = "primary", className, ...p }: BtnProps) => (
  <button type="button" {...p} className={cx(`q-btn q-btn-${variant}`, "inline-flex items-center justify-center gap-1 rounded-xl px-3.5 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
    variant === "primary" && "bg-brand-600 text-white hover:bg-brand-700",
    variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
    variant === "outline" && "border border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800",
    variant === "ghost" && "hover:bg-slate-100 dark:hover:bg-slate-800", className)} />
);

const inputCls = "q-input w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-950";
export const Field = ({ label, error, hint, children }: { label: string; error?: string | null; hint?: string; children: ReactNode }) => (
  <label className="block text-sm"><span className="mb-1 block font-medium">{label}</span>{children}
    {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    {error && <span role="alert" className="mt-1 block text-xs text-red-600">{error}</span>}</label>
);
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, p.className)} />;

const TONES = {
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300", red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300", blue: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  gray: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};
export const Badge = ({ tone = "gray", children }: { tone?: keyof typeof TONES; children: ReactNode }) => (
  <span className={cx(`q-badge q-badge-${tone}`, "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", TONES[tone])}>{children}</span>
);

export const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
    <div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-2xl font-extrabold">{value}</div>{hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
  </div>
);

export type Col<T> = { header: string; cell: (row: T) => ReactNode; className?: string };
export function Table<T>({ rows, cols, rowKey, empty = "لا توجد بيانات", onRow }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; empty?: string; onRow?: (r: T) => void }) {
  if (!rows.length) return <EmptyState text={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="q-table w-full text-sm">
        <thead><tr className="border-b border-slate-200 text-start text-xs text-slate-500 dark:border-slate-800">{cols.map((c) => <th key={c.header} className="px-3 py-2 text-start font-semibold">{c.header}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={cx("border-b border-slate-100 last:border-0 dark:border-slate-800/60", onRow && "cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40")}>
            {cols.map((c) => <td key={c.header} className={cx("px-3 py-2.5 align-middle", c.className)}>{c.cell(r)}</td>)}
          </tr>))}</tbody>
      </table>
    </div>
  );
}

export const Spinner = () => <div role="status" aria-label="جارٍ التحميل" className="mx-auto my-8 h-7 w-7 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />;
export const EmptyState = ({ text }: { text: string }) => <p className="py-8 text-center text-sm text-slate-500">{text}</p>;
export const ErrorState = ({ text, onRetry }: { text: string; onRetry?: () => void }) => (
  <div role="alert" className="py-8 text-center text-sm text-red-600"><p>{text}</p>{onRetry && <Button variant="outline" className="mt-3" onClick={onRetry}>إعادة المحاولة</Button>}</div>
);

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="q-modal max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h3 className="mb-4 text-lg font-bold">{title}</h3>{children}
        {footer && <div className="mt-5 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** Confirmation for anything that moves water or deletes data. */
export function Confirm({ title, text, confirmLabel = "تأكيد", danger, busy, onConfirm, onClose }: { title: string; text: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm}>{confirmLabel}</Button></>}>
      <p className="text-sm">{text}</p>
    </Modal>
  );
}

export const Toasts = createContext<(msg: string, tone?: "ok" | "err") => void>(() => {});
export const useToast = () => useContext(Toasts);
export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; tone: "ok" | "err" }[]>([]);
  const push = (msg: string, tone: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500);
  };
  return (
    <Toasts.Provider value={push}>{children}
      <div aria-live="polite" className="fixed bottom-4 start-4 z-[60] space-y-2">
        {items.map((i) => <div key={i.id} className={cx("rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-lg", i.tone === "ok" ? "bg-emerald-600" : "bg-red-600")}>{i.msg}</div>)}
      </div>
    </Toasts.Provider>
  );
}

/** Soil moisture gauge with the critical threshold marked (theta vs theta_crit). */
export function MoistureBar({ value, crit }: { value?: number | null; crit?: number | null }) {
  const v = value ?? 0;
  const low = crit != null && v <= crit;
  return (
    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="meter" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label="رطوبة التربة">
      <div className={cx("h-full rounded-full", low ? "bg-red-500" : "bg-brand-500")} style={{ width: `${Math.min(100, Math.max(0, v))}%` }} />
      {crit != null && <div className="absolute top-0 h-full w-0.5 bg-slate-900 dark:bg-white" style={{ insetInlineStart: `${crit}%` }} title="الحد الحرج" />}
    </div>
  );
}

export function Pager({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (o: number) => void }) {
  if (total <= limit) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm">
      <Button variant="outline" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>السابق</Button>
      <span><Num>{offset + 1}–{Math.min(total, offset + limit)}</Num> من <Num>{total}</Num></span>
      <Button variant="outline" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>التالي</Button>
    </div>
  );
}

export * from "./design";
