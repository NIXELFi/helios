/* Where a part's distance comes from, and how much of its fatigue life that used. */
import { useState } from "react";
import { fromKm, toKm, type Fatigue, type FatiguePoint, type Part, type PartDay, type PartSummary } from "@helios/paddock";
import { Button, Checkbox, Facts, NumberField, Section, dateText } from "../../kit";
import { DateLine, Line, NumLine, PickLine, TextLine, Words } from "../../bench/Form";
import { useHub } from "../hub";
import { fatigueLeft } from "../words";

type Set = (p: Partial<Part>) => void;

const why = (d: PartDay, p: Part): string => {
  if (d.why === "typed") return "In the typed distance";
  if (d.why === "hand") return d.on ? "Counted by hand" : "Left out by hand";
  if (d.why === "sheet") return d.on ? "Connected on the setup sheet" : "Disconnected on the setup sheet";
  if (d.why === "unknown") return p.bar && !d.session.setup_id ? "No setup sheet, so counted" : "The setup sheet does not say, so counted";
  return "";
};

export function PartDistance({ p, set }: { p: PartSummary; set: Set }) {
  const { prefs, dist } = useHub();
  const { part } = p, u = prefs.unit, typed = part.typed_km != null;
  const flip = (d: PartDay, on: boolean) => {
    const days = { ...part.days };
    if (on === d.usual) delete days[d.session.id]; else days[d.session.id] = on;
    set({ days });
  };
  return (
    <Section title="Distance" command={Object.keys(part.days ?? {}).length ? <button type="button" className="nx-cmd" onClick={() => set({ days: {} })}>{part.bar ? "Follow the setup sheets" : "Count every day"}</button> : undefined}>
      <div className="nx-bn-form">
        <PickLine label="Count" value={typed ? "typed" : "days"} options={[{ id: "days", label: part.bar ? "Days it was connected" : "Every test day" }, { id: "typed", label: "A distance I type" }]}
          onChange={(v) => set(v === "typed" ? { typed_km: +(p.km - part.prior_km).toFixed(1), typed_to: p.days[0]?.session.date ?? "" } : { typed_km: null, typed_to: "" })} />
        {typed && <NumLine label="Distance" unit={u} value={fromKm(part.typed_km!, u)} onCommit={(v) => set({ typed_km: v == null ? 0 : toKm(v, u) })} />}
        {typed && <DateLine allowEmpty label="Up to" value={part.typed_to ?? ""} onCommit={(typed_to) => set({ typed_to })} />}
        {part.bar && <Line label="Blade setting" note={part.blade == null ? "Not known, so the worst setting is assumed" : "For days whose setup sheet does not say"}><NumberField small allowEmpty label="Blade setting" unit="of 7" min={1} max={7} value={part.blade ?? null} onCommit={(blade) => set({ blade })} /></Line>}
      </div>
      {p.days.length > 0 && <ul className="nx-pk-days">{p.days.map((d) => (
        <li key={d.session.id}>
          <Checkbox label={`Count ${d.session.name}, ${dateText(d.session.date)}`} checked={d.on || d.why === "typed"} why={d.why === "typed" ? "It is inside the distance you typed" : null} onChange={(on) => flip(d, on)} />
          <span className="nx-cut">{d.session.name}</span><span className="nx-num">{dist(d.km)}</span>
          {(why(d, part) || d.roll_per_g != null) && <span className="nx-q nx-s12">{[why(d, part), d.roll_per_g != null && `${d.roll_per_g.toFixed(1)} mm of roll per g`].filter(Boolean).join(". ")}</span>}
        </li>
      ))}</ul>}
      {part.bar && p.days.some((d) => d.roll_per_g != null) && <p className="nx-q nx-s12">Roll per g is left minus right damper travel. With the same springs, a day with the bar off shows more of it.</p>}
    </Section>
  );
}

type CaseLoad = NonNullable<FatiguePoint["cases"]>[number]["load"];
/** The cases and g of the team's force calculator, to start from. */
const CASES: [CaseLoad, string, number][] = [["braking", "Braking", 1.4], ["brakeTurn", "Braking in a turn", 1.28], ["turn", "Turning", 1.6], ["power", "Power", 0.5], ["powerTurn", "Power in a turn", 0.85], ["wheel", "Each wheel turn", 1.6]];
export const curveText = (c: Fatigue["curve"]) => c.map(([n, s]) => `${n.toLocaleString("en-US")}  ${s}`).join("\n");
/** Cycles and stress. Commas are allowed inside the cycles, and between the two where it cannot be one of those: "1000,328". */
function pointOf(line: string): [number, number] | null {
  const m = /^\s*([\d.,]+(?:e\+?\d+)?)[\s;:]+([\d.]+)/i.exec(line) ?? /^\s*(\d{4,}|\d+(?:\.\d+)?e\+?\d+),(\d+(?:\.\d+)?)\s*$/i.exec(line);
  const n = m ? Number(m[1]!.replace(/,/g, "")) : NaN, s = m ? Number(m[2]) : NaN;
  return n > 0 && s > 0 ? [n, s] : null;
}
/** One pair a line. */
export function readCurve(text: string): Fatigue["curve"] {
  return text.split("\n").flatMap((l) => { const p = pointOf(l); return p ? [p] : []; }).sort((a, b) => a[0] - b[0]);
}
/** The first line that says no point, so it is not lost without a word. */
export function curveProblem(text: string): string | null {
  const bad = text.split("\n").find((l) => l.trim() && !pointOf(l));
  return bad === undefined ? null : `"${bad.trim()}" needs the cycles, a space, then the stress.`;
}

export function PartFatigue({ p, set }: { p: PartSummary; set: Set }) {
  const { dist } = useHub();
  const [open, setOpen] = useState(false);
  const f = p.part.fatigue;
  const save = (x: Partial<Fatigue>) => set({ fatigue: { ...f!, ...x } });
  if (!f) return (
    <Section title="Fatigue life">
      <p className="nx-q">No stress result yet. With one, its cycles turn into life used.</p>
      <div className="nx-actions nx-bn-gap"><Button onClick={() => { set({ fatigue: { points: [{ name: "Highest stress" }], curve: [], source: "" } }); setOpen(true); }}>Add a stress result</Button></div>
    </Section>
  );
  const edit = (i: number, x: Partial<FatiguePoint>) => save({ points: f.points.map((q, j) => (j === i ? { ...q, ...x } : q)) });
  const setCase = (i: number, load: CaseLoad, g: number, mpa: number | null) => {
    const rest = (f.points[i]!.cases ?? []).filter((c) => c.load !== load);
    edit(i, { cases: mpa == null ? rest : [...rest, { load, g, mpa }] });
  };
  const ready = f.curve.length > 1 && f.points.some((q) => q.cases?.length || q.roll_mpa_per_mm?.length);
  return (
    <Section title="Fatigue life" command={<button type="button" className="nx-cmd" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the numbers" : "Show the numbers"}</button>}>
      {ready ? <Facts rows={[
        ["Used", p.fatigue! >= 0.001 ? <span key="u" className={p.fatigue! >= 1 ? "nx-danger" : undefined}>{p.fatigue! >= 1 ? `All of it, ${p.fatigue! >= 10 ? Math.round(p.fatigue!) : p.fatigue!.toFixed(1)} times over` : `${(p.fatigue! * 100).toFixed(1)} %`}</span> : "Under 0.1 %"],
        ["Left", fatigueLeft(p, dist)], ["Worst at", f.points.length > 1 ? p.worst : null], ["From", f.source || null],
      ]} /> : <p className="nx-q">Type the stress at one known load, and at least two points of the material's fatigue curve.</p>}
      {ready && p.part.bar && p.days.some((d) => d.why === "unknown") && <p className="nx-q nx-s12">Counts every day that nobody recorded the bar as disconnected.</p>}
      {open && <>
        {f.points.map((q, i) => (
          <fieldset key={i} className="nx-pk-point">
            <legend className="nx-sr">{q.name || "Place"}</legend>
            <div className="nx-bn-form">
              <TextLine label="Place" value={q.name} onCommit={(name) => edit(i, { name })} />
              {p.part.bar && Array.from({ length: Math.max(1, q.roll_mpa_per_mm?.length ?? 1) }, (_, k) => (
                <NumLine key={k} label={(q.roll_mpa_per_mm?.length ?? 1) > 1 ? `Blade at ${k + 1}` : "Per mm of roll"} unit="MPa" value={q.roll_mpa_per_mm?.[k] ?? null}
                  onCommit={(v) => { const r = [...(q.roll_mpa_per_mm ?? [])]; if (v == null && r.length <= 1) return edit(i, { roll_mpa_per_mm: undefined }); r[k] = v ?? 0; edit(i, { roll_mpa_per_mm: r }); }} />
              ))}
              {!p.part.bar && <NumLine label="Standing" unit="MPa" min={-2000} value={q.still_mpa ?? null} onCommit={(v) => edit(i, { still_mpa: v ?? undefined })} />}
              {!p.part.bar && CASES.map(([load, name, g0]) => { const c = q.cases?.find((x) => x.load === load), g = c?.g ?? g0; return (
                <Line key={load} label={name}><span className="nx-pk-two">
                  <NumberField small label={`${name}, g`} unit="g" min={0.1} max={4} step={0.1} value={g} onCommit={(v) => v && c && setCase(i, load, v, c.mpa)} disabled={!c} />
                  <NumberField small allowEmpty label={`${name}, stress`} unit="MPa" min={-2000} max={2000} value={c?.mpa ?? null} format={(v) => String(+v.toFixed(1))} onCommit={(v) => setCase(i, load, g, v)} />
                </span></Line>); })}
            </div>
            {f.points.length > 1 && <button type="button" className="nx-cmd" onClick={() => save({ points: f.points.filter((_, j) => j !== i) })}>Remove this place</button>}
          </fieldset>
        ))}
        <div className="nx-actions nx-bn-gap"><Button onClick={() => save({ points: [...f.points, { name: `Place ${f.points.length + 1}` }] })}>Add a place</Button><Button onClick={() => { set({ fatigue: null }); setOpen(false); }}>Remove the result</Button></div>
        <p className="nx-q nx-s12 nx-bn-gap">Material curve: cycles, then the stress in MPa that fails it there, one pair a line.</p>
        <Words label="Material curve" value={curveText(f.curve)} placeholder={"1,000  328\n1,000,000  192"} validate={curveProblem} onCommit={(t) => save({ curve: readCurve(t) })} />
        <Words label="Where the numbers came from" value={f.source} placeholder="Where the numbers came from" onCommit={(source) => save({ source })} />
      </>}
    </Section>
  );
}
