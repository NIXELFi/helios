// Derived data, memoised on object identity: project updates are immutable,
// so an item object that didn't change still hits the cache.

import { applySteps, buildDataset, buildInput, detectConditions, extraRef, type CollectionResult, type Conditions, type StepReport, type TireDataset } from "@helios/tire-core";
import { appliedOf, type CollectionItem, type DatasetItem, type TireProject } from "./types";

// Keyed on the inputs that shape the data (raw table, mapping, convention), so
// display-only edits (the log view) never rebuild it.
const dsCache = new WeakMap<DatasetItem["raw"], { mapping: DatasetItem["mapping"]; convention: string; name: string; ds: TireDataset }>();
const condCache = new WeakMap<TireDataset, Conditions>();
/** One processed data set stage: its input, output, per-step reports and the kept mask over `input`. */
export interface Processed {
  input: TireDataset;
  ds: TireDataset;
  reports: StepReport[];
  kept: Uint8Array;
}
interface SrcRef {
  id: string;
  kind: "dataset" | "collection";
  name: string;
  ds: TireDataset;
}
type Stage = { steps: CollectionItem["steps"]; name: string; input: TireDataset; keys: string[]; result: Processed };
const inputCache = new Map<string, { srcs: TireDataset[]; name: string; input: TireDataset }>();
const committedCache = new Map<string, Stage>();
const previewCache = new Map<string, Stage>();
const keysOf = new WeakMap<Processed, string[]>();
const lensCache = new WeakMap<Processed, number[]>();

export function datasetOf(item: DatasetItem): TireDataset {
  const hit = dsCache.get(item.raw);
  if (hit && hit.mapping === item.mapping && hit.convention === item.convention && hit.name === item.name) return hit.ds;
  const ds = buildDataset(item.raw, item.mapping, item.convention, item.name);
  dsCache.set(item.raw, { mapping: item.mapping, convention: item.convention, name: item.name, ds });
  return ds;
}

export function conditionsOf(ds: TireDataset): Conditions {
  let c = condCache.get(ds);
  if (!c) {
    c = detectConditions(ds);
    condCache.set(ds, c);
  }
  return c;
}

const sameList = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Resolved sources of a processed set: data sets (non-empty) and processed sets (committed output). Unknown ids and cycles are skipped. */
function resolveSources(p: TireProject, coll: CollectionItem, visiting: Set<string>): SrcRef[] {
  const out: SrcRef[] = [];
  const seen = new Set<string>();
  for (const id of coll.sources) {
    if (seen.has(id)) continue;
    const d = p.datasets.find((x) => x.id === id);
    if (d) {
      if (d.raw.columns.length === 0) continue;
      seen.add(id);
      out.push({ id, kind: "dataset", name: d.name, ds: datasetOf(d) });
      continue;
    }
    const c = p.collections.find((x) => x.id === id);
    if (!c || c.id === coll.id || visiting.has(c.id)) continue;
    const r = committed(p, c, visiting);
    if (!r || r.ds.n === 0) continue;
    seen.add(id);
    out.push({ id, kind: "collection", name: c.name, ds: r.ds });
  }
  return out;
}

function inputFrom(coll: CollectionItem, srcs: SrcRef[]): TireDataset | null {
  if (srcs.length === 0) return null;
  const list = srcs.map((s) => s.ds);
  const hit = inputCache.get(coll.id);
  if (hit && hit.name === coll.name && sameList(hit.srcs, list)) return hit.input;
  const input = srcs.length === 1 ? buildInput(list, coll.name) : buildInput(list, coll.name, { renumber: true });
  inputCache.set(coll.id, { srcs: list, name: coll.name, input });
  return input;
}

function committed(p: TireProject, coll: CollectionItem, visiting: Set<string>): Processed | null {
  const v = new Set(visiting).add(coll.id);
  const srcs = resolveSources(p, coll, v);
  const input = inputFrom(coll, srcs);
  if (!input) return null;
  const steps = coll.steps.slice(0, appliedOf(coll));
  const keys = srcs.map((s) => s.id);
  const hit = committedCache.get(coll.id);
  if (hit && hit.input === input && hit.name === coll.name && sameList(hit.steps, steps) && sameList(hit.keys, keys)) return hit.result;
  const r = applySteps(input, steps, keys);
  const result: Processed = { input, ds: r.ds, reports: r.reports, kept: r.kept };
  lensCache.set(result, srcs.map((s) => s.ds.n));
  committedCache.set(coll.id, { steps, name: coll.name, input, keys, result });
  keysOf.set(result, keys);
  return result;
}

/** The input a processed set starts from (its sources appended), or null when it has no usable source. */
export function inputOf(p: TireProject, coll: CollectionItem): TireDataset | null {
  return inputFrom(coll, resolveSources(p, coll, new Set([coll.id])));
}

/** What fits, plots and reports see: the committed steps applied to the input. */
export function committedOf(p: TireProject, coll: CollectionItem): Processed | null {
  return committed(p, coll, new Set());
}

/** The queued steps applied to the committed output (`kept` is a mask over the committed `ds`); null when nothing is queued. */
export function previewOf(p: TireProject, coll: CollectionItem): Processed | null {
  const queued = coll.steps.slice(appliedOf(coll));
  if (!queued.length) return null;
  const c = committed(p, coll, new Set());
  if (!c) return null;
  const hit = previewCache.get(coll.id);
  if (hit && hit.input === c.ds && hit.name === coll.name && sameList(hit.steps, queued)) return hit.result;
  const r = applySteps(c.ds, queued, keysOf.get(c));
  // `applySteps` masks by origin position over its input; here the input is the committed output, whose positions refer to the original input.
  const kept = new Uint8Array(c.ds.n);
  const o = c.ds.origin;
  const ro = r.ds.origin;
  if (o && ro) {
    const at = new Int32Array(c.input.n).fill(-1);
    for (let i = 0; i < c.ds.n; i++) at[o.pos[i]] = i;
    for (let j = 0; j < r.ds.n; j++) {
      const i = at[ro.pos[j]];
      if (i >= 0) kept[i] = 1;
    }
  } else kept.fill(1, 0, r.ds.n);
  const result: Processed = { input: c.ds, ds: r.ds, reports: r.reports, kept };
  previewCache.set(coll.id, { steps: queued, name: coll.name, input: c.ds, keys: keysOf.get(c) ?? [], result });
  return result;
}

/** A processed set's committed output shaped as a CollectionResult (`kept` split per source, in source order), or null when it has no usable sources. */
export function collectionOf(p: TireProject, coll: CollectionItem): CollectionResult | null {
  const r = committedOf(p, coll);
  if (!r) return null;
  const lens = lensCache.get(r) ?? [r.input.n];
  const hit = collResultCache.get(r);
  if (hit) return hit;
  const kept: Uint8Array[] = [];
  let at = 0;
  for (const n of lens) {
    kept.push(r.kept.subarray(at, at + n));
    at += n;
  }
  const res: CollectionResult = { ds: r.ds, reports: r.reports, kept, input: r.input };
  collResultCache.set(r, res);
  return res;
}
const collResultCache = new WeakMap<Processed, CollectionResult>();

export function collectionData(p: TireProject, id: string | null | undefined): { ds: TireDataset; cond: Conditions } | null {
  const coll = id ? p.collections.find((c) => c.id === id) : undefined;
  if (!coll) return null;
  const r = committedOf(p, coll);
  if (!r || r.ds.n === 0) return null;
  return { ds: r.ds, cond: conditionsOf(r.ds) };
}

/** The sources a processed set reads (data sets and processed sets), in append order. */
export function collectionSources(p: TireProject, coll: CollectionItem): { id: string; kind: "dataset" | "collection"; name: string }[] {
  return resolveSources(p, coll, new Set([coll.id])).map(({ id, kind, name }) => ({ id, kind, name }));
}

/** True when `candidateId` is `collId` or (transitively) reads it: using it as a source of `collId` would form a cycle. */
export function dependsOn(p: TireProject, collId: string, candidateId: string): boolean {
  const seen = new Set<string>();
  const walk = (id: string): boolean => {
    if (id === collId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const c = p.collections.find((x) => x.id === id);
    return !!c && c.sources.some(walk);
  };
  return walk(candidateId);
}

/** File units of the raw columns a processed set can see: its sources walked down to data sets (first definition of a name wins). */
export function unitsOf(p: TireProject, coll: CollectionItem): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Set<string>([coll.id]);
  const walk = (ids: string[]) => {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const d = p.datasets.find((x) => x.id === id);
      if (d) {
        for (const c of d.raw.columns) {
          const ref = extraRef(c.name);
          if (!(ref in out)) out[ref] = c.unit;
        }
        continue;
      }
      const c = p.collections.find((x) => x.id === id);
      if (c) walk(c.sources);
    }
  };
  walk(coll.sources);
  return out;
}
