/* Ride and roll: what springs, bars and geometry do to roll, pitch, ride and the gap to the ground. */
import { useMemo, useState } from "react";
import { IconCopy, IconDots, IconPlus } from "@tabler/icons-react";
import { SDM26_BASELINE, arbEnvelope, computeAeroClearance, computeRideRoll, downforceAt, makeRideRollConfig, rollTargets, setupToRideRollInputs, toDisplay, toStored, unitLabel, type Quantity, type RideRollInputs, type RideRollResult, type UnitSystem } from "@helios/setup";
import { ModuleBar } from "../shell";
import { Button, Checkbox, Command, Empty, Facts, Inspector, NumberField, Section, ToolButton, openMenu, useSize } from "../kit";
import { NumLine, PickLine, TextLine } from "../bench/Form";
import { Frame } from "./Frame";
import { nameOf, useHub } from "./hub";
import { deleteCar } from "./Side";

type NumKey = { [K in keyof RideRollInputs]: RideRollInputs[K] extends number ? K : never }[keyof RideRollInputs];
type Field = [key: NumKey, label: string, q: Quantity | "pct" | "g" | "blade", digits?: number];
const GROUPS: { title: string; fields: Field[]; bars?: boolean }[] = [
  { title: "Weight", fields: [["carWeight", "Car", "mass", 1], ["driverWeight", "Driver", "mass", 1], ["frontWeightDist", "On the front", "pct", 1], ["totalUnsprung", "Unsprung, all", "mass", 1], ["frontUnsprung", "Unsprung, front", "mass", 1], ["cgHeight", "Center of gravity height", "length", 2]] },
  { title: "Springs", fields: [["frontSpringRate", "Spring, front", "springRate", 1], ["rearSpringRate", "Spring, rear", "springRate", 1], ["frontMotionRatio", "Motion ratio, front", "ratio", 3], ["rearMotionRatio", "Motion ratio, rear", "ratio", 3], ["tireStiffness", "Tire", "springRate", 1]] },
  { title: "Roll bars", bars: true, fields: [["frontArbLeft", "Front left blade", "blade"], ["frontArbRight", "Front right blade", "blade"], ["rearArbLeft", "Rear left blade", "blade"], ["rearArbRight", "Rear right blade", "blade"]] },
  { title: "Geometry", fields: [["frontTrack", "Track, front", "length", 2], ["rearTrack", "Track, rear", "length", 2], ["wheelbase", "Wheelbase", "length", 3], ["frontRollCenterH", "Roll center, front", "length", 3], ["rearRollCenterH", "Roll center, rear", "length", 3], ["pitchCenterH", "Pitch center", "length", 3]] },
  { title: "Aero", fields: [["coeffLift", "Lift coefficient", "ratio", 2], ["frontalArea", "Frontal area", "area", 2], ["airDensity", "Air density", "density", 4], ["frontDownforceDist", "Downforce on the front", "pct", 1], ["studySpeed", "Downforce at", "speed", 0]] },
  { title: "Roll wanted", fields: [["rollTargetMin", "At least", "gradient", 3], ["rollTargetWindow", "At most", "gradient", 3], ["rollTargetDisconnect", "Limit, bars off", "gradient", 3]] },
  { title: "Front wing", fields: [["frontWingClearance", "Ground gap", "length", 2], ["frontWingX", "Ahead of the axle", "length", 2], ["frontWingWidth", "Width", "length", 1], ["frontWingRefHeight", "Reference height", "length", 2]] },
  { title: "Diffuser", fields: [["diffuserClearance", "Ground gap", "length", 2], ["diffuserX", "Behind the axle", "length", 2], ["diffuserWidth", "Width", "length", 1], ["diffuserRefHeight", "Reference height", "length", 2]] },
  { title: "Undertray", fields: [["undertrayClearance", "Ground gap", "length", 2], ["undertrayX", "Behind the front axle", "length", 2], ["undertrayWidth", "Width", "length", 1], ["undertrayRefHeight", "Reference height", "length", 2]] },
  { title: "Ground check", fields: [["passFailLateralG", "Cornering", "g", 2], ["passFailBrakingG", "Braking", "g", 2], ["passFailAccelG", "Accelerating", "g", 2], ["passFailSpeed", "Speed", "speed", 0], ["aeroBuffer", "Least gap", "length", 2]] },
];
/** What a setup sheet sets, so the model's own value is not used. */
const FROM_SHEET: Partial<Record<NumKey, true>> = { frontSpringRate: true, rearSpringRate: true, frontArbLeft: true, frontArbRight: true, rearArbLeft: true, rearArbRight: true, frontWeightDist: true, carWeight: true };

export const show = (q: Quantity, v: number, u: UnitSystem, digits: number): string => `${toDisplay(q, v, u).toFixed(digits)}${unitLabel(q, u) ? ` ${unitLabel(q, u).replace("deg/g", "°/g")}` : ""}`;

export function RideScreen() {
  const hub = useHub();
  const { config, base, car, units: u } = hub;
  const [withId, setWith] = useState("");
  const setup = hub.mine.find((s) => s.id === withId) ?? null;
  const i = useMemo(() => (setup ? setupToRideRollInputs(setup, base) : base), [setup, base]);
  const r = useMemo(() => computeRideRoll(i), [i]);
  // Every blade position, so the range the bars can reach. It is the slow part, and only these change it.
  const env = useMemo(() => arbEnvelope(i), [i]);
  const models = hub.configs.filter((c) => c.vehicle_id === car?.id);
  const add = (from: RideRollInputs, name: string) => { if (!car) return; const c = makeRideRollConfig({ vehicle_id: car.id, name, inputs: { ...from } }); void hub.put("rideroll_configs", [c], `${name} added.`).then(() => hub.setConfig(c.id)); };
  const bar = (
    <ModuleBar title="Ride and roll" sub={config ? `${car?.name}, ${config.name || "car model"}` : (car?.name ?? "No car yet")}
      commands={<><ToolButton icon={IconCopy} label="Copy this car model" why={config ? null : "There is no car model"} onClick={() => add(base, `${config!.name || "Car model"} copy`)} />
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, [
          { head: "Units" }, ...(["imperial", "metric"] as const).map((x) => ({ label: x === "imperial" ? "Inches and pounds" : "Metric", checked: u === x, run: () => hub.setUnits(x) })), "-",
          { label: "Delete this car model", why: models.length > 1 ? null : "A car keeps one", run: () => void hub.remove({ rideroll_configs: [config!.id] }, `${config!.name || "Car model"} deleted.`) },
          { label: "Delete this car", why: car ? null : "There is no car", run: () => deleteCar(hub, `${car!.name} deleted, with its setups.`) },
        ], { align: "end" })} /></>}
      inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
  );
  if (!car || !config) return <>{bar}<Frame body={<Empty note={car ? "It holds the weights, geometry and aero that the setup sheet does not." : "Add a car on the setup sheet first."} action={car ? <Button kind="filled" icon={IconPlus} onClick={() => add(SDM26_BASELINE, car.name)}>Start from SDM26's numbers</Button> : <Button onClick={() => hub.go({ at: "sheet" })}>Setup sheet</Button>}>{car ? "This car has no model yet." : "No car yet."}</Empty>} /></>;
  const set = (key: keyof RideRollInputs, v: number | boolean) => hub.edit("rideroll_configs", config.id, { [`inputs.${key}`]: v });
  return (
    <>
      {bar}
      <Frame stageHeight={300}
        stage={<RideStage i={i} r={r} rg={env.rollGradient} rsd={env.rsd} />}
        body={<div className="nx-su-rest nx-scroll">
          {GROUPS.map((g) => <section key={g.title}><h2 className="nx-h-pane">{g.title}</h2>
            {g.fields.map(([key, label, q, d = 0]) => {
              const sheet = !!setup && !!FROM_SHEET[key] && i[key] !== base[key];
              const pct = q === "pct", plain = q === "blade" || q === "g" || pct;
              return <label key={key} className="nx-su-field"><span className="nx-q">{label}</span><span className="nx-su-value">
                <NumberField small label={`${g.title}, ${label}`} disabled={sheet} value={pct ? i[key] * 100 : plain ? i[key] : toDisplay(q as Quantity, i[key], u)} unit={pct ? "%" : q === "g" ? "g" : q === "blade" ? "of 7" : unitLabel(q as Quantity, u).replace("deg/g", "°/g") || undefined}
                  min={q === "blade" ? 1 : key === "passFailBrakingG" ? -5 : 0} max={q === "blade" ? 7 : pct ? 100 : key === "passFailBrakingG" ? 0 : 1e5} step={q === "blade" ? 1 : 10 ** -d} format={(n) => String(+n.toFixed(d))}
                  onCommit={(v) => { if (v != null) set(key, q === "blade" ? Math.round(v) : pct ? v / 100 : plain ? v : toStored(q as Quantity, v, u)); }} />
                {sheet && <span className="nx-q nx-s12">from {nameOf(setup)}</span>}</span></label>;
            })}
            {g.bars && <div className="nx-su-cmds"><Checkbox checked={i.frontArbConnected} onChange={(v) => set("frontArbConnected", v)}>Front bar connected</Checkbox><Checkbox checked={i.rearArbConnected} onChange={(v) => set("rearArbConnected", v)}>Rear bar connected</Checkbox></div>}
          </section>)}
        </div>}
        side={
          <Inspector>
            <Section level={2}><div className="nx-bn-form">
              <TextLine label="Car" value={car.name} validate={(v) => (v.trim() ? null : "A car needs a name")} onCommit={(name) => hub.edit("vehicles", car.id, { name })} />
              <NumLine label="Year" digits={0} step={1} value={car.year} onCommit={(year) => year && hub.edit("vehicles", car.id, { year })} />
              {models.length > 1 && <PickLine label="Car model" value={config.id} options={models.map((c) => ({ id: c.id, label: c.name || "No name" }))} onChange={hub.setConfig} />}
              <TextLine label="Model name" value={config.name} onCommit={(name) => hub.edit("rideroll_configs", config.id, { name })} />
              <PickLine label="With" value={setup?.id ?? "none"} options={[{ id: "none", label: "The model's own springs" }, ...(hub.mine.length ? ["-" as const] : []), ...hub.mine.map((s) => ({ id: s.id, label: nameOf(s) }))]} onChange={(v) => setWith(v === "none" ? "" : v)} />
            </div></Section>
            <Section title="Roll"><Facts rows={[
              ["Roll", show("gradient", r.rollGradientTire, u, 3)], ["Without tires", show("gradient", r.rollGradient, u, 3)],
              ["Front share", `${(r.rollStiffDist * 100).toFixed(1)} %`], ["With tires", `${(r.rollStiffDistTire * 100).toFixed(1)} %`],
              ["Bars can reach", `${(env.rsd.min * 100).toFixed(1)} to ${(env.rsd.max * 100).toFixed(1)} %`],
              ["Stiffness, front", show("rollStiff", r.frontRollRate, u, 0)], ["Stiffness, rear", show("rollStiff", r.rearRollRate, u, 0)],
              ["Front bar", show("rollStiff", r.frontArbRollRate, u, 0)], ["Rear bar", show("rollStiff", r.rearArbRollRate, u, 0)],
            ]} /></Section>
            <Section title="Ride and pitch"><Facts rows={[
              ["Ride, front", show("frequency", r.frontRideFreq, u, 2)], ["Ride, rear", show("frequency", r.rearRideFreq, u, 2)], ["Ride, whole car", show("frequency", r.totalRideFreq, u, 2)],
              ["Pitch", show("gradient", r.pitchGradientTire, u, 3)], ["Wheel rate, front", show("springRate", r.frontWheelRate, u, 0)], ["Wheel rate, rear", show("springRate", r.rearWheelRate, u, 0)],
            ]} /></Section>
            <Section title="Weight and downforce"><Facts rows={[
              ["With driver", show("mass", r.withDriver, u, 1)], ["Front", show("mass", r.frontWeight, u, 1)], ["Rear", show("mass", r.rearWeight, u, 1)],
              [`Downforce at ${show("speed", i.studySpeed, u, 0)}`, show("force", r.downforce, u, 0)], ["On the front", show("force", r.frontDownforce, u, 0)], ["On the rear", show("force", r.rearDownforce, u, 0)],
            ]} /></Section>
            {setup && <Section><Command onClick={() => hub.go({ at: "setup", id: setup.id })}>Open {nameOf(setup)}</Command></Section>}
          </Inspector>
        }
        strip={<SpeedStrip i={i} r={r} u={u} onSpeed={(v) => set("passFailSpeed", v)} />}
      />
    </>
  );
}

/** Roll against what is wanted, and the least gap to the ground around the grip limit. */
function RideStage({ i, r, rg, rsd }: { i: RideRollInputs; r: RideRollResult; rg: { min: number; max: number }; rsd: { min: number; max: number } }) {
  const { units: u } = useHub();
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const t = rollTargets(i), v = r.rollGradientTire;
  const say = v < t.min ? "Stiffer than wanted" : v <= t.maxWithArbs ? "As wanted" : v <= t.maxDisconnect ? "Softer than wanted, inside the limit" : "Past the limit";
  const lo = Math.min(rg.min, t.min, v) - 0.03, hi = Math.max(rg.max, t.maxDisconnect, v) + 0.03;
  const pw = Math.max(260, w * 0.58 - 48), x = (n: number) => 24 + ((n - lo) / (hi - lo)) * pw;
  const share = (n: number) => 24 + ((n - rsd.min + 0.02) / (rsd.max - rsd.min + 0.04)) * pw;
  const a = computeAeroClearance(i, r);
  return (
    <section ref={box} className="nx-stage nx-onstage" aria-label="Roll and ground gap">
      <div className="nx-su-ridehead"><h1 className="nx-bn-huge nx-num">{v.toFixed(3)} °/g</h1><p><span className={v > t.maxDisconnect ? "nx-danger" : undefined}>{say}</span> <span className="nx-q">of roll in a corner</span></p></div>
      {w > 0 && <svg width={w} height={h} className="nx-bn-fillpic" role="img" aria-label={`Roll ${v.toFixed(3)}, wanted ${t.min} to ${t.maxWithArbs}. The bars reach ${rg.min.toFixed(3)} to ${rg.max.toFixed(3)}.`}>
        <text x={24} y={118} className="nx-bn-ax">Roll the bars can reach</text>
        <rect x={x(t.min)} y={128} width={Math.max(3, x(t.maxWithArbs) - x(t.min))} height={26} fill="var(--nx-ok)" opacity={0.35} />
        <line x1={x(t.maxDisconnect)} x2={x(t.maxDisconnect)} y1={124} y2={158} stroke="var(--nx-red)" strokeWidth={2} />
        <rect x={x(rg.min)} y={138} width={x(rg.max) - x(rg.min)} height={6} rx={3} fill="var(--nx-glyph)" />
        <circle cx={x(v)} cy={141} r={7} fill="var(--nx-tr-speed)" stroke="var(--nx-content)" strokeWidth={2} />
        <text x={x(rg.min)} y={172} className="nx-bn-ax">{rg.min.toFixed(3)}</text><text x={x(rg.max)} y={172} textAnchor="end" className="nx-bn-ax">{rg.max.toFixed(3)}</text>
        <text x={24} y={208} className="nx-bn-ax">Roll stiffness at the front</text>
        <rect x={share(rsd.min)} y={222} width={share(rsd.max) - share(rsd.min)} height={6} rx={3} fill="var(--nx-glyph)" />
        <circle cx={share(r.rollStiffDist)} cy={225} r={7} fill="var(--nx-tr-speed)" stroke="var(--nx-content)" strokeWidth={2} />
        <text x={share(r.rollStiffDist)} y={212} textAnchor="middle" fill="var(--nx-ink)" fontSize={13} fontWeight={600}>{(r.rollStiffDist * 100).toFixed(1)} %</text>
        <text x={share(rsd.min)} y={246} className="nx-bn-ax">{(rsd.min * 100).toFixed(0)} %</text><text x={share(rsd.max)} y={246} textAnchor="end" className="nx-bn-ax">{(rsd.max * 100).toFixed(0)} %</text>
      </svg>}
      <div className="nx-su-gaps"><h2 className="nx-h-pane">Least gap to the ground at {show("speed", i.passFailSpeed, u, 0)}</h2>
        {a.components.map((c) => { const full = Math.max(...a.components.map((q) => q.staticClr), a.buffer); return (
          <div key={c.name}><p><span>{c.name}</span><b className={c.pass ? "nx-b6 nx-num" : "nx-b6 nx-num nx-danger"}>{c.minClearance <= 0 ? `Touches, ${show("length", -c.minClearance, u, 2)} too low` : show("length", c.minClearance, u, 2)}</b></p>
            <div className="nx-su-gap"><i style={{ width: `${(Math.max(0, c.minClearance) / full) * 100}%`, background: c.pass ? undefined : "var(--nx-red)" }} /><u style={{ left: `${(a.buffer / full) * 100}%` }} /></div>
            <p className="nx-q nx-s12">{worst(c.worstAx, c.worstAy)}</p></div>); })}
        <p className="nx-q nx-s12">The mark is the least you want.</p>
      </div>
    </section>
  );
}
const worst = (ax: number, ay: number) => { const parts = [ax < -0.15 ? `${Math.abs(ax).toFixed(1)} g braking` : ax > 0.15 ? `${ax.toFixed(1)} g accelerating` : "", Math.abs(ay) > 0.15 ? `${Math.abs(ay).toFixed(1)} g cornering` : ""].filter(Boolean); return parts.length ? parts.join(" and ") : "Standing still"; };

const TOP = 80, SH = 116, HUE = ["var(--nx-tr-speed)", "var(--nx-tr-brake)", "var(--nx-tr-aps)"];
function SpeedStrip({ i, r, u, onSpeed }: { i: RideRollInputs; r: RideRollResult; u: UnitSystem; onSpeed: (mph: number) => void }) {
  const [box, { w }] = useSize<HTMLDivElement>();
  const lines = useMemo(() => Array.from({ length: 17 }, (_, k) => { const mph = (k * TOP) / 16; return { mph, c: computeAeroClearance(i, r, mph, 24).components.map((c) => c.minClearance) }; }), [i, r]);
  const names = ["Front wing", "Diffuser", "Undertray"];
  const all = lines.flatMap((l) => l.c), hi = Math.max(...all, i.aeroBuffer) + 0.1, lo = Math.min(...all, 0);
  const x = (mph: number) => 60 + (mph / TOP) * Math.max(1, w - 60 - 110), y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (SH - 34);
  // Names at the ends of the lines, pushed apart where the lines meet.
  const ends = names.map((n, k) => ({ n, k, y: y(lines.at(-1)!.c[k]!) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) ends[k]!.y = Math.max(ends[k]!.y, ends[k - 1]!.y + 14);
  const over = Math.max(0, ends.at(-1)!.y - (SH - 30));
  for (const e of ends) e.y -= over;
  const inch = u === "metric" ? 25.4 : 1, every = u === "metric" ? 20 : 0.5;
  const ticks = Array.from({ length: 12 }, (_, k) => (k - 6) * every).filter((v) => v / inch >= lo && v / inch <= hi);
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><h3 className="nx-b6">Least gap at speed</h3><span className="nx-q">{show("force", downforceAt(i, i.passFailSpeed), u, 0)} of downforce at {show("speed", i.passFailSpeed, u, 0)}. Click to check another speed</span></div>
      <div ref={box} className="nx-bn-plot" style={{ height: SH, cursor: "pointer" }} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); onSpeed(Math.round(Math.max(0, Math.min(TOP, ((e.clientX - b.left - 60) / Math.max(1, w - 170)) * TOP)))); }}>
        {w > 0 && <svg width={w} height={SH} role="img" aria-label="Least gap to the ground against speed">
          {ticks.map((v, k) => <g key={v}><line x1={60} x2={w - 110} y1={y(v / inch)} y2={y(v / inch)} className="nx-bn-grid" /><text x={54} y={y(v / inch) + 4} textAnchor="end" className="nx-bn-ax">{v.toFixed(u === "metric" ? 0 : 1)}{k === ticks.length - 1 ? ` ${unitLabel("length", u)}` : ""}</text></g>)}
          <line x1={60} x2={w - 110} y1={y(i.aeroBuffer)} y2={y(i.aeroBuffer)} stroke="var(--nx-red)" strokeWidth={1.5} strokeDasharray="4 3" />
          {names.map((n, k) => <path key={n} d={`M${lines.map((l) => `${x(l.mph).toFixed(1)} ${y(l.c[k]!).toFixed(1)}`).join("L")}`} fill="none" stroke={HUE[k]} strokeWidth={2} />)}
          {ends.map((e) => <g key={e.n}><circle cx={w - 102} cy={e.y} r={4} fill={HUE[e.k]} /><text x={w - 94} y={e.y + 4} className="nx-bn-ax">{e.n}</text></g>)}
          <line x1={x(i.passFailSpeed)} x2={x(i.passFailSpeed)} y1={4} y2={SH - 24} stroke="var(--nx-ink)" strokeWidth={1.5} />
          {[0, 20, 40, 60, 80].map((m) => <text key={m} x={x(m)} y={SH - 8} textAnchor="middle" className="nx-bn-ax">{toDisplay("speed", m, u).toFixed(0)}{m === 80 ? ` ${unitLabel("speed", u)}` : ""}</text>)}
        </svg>}
      </div>
    </div>
  );
}
