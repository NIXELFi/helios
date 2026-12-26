import type { TireMeasurement } from "./types";

// What the three depths across a tire say about how it was run. It compares the
// tread worn away between the first and last full reading, because a tire can be
// uneven when it is new. A pattern is a hint, not a diagnosis: toe, driving and a
// tire flipped on its rim all move it.

export interface Pattern {
  /** Worn away at each point since the first reading. */
  inner: number;
  middle: number;
  outer: number;
  /** The shoulder that wore more. */
  camber: "inner" | "outer" | null;
  /** High wears the middle, low wears both shoulders. */
  pressure: "high" | "low" | null;
  /** The larger of the two differences, as a share of the average wear. */
  strength: number;
  from: string;
  to: string;
}
type Full = TireMeasurement & { inner_mm: number; middle_mm: number; outer_mm: number };
const isFull = (m: TireMeasurement): m is Full => m.inner_mm != null && m.middle_mm != null && m.outer_mm != null;

/** A gauge repeats to about a quarter of a millimetre at each end of a difference. */
const MIN_DIFF_MM = 0.45;
const MIN_SHARE = 0.15;
const MIN_WEAR_MM = 0.5;

export function patternBetween(a: TireMeasurement, b: TireMeasurement): Pattern | null {
  if (!isFull(a) || !isFull(b)) return null;
  const inner = a.inner_mm - b.inner_mm, middle = a.middle_mm - b.middle_mm, outer = a.outer_mm - b.outer_mm;
  const mean = (inner + middle + outer) / 3;
  if (mean < MIN_WEAR_MM) return null;
  const side = inner - outer;
  const crown = middle - (inner + outer) / 2;
  const real = (d: number) => Math.abs(d) >= MIN_DIFF_MM - 1e-6 && Math.abs(d) / mean >= MIN_SHARE;
  // One worn shoulder pulls the average of the two up. That is camber, not low pressure.
  const low = crown < 0 && middle < Math.min(inner, outer) && real(middle - Math.min(inner, outer));
  const camber = real(side) ? (side > 0 ? "inner" : "outer") : null;
  const pressure = crown > 0 && real(crown) && middle >= Math.max(inner, outer) ? "high" : low ? "low" : null;
  return { inner, middle, outer, camber, pressure, strength: Math.max(camber ? Math.abs(side) / mean : 0, pressure ? Math.abs(crown) / mean : 0), from: a.date, to: b.date };
}

/** Since the first full reading. `readings` oldest first. */
export function patternOf(readings: TireMeasurement[]): Pattern | null {
  const full = readings.filter(isFull);
  return full.length < 2 ? null : patternBetween(full[0]!, full[full.length - 1]!);
}

export type Verdict = Pick<Pattern, "camber" | "pressure">;
/** What at least three quarters of a set shows. */
export function setPattern(p: (Pattern | null)[]): Verdict {
  const on = p.filter((x): x is Pattern => !!x);
  const most = <T>(v: (T | null)[]): T | null => {
    for (const x of new Set(v)) if (x != null && on.length > 1 && v.filter((y) => y === x).length >= on.length * 0.75) return x;
    return null;
  };
  return { camber: most(on.map((x) => x.camber)), pressure: most(on.map((x) => x.pressure)) };
}

export function patternText(v: Verdict): string {
  const s = v.camber === "inner" ? "Inner shoulder wore most" : v.camber === "outer" ? "Outer shoulder wore most" : "";
  const p = v.pressure === "high" ? "middle wore most" : v.pressure === "low" ? "both shoulders wore more than the middle" : "";
  const t = [s, p].filter(Boolean).join(", ");
  return t ? t[0]!.toUpperCase() + t.slice(1) : "Even wear";
}
/** What to look at. Worded as a lead to check, because toe and driving do this too. */
export function patternAdvice(v: Verdict): string[] {
  return [
    v.camber === "inner" && "Points to too much negative camber, or toe out.",
    v.camber === "outer" && "Points to too little negative camber, or toe in.",
    v.pressure === "high" && "Points to too much pressure.",
    v.pressure === "low" && "Points to too little pressure.",
  ].filter((x): x is string => !!x);
}
