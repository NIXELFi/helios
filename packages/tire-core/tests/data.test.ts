import { describe, it, expect } from "vitest";
import {
  autoMap,
  buildDataset,
  converter,
  deriveNominals,
  detectConditions,
  guessConvention,
  importFile,
  matToTable,
  readDelimited,
  writeCsv,
  stratifiedSample,
  type MatValue,
  type RawTable,
} from "../src";
import { synthModel } from "./fixtures";
import { genRun, toTtcText, writeMat } from "./gen";

const DEG = Math.PI / 180;
const enc = (s: string) => new TextEncoder().encode(s);

function datasetFrom(raw: RawTable) {
  const map = autoMap(raw);
  return buildDataset(raw, map, guessConvention(raw, map));
}

describe("units", () => {
  it("converts the TTC USCS units", () => {
    expect(converter("force", "lb")!(100)).toBeCloseTo(444.822, 3);
    expect(converter("pressure", "psi")!(12)).toBeCloseTo(82737.1, 1);
    expect(converter("moment", "ft-lb")!(10)).toBeCloseTo(13.558, 3);
    expect(converter("speed", "mph")!(25)).toBeCloseTo(11.176, 3);
    expect(converter("temperature", "degF")!(212)).toBeCloseTo(100, 9);
    expect(converter("angle", "deg")!(180)).toBeCloseTo(Math.PI, 12);
  });
});

describe("TTC .dat reader", () => {
  const raw = genRun(synthModel(), { loadsN: [445, 890], sweepN: 40 });
  const text = toTtcText(raw);

  it("finds the names and units rows under a description line", () => {
    const t = readDelimited(text, "run1.dat");
    expect(t.description).toMatch(/synthetic/);
    expect(t.columns.map((c) => c.name)).toContain("FZ");
    expect(t.columns.find((c) => c.name === "MZ")!.unit).toBe("N-m");
    expect(t.columns[0].data.length).toBe(raw.columns[0].data.length);
  });

  it("auto-maps TTC channels, detects SAE and converts to ISO-W SI", () => {
    const t = readDelimited(text, "run1.dat");
    const map = autoMap(t);
    expect(map.SA?.column).toBe("SA");
    expect(guessConvention(t, map)).toBe("SAE");
    const ds = buildDataset(t, map, "SAE");
    // Load becomes positive, slip angle flips sign and goes to radians.
    expect(Math.min(...ds.ch.FZ!)).toBeGreaterThan(0);
    const saRaw = raw.columns.find((c) => c.name === "SA")!.data;
    expect(ds.ch.SA![50]).toBeCloseTo(-saRaw[50] * DEG, 8);
    expect(ds.ch.RL![0]).toBeLessThan(1); // cm → m
    expect(ds.warnings).toEqual([]);
  });

  it("goes through importFile by extension", () => {
    const imp = importFile("run1.dat", enc(text));
    expect(imp.kind).toBe("table");
  });
});

describe("generic CSV", () => {
  it("reads units from headers and comma delimiters", () => {
    const csv = `time [s],SA (deg),Fz [N],Fy (N),camber (deg)\n0,1,800,-1000,0\n0.01,2,800,-1800,0\n`;
    const t = readDelimited(csv, "x.csv");
    const map = autoMap(t);
    expect(map.SA).toEqual({ column: "SA (deg)", unit: "deg" });
    expect(map.FZ?.unit).toBe("N");
    expect(map.IA?.column).toBe("camber (deg)");
    expect(guessConvention(t, map)).toBe("ISO-W");
    const ds = buildDataset(t, map, "ISO-W");
    expect(ds.ch.SA![1]).toBeCloseTo(2 * DEG, 12);
    expect(ds.ch.FY![1]).toBe(-1800);
  });

  it("errors clearly on text with no table", () => {
    expect(() => readDelimited("just some words\nand more words", "x.txt")).toThrow(/header row/);
  });
});

describe("MAT v5 reader", () => {
  const sa = Float64Array.from({ length: 50 }, (_, i) => i - 25);
  const fz = Float64Array.from({ length: 50 }, () => -890);
  for (const compress of [false, true]) {
    it(`reads ${compress ? "compressed" : "uncompressed"} numeric vectors and char arrays`, () => {
      const bytes = writeMat([{ name: "SA", data: sa }, { name: "FZ", data: fz }, { name: "tireid", data: "SYNTH 18x6-10" }], compress);
      const imp = importFile("run.mat", bytes);
      expect(imp.kind).toBe("table");
      if (imp.kind !== "table") return;
      expect(imp.table.columns.map((c) => c.name).sort()).toEqual(["FZ", "SA"]);
      expect(Array.from(imp.table.columns.find((c) => c.name === "SA")!.data)).toEqual(Array.from(sa));
      expect(imp.table.description).toContain("SYNTH 18x6-10");
    });
  }

  it("rejects v7.3 files with instructions", () => {
    const b = new Uint8Array(200).fill(32);
    b.set(enc("MATLAB 7.3 MAT-file, Platform: x"), 0);
    expect(() => importFile("run.mat", b)).toThrow(/-v7/);
  });
});

describe("conditions and nominals", () => {
  const raw = genRun(synthModel("mf61"), { loadsN: [222, 445, 667, 890, 1112], camberDeg: [0, 2, 4], pressuresKpa: [69, 83, 83, 97], sweepN: 120 });
  const ds = datasetFrom(raw);
  const cond = detectConditions(ds);

  it("finds the load, camber and pressure set points", () => {
    expect(cond.fz.levels.map((v) => Math.round(v))).toEqual([222, 445, 667, 890, 1112]);
    expect(cond.ia!.levels.map((v) => Math.round(v / DEG))).toEqual([0, 2, 4]);
    expect(cond.p!.levels.map((v) => Math.round(v / 1000))).toEqual([69, 83, 97]);
    // ramps between set points are left unlabelled
    expect(cond.bin.filter((b) => b === "").length).toBeGreaterThan(0);
  });

  it("derives FNOMIN, NOMPRES, LONGVL, R0, Cz and ranges", () => {
    const d = Object.fromEntries(deriveNominals(ds, cond, "mf61").map((x) => [x.key, x.value]));
    expect(d.FNOMIN).toBe(667);
    expect(d.NOMPRES).toBe(83000); // tested twice as often
    expect(d.LONGVL).toBeCloseTo(40 / 3.6, 2);
    expect(d.UNLOADED_RADIUS).toBeCloseTo(0.26, 4);
    expect(d.VERTICAL_STIFFNESS / 120000).toBeCloseTo(1, 2);
    expect(d.ALPMAX).toBeGreaterThan(0.18);
    expect(d.FZMAX).toBeGreaterThan(1000);
  });

  it("uses the static corner load when a vehicle is given", () => {
    const d = deriveNominals(ds, cond, "mf61", { massKg: 280, frontFraction: 0.47, axle: "rear" }).find((x) => x.key === "FNOMIN")!;
    expect(d.value).toBe(Math.round((280 * 9.80665 * 0.53) / 2));
    expect(d.method).toMatch(/static/);
  });

  it("skips pressure nominals for MF5.2", () => {
    expect(deriveNominals(ds, cond, "mf52").some((x) => x.key === "NOMPRES")).toBe(false);
  });
});

describe("stratified sampling", () => {
  it("shares the budget across groups and keeps small groups whole", () => {
    const idx = Array.from({ length: 1100 }, (_, i) => i);
    const group = (i: number) => (i < 100 ? "small" : "big");
    const s = stratifiedSample(idx, group, 300);
    const small = Array.from(s).filter((i) => i < 100).length;
    expect(small).toBe(100);
    expect(s.length).toBeLessThanOrEqual(300);
    expect(s.length).toBeGreaterThan(290);
  });
});

describe("writeCsv round trip", () => {
  it("reads back the same names, units and values exactly", () => {
    const raw = genRun(synthModel(), { loadsN: [445], sweepN: 30, noise: 0.01 });
    raw.columns.push({ name: "no unit", unit: "", data: Float64Array.from({ length: raw.columns[0].data.length }, (_, i) => (i % 5 === 0 ? NaN : 0.1 * i + 1 / 3)) });
    const csv = writeCsv(raw);
    expect(csv.split("\n")[0]).toContain("SA [deg]");
    const imp = importFile("x.csv", enc(csv));
    expect(imp.kind).toBe("table");
    if (imp.kind !== "table") return;
    expect(imp.table.columns.map((c) => c.name)).toEqual(raw.columns.map((c) => c.name));
    expect(imp.table.columns.map((c) => c.unit)).toEqual(raw.columns.map((c) => c.unit));
    for (let k = 0; k < raw.columns.length; k++) {
      const a = raw.columns[k].data;
      const b = imp.table.columns[k].data;
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) expect(Object.is(b[i], a[i])).toBe(true);
    }
  });
});

describe("units the file states, or doesn't", () => {
  const ch = (s: string): MatValue => ({ kind: "char", dims: [1, s.length], rows: [s] });
  const cell = (a: string[]): MatValue => ({ kind: "cell", dims: [1, a.length], items: a.map(ch) });
  const vec = (v: number): MatValue => ({ kind: "numeric", dims: [50, 1], data: new Float64Array(50).fill(v) });
  const vars = (channel?: MatValue) => new Map<string, MatValue>([["FZ", vec(-250)], ["P", vec(12)], ["SA", vec(1)], ...(channel ? [["channel", channel] as [string, MatValue]] : [])]);
  const load = (channel?: MatValue) => {
    const t = matToTable(vars(channel), "run.mat");
    return buildDataset(t, autoMap(t), "SAE");
  };

  it("reads US units from a .mat channel struct, as cell lists or one struct per channel", () => {
    const names = ["FZ", "P", "SA"];
    const us = ["lb", "psi", "deg"];
    const lists = load({ kind: "struct", dims: [1, 1], fields: ["name", "units"], elements: [{ name: cell(names), units: cell(us) }] });
    const each = load({ kind: "struct", dims: [1, 3], fields: ["name", "units"], elements: names.map((n, i) => ({ name: ch(n), units: ch(us[i]) })) });
    for (const d of [lists, each]) {
      expect(d.ch.FZ![0]).toBeCloseTo(1112.06, 1);
      expect(d.ch.P![0]).toBeCloseTo(82737, 0);
      expect(d.warnings).toEqual([]);
    }
  });

  it("warns when it has to assume units", () => {
    expect(load().warnings.join()).toMatch(/FZ \(read as N\).*P \(read as kPa\)/);
  });
});
