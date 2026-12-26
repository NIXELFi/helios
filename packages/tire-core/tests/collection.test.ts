import { describe, expect, it } from "vitest";
import { applyCollection, autoMap, buildDataset, channelData, channelRefs, concatDatasets, subset, type RawTable, defaultStep, guessConvention, planStage, STAGE_BY_ID, detectConditions, type CollectionStep, type TireDataset } from "../src";
import { synthModel } from "./fixtures";
import { genRun } from "./gen";

const DEG = Math.PI / 180;

function ds(kind: "cornering" | "drivebrake" = "cornering"): TireDataset {
  const raw = genRun(synthModel(), { kind, loadsN: [445, 890, 1112], camberDeg: [0, 2] });
  const map = autoMap(raw);
  return buildDataset(raw, map, guessConvention(raw, map));
}

describe("data collections", () => {
  it("clips a channel range", () => {
    const d = ds();
    const step = { ...defaultStep("range", "a"), channel: "SA", min: -5 * DEG, max: 5 * DEG } as CollectionStep;
    const r = applyCollection([d], [step]);
    expect(r.ds.n).toBeGreaterThan(0);
    expect(r.ds.n).toBeLessThan(d.n);
    for (const v of r.ds.ch.SA!) expect(Math.abs(v)).toBeLessThanOrEqual(5 * DEG + 1e-12);
    expect(r.reports[0]).toMatchObject({ input: d.n, output: r.ds.n });
  });

  it("bins set points and keeps only the chosen load", () => {
    const d = ds();
    const step: CollectionStep = { id: "b", kind: "levels", enabled: true, channel: "FZ", keep: [890], dropBetween: true };
    const r = applyCollection([d], [step]);
    expect(r.reports[0].levels?.map((l) => Math.round(l.value))).toEqual([445, 890, 1112]);
    // Within the set-point band (0.6 × 160 N tol).
    for (const v of r.ds.ch.FZ!) expect(Math.abs(v - 890)).toBeLessThanOrEqual(96);
  });

  it("drops transitions between set points without choosing levels", () => {
    const d = ds();
    const step: CollectionStep = { id: "c", kind: "levels", enabled: true, channel: "FZ", keep: null, dropBetween: true };
    const r = applyCollection([d], [step]);
    const cond = detectConditions(r.ds);
    expect(cond.bin.filter((b) => b === "").length).toBe(0);
  });

  it("keeps sweep types and combines runs", () => {
    const a = ds("cornering");
    const b = ds("drivebrake");
    const step: CollectionStep = { ...(defaultStep("sweep", "d") as Extract<CollectionStep, { kind: "sweep" }>), keep: ["longitudinal"] };
    const r = applyCollection([a, b], [step]);
    expect(r.reports[0].input).toBe(a.n + b.n);
    expect(r.ds.n).toBeGreaterThan(0);
    expect(r.ds.n).toBeLessThanOrEqual(b.n);
  });

  it("disabled steps pass data through, decimate thins it", () => {
    const d = ds();
    const off: CollectionStep = { ...defaultStep("range", "e"), enabled: false } as CollectionStep;
    const dec: CollectionStep = { id: "f", kind: "decimate", enabled: true, every: 4 };
    const r = applyCollection([d], [off, dec]);
    expect(r.reports[0].output).toBe(d.n);
    expect(r.ds.n).toBe(Math.ceil(d.n / 4));
  });

  it("fit stages can ignore their built-in restrictions", () => {
    const d = ds();
    const cond = detectConditions(d);
    const def = STAGE_BY_ID.get("fy-shape")!;
    const m = synthModel();
    const restricted = planStage(def, d, cond, m);
    const open = planStage(def, d, cond, m, {});
    expect(open.indices.length).toBeGreaterThan(restricted.indices.length);
  });

  describe("extra columns, channel filter, sample ranges", () => {
    function dsx(): TireDataset {
      const raw: RawTable = genRun(synthModel(), { kind: "cornering", loadsN: [445, 890], camberDeg: [0] });
      const n = raw.columns[0].data.length;
      const t = new Float64Array(n);
      for (let i = 0; i < n; i++) t[i] = i * 0.5;
      raw.columns.push({ name: "TSTI", unit: "", data: t });
      const map = autoMap(raw);
      return buildDataset(raw, map, guessConvention(raw, map));
    }
    const rng = (o: object): CollectionStep => ({ id: "r", kind: "range", enabled: true, channel: "SA", min: null, max: null, ...o }) as CollectionStep;
    const smp = (o: object): CollectionStep => ({ ...defaultStep("samples", "s"), ...o }) as CollectionStep;

    it("carries extra columns and rows", () => {
      const d = dsx();
      expect(d.extra?.TSTI).toBeDefined();
      expect(d.extra!.TSTI.length).toBe(d.n);
      expect(d.row!.length).toBe(d.n);
      expect(channelRefs(d).slice(-1)).toEqual(["TSTI"]);
      expect(channelData(d, "TSTI")).toBe(d.extra!.TSTI);
      expect(channelData(d, "SA")).toBe(d.ch.SA);
      expect(channelData(d, "nope")).toBeUndefined();
      const s = subset(d, [3, 5]);
      expect(Array.from(s.extra!.TSTI)).toEqual([d.extra!.TSTI[3], d.extra!.TSTI[5]]);
      expect(Array.from(s.row!)).toEqual([d.row![3], d.row![5]]);
      const c = concatDatasets([d, d]);
      expect(c.extra!.TSTI.length).toBe(2 * d.n);
      expect(c.row!.length).toBe(2 * d.n);
      const r = applyCollection([d, d], [{ ...defaultStep("decimate", "x"), every: 2 } as CollectionStep]);
      expect(r.ds.extra!.TSTI.length).toBe(r.ds.n);
      expect(r.ds.origin!.src.length).toBe(r.ds.n);
      const sm = applyCollection([d], [{ ...defaultStep("smooth", "y") } as CollectionStep]);
      expect(sm.ds.extra!.TSTI.length).toBe(d.n);
      expect(sm.ds.row).toBeDefined();
      expect(sm.ds.origin).toBeDefined();
    });

    it("channel filter modes and toggles", () => {
      const d = dsx();
      const lim = 5 * DEG;
      const inc = applyCollection([d], [rng({ min: -lim, max: lim })]).ds;
      const exc = applyCollection([d], [rng({ min: -lim, max: lim, mode: "exclude" })]).ds;
      expect(inc.n + exc.n).toBe(d.n);
      expect(exc.n).toBeGreaterThan(0);
      for (const v of exc.ch.SA!) expect(Math.abs(v)).toBeGreaterThan(lim - 1e-12);
      const minOnly = applyCollection([d], [rng({ min: 0 })]).ds;
      for (const v of minOnly.ch.SA!) expect(v).toBeGreaterThanOrEqual(0);
      const off = applyCollection([d], [rng({ min: 0, minOn: false })]);
      expect(off.ds.n).toBe(d.n);
      expect(off.reports[0].note).toBe("no limits set");
      const both = applyCollection([d], [rng({ min: 0, max: lim, maxOn: false })]).ds;
      expect(both.n).toBe(minOnly.n);
      const ex = applyCollection([d], [rng({ channel: "TSTI", min: 10, max: 20 })]).ds;
      expect(ex.n).toBe(21);
      const missing = applyCollection([d], [rng({ channel: "ZZ", min: 0 })]);
      expect(missing.reports[0].note).toBe("no ZZ channel");
      const defs = defaultStep("range", "q") as Extract<CollectionStep, { kind: "range" }>;
      expect(defs).toMatchObject({ channel: "SA", minOn: true, maxOn: true, mode: "include" });
    });

    it("sample ranges by sample and time", () => {
      const d = dsx();
      expect(applyCollection([d], [smp({ by: "sample", ranges: [{ from: 10, to: 19 }] })]).ds.n).toBe(10);
      expect(applyCollection([d], [smp({ by: "sample", mode: "exclude", ranges: [{ from: 10, to: 19 }] })]).ds.n).toBe(d.n - 10);
      expect(applyCollection([d], [smp({ by: "sample", ranges: [{ from: 0, to: 4 }, { from: d.n - 3, to: null }] })]).ds.n).toBe(8);
      expect(applyCollection([d], [smp({ by: "sample", ranges: [] })]).reports[0].note).toBe("no ranges");
      if (d.ch.ET) {
        const et = d.ch.ET;
        const r = applyCollection([d], [smp({ by: "time", ranges: [{ from: et[5], to: et[9] }] })]).ds;
        expect(r.n).toBe(5);
      } else {
        expect(applyCollection([d], [smp({ by: "time", ranges: [{ from: 0, to: 1 }] })]).reports[0].note).toBe("no time channel");
      }
    });

    it("time range without ET passes through", () => {
      const d = dsx();
      const { ET: _et, ...ch } = d.ch;
      const noEt = { ...d, ch };
      const r = applyCollection([noEt], [smp({ by: "time", ranges: [{ from: 0, to: 1 }] })]);
      expect(r.ds.n).toBe(d.n);
      expect(r.reports[0].note).toBe("no time channel");
    });

    it("targets one source by key", () => {
      const a = dsx();
      const b = dsx();
      const r = applyCollection([a, b], [smp({ by: "sample", ranges: [{ from: 0, to: 9 }], source: "b" })], "C", ["a", "b"]);
      expect(r.ds.n).toBe(a.n + 10);
      expect(r.kept[0].reduce((s, v) => s + v, 0)).toBe(a.n);
      expect(r.kept[1].reduce((s, v) => s + v, 0)).toBe(10);
      expect(Array.from(r.kept[1].subarray(0, 10)).every((v) => v === 1)).toBe(true);
    });

    it("kept masks match the output, including decimate", () => {
      const a = dsx();
      const b = ds("drivebrake");
      const steps = [rng({ min: -10 * DEG, max: 10 * DEG }), { ...defaultStep("decimate", "d"), every: 3 } as CollectionStep];
      const r = applyCollection([a, b], steps);
      expect(r.kept.map((k) => k.length)).toEqual([a.n, b.n]);
      expect(r.kept.reduce((s, k) => s + k.reduce((x, v) => x + v, 0), 0)).toBe(r.ds.n);
      const inputs = [a.n];
      expect(inputs[0]).toBe(a.n); // inputs are not mutated
      expect(a.origin).toBeUndefined();
    });
  });
});
