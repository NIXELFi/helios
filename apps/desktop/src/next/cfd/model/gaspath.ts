/* A config as the pipe the gas goes through, in millimetres, restrictor to collector. */
import { getAt } from "../../../modules/cfd/editor/lib/path-helpers";
import { deriveTopology } from "../../../modules/cfd/lib/sdm26Schema";
import { pipeValue, shown, type PipesKey, type Raw } from "./fields";

export type SegId = "bell" | "throat" | "diff" | "plenum" | "runner" | "iport" | "eport" | "primary" | "secondary" | "collector";
export interface Seg {
  id: SegId;
  /** mm along the gas. */
  len: number;
  /** [mm along, mm bore], at least two points. */
  bore: readonly (readonly [number, number])[];
  kind: "carbon" | "alu" | "steel";
}
export interface Dim {
  id: SegId;
  label: string;
  /** Short enough to stand over the drawing. */
  value: string;
  /** Every digit. */
  full: string;
  unit: string;
  /** Where a typed value goes. Absent: this one is read in Inputs. */
  edit?: { path: string } | { pipes: PipesKey; sub: string };
}
export interface GasPath { intake: Seg[]; exhaust: Seg[]; two: boolean; dims: Dim[]; stroke: number; bore: number }

/** A long tail is for the field, not for the drawing. */
export function brief(s: string): string {
  if (s.length <= 8 || !/^\d+\.\d+$/.test(s)) return s;
  return String(Number(Number(s).toPrecision(5)));
}
const num = (raw: Raw, path: string): number | null => {
  const v = getAt(raw, path);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
/** Bore a plenum is drawn with when the config gives only its volume. */
export const PLENUM_BORE = 118;

function profile(row: Raw | undefined, len: number, d0: number, d1: number): (readonly [number, number])[] {
  const p = row?.diameter_profile;
  if (Array.isArray(p) && p.length > 1 && p.every((x) => Array.isArray(x) && x.length === 2 && Number.isFinite(x[0]) && Number.isFinite(x[1]))) return (p as [number, number][]).map(([x, d]) => [x * 1000, d * 1000] as const);
  return [[0, d0], [len, d1]];
}
function pipe(raw: Raw, key: PipesKey): { len: number; bore: (readonly [number, number])[] } | null {
  const row = Array.isArray(raw[key]) ? ((raw[key] as Raw[])[0] as Raw | undefined) : undefined;
  if (!row || typeof row.length !== "number" || typeof row.diameter !== "number") return null;
  const len = row.length * 1000;
  const d0 = row.diameter * 1000;
  const d1 = (typeof row.diameter_out === "number" ? row.diameter_out : row.diameter) * 1000;
  return { len, bore: profile(row, len, d0, d1) };
}

/** Null when the config is too broken to draw. */
export function gasPath(raw: Raw | null | undefined): GasPath | null {
  if (!raw) return null;
  const throat = (num(raw, "restrictor.throat_diameter") ?? 0.02) * 1000;
  const runner = pipe(raw, "intake_pipes");
  const primary = pipe(raw, "exhaust_primaries");
  if (!runner || !primary) return null;
  const two = deriveTopology(raw) === "4-2-1";
  const secondary = two ? pipe(raw, "exhaust_secondaries") : null;
  const cl = (num(raw, "exhaust_collector.length") ?? 0.13) * 1000;
  const cd = (num(raw, "exhaust_collector.diameter") ?? 0.05) * 1000;
  const co = (num(raw, "exhaust_collector.diameter_out") ?? cd / 1000) * 1000;
  const coll = profile(raw.exhaust_collector as Raw | undefined, cl, cd, co);

  const r0 = runner.bore[0]![1];
  const outlet = (num(raw, "restrictor.outlet_diameter") ?? Math.max(r0, throat * 1.6) / 1000) * 1000;
  const half = Math.max(2, num(raw, "restrictor.diverging_half_angle") ?? 6);
  const diff = Math.min(320, Math.max(30, (outlet - throat) / 2 / Math.tan((half * Math.PI) / 180)));
  const vol = (num(raw, "plenum.volume") ?? 0.0015) * 1e9;
  const pl = num(raw, "plenum.length");
  const pbore = profile(raw.plenum as Raw | undefined, (pl ?? 0) * 1000, 0, 0);
  const shaped = pbore[0]![1] > 0;
  const plen = shaped ? pbore[pbore.length - 1]![0] : vol / ((Math.PI / 4) * PLENUM_BORE * PLENUM_BORE);
  const plenum: Seg = { id: "plenum", len: plen, bore: shaped ? pbore : [[0, PLENUM_BORE], [plen, PLENUM_BORE]], kind: "carbon" };

  const iEnd = runner.bore[runner.bore.length - 1]![1];
  const eStart = primary.bore[0]![1];
  const intake: Seg[] = [
    { id: "bell", len: 34, bore: [[0, throat + 34], [34, throat + 6]], kind: "carbon" },
    { id: "throat", len: 14, bore: [[0, throat], [14, throat]], kind: "carbon" },
    { id: "diff", len: diff, bore: [[0, throat], [diff, outlet]], kind: "carbon" },
    plenum,
    { id: "runner", len: runner.len, bore: runner.bore, kind: "alu" },
    { id: "iport", len: 30, bore: [[0, iEnd], [30, Math.min(iEnd, 32)]], kind: "alu" },
  ];
  const exhaust: Seg[] = [
    { id: "eport", len: 30, bore: [[0, Math.min(eStart, 30)], [30, eStart]], kind: "alu" },
    { id: "primary", len: primary.len, bore: primary.bore, kind: "steel" },
    ...(secondary ? [{ id: "secondary", len: secondary.len, bore: secondary.bore, kind: "steel" } as Seg] : []),
    { id: "collector", len: coll[coll.length - 1]![0] || cl, bore: coll, kind: "steel" },
  ];

  const pipeDim = (id: SegId, label: string, key: PipesKey): Dim => {
    const v = pipeValue(raw, key, "length");
    const row = (raw[key] as Raw[])[0];
    const solid = v.same && !row?.diameter_profile;
    const full = v.same ? shown(v.first, 1000) : `${brief(shown(v.lo, 1000))} to ${brief(shown(v.hi, 1000))}`;
    return { id, label, value: brief(full), full, unit: "mm", edit: solid ? { pipes: key, sub: "length" } : undefined };
  };
  const one = (id: SegId, label: string, v: number | null, unit: string, edit: Dim["edit"]): Dim => ({ id, label, value: brief(shown(v, 1000)), full: shown(v, 1000), unit, edit });
  const dims: Dim[] = [
    one("throat", "Restrictor", num(raw, "restrictor.throat_diameter"), "mm", { path: "restrictor.throat_diameter" }),
    one("plenum", "Plenum", num(raw, "plenum.volume"), "L", shaped ? undefined : { path: "plenum.volume" }),
    pipeDim("runner", "Runner", "intake_pipes"),
    pipeDim("primary", "Primary", "exhaust_primaries"),
    ...(secondary ? [pipeDim("secondary", "Secondary", "exhaust_secondaries")] : []),
    one("collector", "Collector", num(raw, "exhaust_collector.length"), "mm", (raw.exhaust_collector as Raw | undefined)?.diameter_profile ? undefined : { path: "exhaust_collector.length" }),
  ];
  return { intake, exhaust, two, dims, stroke: (num(raw, "cylinder.stroke") ?? 0.0425) * 1000, bore: (num(raw, "cylinder.bore") ?? 0.067) * 1000 };
}

/** Where a typed length was put, so the stage and the inspector write the same way. */
export const boreAt = (s: Seg, mm: number): number => {
  const b = s.bore;
  for (let i = 1; i < b.length; i++) {
    if (mm <= b[i]![0] || i === b.length - 1) {
      const span = b[i]![0] - b[i - 1]![0] || 1;
      const t = Math.max(0, Math.min(1, (mm - b[i - 1]![0]) / span));
      return b[i - 1]![1] + (b[i]![1] - b[i - 1]![1]) * t;
    }
  }
  return b[0]![1];
};
