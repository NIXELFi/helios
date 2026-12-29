import { beforeEach, describe, expect, it } from "vitest";
import { writeTir } from "@helios/tire-core";
import * as act from "../src/project/actions";
import { committedOf } from "../src/project/cache";
import { findItem, getProject, getUi, select } from "../src/project/store";
import type { BlockKind } from "../src/project/types";
import { buildPlot } from "../src/lib/plotSeries";
import { clip, dangling, sample, type Ids } from "./helpers";

let ids: Ids;
beforeEach(async () => void (ids = await sample()));
const p = () => getProject();
const last = () => p().changelog[p().changelog.length - 1];

describe("delete", () => {
  const all: [BlockKind, keyof Ids][] = [
    ["dataset", "data"],
    ["collection", "proc"],
    ["model", "model"],
    ["model", "out"],
    ["fit", "fit"],
    ["plot", "plot"],
    ["compare", "compare"],
  ];
  it.each(all)("a %s (%s) leaves nothing pointing at it", (kind, key) => {
    select({ kind, id: ids[key] });
    act.deleteItem(kind, ids[key]);
    expect(findItem(p(), kind, ids[key])).toBeUndefined();
    expect(dangling(p())).toEqual([]);
    expect(getUi().selection).toEqual({ kind: "project" });
    expect(last().kind).toBe("delete");
    for (const pl of p().plots) expect(() => buildPlot(p(), pl)).not.toThrow();
  });

  it("one of two sources: the processed set keeps the other", () => {
    const before = committedOf(p(), p().collections[0])!.input.n;
    act.deleteItem("dataset", ids.data);
    expect(committedOf(p(), p().collections[0])!.input.n).toBe(before / 2);
  });

  it("several at once, and a folder with its contents", () => {
    act.deleteMany([{ kind: "dataset", id: ids.data }, { kind: "dataset", id: ids.data2 }], false);
    expect(p().datasets).toEqual([]);
    act.deleteFolder(ids.folder, true);
    expect(p().models.map((m) => m.id)).toEqual([ids.out]);
    expect(p().tree!.folders).toEqual([]);
    expect(dangling(p())).toEqual([]);
  });

  it("a folder on its own moves its contents up", () => {
    act.deleteFolder(ids.folder, false);
    expect(p().models.length).toBe(2);
    expect(dangling(p())).toEqual([]);
  });
});

describe("rename and duplicate", () => {
  it("renaming a model renames it in its .tir export too", () => {
    act.renameItem("model", ids.model, "Tire B");
    expect(writeTir(findItem(p(), "model", ids.model)!.model)).toContain("$ Tire B ");
    act.renameMany([{ kind: "model", id: ids.model, name: "Tire C" }]);
    expect(writeTir(findItem(p(), "model", ids.model)!.model)).toContain("$ Tire C ");
    act.duplicateItem("model", ids.model);
    expect(writeTir(p().models[2].model)).toContain("$ Tire C copy ");
  });

  it("a blank or unchanged name does nothing", () => {
    const before = p();
    act.renameItem("plot", ids.plot, "  ");
    act.renameItem("plot", ids.plot, p().plots[0].name);
    expect(p()).toBe(before);
  });

  it("a copied fit starts unrun and shares nothing with the original", () => {
    act.duplicateItem("fit", ids.fit);
    const [a, b] = p().fits;
    expect([b.outputModelId, b.lastRun]).toEqual([null, null]);
    expect(b.steps[0]).not.toBe(a.steps[0]);
    act.duplicateMany([{ kind: "model", id: ids.model }, { kind: "plot", id: ids.plot }]);
    expect([p().models.length, p().plots.length]).toEqual([3, 2]);
    expect(p().tree!.place[p().models[2].id]).toBe(ids.folder);
    expect(dangling(p())).toEqual([]);
  });
});

describe("processing", () => {
  const n = () => committedOf(p(), findItem(p(), "collection", ids.proc)!)!.ds.n;

  it("queued steps change nothing until applied; undoing puts the step back in the queue", () => {
    const one = n();
    act.queueStep(ids.proc, { ...clip("clip2"), min: -0.05, max: 0.05 } as never);
    expect(n()).toBe(one);
    act.applyQueued(ids.proc);
    const two = n();
    expect(two).toBeLessThan(one);
    act.undoLast(ids.proc);
    expect(n()).toBe(one);
    act.discardQueued(ids.proc);
    expect(p().collections[0].steps.length).toBe(1);
  });

  it("splits into parts that read the original, in their own folder", () => {
    const made = act.splitProcessed(ids.proc, [{ name: "Left", step: { ...clip("l"), max: 0 } as never }, { name: "Right", step: { ...clip("r"), min: 0 } as never }], "Halves");
    expect(made.length).toBe(2);
    const counts = made.map((id) => committedOf(p(), findItem(p(), "collection", id)!)!.ds.n);
    expect(Math.min(...counts)).toBeGreaterThan(0);
    expect(counts.every((c) => c < n())).toBe(true);
    expect(new Set(made.map((id) => p().tree!.place[id])).size).toBe(1);
  });

  it("refuses a source that would loop back on itself", () => {
    const b = act.newProcessed([ids.proc], "Second").id;
    act.setSources(ids.proc, [b]);
    expect(findItem(p(), "collection", ids.proc)!.sources).toEqual([ids.data, ids.data2]);
  });
});

describe("changelog", () => {
  it("records each change, merging quick edits to one item", () => {
    const before = p().changelog.length;
    act.setCoeffs(ids.model, { PDY1: 2.6 });
    act.setCoeffs(ids.model, { PKY1: -40 });
    expect(p().changelog.length).toBe(before + 1);
    expect(last().summary).toBe("Edited PDY1, PKY1");
    expect(getUi().dirty).toBe(true);
  });
});
