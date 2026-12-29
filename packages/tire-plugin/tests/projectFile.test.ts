import { gzipSync, gunzipSync, strFromU8, strToU8 } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { writeTir } from "@helios/tire-core";
import { synthModel } from "../../tire-core/tests/fixtures";
import { buildBundle, importMany } from "../src/project/bundle";
import { committedOf } from "../src/project/cache";
import { decodeProject, encodeProject, missingData } from "../src/project/file";
import { emptyProject, getProject, getUi, loadProject } from "../src/project/store";
import type { TireProject } from "../src/project/types";
import { buildPlot } from "../src/lib/plotSeries";
import { dangling, sample, type Ids } from "./helpers";

const withoutData = (p: TireProject) => ({ ...p, datasets: p.datasets.map((d) => ({ ...d, raw: { ...d.raw, columns: d.raw.columns.map((c) => [c.name, c.unit, c.data.length]) } })) });
const json = (b: Uint8Array) => JSON.parse(strFromU8(gunzipSync(b)));
const pack = (o: unknown) => gzipSync(strToU8(JSON.stringify(o)));

describe("project file", () => {
  let ids: Ids;
  beforeEach(async () => void (ids = await sample()));

  it("save and reopen changes nothing", () => {
    const p = getProject();
    const back = decodeProject(encodeProject(p));
    expect(withoutData(back)).toEqual(JSON.parse(JSON.stringify(withoutData(p))));
    // Columns are stored as 32-bit floats.
    p.datasets.forEach((d, i) => d.raw.columns.forEach((c, j) => expect(Array.from(back.datasets[i].raw.columns[j].data)).toEqual(Array.from(c.data, Math.fround))));
    expect(dangling(back)).toEqual([]);
  });

  it("saving again after reopening is identical", () => {
    const once = decodeProject(encodeProject(getProject()));
    expect(json(encodeProject(once))).toEqual(json(encodeProject(decodeProject(encodeProject(once)))));
  });

  it("processed data and plots come out the same after reopening", () => {
    const before = committedOf(getProject(), getProject().collections[0])!.ds.n;
    loadProject(decodeProject(encodeProject(getProject())), "x.tirlab");
    const p = getProject();
    expect(before).toBeGreaterThan(0);
    expect(committedOf(p, p.collections[0])!.ds.n).toBe(before);
    expect(buildPlot(p, p.plots[0]).type).toBe("chart");
  });

  it("autosave without data columns says data is missing", () => {
    expect(missingData(decodeProject(encodeProject(getProject(), false)))).toBe(true);
    expect(missingData(decodeProject(encodeProject(getProject())))).toBe(false);
  });

  it("opens projects from before comparisons, looks, folders and queued steps", () => {
    const old = json(encodeProject(getProject()));
    delete old.compares;
    delete old.tree;
    for (const c of old.collections) (delete c.applied, delete c.mode);
    for (const pl of old.plots) (delete pl.looks, delete pl.style, delete pl.userValues, delete pl.datasetIds, delete pl.curves, (pl.loads = [667]));
    const p = decodeProject(pack(old));
    loadProject(p, "old.tirlab");
    expect(p.compares).toEqual([]);
    expect(committedOf(p, p.collections[0])!.ds.n).toBeGreaterThan(0);
    const v = buildPlot(p, p.plots[0]);
    expect(v.type).toBe("chart");
  });

  it("opens a Tire Lab 0.1 project", () => {
    const v2 = json(encodeProject(getProject()));
    const d = v2.datasets[0];
    const p = decodeProject(
      pack({ format: "tirelab", version: 1, savedAt: "2026-12-01T10:00:00Z", vehicle: null, runs: [{ name: "run1.dat", description: "", warnings: [], mapping: d.mapping, convention: d.convention, columns: d.raw.columns }], models: [{ model: synthModel(), origin: "a.tir" }] }),
    );
    expect([p.datasets.length, p.models.length, p.datasets[0].name]).toEqual([1, 1, "run1"]);
    expect(p.datasets[0].raw.columns[0].data.length).toBe(d.raw.columns.length ? getProject().datasets[0].raw.columns[0].data.length : 0);
  });

  it("refuses other, newer and damaged files with a plain message", () => {
    const good = encodeProject(getProject());
    const notOurs = "This isn't a Tire Lab project (.tirlab) file.";
    expect(() => decodeProject(strToU8("hello"))).toThrow(notOurs);
    expect(() => decodeProject(pack({ some: "json" }))).toThrow(notOurs);
    expect(() => decodeProject(pack({ format: "tirelab", version: 9 }))).toThrow("newer Tire Lab");
    expect(() => decodeProject(good.slice(0, good.length / 2))).toThrow(/Tire Lab/);
    const { datasets, ...noData } = json(good);
    void datasets;
    expect(() => decodeProject(pack(noData))).toThrow(/damaged/);
    const bad = json(good);
    bad.datasets[0].raw.columns[0].f32 = "***";
    expect(() => decodeProject(pack(bad))).toThrow(/damaged/);
    const noModels = json(good);
    delete noModels.models;
    expect(() => decodeProject(pack(noModels))).toThrow(/damaged/);
  });

  it("a fresh project round-trips", () => {
    const p = emptyProject("New");
    expect(decodeProject(encodeProject(p))).toEqual(p);
    void ids;
  });
});

describe("folder export and import", () => {
  let ids: Ids;
  beforeEach(async () => void (ids = await sample()));

  it("a section exported and imported into an empty project keeps its items", () => {
    const n = getProject().datasets[0].raw.columns[0].data.length;
    const zip = buildBundle(getProject(), { section: "dataset" })!;
    loadProject(emptyProject(), null);
    const r = importMany([{ name: "data.zip", bytes: zip.bytes }]);
    expect(r.failed).toEqual([]);
    const p = getProject();
    expect(p.datasets.map((d) => d.name)).toEqual(["run1", "run2"]);
    expect(p.datasets[0].raw.columns[0].data.length).toBe(n);
    expect(dangling(p)).toEqual([]);
  });

  it("importing plots into the same project keeps their links; into another drops them", () => {
    const zip = buildBundle(getProject(), { section: "plot" })!;
    importMany([{ name: "plots.zip", bytes: zip.bytes }]);
    const p = getProject();
    expect(p.plots.length).toBe(2);
    expect(p.plots[1].id).not.toBe(ids.plot);
    expect(p.plots[1].modelIds).toEqual([ids.model, ids.out]);
    expect(p.plots[1].looks?.model?.colors).toEqual({ [ids.model]: "#ff0000", [ids.out]: "#00ff00" });
    loadProject(emptyProject(), null);
    importMany([{ name: "plots.zip", bytes: zip.bytes }]);
    expect(getProject().plots[0].modelIds).toEqual([]);
    expect(dangling(getProject())).toEqual([]);
  });

  it("a bad file among good ones is reported and the rest is imported", () => {
    loadProject(emptyProject(), null);
    const r = importMany([
      { name: "good.tir", bytes: strToU8(writeTir(synthModel())) },
      { name: "bad.zip", bytes: strToU8("not a zip") },
      { name: "notes.pdf", bytes: strToU8("x") },
    ]);
    expect(getProject().models.length).toBe(1);
    expect(r.failed.length + r.skipped.length).toBe(2);
    expect(getUi().note?.tone).toBe("warn");
  });
});
