/* A study read for the screen: ranked by one thing, shown everywhere by the same thing. */
import { EVENT_RANK_METRICS, POINTS_METRIC_KEYS, type EventMetricKey, type EventScores } from "../../../modules/cfd/lib/performance";
import { metricByWire } from "../../../modules/cfd/lib/metricMeta";
import type { ObjectiveSpec, OptimizationStudy, OptimizationTrial } from "../../../modules/cfd/state/types";
import { paramWords, shown, tidy } from "./fields";
import { num } from "../parts/Panes";

export type RankBy = "objective" | EventMetricKey;
export const EVENT_WORDS: Record<EventMetricKey, string> = { accelTime: "Acceleration, s", autocrossTime: "Autocross, s", enduranceTime: "Endurance lap, s", endurancePts: "Endurance points", efficiencyPts: "Efficiency points", totalPts: "Event points" };
export const needsPoints = (k: RankBy): boolean => k !== "objective" && POINTS_METRIC_KEYS.includes(k);

const AGG: Record<ObjectiveSpec["aggregator"]["kind"], string> = { max: "Peak", min: "Lowest", mean: "Mean", auc: "Area under", sum: "Sum of", "at-rpm": "" };
/** `Mean brake torque, 5,000 to 13,000`. */
export function objectiveWords(o: ObjectiveSpec): string {
  const m = metricByWire(o.metric);
  const name = m ? m.label : o.metric.replace(/_/g, " ");
  const lo = Math.min(...o.rpmList);
  const hi = Math.max(...o.rpmList);
  const f = (n: number) => n.toLocaleString("en-US");
  if (o.aggregator.kind === "at-rpm") return `${cap(name)} at ${f(o.aggregator.rpmInt)}`;
  return `${AGG[o.aggregator.kind]} ${name}, ${f(lo)} to ${f(hi)}`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** `Runner, 180 to 340 mm`, or `Runner, plenum, primary`. */
export function studyTitle(s: OptimizationStudy): string {
  if (s.name?.trim()) return s.name.trim();
  const t = s.params.tunables;
  if (t.length === 1) {
    const w = paramWords(t[0]!.path);
    return `${w.label}, ${shown(t[0]!.min, w.factor)} to ${shown(t[0]!.max, w.factor)}${w.unit ? " " + w.unit : ""}`;
  }
  return t.length ? cap(t.map((x) => paramWords(x.path).label.toLowerCase()).join(", ")) : "Study";
}
/** A trial's inputs as one line: `200 mm`, or `212 mm, 1.4 L`. */
export function trialWords(s: OptimizationStudy, t: OptimizationTrial): string {
  return s.parameterPaths.map((p) => {
    const v = t.parameterValues[p];
    if (v === undefined) return "";
    const w = paramWords(p);
    return `${sig(v * w.factor)}${w.unit ? " " + w.unit : ""}`;
  }).filter(Boolean).join(", ");
}
export const sig = (n: number): string => { const t = tidy(Number(n.toPrecision(4))); return Math.abs(t) >= 1000 ? num(t, 0) : String(t); };

/** Digits that tell the trials apart. */
export function digitsFor(values: readonly number[]): number {
  const v = values.filter(Number.isFinite);
  if (v.length < 2) return 2;
  const spread = Math.max(...v) - Math.min(...v);
  if (spread <= 0) return 2;
  return Math.max(0, Math.min(5, Math.ceil(-Math.log10(spread)) + 2));
}

/** The study with every trial's score replaced by what it is ranked by. */
export function rankedBy(s: OptimizationStudy, by: RankBy, scores: ReadonlyMap<number, EventScores> | null): OptimizationStudy {
  const def = by === "objective" ? null : EVENT_RANK_METRICS.find((m) => m.key === by);
  if (!def) return s;
  return {
    ...s,
    objectiveDirection: def.lowerBetter ? "minimize" : "maximize",
    trials: s.trials.map((t) => { const e = scores?.get(t.trialIdx); return { ...t, objectiveValue: e ? def.get(e) : null }; }),
  };
}
export const knockOf = (t: OptimizationTrial): number | null => {
  const v = (t.sweepPoints ?? []).map((p) => p.lastCycle.knockIntegral).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? Math.max(...v) : null;
};
