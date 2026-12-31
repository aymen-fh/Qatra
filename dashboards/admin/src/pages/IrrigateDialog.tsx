import { errorMessage } from "@qatra/api-client";
import { Confirm, Field, Input, Num, fmtNum, useToast } from "@qatra/ui";
import { useState } from "react";
import { api, useAct } from "../lib";

export type Decision = { decision: string; hours_to_threshold?: number | null; recommended_volume_l?: number | null; recommended_duration_min?: number | null; recommended_start_at?: string | null; confidence?: number | null;
  used_fallback?: boolean; theta_now?: number | null; theta_1h?: number | null; theta_3h?: number | null; theta_6h?: number | null; theta_12h?: number | null; theta_crit?: number | null };
export type Line = { id: string; farm_id: string; name: string; mode: string; area_m2: number; soil_type: string; irrigation_method: string; flow_rate_lpm?: number | null; emitters_count?: number | null; emitter_lph?: number | null;
  max_runtime_min: number; moisture_target?: number | null; planting_date?: string | null; crop?: { id: string; name_ar: string } | null; theta_crit?: number | null;
  latest?: { soil_moisture_pct?: number | null; air_temp_c?: number | null; air_humidity_pct?: number | null; updated_at?: string | null };
  decision?: Decision | null; valve_state?: string | null; irrigation?: { status: string; planned_volume_l?: number | null } | null };

/** Manual irrigation of one or more lines, by duration or by volume (like the app's sheet). Volume needs a known flow rate on every line. */
export function IrrigateDialog({ lines, onClose }: { lines: Line[]; onClose: () => void }) {
  const toast = useToast();
  const max = Math.min(...lines.map((l) => l.max_runtime_min));
  const canVolume = lines.every((l) => l.flow_rate_lpm);
  const [by, setBy] = useState<"min" | "l">("min");
  const [val, setVal] = useState(() => String(Math.min(max, Math.max(1, Math.round((lines.length === 1 && lines[0].decision?.recommended_duration_min) || 10)))));
  const n = Number(val);
  const bad = !(n > 0) || lines.some((l) => (by === "min" ? n : n / l.flow_rate_lpm!) > l.max_runtime_min);
  const go = useAct(async () => {
    // one command per line: a refused line must not hide that the others were accepted
    const res = await Promise.allSettled(lines.map((l) => api.post(`/admin/lines/${l.id}/irrigate`, { ...(by === "min" ? { duration_min: n } : { volume_l: n }), confirm: true })));
    res.forEach((r, i) => (r.status === "fulfilled" ? toast(`${lines[i].name}: تم إرسال أمر الري`) : toast(`${lines[i].name}: ${errorMessage(r.reason)}`, "err")));
  }, { invalidate: ["/admin/farms", "/admin/lines", "/admin/irrigation"], onDone: onClose });
  return (
    <Confirm title={`تشغيل الري يدوياً: ${lines.map((l) => l.name).join("، ")}`} confirmLabel="بدء الري" busy={go.isPending || bad} onConfirm={() => go.mutate()} onClose={onClose}
      text={<span className="block space-y-3">
        <span className="block">سيُرسل الأمر إلى المزرعة وتطبّق عليه قيود السلامة. الحد الأقصى <Num>{max}</Num> دقيقة.</span>
        {canVolume && <span className="segmented">{([["min", "بالمدة"], ["l", "بالكمية"]] as const).map(([k, l]) => <button key={k} type="button" className={by === k ? "active" : ""} onClick={() => setBy(k)}>{l}</button>)}</span>}
        <Field label={by === "min" ? "المدة (دقيقة)" : "الكمية (لتر)"} error={bad ? "القيمة غير صالحة أو تتجاوز الحد الأقصى" : null}><Input dir="ltr" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} /></Field>
        {canVolume && !bad && <span className="block text-xs text-slate-500">{lines.map((l) => <span key={l.id} className="block">{l.name}: <Num>{fmtNum(by === "min" ? n * l.flow_rate_lpm! : n / l.flow_rate_lpm!, 1)}</Num> {by === "min" ? "لتر" : "دقيقة"} تقريباً</span>)}</span>}
      </span>} />
  );
}
