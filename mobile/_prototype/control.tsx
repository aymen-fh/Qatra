import { createContext, useContext, useEffect, useState, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction } from "react";
import { cropName, type Crop } from "./crops";
import { Button, Card, Icon, SectionTitle, useLang, useToast, type IconName } from "./ui";

type State = { pump: boolean; valves: Record<string, boolean> };
const KEY = "qatra.control.v1";
const initial: State = { pump: true, valves: { c1: true } };
const PumpContext = createContext<[State, Dispatch<SetStateAction<State>>]>([initial, () => {}]);

function load(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "");
    if (typeof saved.pump === "boolean" && saved.valves && typeof saved.valves === "object") {
      const valves = Array.isArray(saved.valves)
        ? { c1: Boolean(saved.valves[0]), c2: Boolean(saved.valves[1]) }
        : saved.valves;
      return { pump: saved.pump, valves };
    }
  } catch { /* fall back to defaults */ }
  return initial;
}

export function PumpProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable */ } }, [state]);
  return <PumpContext.Provider value={[state, setState]}>{children}</PumpContext.Provider>;
}

function usePumpControls() {
  const { ar, isArabic } = useLang();
  const toast = useToast();
  const [state, setState] = useContext(PumpContext);
  const togglePump = () => {
    const pump = !state.pump;
    setState((previous) => ({ ...previous, pump }));
    toast(pump ? ar("تم تشغيل المضخة الرئيسية", "Main pump started") : ar("تم إيقاف المضخة الرئيسية", "Main pump stopped"));
  };
  const toggleValve = (crop: Crop) => {
    const on = !state.valves[crop.id];
    setState((previous) => ({ ...previous, valves: { ...previous.valves, [crop.id]: on } }));
    toast(`${cropName(crop, isArabic)} · ${on ? ar("تم فتح الصمام", "Valve opened") : ar("تم إغلاق الصمام", "Valve closed")}`);
  };
  return { state, togglePump, toggleValve };
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? "on" : ""}`} onClick={onChange}><i/></button>;
}

const cropIcons: Record<string, IconName> = { tomato: "tomato", cucumber: "cucumber", pepper: "pepper", lettuce: "lettuce" };
const demoMoisture: Record<string, number> = { c1: 32, c2: 65 };

function Diagram({ crops, state, onToggle }: { crops: Crop[]; state: State; onToggle: (crop: Crop) => void }) {
  const { isArabic, ar } = useLang();
  const width = Math.max(320, crops.length * 84);
  const center = width / 2;
  const xFor = (i: number) => (isArabic ? crops.length - i - 0.5 : i + 0.5) * width / crops.length;
  const path = (x: number) => `M${center} 50 V86 H${x} V122`;
  return <div className="diagram-scroll"><svg className="diagram" viewBox={`0 0 ${width} 200`} style={crops.length > 4 ? { minWidth: width } : undefined} role="group" aria-label={ar("مخطط تدفق المياه من المضخة إلى المحاصيل", "Water flow diagram from the pump to crops")}>
    {crops.map((crop, i) => <path key={`t-${crop.id}`} className="pipe" d={path(xFor(i))}/>)}
    {crops.map((crop, i) => state.pump && state.valves[crop.id] && <g key={`f-${crop.id}`}>
      <path className="pipe-flow" d={path(xFor(i))}/>
      <path className="pipe-spark" d={path(xFor(i))}/>
    </g>)}
    <circle className={`node pump-node ${state.pump ? "on" : ""}`} cx={center} cy="28" r="24"/>
    <g className="node-icon" transform={`translate(${center - 12} 16)`}><Icon name="pump" size={24}/></g>
    {crops.map((crop, i) => {
      const valve = Boolean(state.valves[crop.id]);
      const open = state.pump && valve;
      const x = xFor(i);
      const name = cropName(crop, isArabic);
      const press = (e: KeyboardEvent<SVGGElement>) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(crop); } };
      return <g key={`n-${crop.id}`}>
        <g className="valve-btn" role="button" tabIndex={0} aria-pressed={valve} aria-label={name} onClick={() => onToggle(crop)} onKeyDown={press}>
          <circle className="hit" cx={x} cy="140" r="27"/>
          <circle className={`node valve-node ${open ? "on" : valve ? "armed" : ""}`} cx={x} cy="140" r="20"/>
          <text className={`node-num ${open ? "on" : ""}`} x={x} y="146" textAnchor="middle">{i + 1}</text>
        </g>
        <text className="diag-label" x={x} y="184" textAnchor="middle">{name.length > 12 ? `${name.slice(0, 11)}…` : name}<title>{name}</title></text>
      </g>;
    })}
  </svg></div>;
}

export function FlowDiagramCard({ crops, onAdd }: { crops: Crop[]; onAdd?: () => void }) {
  const { ar } = useLang();
  const { state, toggleValve } = usePumpControls();

  return <div className="home-flow">
    <SectionTitle>{ar("مخطط التدفق", "Flow diagram")}</SectionTitle>
    <Card className="diagram-card">
      <div className="diagram-guide"><span><Icon name="drop" size={16}/>{ar("اضغط رقم الصمام للتحكم به", "Tap a valve number to toggle it")}</span><strong>{crops.filter((crop) => state.valves[crop.id]).length} / {crops.length}</strong></div>
      <Diagram crops={crops} state={state} onToggle={toggleValve}/>
      {onAdd && <Button full icon="plus" onClick={onAdd}>{ar("إضافة مسار ري ومحصول", "Add irrigation route and crop")}</Button>}
    </Card>
  </div>;
}

export default function IrrigationControl({ crops, onAdd }: { crops: Crop[]; onAdd: () => void }) {
  const { ar, isArabic } = useLang();
  const { state, togglePump, toggleValve } = usePumpControls();

  return <div className="control">
    <div className="control-side">
      <Card className="pump-card">
        <span className={`pump-ico ${state.pump ? "on" : ""}`}><Icon name="pump" size={28}/></span>
        <div className="grow">
          <p className="label">{ar("التحكم الرئيسي", "Master control")}</p>
          <h2>{ar("المضخة الرئيسية", "Main pump")}</h2>
          <p className={`pump-status ${state.pump ? "on" : ""}`}><i/>{state.pump ? ar("تعمل", "Active") : ar("متوقفة", "Stopped")}</p>
        </div>
        <Toggle on={state.pump} label={ar("المضخة الرئيسية", "Main pump")} onChange={togglePump}/>
      </Card>
      <FlowDiagramCard crops={crops} onAdd={onAdd}/>
    </div>
    <div>
      <SectionTitle>{ar("مسارات المحاصيل", "Crop zones")}</SectionTitle>
      <div className="zones">{crops.map((crop) => {
        const name = cropName(crop, isArabic);
        const moisture = demoMoisture[crop.id];
        const open = Boolean(state.valves[crop.id]);
        const flowing = state.pump && open;
        const status = flowing ? ar("يُروى الآن", "Irrigating") : open ? ar("بانتظار المضخة", "Waiting for pump") : ar("الصمام مغلق", "Valve closed");
        return <section key={crop.id} className={`card zone ${flowing ? "is-flowing" : ""}`}>
          <div className="zone-top">
            <span className="ico tone-green"><Icon name={cropIcons[crop.key] ?? "leaf"} size={22}/></span>
            <Toggle on={open} label={name} onChange={() => toggleValve(crop)}/>
          </div>
          <h3>{name}</h3>
          <div className="zone-moisture"><small>{ar("رطوبة التربة", "Soil moisture")}</small>{moisture === undefined ? <small>{ar("لا توجد قراءة", "No reading")}</small> : <strong>{moisture}<sup>%</sup></strong>}</div>
          {moisture !== undefined && <i className={`bar ${moisture < 40 ? "low" : ""}`}><b style={{ width: `${moisture}%` }}/></i>}
          <span className={`zone-state ${flowing ? "flow" : ""}`}>{flowing && <Icon name="drop" size={14}/>}{status}</span>
        </section>;
      })}</div>
    </div>
  </div>;
}
