/* Counts every analysis over every run, a little at a time so the screen stays quick. */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  SIGNALS, damageOf, db, partOf, rainflow, signalOf, signalsOfParts, spectrumOf, unpack, useHistoryIds,
  type Analysis, type CountedRun, type CycleList, type Missing, type Signal, type SignalContext, type SignalInfo, type Spectrum, type Stress, type Track,
} from "@helios/paddock";
import { useHub, type Hub } from "../hub";

export interface RunCycles { row: CountedRun; list: CycleList; spectrum: Spectrum | null; imu_hz: number }
export interface Counted { runs: RunCycles[]; missing: Record<Missing | "history", number> }
type One = { list: CycleList; spectrum: Spectrum | null; imu_hz: number } | Missing;

// Kept while the app is open: the same run, signal and setup always count the same.
const tracks = new Map<string, Promise<Track | null>>();
const counted = new Map<string, One>();
const names = new WeakMap<object, number>();
let next = 0;
const nameOf = (o: object | null | undefined): number => { if (!o) return 0; let n = names.get(o); if (!n) names.set(o, (n = ++next)); return n; };
/** A folder read again gives the same run a new history. */
export const trackOf = async (id: string): Promise<Track | null> => {
  const h = await db.histories.get(id);
  if (!h) return null;
  const key = `${id}|${h.n}|${h.data.length}`;
  let t = tracks.get(key);
  if (!t) tracks.set(key, (t = unpack(h).catch(() => null)));
  return t;
};

export const infoOf = (signal: string, hub: Hub): SignalInfo | null => SIGNALS.find((s) => s.id === signal) ?? signalsOfParts(hub.data.parts).find((s) => s.id === signal) ?? null;
export function contextOf(row: CountedRun, signal: string, hub: Hub): SignalContext {
  const id = row.session.setup_id, b = hub.bars.get(id);
  return { model: hub.models.get(id) ?? null, links: [b?.front.link ?? null, b?.rear.link ?? null], roll_per_g: row.run.metrics?.loads?.rollPerG ?? null, part: partOf(signal, hub.data.parts) };
}
/** Days a part's roll bar was on, by the same rules as its mileage. */
const daysOff = (signal: string, hub: Hub): ReadonlySet<string> => {
  const p = partOf(signal, hub.data.parts);
  return new Set(p ? hub.parts.find((x) => x.part.id === p.part.id)?.days.filter((d) => !d.on && d.why !== "typed").map((d) => d.session.id) : []);
};

/** Lets the screen draw. A timer would be slowed to once a second in a window behind another. */
const breathe = () => new Promise<void>((done) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); done(); }; c.port2.postMessage(0); });

/** An analysis changed to another load has no result until that one is counted. */
export const resultKey = (a: Pick<Analysis, "id" | "signal" | "gate">): string => [a.id, a.signal, a.gate].join("|");
export interface Counting { results: ReadonlyMap<string, Counted>; /** Runs done and to do, for the one on screen; null when it is ready. */ busy: { at: number; of: number } | null }
export function useCounting(analyses: readonly Analysis[], first: string | null): Counting {
  const hub = useHub();
  const ids = useHistoryIds();
  const [results, setResults] = useState<ReadonlyMap<string, Counted>>(new Map());
  const [busy, setBusy] = useState<Counting["busy"]>({ at: 0, of: 0 });
  const live = useRef(hub);
  live.current = hub;
  const what = JSON.stringify(analyses.map((a) => [a.id, a.signal, a.gate]));
  const { models, bars, counted: rows, parts } = hub;
  useEffect(() => {
    if (!ids) return;
    let stop = false;
    const have = new Set(ids), all = rows.filter((r) => r.counted && r.km >= 0.05), hub = live.current;
    const todo = (JSON.parse(what) as [string, string, number | null][]).sort((a, b) => Number(b[0] === first) - Number(a[0] === first));
    void (async () => {
      let since = performance.now();
      for (const [id, signal, own] of todo) {
        const info = infoOf(signal, hub), off = daysOff(signal, hub);
        const out: Counted = { runs: [], missing: { setup: 0, off: 0, sensor: 0, history: 0 } };
        for (let i = 0; info && i < all.length; i++) {
          const row = all[i]!;
          if (!have.has(row.run.id)) { out.missing.history++; continue; }
          if (off.has(row.session.id)) { out.missing.off++; continue; }
          const c = contextOf(row, signal, hub), gate = own ?? info.gate;
          const key = [row.run.id, row.run.fingerprint, signal, gate, nameOf(c.model), nameOf(c.links[0]), nameOf(c.links[1]), nameOf(c.part?.part)].join("|");
          let one = counted.get(key);
          if (!one) {
            const t = await trackOf(row.run.id);
            const s: Signal | Missing = t ? signalOf(t, signal, c) : "sensor";
            one = typeof s === "string" ? s : { list: rainflow(s.x, gate), spectrum: spectrumOf(s), imu_hz: t!.imu_hz };
            counted.set(key, one);
          }
          if (typeof one === "string") out.missing[one]++; else out.runs.push({ row, ...one });
          if (performance.now() - since > 14) {
            if (id === first) setBusy({ at: i + 1, of: all.length });
            await breathe();
            if (stop) return;
            since = performance.now();
          }
        }
        if (stop) return;
        setResults((r) => new Map(r).set(resultKey({ id, signal, gate: own }), out));
        if (id === first) setBusy(null);
      }
    })();
    return () => { stop = true; };
  }, [what, first, ids, rows, models, bars, parts]);
  return { results, busy };
}

/** What the analysis says a unit of its signal does to the metal; null when it does not say. */
export function stressOf(a: Analysis, hub: Pick<Hub, "data">): Stress | null {
  const part = partOf(a.signal, hub.data.parts)?.part;
  const curve = part ? part.fatigue!.curve : a.curve;
  if (curve.length < 2 || (!part && !a.mpa)) return null;
  return { mpa: (part ? 1 : a.mpa!) * a.times, still_mpa: part ? 0 : (a.still_mpa ?? 0) * a.times, rule: a.mean, uts_mpa: a.uts_mpa, curve };
}

export interface Tally {
  runs: RunCycles[]; km: number;
  cycles: number; largest: number;
  /** Life each cycle uses, run by run, and all of it. Null without a stress result. */
  damage: Float64Array[] | null; life: number | null;
  /** The run that used the most of it, and its share. */
  worst: { run: RunCycles; share: number } | null;
}
export function tally(runs: RunCycles[], stress: Stress | null): Tally {
  let cycles = 0, largest = 0, life = 0;
  for (const r of runs) for (let i = 0; i < r.list.range.length; i++) { cycles += r.list.count[i]!; largest = Math.max(largest, r.list.range[i]!); }
  const damage = stress && runs.map((r) => damageOf(r.list, stress));
  let most = 0, at = -1;
  damage?.forEach((d, k) => { let sum = 0; for (const x of d) sum += x; life += sum; if (sum > most) { most = sum; at = k; } });
  return { runs, km: runs.reduce((a, r) => a + r.row.km, 0), cycles, largest, damage, life: stress ? life : null, worst: at >= 0 ? { run: runs[at]!, share: most / life } : null };
}
export const useTally = (runs: RunCycles[], stress: Stress | null, key: string): Tally => useMemo(() => tally(runs, stress), [runs, key]); // eslint-disable-line react-hooks/exhaustive-deps

/** The runs an analysis looks at. */
export function pick(runs: readonly RunCycles[], days: string): RunCycles[] {
  const kind = days.slice(0, 2), id = days.slice(2);
  return runs.filter(({ row: { session: s } }) => (kind === "r:" ? (s.running ?? "mixed") === id : kind === "s:" ? s.setup_id === id : kind === "d:" ? s.id === id : true));
}
/** The biggest cycles, each at its own moment. */
export function biggest(runs: readonly RunCycles[], n = 10): { run: RunCycles; i: number }[] {
  const top: { run: RunCycles; i: number; r: number }[] = [];
  for (const run of runs) {
    const { range } = run.list;
    for (let i = 0; i < range.length; i++) if (top.length < n || range[i]! > top[top.length - 1]!.r) { top.push({ run, i, r: range[i]! }); top.sort((a, b) => b.r - a.r); top.length = Math.min(n, top.length); }
  }
  return top;
}
