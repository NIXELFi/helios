// Cases where a wrong number used to come out without a word.

import { describe, expect, it } from "vitest";
import {
  applySteps, autoMap, buildDataset, channelData, channelRefs, combineWarnings, concatDatasets, detectConditions, evaluate, parseTir, planStage, quickFit, readDelimited,
  STAGE_BY_ID, writeCsv, writeTir, type CollectionStep, type RawTable, type TireDataset, type TireModel,
} from "../src";
import { synthModel } from "./fixtures";
import { genRun } from "./gen";

const ds = (raw: RawTable, name: string): TireDataset => buildDataset(raw, autoMap(raw), "SAE", name);
const without = (raw: RawTable, ...cols: string[]): RawTable => ({ ...raw, columns: raw.columns.filter((c) => !cols.includes(c.name)) });
const table = (cols: Record<string, number[]>): RawTable => ({ source: "t", description: "", warnings: [], columns: Object.entries(cols).map(([name, v]) => ({ name, unit: "", data: Float64Array.from(v) })) });

describe("appending runs that don't have the same channels", () => {
  const truth = synthModel();
  const corner = ds(without(genRun(truth, { seed: 1, sweepN: 60 }), "SL"), "corner");
  const drive = ds(genRun(truth, { kind: "drivebrake", driveAlphaDeg: 6, seed: 2, sweepN: 60 }), "drive");

  it("keeps slip ratio, so drive/brake points aren't fitted as cornering", async () => {
    const both = concatDatasets([corner, drive], "both", { renumber: true });
    const kinds = detectConditions(both).kind;
    expect([...kinds.slice(corner.n)].some((k) => k !== 0)).toBe(true);
    expect([...both.ch.SL!.slice(0, corner.n)].every((v) => v === 0)).toBe(true);
    expect(both.warnings[0]).toBe("Slip ratio κ (SL) isn't in corner, so it is read as 0 there.");
    const start: TireModel = { ...truth, coeffs: { ...truth.coeffs, PDY1: 2 } };
    const { model } = await quickFit(both, detectConditions(both), start, { maxPoints: 800, maxIter: 40 });
    expect(Math.abs(model.coeffs.PDY1)).toBeCloseTo(Math.abs(truth.coeffs.PDY1), 1);
  }, 60_000);

  it("names any other channel it leaves out, and says nothing when all match", () => {
    const noP = ds(without(genRun(truth, { seed: 3 }), "P"), "no pressure");
    const both = concatDatasets([drive, noP]);
    expect(both.ch.P).toBeUndefined();
    expect(both.warnings).toContain("Pressure (P) is left out, because it isn't in no pressure.");
    expect(combineWarnings([drive, drive])).toEqual([]);
  });
});

describe("raw columns", () => {
  it("one named like a channel is never taken for the channel", () => {
    const raw = table({ SA: [1, 2], FZ: [-500, -500], P: [12, 12], SL: [0.5, 0.5], SR: [0.1, 0.1] });
    const d = buildDataset(raw, { SA: { column: "SA", unit: "deg" }, FZ: { column: "FZ", unit: "N" }, SL: { column: "SR", unit: "-" } }, "SAE");
    expect(channelRefs(d)).toEqual(["SA", "SL", "FZ", "raw P", "raw SL"]);
    expect(channelData(d, "P")).toBeUndefined();
    expect([channelData(d, "SL")![0], channelData(d, "raw SL")![0], channelData(d, "raw P")![0]]).toEqual([0.1, 0.5, 12]);
  });

  it("maps names written with underscores", () => {
    const m = autoMap(table({ slip_angle: [1], normal_force: [1], SR_RE: [1] }));
    expect([m.SA?.column, m.FZ?.column, m.SL?.column]).toEqual(["slip_angle", "normal_force", "SR_RE"]);
  });
});

describe("CSV with blank cells", () => {
  const N = NaN;
  const same = (raw: RawTable, opts = {}) => {
    const back = readDelimited(writeCsv(raw), "t", opts);
    expect(back.columns.map((c) => [c.name, [...c.data]])).toEqual(raw.columns.map((c) => [c.name, [...c.data]]));
  };
  it.each<[string, Record<string, number[]>]>([
    ["blank columns", { a: [1, 2, 3], b: [N, N, N], c: [N, N, N], d: [4, 5, 6] }],
    ["a mostly blank first row", { a: [1, 2, 3], b: [N, 5, 6], c: [N, 5, 6], d: [N, 5, 6] }],
    ["one column with gaps", { a: [N, 1, N, 2, N] }],
    ["no rows", { a: [], b: [] }],
    ["all blank", { a: [N, N], b: [N, N] }],
  ])("reads back exactly: %s", (_n, cols) => same(table(cols), { exact: true }));

  it("a plain import copes with blank columns too, and still finds the units row and skips the preamble", () => {
    same(table({ a: [1, 2, 3], b: [N, N, N], c: [N, N, N], d: [4, 5, 6] }));
    const t = readDelimited("Test,8,\nRun,12,\nSA,FZ,P\ndeg,N,\n1,-500,83\n2,-500,83\n");
    expect(t.columns.map((c) => [c.name, c.unit, c.data.length])).toEqual([["SA", "deg", 2], ["FZ", "N", 2], ["P", "", 2]]);
  });
});

describe("Bin step", () => {
  it("keeps samples outside the bins unless told to drop them", () => {
    const d = buildDataset(table({ SA: [0, 0, 0, 0], FZ: [100, 500, 900, 2000] }), { SA: { column: "SA", unit: "deg" }, FZ: { column: "FZ", unit: "N" } }, "ISO-W");
    const step = (dropBetween: boolean): CollectionStep => ({ id: "b", kind: "levels", enabled: true, channel: "FZ", bins: [{ lo: 0, hi: 200 }, { lo: 400, hi: 600 }], keep: [1], dropBetween });
    const left = (drop: boolean) => [...applySteps(d, [step(drop)]).ds.ch.FZ!];
    expect(left(true)).toEqual([500]);
    expect(left(false)).toEqual([500, 900, 2000]);
  });
});

describe("MF5.2 and several pressures", () => {
  it("says that they are fitted together", () => {
    const d = ds(genRun(synthModel(), { pressuresKpa: [55, 83, 110], camberDeg: [0] }), "p");
    const cond = detectConditions(d);
    const def = STAGE_BY_ID.get("fy-load")!;
    const m52 = synthModel("mf52");
    expect(planStage(def, d, cond, m52).note).toContain("3 pressures are fitted together");
    expect(planStage(def, d, cond, synthModel()).note).toBeUndefined();
  });
});

describe(".tir export", () => {
  const imported = () => parseTir("[MODEL]\nPROPERTY_FILE_FORMAT = 'PAC2002'\nFITTYP = 6\n[VERTICAL]\nFNOMIN = 1100\n[LATERAL_COEFFICIENTS]\nPCY1 = 1.4\nPDY1 = 2.5\nPKY1 = -42\nPKY2 = 1.9\n").model;

  it("names the format of the variant the model is now", () => {
    const m = imported();
    expect(writeTir(m)).toContain("'PAC2002'");
    const now61 = writeTir({ ...m, variant: "mf61" });
    expect(now61).toContain("'MF_61'");
    expect(now61).not.toContain("PAC2002");
    expect(writeTir({ ...m, strings: { PROPERTY_FILE_FORMAT: "USER" } })).toContain("'USER'");
  });

  it("writes the defaults it uses, so a reader that takes missing entries as 0 gets the same tire", () => {
    const m: TireModel = { ...imported(), variant: "mf61" };
    const text = writeTir(m);
    const back = parseTir(text).model;
    expect([back.coeffs.PKY4, back.coeffs.NOMPRES, back.coeffs.INFLPRES]).toEqual([2, 83000, 83000]);
    expect(text).not.toMatch(/RIM_RADIUS|VERTICAL_DAMPING/);
    const at = { Fz: 900, alpha: 0.05, kappa: 0.02, gamma: 0.03 };
    expect(evaluate(back, at)).toEqual(evaluate(m, at));
  });
});
