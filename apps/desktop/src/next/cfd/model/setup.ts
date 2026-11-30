/* How a run or a study is set up: what may start, and why not. The limits are the solver's own. */
import { parseRpmList } from "../../../modules/cfd/lib/rpmList";
import { OPT_N_CYCLES_MAX, RPM_MAX, RPM_MIN, fieldErrors, runSizingFields } from "../../../modules/cfd/lib/runParams";
import { DEFAULT_PRESET_ID, PRESETS } from "../../../modules/cfd/lib/presets";
import { followerOf, withPerElement } from "../../../modules/cfd/lib/lockedPairs";
import type { JunctionKind, LockedPair, ObjectiveAggregator, ObjectiveDirection, OptimizationParams, ParameterBounds, ParameterBoundsUI, ParameterOverride, SamplerKind, SingleRpmParams, SweepParams } from "../../../modules/cfd/state/types";

export interface RunPrefs {
  kind: "sweep" | "one";
  from: number;
  to: number;
  by: number;
  /** Set: run exactly these. */
  list: string | null;
  rpm: number;
  cycles: number;
  minCycles: number;
  tol: number;
  junction: JunctionKind;
  waves: boolean;
  pv: boolean;
  profiles: boolean;
  preset: string;
}
export const DEFAULT_PREFS: RunPrefs = { kind: "sweep", from: 4000, to: 15000, by: 500, list: null, rpm: 8000, cycles: 40, minCycles: 30, tol: 0.005, junction: "characteristic", waves: false, pv: true, profiles: true, preset: DEFAULT_PRESET_ID };

/** Plain names. The long text of each stays one line away. */
export const PRESET_WORDS: Record<string, string> = { none: "As the file says", "option-b": "Option B", "option-b-two-zone": "Option B, two zones", "option-b-weno5": "Option B, WENO5" };
export const presetWord = (id: string): string => PRESET_WORDS[id] ?? PRESETS.find((p) => p.id === id)?.label ?? id;
/** The preset a finished run was given, by its values. */
export function presetOf(overrides: readonly ParameterOverride[] | undefined): string {
  const key = (o: readonly ParameterOverride[]) => o.map((x) => `${x.path}=${x.value}`).sort().join();
  const mine = key(overrides ?? []);
  const hit = PRESETS.find((p) => key(p.overrides) === mine);
  return hit ? presetWord(hit.id) : overrides?.length ? `${overrides.length} values set` : "As the file says";
}

export function rpms(p: RunPrefs): { ok: true; rpms: number[] } | { ok: false; error: string } {
  const r = p.list !== null ? parseRpmList(p.list) : parseRpmList(`${p.from}:${p.to}:${p.by}`);
  return r.ok ? r : { ok: false, error: sentence(r.error) };
}
const sentence = (s: string) => s.replace("Empty RPM list.", "No speeds yet").replace(/\.$/, "");

export function runProblems(p: RunPrefs): string[] {
  const out: string[] = [];
  if (p.kind === "sweep") {
    const r = rpms(p);
    if (!r.ok) out.push(r.error);
  } else out.push(...fieldErrors([{ label: "Speed", value: p.rpm, min: RPM_MIN, max: RPM_MAX }]).map(sentence));
  return [...out, ...fieldErrors(runSizingFields(p.cycles, p.tol, p.minCycles)).map(sentence)];
}

const shared = (p: RunPrefs, overrides: ParameterOverride[]) => ({
  nCyclesMax: p.cycles, junctionKind: p.junction, convergenceTolImep: p.tol, convergenceMinCycles: p.minCycles,
  captureWaves: p.waves, capturePvLoops: p.pv, capturePipeProfiles: p.profiles, overrides,
});
export function sweepParams(p: RunPrefs, overrides: ParameterOverride[]): SweepParams {
  const r = rpms(p);
  if (!r.ok) throw new Error(r.error);
  return { rpmList: r.rpms, ...shared(p, overrides) };
}
export const singleParams = (p: RunPrefs, overrides: ParameterOverride[]): SingleRpmParams => ({ rpm: p.rpm, ...shared(p, overrides) });

/** One line: `23 speeds, 4,000 to 15,000 by 500`. */
export function runLine(p: RunPrefs): string {
  const f = (n: number) => n.toLocaleString("en-US");
  if (p.kind === "one") return `${f(p.rpm)} rpm`;
  const r = rpms(p);
  if (!r.ok) return r.error;
  return p.list !== null ? `${r.rpms.length} speeds` : `${r.rpms.length} speeds, ${f(p.from)} to ${f(p.to)} by ${f(p.by)}`;
}

/* ---------- studies ---------- */

export interface StudyPrefs {
  bounds: ParameterBoundsUI[];
  metric: string;
  agg: ObjectiveAggregator["kind"];
  atRpm: number;
  direction: ObjectiveDirection;
  speeds: string;
  rankBy: string;
  trials: number;
  sampler: SamplerKind;
  seed: string;
  cycles: number;
  minCycles: number;
  tol: number;
  junction: JunctionKind;
  preset: string;
}
export const DEFAULT_STUDY: StudyPrefs = { bounds: [], metric: "brake_torque_nm", agg: "mean", atRpm: 8000, direction: "maximize", speeds: "6000:12000:1000", rankBy: "objective", trials: 32, sampler: "lhs", seed: "", cycles: 40, minCycles: 30, tol: 0.005, junction: "characteristic", preset: DEFAULT_PRESET_ID };

/** Why New study cannot start, each tied to the thing it is about. */
export function studyProblems(s: StudyPrefs, label: (path: string) => string): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = [];
  const on = s.bounds.filter((b) => b.enabled);
  if (!on.length) out.push({ at: "parameters", text: "Choose at least one input to vary" });
  for (const b of on) {
    if (!(b.min < b.max)) out.push({ at: b.path, text: `${label(b.path)}: from must be below to` });
    else if (b.step !== null && !(b.step > 0 && b.step <= b.max - b.min)) out.push({ at: b.path, text: `${label(b.path)}: the step must fit between from and to` });
  }
  const r = parseRpmList(s.speeds);
  if (!r.ok) out.push({ at: "speeds", text: sentence(r.error) });
  else if (s.agg === "at-rpm" && !r.rpms.includes(s.atRpm)) out.push({ at: "speeds", text: `${s.atRpm.toLocaleString("en-US")} rpm is not one of the speeds` });
  if (!Number.isInteger(s.trials) || s.trials < 2 || s.trials > 500) out.push({ at: "trials", text: "2 to 500 trials" });
  for (const e of fieldErrors(runSizingFields(s.cycles, s.tol, s.minCycles, OPT_N_CYCLES_MAX))) out.push({ at: "cycles", text: sentence(e) });
  const seed = s.seed.trim();
  if (seed && !(Number.isSafeInteger(Number(seed)) && Number(seed) >= 0)) out.push({ at: "seed", text: "The seed is a whole number, or empty" });
  return out;
}

export function studyParams(s: StudyPrefs, overrides: ParameterOverride[]): OptimizationParams {
  const r = parseRpmList(s.speeds);
  if (!r.ok) throw new Error(r.error);
  const on = s.bounds.filter((b) => b.enabled);
  const tunables: ParameterBounds[] = on.map((b) => ({ path: withPerElement(b.path, b.perElement), min: b.min, max: b.max, step: b.step }));
  const lockedPairs: LockedPair[] = [];
  for (const b of on) {
    const f = b.lockToFollower ? followerOf(b.path) : null;
    if (f) lockedPairs.push({ leader: withPerElement(b.path, b.perElement), follower: withPerElement(f, b.perElement) });
  }
  const aggregator: ObjectiveAggregator = s.agg === "at-rpm" ? { kind: "at-rpm", rpmInt: s.atRpm } : ({ kind: s.agg } as ObjectiveAggregator);
  return {
    tunables, objective: { metric: s.metric, aggregator, rpmList: r.rpms, direction: s.direction },
    nTrials: s.trials, sampler: s.sampler, seed: s.seed.trim() === "" ? null : Number(s.seed.trim()),
    nCyclesMax: s.cycles, junctionKind: s.junction, convergenceTolImep: s.tol, convergenceMinCycles: s.minCycles,
    lockedPairs, overrides, rankBy: s.rankBy === "objective" ? null : s.rankBy,
  };
}
