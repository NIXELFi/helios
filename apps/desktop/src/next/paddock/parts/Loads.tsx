/* How often the car loads its parts, and what one part has had of it. */
import { CYCLE_KEYS, RUNNING_LABEL, cyclesOf, type Cycles, type LoadRate, type LoadRates, type PartLoad, type PartSummary, type Running } from "@helios/paddock";
import { Checkbox, Facts, Section } from "../../kit";
import { useHub } from "../hub";

const NAME: Record<keyof Cycles, string> = { braking: "Braking", brakeTurn: "Braking in a turn", turning: "Turns", power: "Power", powerTurn: "Power in a turn", roll: "Roll bar twists", wheel: "Wheel turns" };
const LOAD: Record<PartLoad, string> = { braking: "Braking", turning: "Turning", power: "Power", roll: "The roll bar twisting", wheel: "The wheel turning" };
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const each = (n: number) => (n >= 100 ? whole(n) : n.toFixed(1));

/** Cycles per kilometre, by the kind of running. */
export function LoadsPerKm({ rates }: { rates: LoadRates }) {
  const { prefs } = useHub();
  const k = prefs.unit === "mi" ? 1.609344 : 1;
  const styles = (Object.keys(RUNNING_LABEL) as Running[]).filter((r) => r !== "mixed" && (rates[r]?.km ?? 0) >= 2).slice(0, 2);
  const all = rates.all;
  if (!all) return <Section level={2} title="Loads"><p className="nx-q">Read a testing folder again to count how often the car braked, turned and pulled.</p></Section>;
  const cols: [string, LoadRate][] = [...styles.map((r): [string, LoadRate] => [RUNNING_LABEL[r], rates[r]!]), ...(styles.length === 1 && rates[styles[0]!]!.km === all.km ? [] : [["All", all] as [string, LoadRate]])];
  const rows: [string, (r: LoadRate) => number | null][] = [
    ...(["braking", "brakeTurn", "turning", "power", "powerTurn"] as const).map((c): [string, (r: LoadRate) => number | null] => [NAME[c], (r) => cyclesOf(r.loads)[c] / r.km]),
    ["Front roll bar", (r) => (r.roll_km.front ? cyclesOf(r.loads, "", "front").roll / r.roll_km.front : null)],
    ["Rear roll bar", (r) => (r.roll_km.rear ? cyclesOf(r.loads, "", "rear").roll / r.roll_km.rear : null)],
  ];
  return (
    <Section level={2} title={`Load cycles per ${prefs.unit}`}>
      <table className="nx-pk-rates"><thead><tr><th scope="col"><span className="nx-sr">Load</span></th>{cols.map(([n]) => <th key={n} scope="col">{n}</th>)}</tr></thead>
        <tbody>{rows.map(([n, f]) => <tr key={n}><th scope="row">{n}</th>{cols.map(([c, r]) => { const v = f(r); return <td key={c} className="nx-num">{v == null ? "" : (v * k).toFixed(1)}</td>; })}</tr>)}</tbody></table>
      <p className="nx-q nx-s12">From the accelerometer and dampers. Braking and turns count past 0.4 g, power past 0.25 g, roll bars past 10 mm between left and right damper.</p>
    </Section>
  );
}

/** What this part goes through. Ticking a load only changes what is listed. */
export function PartLoads({ p, onChange }: { p: PartSummary; onChange: (v: PartLoad[]) => void }) {
  const { prefs, dist } = useHub();
  const on = p.part.loaded_by ?? [];
  const per = prefs.unit === "mi" ? 1.609344 : 1;
  const logged = p.estimated_km < p.km;
  return (
    <Section title="Load cycles">
      <div className="nx-pk-ticks">{CYCLE_KEYS.filter((c) => c.load !== "roll" || p.part.bar).map((c) => (
        <Checkbox key={c.load} checked={on.includes(c.load)} onChange={(v) => onChange(v ? [...on, c.load] : on.filter((x) => x !== c.load))}>{LOAD[c.load]}</Checkbox>
      ))}</div>
      {on.length > 0 && p.km > 0 && <Facts rows={CYCLE_KEYS.filter((c) => on.includes(c.load)).flatMap((c) => c.keys.map((k) => [NAME[k], <span key={k} className="nx-num">{whole(p.cycles[k])} <span className="nx-q">{each((p.cycles[k] / p.km) * per)} per {prefs.unit}</span></span>] as const))} />}
      {on.length > 0 && p.estimated_km >= 0.5 && <p className="nx-q nx-s12">{logged ? `${dist(p.estimated_km)} of this had no usable log, so its loads are estimated from the other running.` : "Estimated from the car's other running."}</p>}
      {on.includes("turning") && p.part.side && <p className="nx-q nx-s12">Only the turns that put the car's weight on the {p.part.side} side.</p>}
    </Section>
  );
}
