// Data collections: a named, non-destructive recipe that turns one or more
// imported runs into the exact points a fit step (or plot) uses. Each step
// filters or transforms the output of the one before it, so the user can see
// how many points every step keeps — the parse / bin / clip work that is
// usually done by hand in MATLAB before each fit.

import type { ChannelId, TireDataset } from "../data/dataset";
import { channelData, concatDatasets, subset } from "../data/dataset";
import { movingAverage } from "./filter";
import { binLabels, binStats, clusterLevels, LEVEL_DEFAULTS, type Bin, type BinStat } from "./segment";

const DEG = Math.PI / 180;

export type LevelChannel = "FZ" | "IA" | "P" | "V";
export type SweepKind = "lateral" | "longitudinal" | "combined";

interface StepBase {
  id: string;
  enabled: boolean;
}

/** Clip by variable: keep (include) or drop (exclude) samples by min/max bounds on a
 *  channel (canonical SI units) or a raw extra column (file units). */
export interface RangeStep extends StepBase {
  kind: "range";
  /** A ChannelId (canonical SI units) or a raw extra column name (file units). */
  channel: string;
  min: number | null;
  max: number | null;
  /** Bound active; default when undefined: min !== null. */
  minOn?: boolean;
  /** Bound active; default when undefined: max !== null. */
  maxOn?: boolean;
  /** Default include. */
  mode?: "include" | "exclude";
}

/** Keep or drop samples by source-file row or elapsed time ranges. */
export interface SamplesStep extends StepBase {
  kind: "samples";
  /** sample = ds.row (file row, 0-based; falls back to position); time = ds.ch.ET seconds. */
  by: "sample" | "time";
  mode: "include" | "exclude";
  /** Inclusive; null = open end. */
  ranges: { from: number | null; to: number | null }[];
  /** Key of the source this applies to; null = all sources. */
  source: string | null;
}

/** Keep cornering (κ≈0), drive/brake (α≈0) and/or combined-slip samples. */
export interface SweepStep extends StepBase {
  kind: "sweep";
  keep: SweepKind[];
  /** |κ| at or below this counts as pure cornering. */
  pureKappa: number;
  /** |α| (rad) at or below this counts as pure drive/brake. */
  pureAlpha: number;
}

/** Bin a channel into user bins; keep chosen bins and/or drop samples outside every bin. */
export interface LevelsStep extends StepBase {
  kind: "levels";
  /** ChannelId (canonical SI) or raw extra column name (file units). Old files: FZ | IA | P | V. */
  channel: string;
  /** User bins, in the channel's units. Absent = old automatic set-point levels (files saved before bins existed). */
  bins?: Bin[];
  /** With bins: indices into `bins` to keep. Without bins: level centres (old behaviour). null = every bin. */
  keep: number[] | null;
  /** Drop samples outside every bin (with bins) / between set points (without). */
  dropBetween: boolean;
}

/** Centred moving average on chosen channels. */
export interface SmoothStep extends StepBase {
  kind: "smooth";
  channels: ChannelId[];
  window: number;
}

/** Keep every n-th sample. */
export interface DecimateStep extends StepBase {
  kind: "decimate";
  every: number;
}

export type CollectionStep = RangeStep | SamplesStep | SweepStep | LevelsStep | SmoothStep | DecimateStep;

export interface StepReport {
  stepId: string;
  /** Samples entering / leaving the step. */
  input: number;
  output: number;
  /** Levels detected on the step's input (levels steps). */
  levels?: { value: number; count: number }[];
  /** Per-bin statistics on the step's input (bin steps). */
  bins?: BinStat[];
  note?: string;
}

export interface CollectionResult {
  ds: TireDataset;
  reports: StepReport[];
  /** One mask per source (length sources[i].n): 1 where that sample is in the output. */
  kept: Uint8Array[];
  /** What the steps started from: the tagged single source, or the concatenated input. */
  input: TireDataset;
}

export function defaultStep(kind: CollectionStep["kind"], id: string): CollectionStep {
  switch (kind) {
    case "range":
      return { id, kind, enabled: true, channel: "SA", min: -12 * DEG, max: 12 * DEG, minOn: true, maxOn: true, mode: "include" };
    case "samples":
      return { id, kind, enabled: true, by: "time", mode: "include", ranges: [], source: null };
    case "sweep":
      return { id, kind, enabled: true, keep: ["lateral"], pureKappa: 0.02, pureAlpha: 1 * DEG };
    case "levels":
      return { id, kind, enabled: true, channel: "FZ", bins: [], keep: null, dropBetween: true };
    case "smooth":
      return { id, kind, enabled: true, channels: ["FX", "FY", "MZ"], window: 5 };
    case "decimate":
      return { id, kind, enabled: true, every: 2 };
  }
}

export const STEP_LABEL: Record<CollectionStep["kind"], string> = {
  range: "Clip by variable",
  samples: "Sample range",
  sweep: "Sweep type",
  levels: "Bin",
  smooth: "Smooth",
  decimate: "Decimate",
};

function tagSource(s: TireDataset, i: number): TireDataset {
  const pos = new Int32Array(s.n);
  for (let j = 0; j < s.n; j++) pos[j] = j;
  return { ...s, origin: { src: new Uint16Array(s.n).fill(i), pos } };
}

/** The data a processed set starts from: one source as is (origin src 0, pos 0…n−1); several appended and renumbered. */
export function buildInput(sources: TireDataset[], name: string, opts?: { renumber?: boolean }): TireDataset {
  if (sources.length === 1) return { ...tagSource(sources[0], 0), name };
  return concatDatasets(sources.map(tagSource), name, opts?.renumber ? { renumber: true } : undefined);
}

function runSteps(start: TireDataset, steps: CollectionStep[], srcKeys?: string[]): { ds: TireDataset; reports: StepReport[] } {
  let ds = start;
  const reports: StepReport[] = [];
  for (const step of steps) {
    const n0 = ds.n;
    if (!step.enabled) {
      reports.push({ stepId: step.id, input: n0, output: n0, note: "off" });
      continue;
    }
    const r = applyStep(ds, step, srcKeys);
    ds = r.ds;
    reports.push({ stepId: step.id, input: n0, output: ds.n, ...(r.levels ? { levels: r.levels } : {}), ...(r.bins ? { bins: r.bins } : {}), ...(r.note ? { note: r.note } : {}) });
  }
  return { ds, reports };
}

/** Run steps over one input. kept: mask over `input` (1 = in the output). Input must carry origin pos 0…n−1 (buildInput does).
 *  Without an origin it is assigned (src 0, pos 0…n−1). Without srcKeys the samples step's source filter is ignored. */
export function applySteps(input: TireDataset, steps: CollectionStep[], srcKeys?: string[]): { ds: TireDataset; reports: StepReport[]; kept: Uint8Array } {
  const { ds, reports } = runSteps(input.origin ? input : tagSource(input, 0), steps, srcKeys);
  const kept = new Uint8Array(input.n);
  const o = ds.origin;
  if (o) for (let i = 0; i < ds.n; i++) kept[o.pos[i]] = 1;
  return { ds, reports, kept };
}

/** Run a recipe over its source runs. `keys[i]` identifies `sources[i]` (default String(i)).
 *  With `renumber` (and several sources) the sources are appended into one renumbered input and `kept` has one mask. */
export function applyCollection(sources: TireDataset[], steps: CollectionStep[], name = "Collection", keys?: string[], opts?: { renumber?: boolean }): CollectionResult {
  const srcKeys = sources.map((_, i) => keys?.[i] ?? String(i));
  if (opts?.renumber && sources.length > 1) {
    const input = buildInput(sources, name, { renumber: true });
    const r = applySteps(input, steps);
    return { ds: { ...r.ds, name }, reports: r.reports, kept: [r.kept], input };
  }
  const input = buildInput(sources, name);
  // Several un-renumbered sources keep per-source positions in origin.
  const { ds, reports } = runSteps(input, steps, srcKeys);
  const kept = sources.map((s) => new Uint8Array(s.n));
  const o = ds.origin;
  if (o) for (let i = 0; i < ds.n; i++) kept[o.src[i]][o.pos[i]] = 1;
  return { ds: { ...ds, name }, reports, kept, input };
}

function keepWhere(ds: TireDataset, pred: (i: number) => boolean): TireDataset {
  const idx: number[] = [];
  for (let i = 0; i < ds.n; i++) if (pred(i)) idx.push(i);
  return idx.length === ds.n ? ds : subset(ds, idx, ds.name);
}

function applyStep(ds: TireDataset, step: CollectionStep, srcKeys?: string[]): { ds: TireDataset; levels?: StepReport["levels"]; bins?: BinStat[]; note?: string } {
  switch (step.kind) {
    case "range": {
      const x = channelData(ds, step.channel);
      if (!x) return { ds, note: `no ${step.channel} channel` };
      const lo = (step.minOn ?? step.min !== null) && step.min !== null ? step.min : null;
      const hi = (step.maxOn ?? step.max !== null) && step.max !== null ? step.max : null;
      if (lo === null && hi === null) return { ds, note: "no limits set" };
      const l = lo ?? -Infinity;
      const h = hi ?? Infinity;
      if (step.mode === "exclude") return { ds: keepWhere(ds, (i) => !(x[i] >= l && x[i] <= h)) };
      return { ds: keepWhere(ds, (i) => x[i] >= l && x[i] <= h) };
    }
    case "samples": {
      if (!step.ranges.length) return { ds, note: "no ranges" };
      let v: ArrayLike<number> | undefined;
      if (step.by === "time") {
        v = ds.ch.ET;
        if (!v) return { ds, note: "no time channel" };
      }
      const target = step.source === null || !srcKeys ? null : srcKeys.map((k) => k === step.source);
      const include = step.mode === "include";
      return {
        ds: keepWhere(ds, (i) => {
          if (target && !target[ds.origin ? ds.origin.src[i] : 0]) return true;
          const x = v ? v[i] : ds.row ? ds.row[i] : i;
          let inAny = false;
          for (const r of step.ranges) {
            if ((r.from === null || x >= r.from) && (r.to === null || x <= r.to)) {
              inAny = true;
              break;
            }
          }
          return include ? inAny : !inAny;
        }),
      };
    }
    case "sweep": {
      const SA = ds.ch.SA;
      const SL = ds.ch.SL;
      const want = new Set(step.keep);
      return {
        ds: keepWhere(ds, (i) => {
          const k = SL ? Math.abs(SL[i]) : 0;
          const a = SA ? Math.abs(SA[i]) : 0;
          const kind: SweepKind = k <= step.pureKappa ? "lateral" : a <= step.pureAlpha ? "longitudinal" : "combined";
          return want.has(kind);
        }),
      };
    }
    case "levels": {
      if (step.bins) {
        const v = channelData(ds, step.channel);
        if (!v) return { ds, note: `no ${step.channel} channel` };
        if (!step.bins.length) return { ds, note: "no bins set" };
        const bins = binStats(v, step.bins, ds.ch.ET);
        const labels = binLabels(v, step.bins);
        const keepSet = step.keep ? new Set(step.keep) : null;
        if (!keepSet && !step.dropBetween) return { ds, bins };
        return { ds: keepWhere(ds, (i) => (labels[i] < 0 ? !step.dropBetween : !keepSet || keepSet.has(labels[i]))), bins };
      }
      if (step.channel !== "FZ" && step.channel !== "IA" && step.channel !== "P" && step.channel !== "V") return { ds, note: "no bins set" };
      const x = ds.ch[step.channel];
      if (!x) return { ds, note: `no ${step.channel} channel` };
      // Stricter than condition detection: a set point a collection can pick must
      // hold real data, not the ramp between two loads.
      const lv = clusterLevels(x, { ...LEVEL_DEFAULTS[step.channel]!, minFraction: 0.04 });
      const levels = lv.levels.map((value, k) => ({ value, count: lv.counts[k] }));
      let keepLabel: Set<number> | null = null;
      if (step.keep) {
        keepLabel = new Set();
        const tol = LEVEL_DEFAULTS[step.channel]!.tol / 2;
        for (const want of step.keep) {
          let best = -1;
          let bd = Infinity;
          lv.levels.forEach((l, k) => {
            if (Math.abs(l - want) < bd) {
              bd = Math.abs(l - want);
              best = k;
            }
          });
          if (best >= 0 && bd <= tol) keepLabel.add(best);
        }
      }
      if (!keepLabel && !step.dropBetween) return { ds, levels };
      return {
        ds: keepWhere(ds, (i) => {
          const l = lv.labels[i];
          if (l < 0) return false;
          return keepLabel ? keepLabel.has(l) : true;
        }),
        levels,
      };
    }
    case "smooth": {
      const w = Math.max(1, Math.round(step.window));
      if (w <= 1) return { ds };
      const ch = { ...ds.ch };
      for (const c of step.channels) {
        const x = ch[c];
        if (x) ch[c] = movingAverage(x, w);
      }
      return { ds: { ...ds, ch } };
    }
    case "decimate": {
      const n = Math.max(1, Math.round(step.every));
      return { ds: n <= 1 ? ds : keepWhere(ds, (i) => i % n === 0) };
    }
  }
}
