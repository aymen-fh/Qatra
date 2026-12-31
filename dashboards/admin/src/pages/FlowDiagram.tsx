import { Badge, Button, Icon, Num, fmtNum } from "@qatra/ui";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStop } from "../lib";
import { IrrigateDialog, type Line } from "./IrrigateDialog";

/** Same picture as the farmer app's home: the tank feeding one numbered valve per line. Several valves can be selected and opened together. */
export function FlowDiagram({ lines, onAdd }: { lines: Line[]; onAdd: () => void }) {
  const nav = useNavigate();
  const [sel, setSel] = useState<string[]>([]);
  const [irr, setIrr] = useState<Line[] | null>(null);
  const stop = useStop();
  const chosen = lines.filter((l) => sel.includes(l.id));
  const picked = chosen.length ? chosen : lines.slice(0, 1);
  const running = picked.filter((l) => l.irrigation), idle = picked.filter((l) => !l.irrigation && l.mode !== "off");
  const toggle = (id: string) => { const cur = picked.map((l) => l.id); setSel(cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]); };
  const W = Math.max(230, lines.length * 106), cx = (i: number) => W * (1 - (i + 0.5) / lines.length);   // RTL: the first valve is on the right
  const pipe = (i: number) => `M${W / 2} 74 V98 H${cx(i)} V126`;
  return (
    <div>
      {!lines.length ? <p className="py-6 text-center text-sm text-slate-500">لا توجد خطوط ري في هذه المزرعة بعد.</p> : (<>
        <p className="mb-2 text-xs text-slate-500">اضغط أرقام الصمامات لاختيارها، ويمكنك اختيار أكثر من صمام.</p>
        <div className="overflow-x-auto"><div className="relative mx-auto" style={{ width: W, height: 206 }}>
          <svg width={W} height={206} className="absolute inset-0" aria-hidden="true">
            <path d={`M${W / 2} 4 C${W / 2 + 2} 20 ${W / 2 + 30} 34 ${W / 2 + 30} 50 a30 26 0 0 1 -60 0 C${W / 2 - 30} 34 ${W / 2 - 2} 20 ${W / 2} 4 Z`} className="fill-sky-100 stroke-sky-500 dark:fill-slate-800" strokeWidth="2.5" />
            {lines.map((l, i) => <path key={l.id} d={pipe(i)} fill="none" strokeWidth="7" stroke="var(--line)" />)}
            {lines.map((l, i) => l.irrigation && <path key={l.id} d={pipe(i)} fill="none" strokeWidth="7" className="stroke-sky-500" />)}
          </svg>
          {lines.map((l, i) => { const on = picked.includes(l); return (
            <div key={l.id} className="absolute w-[104px] text-center" style={{ left: cx(i) - 52, top: 122 }}>
              <button aria-pressed={on} aria-label={`الصمام ${i + 1}: ${l.name}`} onClick={() => toggle(l.id)}
                className={`h-12 w-12 rounded-full border-2 text-lg font-extrabold ${on ? "border-sky-600 bg-sky-600 text-white" : "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900"}`}>{i + 1}</button>
              <div className="mt-1 truncate text-sm">{l.crop?.name_ar ?? "بلا محصول"}</div>
            </div>); })}
        </div></div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
          <div className="text-sm"><b>{picked.length === 1 ? picked[0].name : <><Num>{picked.length}</Num> صمامات مختارة</>}</b>{" "}
            {running.length ? <Badge tone="blue">جاري الري</Badge> : <Badge>مغلق</Badge>}
            {picked.length === 1 && <span className="ms-2 text-xs text-slate-500">رطوبة التربة <Num>{fmtNum(picked[0].latest?.soil_moisture_pct)}%</Num></span>}</div>
          <div className="flex flex-wrap gap-2">
            {picked.length === 1 && <Button variant="outline" onClick={() => nav(`/lines/${picked[0].id}`)}>التفاصيل</Button>}
            {!!running.length && <Button variant="danger" disabled={stop.isPending} onClick={() => stop.mutate(running.map((l) => l.id))}>إيقاف الري</Button>}
            {!!idle.length && <Button onClick={() => setIrr(idle)}><Icon name="drop" size={15} />تشغيل الري</Button>}
          </div>
        </div></>)}
      <Button variant="outline" className="mt-3 w-full" onClick={onAdd}>+ إضافة خط ري ومحصول</Button>
      {irr && <IrrigateDialog lines={irr} onClose={() => setIrr(null)} />}
    </div>
  );
}
