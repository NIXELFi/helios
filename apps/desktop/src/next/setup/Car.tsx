/* One setup: the car from above, with each corner's numbers beside its wheel. */
import { IconAngle, IconArrowsVertical, IconCar, IconChevronLeft, IconChevronRight, IconCopy, IconDots, IconGauge, IconRoute } from "@tabler/icons-react";
import { CORNER_KEYS, GROUP_ORDER, PARAMS, getParamValue, type CornerKey, type ParamDef, type Setup } from "@helios/setup";
import { ModuleBar } from "../shell";
import { Button, DraftField, Empty, NumberField, Popup, ToolButton, cx, openMenu, useStored } from "../kit";
import { Frame } from "./Frame";
import { LapStrip } from "./LapStrip";
import { SetupSide } from "./Side";
import { CourseNotes } from "./CourseNotes";
import { nameOf, useHub } from "./hub";
import { setupMenu } from "./menus";
import { cornerParam, differs, fieldName, labelOf, limitsOf, unitOf } from "./rows";

type ViewId = "align" | "springs" | "dampers" | "rest" | "course";
const FIELDS: Record<string, string[]> = {
  align: ["pressure_psi", "camber_deg", "toe_deg", "camber_shims", "caster_deg", "kpi_deg"],
  springs: ["spring_lbs_in", "arb_setting", "ride_height_in", "corner_weight_lbs"],
  dampers: ["damper_lsb", "damper_hsb", "damper_lsr", "damper_hsr"],
};
const REST = PARAMS.filter((p) => !p.path.startsWith("corners."));
const HEADS: Record<string, string> = { tires: "Tires", ride_weights: "Weight", arb_roll: "Roll stiffness", aero: "Aero", engine: "Engine", drivetrain: "Drivetrain", brakes: "Brakes", ergo: "Driver fit" };

export function CarScreen({ id }: { id: string }) {
  const hub = useHub();
  const [view, setView] = useStored<ViewId>("helios.next.setup.view", "align");
  const s = hub.mine.find((x) => x.id === id);
  if (!s) return <><ModuleBar title="Setup" /><Frame body={<Empty action={<Button onClick={() => hub.go({ at: "sheet" })}>Setup sheet</Button>}>That setup is no longer here.</Empty>} /></>;
  const i = hub.mine.indexOf(s), ref = hub.refOf(s), r = hub.rr.get(s.id)!;
  const step = (d: number) => { const n = hub.mine[i + d]; if (n) hub.go({ at: "setup", id: n.id }, { replace: true }); };
  return (
    <>
      <ModuleBar<ViewId> title={nameOf(s)} sub={`${hub.car!.name}, version ${s.version}`}
        views={{ label: "Show", value: view, onChange: setView, items: [{ id: "align", label: "Alignment", icon: IconAngle }, { id: "springs", label: "Springs", icon: IconArrowsVertical }, { id: "dampers", label: "Dampers", icon: IconGauge }, { id: "rest", label: "Whole car", icon: IconCar }, { id: "course", label: "Course", icon: IconRoute }] }}
        commands={<><ToolButton icon={IconCopy} label="New version from this one" onClick={() => void hub.addSetup(s).then((n) => n && hub.go({ at: "setup", id: n.id }))} /><ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, setupMenu(hub, s), { align: "end" })} /></>}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame fill
        stage={view === "course" ? <CourseNotes s={s} /> : view === "rest" ? (
          <div className="nx-su-rest nx-scroll">
            {GROUP_ORDER.map((g) => { const ps = REST.filter((p) => p.group === g); return ps.length ? <section key={g}><h2 className="nx-h-pane">{HEADS[g]}</h2>{ps.map((p) => <label key={p.path} className="nx-su-field"><span className="nx-q">{labelOf(p)}</span><Value s={s} p={p} refS={ref} /></label>)}</section> : null; })}
          </div>
        ) : (
          <section className="nx-stage nx-onstage nx-su-car" aria-label={nameOf(s)}>
            <div className="nx-su-top"><p><b className="nx-b6 nx-num">{(r.rollStiffDist * 100).toFixed(1)} %</b> <span className="nx-q">roll stiffness at the front</span></p><p><b className="nx-b6 nx-num">{r.rollGradientTire.toFixed(3)} °/g</b> <span className="nx-q">roll</span></p><p><b className="nx-b6 nx-num">{r.frontRideFreq.toFixed(1)} and {r.rearRideFreq.toFixed(1)} Hz</b> <span className="nx-q">ride, front and rear</span></p></div>
            <TopView />
            {CORNER_KEYS.map((k) => <Corner key={k} s={s} k={k} refS={ref} fields={FIELDS[view]!} />)}
            <div className="nx-bn-acts nx-bn-steps"><ToolButton icon={IconChevronLeft} label="Version before" why={i ? null : "This is the first"} onClick={() => step(-1)} /><ToolButton icon={IconChevronRight} label="Next version" why={i < hub.mine.length - 1 ? null : "This is the newest"} onClick={() => step(1)} /></div>
          </section>
        )}
        side={<SetupSide key={s.id} s={s} />}
        strip={view === "course" ? undefined : <LapStrip value={s.id} onPick={(n) => hub.go({ at: "setup", id: n }, { replace: true })} />}
      />
    </>
  );
}

/** Corner names sit where the wheels are: front at the top, the driver's left at the left. */
const CORNER: Record<CornerKey, string> = { fl: "Front left", fr: "Front right", rl: "Rear left", rr: "Rear right" };
function Corner({ s, k, refS, fields }: { s: Setup; k: CornerKey; refS: Setup | null; fields: string[] }) {
  return (
    <fieldset className={`nx-su-corner nx-su-${k}`}>
      <legend className="nx-b6">{CORNER[k]}</legend>
      {fields.map((f) => { const p = cornerParam(k, f); return p && <label key={f} className="nx-su-field"><span className="nx-q">{fieldName(f)}</span><Value s={s} p={p} refS={refS} /></label>; })}
    </fieldset>
  );
}
export function Value({ s, p, refS }: { s: Setup; p: ParamDef; refS: Setup | null }) {
  const hub = useHub();
  const v = getParamValue(s, p), diff = differs(s, refS, p), was = refS ? getParamValue(refS, p) : null;
  const lim = limitsOf(p), label = labelOf(p);
  const set = (x: string | number | null) => hub.edit("setups", s.id, { [p.path]: x });
  return (
    <span className={cx("nx-su-value", diff && "nx-su-diff")}>
      {p.options ? <Popup small width="100%" label={label} value={v ? String(v) : null} placeholder="Not written down" options={p.options.map((o) => ({ id: o, label: o[0]!.toUpperCase() + o.slice(1) }))} onChange={set} /> : p.kind === "text" ? <DraftField small label={label} value={String(v ?? "")} onCommit={(t) => set(t.trim())} /> : <NumberField small allowEmpty label={label} value={v as number | null} min={lim?.[0] ?? -1e4} max={lim?.[1] ?? 1e5} step={p.step} unit={p.path.endsWith("arb_setting") ? "of 7" : unitOf(p)} format={(n) => String(+n.toFixed(3))} onCommit={set} />}
      {diff && <span className="nx-q nx-s12">was {was == null || was === "" ? "empty" : was}</span>}
    </span>
  );
}
function TopView() {
  const wheel = (x: number, y: number) => <rect x={x} y={y} width={26} height={62} rx={8} fill="var(--nx-well3)" stroke="var(--nx-line2)" />;
  return (
    <svg viewBox="0 0 260 420" className="nx-su-topview" aria-hidden fill="var(--nx-content)" stroke="var(--nx-line2)" strokeWidth={1.2} strokeLinejoin="round">
      <path d="M62 118 116 106M62 140 116 150M198 118 144 106M198 140 144 150M64 322 112 300M64 344 112 352M196 322 148 300M196 344 148 352" fill="none" stroke="var(--nx-glyph)" strokeWidth={3} />
      <path d="M34 34Q130 14 226 34V60Q130 44 34 60z" /><rect x={28} y={26} width={6} height={42} rx={2} /><rect x={226} y={26} width={6} height={42} rx={2} />
      <path d="M118 46Q130 36 142 46L150 150 166 196V292L152 356H108L94 292V196L110 150z" />
      <path d="M94 200 64 216V286L94 296M166 200 196 216V286L166 296" />
      <path d="M112 190Q130 172 148 190V250Q130 262 112 250z" fill="var(--nx-well2)" />
      <circle cx={130} cy={226} r={13} fill="var(--nx-well3)" />
      <rect x={50} y={372} width={160} height={32} rx={3} /><path d="M56 382H204M56 392H204" fill="none" /><rect x={44} y={364} width={6} height={46} rx={2} /><rect x={210} y={364} width={6} height={46} rx={2} />
      {wheel(36, 98)}{wheel(198, 98)}{wheel(38, 302)}{wheel(196, 302)}
    </svg>
  );
}
