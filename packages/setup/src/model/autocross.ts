import type { TrackMap, TrackPoint } from "./types";
import { SLALOM_SPACING_MIN_M, SLALOM_SPACING_MAX_M, BOX_SIZE_M } from "./types";
import { generateRacingLine } from "./trackline";

// FSAE rules D.11.1 (Autocross Layout) turned into live checks against a
// block-built course. Geometry heuristics on a generated line can't prove
// compliance, they catch violations early and flag what needs a human eye,
// per D.11.1.2 (site requirements may force deviations).

export interface RuleCheck {
  id: string;
  rule: string; // the D.11.1 clause text
  status: "pass" | "warn" | "fail" | "info";
  detail: string;
}

const d = (a: TrackPoint, b: TrackPoint) => Math.hypot(b.x - a.x, b.y - a.y);

export function pathLength(path: TrackPoint[], closed: boolean): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) len += d(path[i - 1]!, path[i]!);
  if (closed && path.length > 2) len += d(path[path.length - 1]!, path[0]!);
  return len;
}

/** Circumradius of three points; Infinity for collinear (straight). */
function circumradius(a: TrackPoint, b: TrackPoint, c: TrackPoint): number {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const area2 = Math.abs(cross);
  if (area2 < 1e-9) return Infinity;
  return (d(a, b) * d(b, c) * d(a, c)) / (2 * area2);
}

interface Turn { minRadiusM: number; at: TrackPoint }
interface Straight { lengthM: number }

/** Walk the densified line classifying vertices as turning (< 60 m local
 *  circumradius) or straight, then group runs of each. */
function segment(path: TrackPoint[], closed: boolean): { turns: Turn[]; straights: Straight[] } {
  const turns: Turn[] = [];
  const straights: Straight[] = [];
  const n = path.length;
  if (n < 3) {
    if (n === 2) straights.push({ lengthM: d(path[0]!, path[1]!) });
    return { turns, straights };
  }
  const idx = (i: number) => ((i % n) + n) % n;
  const last = closed ? n : n - 1;
  const turning: boolean[] = [];
  for (let i = closed ? 0 : 1; i < last; i++) {
    turning[i] = circumradius(path[idx(i - 1)]!, path[i]!, path[idx(i + 1)]!) < 60;
  }
  let i = closed ? 0 : 1;
  let straightStart = 0;
  while (i < last) {
    if (!turning[i]) { i++; continue; }
    // close out the straight that just ended
    let len = 0;
    for (let k = straightStart; k < i; k++) len += d(path[k]!, path[k + 1]!);
    if (len > 2) straights.push({ lengthM: len });
    let minR = Infinity, at = path[i]!;
    while (i < last && turning[i]) {
      const r = circumradius(path[idx(i - 1)]!, path[i]!, path[idx(i + 1)]!);
      if (r < minR) { minR = r; at = path[i]!; }
      i++;
    }
    turns.push({ minRadiusM: minR, at });
    straightStart = i;
  }
  let tailLen = 0;
  for (let k = straightStart; k < n - 1; k++) tailLen += d(path[k]!, path[k + 1]!);
  if (tailLen > 2) straights.push({ lengthM: tailLen });
  return { turns, straights };
}

export function validateAutocross(map: TrackMap): RuleCheck[] {
  const checks: RuleCheck[] = [];
  const width = map.track_width_m ?? 0;
  const line = generateRacingLine(map);

  if (line.length < 3) {
    return [{
      id: "incomplete", rule: "D.11.1", status: "info",
      detail: "Course incomplete, place blocks and define both the start and finish lines to generate the racing line and validate.",
    }];
  }

  const lengthM = pathLength(line, map.closed);
  const { turns, straights } = segment(line, map.closed);
  const longest = straights.reduce((m, s) => Math.max(m, s.lengthM), 0);

  // a/b, straight length limits
  checks.push({
    id: "straights",
    rule: "a/b. Straights ≤ 60 m (hairpin ends) / ≤ 45 m (wide-turn ends)",
    status: longest > 60 ? "fail" : longest > 45 ? "warn" : "pass",
    detail: longest > 60
      ? `Longest straight ${longest.toFixed(0)} m exceeds the 60 m maximum.`
      : longest > 45
        ? `Longest straight ${longest.toFixed(0)} m, legal only with hairpins at both ends (verify).`
        : `Longest straight ${longest.toFixed(0)} m.`,
  });

  // c, constant turns 23–45 m diameter
  const constantTurns = turns.filter((t) => 2 * t.minRadiusM >= 23);
  const tightTurns = turns.filter((t) => 2 * t.minRadiusM < 23);
  checks.push({
    id: "constant-turns",
    rule: "c. Constant turns: 23–45 m diameter",
    status: "info",
    detail: `${turns.length} turn${turns.length === 1 ? "" : "s"} on the racing line; ` +
      `${constantTurns.length} constant-radius class, ${tightTurns.length} tighter than 23 m diameter ` +
      `(must be hairpins, slaloms or chicanes).`,
  });

  // d, hairpin minimum outside diameter (centerline + track width)
  // The weave through a slalom, and the way in and out of it, is not a hairpin.
  const weaves = map.blocks.filter((b) => b.type === "slalom");
  const inWeave = (p: TrackPoint) => weaves.some((b) => d(p, b) <= ((Math.max(2, b.cone_count) - 1) / 2 + 1) * b.spacing_m);
  const minTurnDia = turns.filter((t) => !inWeave(t.at)).reduce((m, t) => Math.min(m, 2 * t.minRadiusM), Infinity);
  const minOutsideDia = minTurnDia === Infinity ? Infinity : minTurnDia + width;
  checks.push({
    id: "hairpins",
    rule: "d. Hairpins: 9 m minimum outside diameter",
    status: minOutsideDia < 9 ? "fail" : "pass",
    detail: minTurnDia === Infinity
      ? "No turns tight enough to classify as hairpins."
      : `Tightest turn ≈ ${minOutsideDia.toFixed(1)} m outside diameter (centerline ${minTurnDia.toFixed(1)} m + width).`,
  });

  // e, slalom spacing, straight from the slalom blocks
  const slaloms = map.blocks.filter((b) => b.type === "slalom");
  if (slaloms.length > 0) {
    const bad = slaloms.filter(
      (s) => s.spacing_m < SLALOM_SPACING_MIN_M || s.spacing_m > SLALOM_SPACING_MAX_M,
    );
    checks.push({
      id: "slaloms",
      rule: "e. Slaloms: cones 7.62–12.19 m apart in a straight line",
      status: bad.length > 0 ? "fail" : "pass",
      detail: bad.length > 0
        ? `${bad.map((s) => `${s.name} @ ${s.spacing_m.toFixed(2)} m`).join(", ")} out of range.`
        : `${slaloms.length} slalom${slaloms.length === 1 ? "" : "s"}: ` +
          slaloms.map((s) => `${s.name} ${s.cone_count}×${s.spacing_m.toFixed(2)} m`).join(", ") + ".",
    });
  } else {
    checks.push({
      id: "slaloms",
      rule: "e. Slaloms: cones 7.62–12.19 m apart in a straight line",
      status: "info",
      detail: "No slalom blocks placed.",
    });
  }

  // boxes, site furniture, fixed size
  const boxes = map.blocks.filter((b) => b.type === "box");
  if (boxes.length > 0) {
    checks.push({
      id: "boxes",
      rule: `Boxes: 25' × 25' (${BOX_SIZE_M.toFixed(2)} m square)`,
      status: "info",
      detail: `${boxes.length} box${boxes.length === 1 ? "" : "es"}: ${boxes.map((b) => b.name).join(", ")}.`,
    });
  }

  // g, minimum track width (course width + any gate narrower than legal)
  const narrowGates = map.blocks.filter((b) => b.type === "gate" && b.width_m < 3.5);
  checks.push({
    id: "width",
    rule: "g. Minimum track width: 3.5 m",
    status: width >= 3.5 && narrowGates.length === 0 ? "pass" : "fail",
    detail:
      `Course width ${width.toFixed(1)} m` +
      (narrowGates.length > 0
        ? `; gates under 3.5 m: ${narrowGates.map((g) => `${g.name} (${g.width_m.toFixed(1)} m)`).join(", ")}.`
        : "."),
  });

  // h, run length ≈ 0.80 km
  const km = lengthM / 1000;
  checks.push({
    id: "length",
    rule: "h. Run length ≈ 0.80 km",
    status: km >= 0.72 && km <= 0.88 ? "pass" : "warn",
    detail: `Racing line ${km.toFixed(2)} km${map.closed ? " (closed loop)" : " (open)"}.`,
  });

  // Average speed target, informational, needs lap-time data to verify.
  checks.push({
    id: "speed",
    rule: "D.11.1.1 Average speeds should be 40–48 km/h",
    status: "info",
    detail: `At 40–48 km/h this course runs ${(km / 48 * 3600).toFixed(0)}–${(km / 40 * 3600).toFixed(0)} s per run, verify with stopwatch data.`,
  });

  return checks;
}
