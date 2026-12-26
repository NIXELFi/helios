import { beforeEach, describe, expect, it, vi } from "vitest";
import { newModel, writeTir } from "@helios/tire-core";
import { strToU8 } from "fflate";
import * as act from "../src/project/actions";
import { importMany } from "../src/project/bundle";
import { committedOf } from "../src/project/cache";
import { newProject } from "../src/project/persist";
import { findItem, getProject, getUi, loadProject, logOnly, markSaved, redo, select, undo } from "../src/project/store";
import type { TireProject } from "../src/project/types";
import { clip, dangling, fitRun, run, sample, tick, type Ids } from "./helpers";
import { synthModel } from "../../tire-core/tests/fixtures";

const job = vi.hoisted(() => ({ during: null as (() => void) | null }));
vi.mock("../src/fit/runner", () => ({
  runFit: async (j: { model: unknown; steps: { stepId: string; stageId: string }[] }) => {
    await new Promise((r) => setTimeout(r, 0));
    job.during?.();
    const m = { n: 1, rmse: 1, r2: 1, nrmsePct: 1, perBin: [] };
    return { model: j.model, skipped: [], cancelled: false, results: j.steps.map((s) => ({ ...s, params: [], before: {}, after: {}, stdErr: {}, atBound: [], lm: { iterations: 1, reason: "converged" }, points: 1, metricsBefore: m, metricsAfter: m })) };
  },
}));
import { runFitItem } from "../src/fit/runFitItem";

let ids: Ids;
beforeEach(async () => void (ids = await sample()));
const p = () => getProject();

/** Everything but the record of what happened. */
const content = (x: TireProject) => {
  const { changelog, meta, ...rest } = x;
  void changelog;
  return { ...rest, meta: { ...meta, modified: 0 } };
};

const actions: Record<string, (i: Ids) => unknown> = {
  "edit project details": () => act.editMeta({ tire: "Synthetic 16x7.5" }),
  rename: (i) => act.renameItem("model", i.model, "Other"),
  notes: (i) => act.setNotes("plot", i.plot, "hello"),
  "delete data set": (i) => act.deleteItem("dataset", i.data),
  "delete processed set": (i) => act.deleteItem("collection", i.proc),
  "delete model": (i) => act.deleteItem("model", i.model),
  "delete fit": (i) => act.deleteItem("fit", i.fit),
  "delete plot": (i) => act.deleteItem("plot", i.plot),
  "delete comparison": (i) => act.deleteItem("compare", i.compare),
  "delete several": (i) => act.deleteMany([{ kind: "model", id: i.model }, { kind: "plot", id: i.plot }], true),
  "delete folder with contents": (i) => act.deleteFolder(i.folder, true),
  "delete folder only": (i) => act.deleteFolder(i.folder, false),
  duplicate: (i) => act.duplicateItem("fit", i.fit),
  "duplicate several": (i) => act.duplicateMany([{ kind: "model", id: i.model }, { kind: "plot", id: i.plot }]),
  "rename several": (i) => act.renameMany([{ kind: "model", id: i.model, name: "X" }, { kind: "model", id: i.folder, name: "Y" }]),
  "import a data set": () => act.addDataset("run3.dat", run(3)),
  "import files": () => importMany([{ name: "b.tir", bytes: strToU8(writeTir(synthModel())) }, { name: "c.tir", bytes: strToU8(writeTir(newModel("mf52", "C"))) }]),
  "change channel mapping": (i) => act.updateDataset(i.data, { convention: "ISO" as never }, ["convention"]),
  "new processed set": (i) => act.newProcessed([i.data]),
  "apply step": (i) => act.commitStep(i.proc, clip("c2")),
  "queue step": (i) => act.queueStep(i.proc, clip("c2")),
  "unapply step": (i) => act.undoLast(i.proc),
  "edit step": (i) => act.updateStep(i.proc, "clip1", { max: 0.05 } as never, "Clip range"),
  "remove step": (i) => act.removeStep(i.proc, "clip1"),
  "edit processed set": (i) => act.editCollection(i.proc, (c) => ({ ...c, notes: "x" }), ["notes"]),
  "change sources": (i) => act.setSources(i.proc, [i.data2]),
  split: (i) => act.splitProcessed(i.proc, [{ name: "L", step: clip("l") }, { name: "R", step: clip("r") }], "Halves"),
  "new model": () => act.newTemplateModel("mf62"),
  "edit coefficient": (i) => act.setCoeffs(i.model, { PDY1: 9 }),
  "change variant": (i) => act.setVariant(i.model, "mf62"),
  "new fit": (i) => act.newFit(i.model, i.proc),
  "edit fit": (i) => act.editFit(i.fit, (f) => ({ ...f, settings: { ...f.settings, maxIter: 5 } }), ["iterations"]),
  "record fit run": (i) => act.recordFitRun(i.fit, i.out, fitRun("other"), "Ran fit"),
  "new plot": (i) => act.newPlot("custom", [i.model], []),
  "edit plot": (i) => act.editPlot(i.plot, (pl) => ({ ...pl, modelIds: [] }), ["tires"]),
  "plot style": (i) => act.setPlotStyle(i.plot, { title: "T" }, "title"),
  "new comparison": (i) => act.newCompare([i.plot]),
  "edit comparison": (i) => act.editCompare(i.compare, (c) => ({ ...c, cols: 3 }), ["columns"]),
  "new folder": () => act.addFolder("plot", null),
  "rename folder": (i) => act.renameFolder(i.folder, "Z"),
  "rename section": () => act.renameSection("plot", "Charts"),
  "move to folder": (i) => act.moveTo("model", [i.out], i.folder),
};

describe("undo and redo", () => {
  it.each(Object.keys(actions))("%s: back and forward exactly", async (name) => {
    const before = content(p());
    const steps = getUi().past.length;
    actions[name](ids);
    await tick();
    const after = content(p());
    expect(after).not.toEqual(before);
    expect(getUi().past.length).toBe(steps + 1);
    undo();
    expect(content(p())).toEqual({ ...before, ...(p().tree && before.tree ? { tree: { ...before.tree, collapsed: p().tree!.collapsed } } : {}) });
    expect(dangling(p())).toEqual([]);
    redo();
    expect(content(p())).toEqual(after);
    expect(dangling(p())).toEqual([]);
  });

  it("back to the empty project and forward again, one step at a time", async () => {
    const end = content(p());
    let n = 0;
    while (undo()) (n++, expect(dangling(p())).toEqual([]));
    expect([p().datasets, p().models, p().plots].every((l) => l.length === 0)).toBe(true);
    while (redo()) (n--, expect(dangling(p())).toEqual([]));
    expect(n).toBe(0);
    expect(content(p())).toEqual(end);
  });

  it("covers every exported action", () => {
    // Not project changes, or covered through another one.
    const other = ["usedBy", "uses", "defaultCustom", "newCollection", "combineProcessed", "applyQueued", "discardQueued", "moveQueued", "setProcessMode", "nextColor", "addModel", "replaceModel", "stepsFor", "setPlotCamera", "setView", "placeQuiet", "folderTreeIds", "folderItemIds", "sectionLabel", "toggleCollapsed"];
    const src = Object.values(actions).map(String).join(" ");
    const missing = Object.entries(act).filter(([k, v]) => typeof v === "function" && !other.includes(k) && !src.includes(`.${k}(`));
    expect(missing.map(([k]) => k)).toEqual([]);
  });

  it("a new change drops the redo steps", async () => {
    act.renameItem("plot", ids.plot, "One");
    await tick();
    undo();
    act.renameItem("plot", ids.plot, "Two");
    expect(redo()).toBeNull();
    expect(findItem(p(), "plot", ids.plot)!.name).toBe("Two");
  });

  it("quick edits to one item are separate steps even though the changelog merges them", async () => {
    act.setCoeffs(ids.model, { PDY1: 2.6 });
    await tick();
    act.setCoeffs(ids.model, { PDY1: 2.7 });
    await tick();
    undo();
    expect(findItem(p(), "model", ids.model)!.model.coeffs.PDY1).toBe(2.6);
  });

  it("undo processed data: fits and plots see the old points again", async () => {
    const n = () => committedOf(p(), findItem(p(), "collection", ids.proc)!)!.ds.n;
    const a = n();
    act.commitStep(ids.proc, { ...clip("c2"), max: 0 } as never);
    await tick();
    expect(n()).toBeLessThan(a);
    undo();
    expect(n()).toBe(a);
  });

  it("the changelog keeps growing, and says what was undone", async () => {
    act.deleteItem("plot", ids.plot);
    await tick();
    const len = p().changelog.length;
    undo();
    expect(p().changelog.length).toBe(len + 1);
    expect(p().changelog[len].summary).toMatch(/^Undid: Deleted plot “Fy vs slip angle”/);
    redo();
    expect(p().changelog[len + 1].summary).toMatch(/^Redid: Deleted plot/);
  });

  it("shows the item that came back, and never a missing one", async () => {
    act.deleteItem("plot", ids.plot);
    await tick();
    select({ kind: "model", id: ids.model });
    undo();
    expect(getUi().selection).toEqual({ kind: "plot", id: ids.plot });
    redo();
    expect(getUi().selection).toEqual({ kind: "project" });
  });

  it("leaves log views, folded folders and the 3D camera alone", async () => {
    act.renameItem("dataset", ids.data, "Renamed");
    await tick();
    act.setView("dataset", ids.data, { shown: ["FY"] } as never);
    act.setPlotCamera(ids.plot, { az: 1 } as never);
    act.toggleCollapsed("plot");
    undo();
    const d = findItem(p(), "dataset", ids.data)!;
    expect([d.name, d.view]).toEqual(["run1", { shown: ["FY"] }]);
    expect(findItem(p(), "plot", ids.plot)!.style?.camera).toEqual({ az: 1 });
    expect(p().tree!.collapsed).toContain("plot");
  });

  it("saving and exporting are not steps; undoing after a save marks the project edited", async () => {
    act.renameItem("plot", ids.plot, "One");
    await tick();
    const n = getUi().past.length;
    logOnly({ kind: "save", item: null, summary: "Saved" });
    markSaved("a.tirlab");
    expect([getUi().past.length, getUi().dirty]).toEqual([n, false]);
    undo();
    expect(getUi().dirty).toBe(true);
    expect(p().changelog.some((c) => c.summary === "Saved")).toBe(true);
  });

  it("New project can be undone, with its file name and unsaved state", async () => {
    markSaved("mine.tirlab");
    act.renameItem("plot", ids.plot, "Unsaved edit");
    await tick();
    const before = p();
    newProject();
    expect(p().datasets).toEqual([]);
    undo();
    expect(p()).toBe(before);
    expect([getUi().fileName, getUi().dirty]).toEqual(["mine.tirlab", true]);
    undo();
    expect(findItem(p(), "plot", ids.plot)!.name).toBe("Fy vs slip angle");
    redo();
    redo();
    expect([p().datasets.length, getUi().fileName]).toEqual([0, null]);
  });

  it("restoring a session starts with nothing to undo, and history is bounded", async () => {
    loadProject(p(), "x.tirlab");
    expect(undo()).toBeNull();
    for (let i = 0; i < 130; i++) (act.renameItem("plot", ids.plot, `N${i}`), await tick());
    expect(getUi().past.length).toBe(100);
  });
});

describe("running a fit", () => {
  it("is one step: undo removes the result and its new model together", async () => {
    act.editFit(ids.fit, (f) => ({ ...f, outputModelId: null, lastRun: null }), ["reset"]);
    await tick();
    const before = content(p());
    const n = getUi().past.length;
    await runFitItem(ids.fit);
    await tick();
    expect([p().models.length, getUi().past.length]).toEqual([3, n + 1]);
    undo();
    expect(content(p())).toEqual(before);
  });

  it("drops its result when the fit was deleted meanwhile", async () => {
    job.during = () => act.deleteItem("fit", ids.fit);
    await runFitItem(ids.fit);
    job.during = null;
    expect(p().models.length).toBe(2);
    expect(getUi().note?.text).toMatch(/no longer in the project/);
  });
});
