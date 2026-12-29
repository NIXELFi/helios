// Plots at the model's own pressure, folder round trips with blank cells, and exports that fail.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawTable } from "@helios/tire-core";
import { synthModel } from "../../tire-core/tests/fixtures";
import { genRun } from "../../tire-core/tests/gen";
import { exportFile } from "../src/lib/exportFile";
import { buildPlot, curveVars } from "../src/lib/plotSeries";
import * as host from "../src/host";
import * as act from "../src/project/actions";
import { buildBundle, importMany } from "../src/project/bundle";
import { emptyProject, findItem, getProject, getUi, loadProject } from "../src/project/store";

const data = (kpa: number[], seed = 1): RawTable => genRun(synthModel(), { pressuresKpa: kpa, loadsN: [1112], camberDeg: [0], sweepN: 60, noise: 0, seed });

function shown(id: string) {
  const v = buildPlot(getProject(), findItem(getProject(), "plot", id)!);
  if (v.type !== "chart") throw new Error(v.reason);
  return { n: v.spec.series.filter((s) => s.mode === "points").reduce((a, s) => a + s.x.length, 0), note: v.note ?? "" };
}

describe("a plot with no pressure picked", () => {
  beforeEach(() => loadProject(emptyProject(), null));
  const plotOf = (kpa: number[], models = [synthModel()]) => {
    const d = act.addDataset("run.dat", data(kpa)).id;
    const ids = models.map((m) => act.addModel(m, "x").id);
    const id = act.newPlot("fy-alpha", ids, []).id;
    act.editPlot(id, (pl) => ({ ...pl, datasetIds: [d] }), ["test data"]);
    return id;
  };

  it("shows only the test data at the model's own pressure", () => {
    const id = plotOf([55, 83, 110]);
    const own = shown(id);
    act.editPlot(id, (pl) => ({ ...pl, curves: { ...curveVars(pl), P: { vary: false, values: [83] } } }), ["pressure"]);
    expect(own.n).toBe(shown(id).n);
    loadProject(emptyProject(), null);
    expect(own.n).toBe(shown(plotOf([83])).n);
    expect(own.note).toBe("");
  });

  it("says so when the data has none, or the tires disagree, and still shows it", () => {
    const a = shown(plotOf([55]));
    expect(a.n).toBeGreaterThan(0);
    expect(a.note).toContain("no test data at the curves' 83 kPa");
    loadProject(emptyProject(), null);
    const m = synthModel();
    const b = shown(plotOf([55, 83], [m, { ...m, coeffs: { ...m.coeffs, INFLPRES: 55000 } }]));
    expect(b.note).toContain("different nominal pressures");
    expect(b.n).toBeGreaterThan(0);
  });

  it("MF5.2 has no pressure, so every pressure stays", () => {
    const all = shown(plotOf([55, 83, 110], [synthModel("mf52")]));
    loadProject(emptyProject(), null);
    expect(all.n).toBeGreaterThan(shown(plotOf([83], [synthModel("mf52")])).n);
    expect(all.note).toBe("");
  });
});

describe("folder export", () => {
  it("brings back data sets with blank columns, blank first rows and a single column", () => {
    loadProject(emptyProject(), null);
    const N = NaN;
    const sets: Record<string, number[]>[] = [{ SA: [1, 2], FZ: [3, 4], x: [N, N], y: [N, N], z: [N, N] }, { SA: [1, 2], a: [N, 2], b: [N, 2] }, { SA: [N, 1, N] }];
    sets.forEach((s, i) => act.addDataset(`s${i}.csv`, { source: "s", description: "", warnings: [], columns: Object.entries(s).map(([name, v]) => ({ name, unit: "", data: Float64Array.from(v) })) }));
    const zip = buildBundle(getProject(), { section: "dataset" })!;
    loadProject(emptyProject(), null);
    expect(importMany([{ name: "d.zip", bytes: zip.bytes }]).warnings).toEqual([]);
    expect(getProject().datasets.map((d) => Object.fromEntries(d.raw.columns.map((c) => [c.name, [...c.data]])))).toEqual(sets);
  });
});

describe("changing a model's variant", () => {
  it("drops the imported file's format name", () => {
    loadProject(emptyProject(), null);
    const id = act.addModel({ ...synthModel("mf52"), strings: { PROPERTY_FILE_FORMAT: "PAC2002", OTHER: "x" } }, "a.tir").id;
    act.setVariant(id, "mf61");
    expect(findItem(getProject(), "model", id)!.model.strings).toEqual({ OTHER: "x" });
  });
});

describe("an export that fails", () => {
  it("says why", async () => {
    const w = vi.spyOn(host, "writeFile").mockRejectedValue(new Error("in use"));
    expect(await exportFile("a.csv", () => "x")).toBe(false);
    expect(getUi().note).toEqual({ text: "a.csv wasn't saved: in use. If it is open in another program, close it there and try again.", tone: "error" });
    w.mockRestore();
  });
});
