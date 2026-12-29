// Everything a user can do to a project. Each action is one `mutate` call, so
// each lands in the changelog with a plain-language summary.

import {
  autoMap,
  applySteps,
  guessConvention,
  newModel,
  STAGES,
  STEP_LABEL,
  stageParams,
  VARIANT_LABEL,
  type CollectionStep,
  type MfVariant,
  type RawTable,
  type TireModel,
} from "@helios/tire-core";
import { collectionSources, committedOf, dependsOn, inputOf } from "./cache";
import { toast } from "../host";
import { base, findItem, getProject, getUi, itemsOf, mutate, mutateQuiet, patchItem, refOf, select, uniqueName, uid, addItem, type ItemRef } from "./store";
import type { MeshCamera } from "../charts/plotSpec";
import type { CompareItem, PlotStyle, TraceView } from "./types";
import { defaultCustom } from "../lib/customPlot";

export { defaultCustom };
import type { BlockKind, ProjectTree, CollectionItem, DatasetItem, FitItem, FitStep, ModelItem, PlotItem, PlotKind, ProjectMeta, TireProject } from "./types";
import { appliedOf, KIND_LABEL, LIST_KEY, SECTION_LABEL, treeOf } from "./types";

/** Series colours: the new look's trace tokens. */
export const MODEL_COLORS = ["--nx-tr-speed", "--nx-tr-brake", "--nx-tr-aps", "--nx-tr-tps", "--nx-tr-damper", "--nx-tr-rpm", "--nx-tr-lat", "--nx-tr-steer"];

// ── project ────────────────────────────────────────────────────────────────

export function editMeta(patch: Partial<ProjectMeta>): void {
  mutate({ kind: "edit", item: null, fields: Object.keys(patch).map(metaLabel) }, (p) => ({ ...p, meta: { ...p.meta, ...patch } }));
}

function metaLabel(k: string): string {
  return ({ testSource: "test source", vehicle: "vehicle" } as Record<string, string>)[k] ?? k;
}

// ── generic item ops ───────────────────────────────────────────────────────

/** An item under another name; a model carries it inside too, for its .tir file. */
const named = <T extends { name: string }>(kind: BlockKind, x: T, name: string): T =>
  kind === "model" ? { ...x, name, model: { ...(x as unknown as ModelItem).model, name } } : { ...x, name };

export function renameItem(kind: BlockKind, id: string, name: string): void {
  const it = findItem(getProject(), kind, id);
  if (!it || !name.trim() || it.name === name.trim()) return;
  mutate({ kind: "edit", item: { kind, id, name: name.trim() }, summary: `Renamed ${KIND_LABEL[kind].toLowerCase()} “${it.name}” to “${name.trim()}”` }, (p) =>
    patchItem(p, kind, id, (x) => named(kind, x, name.trim())),
  );
}

export function setNotes(kind: BlockKind, id: string, notes: string): void {
  const it = findItem(getProject(), kind, id);
  if (!it || it.notes === notes) return;
  mutate({ kind: "edit", item: refOf(kind, it), fields: ["notes"] }, (p) => patchItem(p, kind, id, (x) => ({ ...x, notes })));
}

/** Items that reference this one. */
export function usedBy(p: TireProject, kind: BlockKind, id: string): ItemRef[] {
  const out: ItemRef[] = [];
  if (kind === "dataset" || kind === "collection") for (const c of p.collections) if (c.sources.includes(id)) out.push(refOf("collection", c));
  if (kind === "collection") {
    for (const f of p.fits) if (f.steps.some((s) => s.collectionId === id)) out.push(refOf("fit", f));
    for (const pl of p.plots) if (pl.collectionIds.includes(id)) out.push(refOf("plot", pl));
  }
  if (kind === "dataset") for (const pl of p.plots) if (pl.datasetIds?.includes(id)) out.push(refOf("plot", pl));
  if (kind === "model") {
    for (const f of p.fits) if (f.startModelId === id || f.outputModelId === id) out.push(refOf("fit", f));
    for (const pl of p.plots) if (pl.modelIds.includes(id)) out.push(refOf("plot", pl));
  }
  if (kind === "plot") for (const c of p.compares) if (c.plotIds.includes(id)) out.push(refOf("compare", c));
  return out;
}

/** Items this one references. */
export function uses(p: TireProject, kind: BlockKind, id: string): ItemRef[] {
  const out: ItemRef[] = [];
  const push = (k: BlockKind, xid: string | null | undefined) => {
    const it = findItem(p, k, xid);
    if (it && !out.some((r) => r.id === it.id)) out.push(refOf(k, it));
  };
  if (kind === "collection") findItem(p, "collection", id)?.sources.forEach((s) => (findItem(p, "dataset", s) ? push("dataset", s) : push("collection", s)));
  if (kind === "fit") {
    const f = findItem(p, "fit", id);
    if (f) {
      push("model", f.startModelId);
      push("model", f.outputModelId);
      f.steps.forEach((s) => push("collection", s.collectionId));
    }
  }
  if (kind === "plot") {
    const pl = findItem(p, "plot", id);
    pl?.modelIds.forEach((m) => push("model", m));
    pl?.collectionIds.forEach((c) => push("collection", c));
    pl?.datasetIds?.forEach((d) => push("dataset", d));
  }
  if (kind === "compare") findItem(p, "compare", id)?.plotIds.forEach((x) => push("plot", x));
  return out;
}

/** Remove items (all of one kind) and every reference to them, plus their tree placement. */
function removeItems(p: TireProject, kind: BlockKind, ids: string[]): TireProject {
  const gone = new Set(ids);
  const key = LIST_KEY[kind];
  let next: TireProject = { ...p, [key]: (p[key] as { id: string }[]).filter((x) => !gone.has(x.id)) };
  next = {
    ...next,
    collections: next.collections.map((c) => (c.sources.some((s) => gone.has(s)) ? { ...c, sources: c.sources.filter((s) => !gone.has(s)), rev: c.rev + 1 } : c)),
    fits: next.fits.map((f) =>
      (f.startModelId && gone.has(f.startModelId)) || (f.outputModelId && gone.has(f.outputModelId)) || f.steps.some((s) => s.collectionId && gone.has(s.collectionId))
        ? {
            ...f,
            startModelId: f.startModelId && gone.has(f.startModelId) ? null : f.startModelId,
            outputModelId: f.outputModelId && gone.has(f.outputModelId) ? null : f.outputModelId,
            steps: f.steps.map((s) => (s.collectionId && gone.has(s.collectionId) ? { ...s, collectionId: null } : s)),
          }
        : f,
    ),
    plots: next.plots.map((pl) =>
      pl.modelIds.some((m) => gone.has(m)) || pl.collectionIds.some((c) => gone.has(c)) || pl.datasetIds?.some((d) => gone.has(d))
        ? { ...pl, modelIds: pl.modelIds.filter((m) => !gone.has(m)), collectionIds: pl.collectionIds.filter((c) => !gone.has(c)), datasetIds: pl.datasetIds?.filter((d) => !gone.has(d)) }
        : pl,
    ),
    compares: next.compares.map((c) => (c.plotIds.some((x) => gone.has(x)) ? { ...c, plotIds: c.plotIds.filter((x) => !gone.has(x)) } : c)),
  };
  if (next.tree && ids.some((i) => i in next.tree!.place)) {
    const place = { ...next.tree.place };
    for (const i of ids) delete place[i];
    next = { ...next, tree: { ...next.tree, place } };
  }
  return next;
}

export function deleteItem(kind: BlockKind, id: string): void {
  const p0 = getProject();
  const it = findItem(p0, kind, id);
  if (!it) return;
  const refs = usedBy(p0, kind, id);
  mutate(
    {
      kind: "delete",
      item: refOf(kind, it),
      summary: `Deleted ${KIND_LABEL[kind].toLowerCase()} “${it.name}”${refs.length ? ` (removed from ${refs.map((r) => r.name).join(", ")})` : ""}`,
    },
    (p) => removeItems(p, kind, [id]),
  );
  select({ kind: "project" });
}

export function duplicateItem(kind: BlockKind, id: string): void {
  const p0 = getProject();
  const it = findItem(p0, kind, id);
  if (!it) return;
  const name = uniqueName(itemsOf(p0, kind), `${it.name} copy`);
  const copy = named(kind, { ...structuredClone(it), ...base(uid(kind.slice(0, 3)), name) }, name);
  if (kind === "model") (copy as ModelItem).color = nextColor(p0);
  if (kind === "fit") Object.assign(copy, { outputModelId: null, lastRun: null });
  mutate({ kind: "add", item: refOf(kind, copy), summary: `Duplicated ${KIND_LABEL[kind].toLowerCase()} “${it.name}” as “${copy.name}”` }, (p) =>
    withPlace(addItem(p, kind, copy as never), copy.id, treeOf(p).place[id]),
  );
  select({ kind, id: copy.id });
}

// ── data sets ──────────────────────────────────────────────────────────────

export function addDataset(file: string, raw: RawTable): DatasetItem {
  const p0 = getProject();
  const mapping = autoMap(raw);
  const stem = file.replace(/\.[^.]+$/, "");
  const item: DatasetItem = {
    ...base(uid("dat"), uniqueName(p0.datasets, stem)),
    file,
    raw,
    mapping,
    convention: guessConvention(raw, mapping),
    rev: 0,
  };
  const n = raw.columns[0]?.data.length ?? 0;
  mutate({ kind: "import", item: refOf("dataset", item), summary: `Imported ${file} (${n.toLocaleString()} samples, ${raw.columns.length} channels)` }, (p) =>
    addItem(p, "dataset", item),
  );
  select({ kind: "dataset", id: item.id });
  return item;
}

export function updateDataset(id: string, patch: Partial<Pick<DatasetItem, "mapping" | "convention">>, fields: string[]): void {
  const it = findItem(getProject(), "dataset", id);
  if (!it) return;
  mutate({ kind: "edit", item: refOf("dataset", it), fields }, (p) => patchItem(p, "dataset", id, (d) => ({ ...d, ...patch, rev: d.rev + 1 })));
}

// ── processed data sets (kind "collection") ────────────────────────────────

const pts = (n: number) => n.toLocaleString();

function sourceName(p: TireProject, id: string): string | null {
  return (findItem(p, "dataset", id) ?? findItem(p, "collection", id))?.name ?? null;
}

function defaultProcessedName(p: TireProject, sourceIds: string[]): string {
  const names = sourceIds.map((i) => sourceName(p, i)).filter((n): n is string => !!n);
  if (names.length === 0) return "Processed data set";
  if (names.length === 1) return `${names[0]} · processed`;
  if (names.length === 2) return `${names[0]} + ${names[1]}`;
  return `${names[0]} + ${names.length - 1} more`;
}

/** Create a processed data set reading `sourceIds` (data sets and/or processed sets). */
export function newProcessed(sourceIds: string[], name?: string): CollectionItem {
  const p0 = getProject();
  const item: CollectionItem = {
    ...base(uid("col"), uniqueName(p0.collections, name ?? defaultProcessedName(p0, sourceIds))),
    sources: sourceIds,
    steps: [],
    applied: 0,
    mode: "step",
    rev: 0,
  };
  const from = sourceIds.map((i) => sourceName(p0, i)).filter((n): n is string => !!n);
  mutate({ kind: "add", item: refOf("collection", item), summary: `Created processed data set “${item.name}”${from.length ? ` from ${from.join(", ")}` : ""}` }, (p) => addItem(p, "collection", item));
  select({ kind: "collection", id: item.id });
  return item;
}

/** @deprecated use newProcessed */
export const newCollection = (sourceIds: string[], name?: string, steps?: CollectionStep[]): CollectionItem => {
  const it = newProcessed(sourceIds, name);
  if (steps?.length) {
    mutateQuiet((p) => patchItem(p, "collection", it.id, (c) => ({ ...c, steps, applied: steps.length })));
  }
  return it;
};

/** Combine processed / data sets into one processed data set (sidebar bulk action). */
export function combineProcessed(ids: string[]): CollectionItem {
  return newProcessed(ids);
}

export function editCollection(id: string, fn: (c: CollectionItem) => CollectionItem, fields: string[]): void {
  const it = findItem(getProject(), "collection", id);
  if (!it) return;
  mutate({ kind: "edit", item: refOf("collection", it), fields }, (p) => patchItem(p, "collection", id, (c) => ({ ...fn(c), rev: c.rev + 1 })));
}

const bump = (c: CollectionItem, patch: Partial<CollectionItem>): CollectionItem => ({ ...c, ...patch, rev: c.rev + 1 });

/** Point count after running `steps` over the input (honours per-source filters), or null with no usable source. */
function countAfter(p: TireProject, c: CollectionItem, steps: CollectionStep[]): number | null {
  const input = inputOf(p, c);
  if (!input) return null;
  return applySteps(input, steps, collectionSources(p, c).map((s) => s.id)).ds.n;
}

/** Add a step and commit it at once (inserted after the committed steps, before any queued ones). */
export function commitStep(id: string, step: CollectionStep): void {
  const p0 = getProject();
  const it = findItem(p0, "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  const before = committedOf(p0, it)?.ds.n;
  const after = countAfter(p0, it, [...it.steps.slice(0, k), step]);
  const counts = before !== undefined && after !== null ? `: ${pts(before)} → ${pts(after)} points` : "";
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Applied ${STEP_LABEL[step.kind]} to “${it.name}”${counts}` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { steps: [...c.steps.slice(0, k), step, ...c.steps.slice(k)], applied: k + 1 })),
  );
}

/** Add a step to the end of the queue (not yet seen by fits and plots). */
export function queueStep(id: string, step: CollectionStep): void {
  const it = findItem(getProject(), "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Queued ${STEP_LABEL[step.kind]} on “${it.name}”` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { steps: [...c.steps, step], applied: k })),
  );
}

/** Commit every queued step. */
export function applyQueued(id: string): void {
  const p0 = getProject();
  const it = findItem(p0, "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  const n = it.steps.length - k;
  if (n <= 0) return;
  const before = committedOf(p0, it)?.ds.n;
  const after = countAfter(p0, it, it.steps);
  const counts = before !== undefined && after !== null ? `: ${pts(before)} → ${pts(after)} points` : "";
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Applied ${n} queued step${n === 1 ? "" : "s"} to “${it.name}”${counts}` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { applied: c.steps.length })),
  );
}

/** Drop every queued step. */
export function discardQueued(id: string): void {
  const it = findItem(getProject(), "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  const n = it.steps.length - k;
  if (n <= 0) return;
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Discarded ${n} queued step${n === 1 ? "" : "s"} on “${it.name}”` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { steps: c.steps.slice(0, k), applied: k })),
  );
}

/** Move the last committed step back to the front of the queue. */
export function undoLast(id: string): void {
  const it = findItem(getProject(), "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  if (k <= 0) return;
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Moved ${STEP_LABEL[it.steps[k - 1].kind]} back to the queue on “${it.name}”` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { applied: k - 1 })),
  );
}

/** Edit one step in place; `what` names the change for the changelog (e.g. "Bin ranges"). */
export function updateStep(id: string, stepId: string, patch: Partial<CollectionStep>, what: string): void {
  const it = findItem(getProject(), "collection", id);
  if (!it || !it.steps.some((s) => s.id === stepId)) return;
  mutate({ kind: "edit", item: refOf("collection", it), fields: [what] }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { steps: c.steps.map((s) => (s.id === stepId ? ({ ...s, ...patch } as CollectionStep) : s)) })),
  );
}

export function removeStep(id: string, stepId: string): void {
  const it = findItem(getProject(), "collection", id);
  const at = it ? it.steps.findIndex((s) => s.id === stepId) : -1;
  if (!it || at < 0) return;
  const k = appliedOf(it);
  mutate({ kind: "edit", item: refOf("collection", it), summary: `Removed ${STEP_LABEL[it.steps[at].kind]} from “${it.name}”` }, (p) =>
    patchItem(p, "collection", id, (c) => bump(c, { steps: c.steps.filter((s) => s.id !== stepId), applied: at < k ? k - 1 : k })),
  );
}

/** Reorder within the queued part only (indices are positions in `steps`). */
export function moveQueued(id: string, from: number, to: number): void {
  const it = findItem(getProject(), "collection", id);
  if (!it) return;
  const k = appliedOf(it);
  const last = it.steps.length - 1;
  if (from < k || to < k || from > last || to > last || from === to) return;
  mutate({ kind: "edit", item: refOf("collection", it), fields: ["queue order"] }, (p) =>
    patchItem(p, "collection", id, (c) => {
      const steps = c.steps.slice();
      const [m] = steps.splice(from, 1);
      steps.splice(to, 0, m);
      return bump(c, { steps });
    }),
  );
}

/** What a tool's primary button does. Display state: not logged. */
export function setProcessMode(id: string, mode: "step" | "queue"): void {
  mutateQuiet((p) => patchItem(p, "collection", id, (c) => ({ ...c, mode })));
}

/** Replace the sources; any source that would form a cycle is refused. */
export function setSources(id: string, sources: string[]): void {
  const p0 = getProject();
  const it = findItem(p0, "collection", id);
  if (!it) return;
  const bad = sources.find((s) => dependsOn(p0, id, s));
  if (bad) {
    toast(`“${sourceName(p0, bad) ?? "That data"}” already reads this processed data set`, "warn");
    return;
  }
  if (sources.length === it.sources.length && sources.every((s, i) => s === it.sources[i])) return;
  mutate({ kind: "edit", item: refOf("collection", it), fields: ["sources"] }, (p) => patchItem(p, "collection", id, (c) => bump(c, { sources })));
}

/** One new processed data set per part (each reads `id` and applies one committed step), in a new folder. One changelog entry. */
export function splitProcessed(id: string, parts: { name: string; step: CollectionStep }[], folderName: string): string[] {
  const p0 = getProject();
  const it = findItem(p0, "collection", id);
  if (!it || !parts.length) return [];
  const t0 = treeOf(p0);
  const parent = t0.place[id] ?? null;
  const fname = folderName.trim() || "Split";
  const folder = {
    id: uid("fld"),
    kind: "collection" as BlockKind,
    name: uniqueName(t0.folders.filter((x) => x.parent === parent && x.kind === "collection"), fname),
    parent,
  };
  const taken: { name: string }[] = [...p0.collections];
  const items: CollectionItem[] = parts.map((part) => {
    const name = uniqueName(taken, part.name.trim() || `${it.name} part`);
    taken.push({ name });
    return { ...base(uid("col"), name), sources: [id], steps: [part.step], applied: 1, mode: "step" as const, rev: 0 };
  });
  mutate({ kind: "add", item: null, summary: `Split “${it.name}” into ${items.length} processed data sets (${folder.name})` }, (p) => {
    let next = p;
    for (const c of items) next = addItem(next, "collection", c);
    return withTree(next, (t) => {
      const place = { ...t.place };
      for (const c of items) place[c.id] = folder.id;
      return { ...t, folders: [...t.folders, folder], place, collapsed: t.collapsed.filter((c) => c !== folder.parent && c !== "collection") };
    });
  });
  return items.map((c) => c.id);
}

// ── models ─────────────────────────────────────────────────────────────────

export function nextColor(p: TireProject): string {
  const used = new Set(p.models.map((m) => m.color));
  return MODEL_COLORS.find((c) => !used.has(c)) ?? MODEL_COLORS[p.models.length % MODEL_COLORS.length];
}

export function addModel(model: TireModel, origin: string, how: "add" | "import" = "add"): ModelItem {
  const p0 = getProject();
  const name = uniqueName(p0.models, model.name);
  const item: ModelItem = { ...base(uid("mdl"), name), model: { ...model, name }, origin, color: nextColor(p0) };
  mutate({ kind: how, item: refOf("model", item), summary: how === "import" ? `Imported model “${name}” (${origin})` : `Created model “${name}” (${origin})` }, (p) =>
    addItem(p, "model", item),
  );
  select({ kind: "model", id: item.id });
  return item;
}

export function newTemplateModel(variant: MfVariant): ModelItem {
  return addModel(newModel(variant, `New ${VARIANT_LABEL[variant]} tire`), `${VARIANT_LABEL[variant]} template`);
}

/** Replace a model's content. */
export function replaceModel(id: string, next: TireModel, change: { summary?: string; fields?: string[]; kind?: "edit" | "run" }): void {
  const it = findItem(getProject(), "model", id);
  if (!it) return;
  mutate({ kind: change.kind ?? "edit", item: refOf("model", it), summary: change.summary, fields: change.fields }, (p) =>
    patchItem(p, "model", id, (m) => ({ ...m, model: { ...next, name: m.name } })),
  );
}

export function setCoeffs(id: string, values: Record<string, number>): void {
  const it = findItem(getProject(), "model", id);
  if (!it) return;
  replaceModel(id, { ...it.model, coeffs: { ...it.model.coeffs, ...values } }, { fields: Object.keys(values) });
}

export function setVariant(id: string, variant: MfVariant): void {
  const it = findItem(getProject(), "model", id);
  if (!it || it.model.variant === variant) return;
  // The imported file's format name belongs to the variant it had.
  const { PROPERTY_FILE_FORMAT: _old, ...strings } = it.model.strings;
  replaceModel(id, { ...it.model, variant, strings }, { summary: `Changed model “${it.name}” to ${VARIANT_LABEL[variant]}` });
}

// ── fits ───────────────────────────────────────────────────────────────────

export function stepsFor(variant: MfVariant, collectionId: string | null): FitStep[] {
  return STAGES.filter((s) => stageParams(s, variant).length > 0).map((s) => ({
    id: uid("fs"),
    stageId: s.id,
    enabled: true,
    collectionId,
    only: null,
    locked: [],
    bounds: {},
  }));
}

export function newFit(startModelId: string | null, collectionId: string | null): FitItem {
  const p0 = getProject();
  const start = findItem(p0, "model", startModelId);
  const item: FitItem = {
    ...base(uid("fit"), uniqueName(p0.fits, start ? `Fit ${start.name}` : "Fit")),
    startModelId,
    outputModelId: null,
    steps: start ? stepsFor(start.model.variant, collectionId) : [],
    settings: { maxPoints: 3000, robust: 0, maxIter: 80, seed: true },
    lastRun: null,
  };
  mutate({ kind: "add", item: refOf("fit", item), summary: `Created fit “${item.name}”` }, (p) => addItem(p, "fit", item));
  select({ kind: "fit", id: item.id });
  return item;
}

export function editFit(id: string, fn: (f: FitItem) => FitItem, fields: string[]): void {
  const it = findItem(getProject(), "fit", id);
  if (!it) return;
  mutate({ kind: "edit", item: refOf("fit", it), fields }, (p) => patchItem(p, "fit", id, fn));
}

// ── plots ──────────────────────────────────────────────────────────────────

export function newPlot(kind: PlotKind, modelIds: string[], collectionIds: string[]): PlotItem {
  const p0 = getProject();
  const item: PlotItem = {
    ...base(uid("plt"), uniqueName(p0.plots, PLOT_LABEL[kind])),
    kind,
    modelIds,
    collectionIds,
    datasetIds: [],
    loads: [],
    camberDeg: 0,
    pressureKpa: 0,
    curves: { FZ: { vary: false, values: [] }, IA: { vary: false, values: [0] }, P: { vary: false, values: [] } },
    showData: true,
    tolPct: 10,
    otherSlip: 0,
    x: "SA",
    y: "FY",
    stiffness: "Kya",
    carpetOut: "Fy",
    userValues: true,
    looks: {},
    style: {},
    ...(kind === "custom" ? { custom: defaultCustom() } : {}),
  };
  mutate({ kind: "add", item: refOf("plot", item), summary: `Created plot “${item.name}”` }, (p) => addItem(p, "plot", item));
  select({ kind: "plot", id: item.id });
  return item;
}

export function editPlot(id: string, fn: (pl: PlotItem) => PlotItem, fields: string[]): void {
  const it = findItem(getProject(), "plot", id);
  if (!it) return;
  mutate({ kind: "edit", item: refOf("plot", it), fields }, (p) => patchItem(p, "plot", id, fn));
}

/** Merge a style patch into the plot's style; `what` names the change in the changelog ("legend", "series colour"). */
export function setPlotStyle(id: string, patch: Partial<PlotStyle>, what: string): void {
  editPlot(id, (pl) => ({ ...pl, style: { ...pl.style, ...patch } }), [what]);
}

/** Save a mesh plot's view. Display state: not logged. */
export function setPlotCamera(id: string, cam: MeshCamera | undefined): void {
  mutateQuiet((p) => patchItem(p, "plot", id, (pl) => ({ ...pl, style: { ...pl.style, camera: cam } })));
}

// ── comparisons ────────────────────────────────────────────────────────────

export function newCompare(plotIds: string[], name?: string): CompareItem {
  const p0 = getProject();
  const n = plotIds.length;
  const item: CompareItem = {
    ...base(uid("cmp"), name ?? uniqueName(p0.compares, "Comparison")),
    plotIds: [...plotIds],
    cols: n <= 1 ? 1 : n <= 4 ? 2 : 3,
    link: "none",
  };
  mutate({ kind: "add", item: refOf("compare", item), summary: `Created comparison “${item.name}” of ${n} plot${n === 1 ? "" : "s"}` }, (p) => addItem(p, "compare", item));
  select({ kind: "compare", id: item.id });
  return item;
}

export function editCompare(id: string, fn: (c: CompareItem) => CompareItem, fields: string[]): void {
  const it = findItem(getProject(), "compare", id);
  if (!it) return;
  mutate({ kind: "edit", item: refOf("compare", it), fields }, (p) => patchItem(p, "compare", id, fn));
}

export const PLOT_LABEL: Record<PlotKind, string> = {
  "fy-alpha": "Fy vs slip angle",
  "mz-alpha": "Mz vs slip angle",
  "fx-kappa": "Fx vs slip ratio",
  "fy-fx": "Friction ellipse",
  "mu-fz": "Friction vs load",
  "k-fz": "Stiffness vs load",
  carpet: "Carpet",
  channels: "Channels",
  custom: "Custom plot",
};

/** Store a fit run's outcome on the fit, as one "run" changelog entry. */
export function recordFitRun(id: string, outputModelId: string, run: import("./types").FitRun, summary: string): void {
  const it = findItem(getProject(), "fit", id);
  if (!it) return;
  mutate({ kind: "run", item: refOf("fit", it), summary }, (p) => patchItem(p, "fit", id, (f) => ({ ...f, outputModelId, lastRun: run })));
}

/** Log view settings for a data set or collection (not logged). */
export function setView(kind: "dataset" | "collection", id: string, view: TraceView): void {
  mutateQuiet((p) => patchItem(p, kind, id, (it) => ({ ...it, view })));
}

// ── project tree (folders, section names) ──────────────────────────────────

function withTree(p: TireProject, fn: (t: ProjectTree) => ProjectTree): TireProject {
  return { ...p, tree: fn(treeOf(p)) };
}

function withPlace(p: TireProject, id: string, folder: string | undefined | null): TireProject {
  if (!folder) return p;
  return withTree(p, (t) => ({ ...t, place: { ...t.place, [id]: folder } }));
}

/** Put items into a folder (or the section root when null), quietly: used after "new here". */
export function placeQuiet(ids: string[], folder: string | null): void {
  if (!ids.length) return;
  mutateQuiet((p) =>
    withTree(p, (t) => {
      const place = { ...t.place };
      for (const i of ids) {
        if (folder) place[i] = folder;
        else delete place[i];
      }
      return { ...t, place };
    }),
  );
}

/** Ids of a folder and every folder beneath it. */
export function folderTreeIds(t: ProjectTree, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const f of t.folders) if (f.parent === out[i]) out.push(f.id);
  return out;
}

/** Item ids inside a folder, recursively. */
export function folderItemIds(p: TireProject, folderId: string): string[] {
  const t = treeOf(p);
  const fids = new Set(folderTreeIds(t, folderId));
  return Object.keys(t.place).filter((i) => fids.has(t.place[i]));
}

export function sectionLabel(p: TireProject, kind: BlockKind): string {
  return treeOf(p).labels[kind] ?? SECTION_LABEL[kind];
}

export function addFolder(kind: BlockKind, parent: string | null, name = "New folder"): string {
  const p0 = getProject();
  const t = treeOf(p0);
  const f = { id: uid("fld"), kind, name: uniqueName(t.folders.filter((x) => x.parent === parent && x.kind === kind), name.trim() || "New folder"), parent };
  const where = parent ? t.folders.find((x) => x.id === parent)?.name : sectionLabel(p0, kind);
  mutate({ kind: "add", item: null, summary: `Created folder “${f.name}” in ${where ?? sectionLabel(p0, kind)}` }, (p) =>
    withTree(p, (tr) => ({ ...tr, folders: [...tr.folders, f], collapsed: parent ? tr.collapsed.filter((c) => c !== parent) : tr.collapsed.filter((c) => c !== kind) })),
  );
  return f.id;
}

export function renameFolder(id: string, name: string): void {
  const f = treeOf(getProject()).folders.find((x) => x.id === id);
  const n = name.trim();
  if (!f || !n || f.name === n) return;
  mutate({ kind: "edit", item: null, summary: `Renamed folder “${f.name}” to “${n}”` }, (p) => withTree(p, (t) => ({ ...t, folders: t.folders.map((x) => (x.id === id ? { ...x, name: n } : x)) })));
}

export function renameSection(kind: BlockKind, name: string): void {
  const p0 = getProject();
  const cur = sectionLabel(p0, kind);
  const n = name.trim();
  const next = !n || n === SECTION_LABEL[kind] ? null : n;
  if ((next ?? SECTION_LABEL[kind]) === cur) return;
  mutate({ kind: "edit", item: null, summary: next ? `Renamed section “${cur}” to “${next}”` : `Reset section “${cur}” to “${SECTION_LABEL[kind]}”` }, (p) =>
    withTree(p, (t) => {
      const labels = { ...t.labels };
      if (next) labels[kind] = next;
      else delete labels[kind];
      return { ...t, labels };
    }),
  );
}

export function deleteFolder(id: string, withItems: boolean): void {
  const p0 = getProject();
  const t0 = treeOf(p0);
  const f = t0.folders.find((x) => x.id === id);
  if (!f) return;
  const kind = f.kind;
  if (!withItems) {
    mutate({ kind: "delete", item: null, summary: `Deleted folder “${f.name}” (contents moved up)` }, (p) =>
      withTree(p, (t) => {
        const place = { ...t.place };
        for (const k of Object.keys(place)) {
          if (place[k] !== id) continue;
          if (f.parent) place[k] = f.parent;
          else delete place[k];
        }
        return {
          ...t,
          place,
          folders: t.folders.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: f.parent } : x)),
          collapsed: t.collapsed.filter((c) => c !== id),
        };
      }),
    );
    return;
  }
  const fids = new Set(folderTreeIds(t0, id));
  const ids = folderItemIds(p0, id);
  mutate(
    { kind: "delete", item: null, summary: `Deleted folder “${f.name}” with ${ids.length} ${ids.length === 1 ? KIND_LABEL[kind].toLowerCase() : `${KIND_LABEL[kind].toLowerCase()}s`}` },
    (p) => {
      const next = removeItems(p, kind, ids);
      return withTree(next, (t) => ({ ...t, folders: t.folders.filter((x) => !fids.has(x.id)), collapsed: t.collapsed.filter((c) => !fids.has(c)) }));
    },
  );
  const sel = getUi().selection;
  if ("id" in sel && ids.includes(sel.id)) select({ kind: "project" });
}

/** Move items and/or folders (of one kind) into a folder, or the section root when `folder` is null. */
export function moveTo(kind: BlockKind, ids: string[], folder: string | null): void {
  const p0 = getProject();
  const t0 = treeOf(p0);
  const target = folder ? t0.folders.find((x) => x.id === folder) : null;
  if (folder && (!target || target.kind !== kind)) return;
  const moveF: string[] = [];
  const moveI: string[] = [];
  for (const i of ids) {
    const fl = t0.folders.find((x) => x.id === i);
    if (fl) {
      if (fl.kind !== kind) continue;
      if (folder && folderTreeIds(t0, i).includes(folder)) continue; // into itself / a descendant
      if (fl.parent === folder) continue;
      moveF.push(i);
    } else if (findItem(p0, kind, i)) {
      if ((t0.place[i] ?? null) === folder) continue;
      moveI.push(i);
    }
  }
  const n = moveF.length + moveI.length;
  if (!n) return;
  const names = [...moveF.map((i) => t0.folders.find((x) => x.id === i)!.name), ...moveI.map((i) => findItem(p0, kind, i)!.name)];
  const what = n === 1 ? `“${names[0]}”` : `${n} entries`;
  mutate({ kind: "edit", item: null, summary: `Moved ${what} to ${target ? `“${target.name}”` : `${sectionLabel(p0, kind)} (top level)`}` }, (p) =>
    withTree(p, (t) => {
      const place = { ...t.place };
      for (const i of moveI) {
        if (folder) place[i] = folder;
        else delete place[i];
      }
      return {
        ...t,
        place,
        folders: t.folders.map((x) => (moveF.includes(x.id) ? { ...x, parent: folder } : x)),
        collapsed: folder ? t.collapsed.filter((c) => c !== folder) : t.collapsed,
      };
    }),
  );
}

/** Expand / collapse a folder (id) or a section (kind). Display state: not logged. */
export function toggleCollapsed(key: string): void {
  mutateQuiet((p) =>
    withTree(p, (t) => ({ ...t, collapsed: t.collapsed.includes(key) ? t.collapsed.filter((c) => c !== key) : [...t.collapsed, key] })),
  );
}

// ── bulk (several tree rows at once; one changelog entry each) ─────────────

export interface TreeRef {
  kind: BlockKind;
  /** An item id or a folder id. */
  id: string;
}

function countText(kinds: { kind: BlockKind; n: number }[], folders: number): string {
  const parts = kinds.filter((k) => k.n).map((k) => `${k.n} ${KIND_LABEL[k.kind].toLowerCase()}${k.n === 1 ? "" : "s"}`);
  if (folders) parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
  return parts.join(", ");
}

/** Delete items and folders in one change. Folders keep their contents (moved up) unless `foldersWithItems`. */
export function deleteMany(refs: TreeRef[], foldersWithItems: boolean): void {
  const p0 = getProject();
  const t0 = treeOf(p0);
  const folderIds = new Set<string>();
  const byKind = new Map<BlockKind, Set<string>>();
  const addItemId = (k: BlockKind, id: string) => byKind.set(k, (byKind.get(k) ?? new Set()).add(id));
  for (const r of refs) {
    if (t0.folders.some((f) => f.id === r.id)) {
      for (const f of foldersWithItems ? folderTreeIds(t0, r.id) : [r.id]) folderIds.add(f);
      if (foldersWithItems) for (const i of folderItemIds(p0, r.id)) addItemId(r.kind, i);
    } else if (findItem(p0, r.kind, r.id)) addItemId(r.kind, r.id);
  }
  if (!folderIds.size && !byKind.size) return;
  const kinds = [...byKind].map(([kind, s]) => ({ kind, n: s.size }));
  mutate({ kind: "delete", item: null, summary: `Deleted ${countText(kinds, folderIds.size)}` }, (p) => {
    let next = p;
    for (const [k, s] of byKind) next = removeItems(next, k, [...s]);
    return withTree(next, (t) => {
      const up = (parent: string | null): string | null => {
        while (parent && folderIds.has(parent)) parent = t.folders.find((f) => f.id === parent)?.parent ?? null;
        return parent;
      };
      const place = { ...t.place };
      for (const k of Object.keys(place)) {
        if (!folderIds.has(place[k])) continue;
        const to = up(place[k]);
        if (to) place[k] = to;
        else delete place[k];
      }
      return {
        ...t,
        place,
        folders: t.folders.filter((f) => !folderIds.has(f.id)).map((f) => (f.parent && folderIds.has(f.parent) ? { ...f, parent: up(f.parent) } : f)),
        collapsed: t.collapsed.filter((c) => !folderIds.has(c)),
      };
    });
  });
  const sel = getUi().selection;
  if ("id" in sel && !findItem(getProject(), sel.kind, sel.id)) select({ kind: "project" });
}

/** Rename items and folders in one change. Blank or unchanged names are skipped. */
export function renameMany(renames: (TreeRef & { name: string })[]): void {
  const p0 = getProject();
  const t0 = treeOf(p0);
  const todo = renames
    .map((r) => ({ ...r, name: r.name.trim(), folder: t0.folders.some((f) => f.id === r.id) }))
    .filter((r) => r.name && (r.folder ? t0.folders.find((f) => f.id === r.id)?.name !== r.name : findItem(p0, r.kind, r.id) && findItem(p0, r.kind, r.id)!.name !== r.name));
  if (!todo.length) return;
  const kinds = [...new Set(todo.filter((r) => !r.folder).map((r) => r.kind))].map((kind) => ({ kind, n: todo.filter((r) => !r.folder && r.kind === kind).length }));
  mutate({ kind: "edit", item: null, summary: `Renamed ${countText(kinds, todo.filter((r) => r.folder).length)}` }, (p) => {
    let next = p;
    for (const r of todo) if (!r.folder) next = patchItem(next, r.kind, r.id, (x) => named(r.kind, x, r.name));
    const fr = new Map(todo.filter((r) => r.folder).map((r) => [r.id, r.name]));
    return fr.size ? withTree(next, (t) => ({ ...t, folders: t.folders.map((f) => (fr.has(f.id) ? { ...f, name: fr.get(f.id)! } : f)) })) : next;
  });
}

/** Duplicate items (folders are ignored) in one change; copies land beside their originals. */
export function duplicateMany(refs: TreeRef[]): void {
  const p0 = getProject();
  const t0 = treeOf(p0);
  const copies: { kind: BlockKind; copy: { id: string; name: string }; from: string }[] = [];
  const usedColors = new Set(p0.models.map((m) => m.color));
  for (const r of refs) {
    const it = findItem(p0, r.kind, r.id);
    if (!it) continue;
    const taken = [...itemsOf(p0, r.kind), ...copies.filter((c) => c.kind === r.kind).map((c) => c.copy)];
    const name = uniqueName(taken, `${it.name} copy`);
    const copy = named(r.kind, { ...structuredClone(it), ...base(uid(r.kind.slice(0, 3)), name) }, name);
    if (r.kind === "model") {
      const c = MODEL_COLORS.find((x) => !usedColors.has(x)) ?? MODEL_COLORS[(p0.models.length + copies.length) % MODEL_COLORS.length];
      usedColors.add(c);
      (copy as ModelItem).color = c;
    }
    if (r.kind === "fit") Object.assign(copy, { outputModelId: null, lastRun: null });
    copies.push({ kind: r.kind, copy, from: r.id });
  }
  if (!copies.length) return;
  const kinds = [...new Set(copies.map((c) => c.kind))].map((kind) => ({ kind, n: copies.filter((c) => c.kind === kind).length }));
  mutate({ kind: "add", item: null, summary: `Duplicated ${countText(kinds, 0)}` }, (p) => {
    let next = p;
    for (const c of copies) next = withPlace(addItem(next, c.kind, c.copy as never), c.copy.id, t0.place[c.from]);
    return next;
  });
}
