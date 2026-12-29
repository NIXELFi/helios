import { describe, expect, it } from "vitest";
import { applyCollection, applySteps, binIndex, binLabels, binStats, buildInput, concatDatasets, makeBins, robustRange, type CollectionStep, type TireDataset } from "../src";

function mk(n: number, f: (i: number) => number, t0 = 0, extra?: Record<string, Float64Array>): TireDataset {
  const fz = new Float64Array(n);
  const et = new Float64Array(n);
  const sa = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    fz[i] = f(i);
    et[i] = t0 + i * 0.1;
  }
  return { name: "s", source: "s", n, ch: { FZ: fz, ET: et, SA: sa }, warnings: [], extra };
}

const step = (o: Partial<CollectionStep> & Record<string, unknown>): CollectionStep => ({ id: "b", kind: "levels", enabled: true, channel: "FZ", keep: null, dropBetween: true, ...o }) as CollectionStep;

describe("bins", () => {
  it("makeBins width / count / exact end", () => {
    const w = makeBins(0, 10, { width: 3 });
    expect(w.length).toBe(4);
    expect(w[3].hi).toBe(10);
    expect(w[0]).toEqual({ lo: 0, hi: 3 });
    const c = makeBins(0, 1, { count: 4 });
    expect(c.length).toBe(4);
    expect(c[3].hi).toBe(1);
    expect(makeBins(0, 1, { width: 0.5, count: 10 }).length).toBe(2);
    expect(makeBins(0, 1, { count: 99999 }).length).toBe(2000);
  });

  it("binIndex edge rules", () => {
    const b = makeBins(0, 2, { width: 1 });
    expect(binIndex(b, 0)).toBe(0);
    expect(binIndex(b, 1)).toBe(1);
    expect(binIndex(b, 2)).toBe(1);
    expect(binIndex(b, -0.1)).toBe(-1);
    expect(binIndex(b, 2.1)).toBe(-1);
    expect(binIndex(b, NaN)).toBe(-1);
    expect(Array.from(binLabels([0.5, 1, 5], b))).toEqual([0, 1, -1]);
  });

  it("binStats with t, gap and visits", () => {
    const bins = [{ lo: 0, hi: 10 }, { lo: 10, hi: 20 }];
    const x = [1, 3, 15, 5, 7, 99, 12];
    const t = [0, 1, 2, 3, 4, 100, 101];
    const s = binStats(x, bins, t);
    expect(s[0].count).toBe(4);
    expect(s[0].frac).toBeCloseTo(4 / 7);
    expect(s[0].mean).toBe(4);
    expect(s[0].median).toBe(4);
    expect(s[0].std).toBeCloseTo(Math.sqrt(5));
    expect(s[0].min).toBe(1);
    expect(s[0].max).toBe(7);
    expect(s[0].visits).toBe(2);
    expect(s[0].time).toBe(4);
    expect(s[1].count).toBe(2);
    expect(s[1].visits).toBe(2);
    // the 96 s gap after the 99 sample counts as 1 s; the 99 sample is outside every bin
    expect(s[1].time).toBe(2);
    expect(binStats(x, bins)[0].time).toBeNull();
    expect(Number.isNaN(binStats([1], [{ lo: 5, hi: 6 }])[0].mean)).toBe(true);
  });

  it("robustRange ignores NaN and outliers", () => {
    const x = Array.from({ length: 1000 }, (_, i) => i / 999);
    x.push(NaN, 1e9, -1e9);
    const [lo, hi] = robustRange(x);
    expect(lo).toBeGreaterThan(-1);
    expect(hi).toBeLessThan(2);
    expect(robustRange([NaN])).toEqual([0, 0]);
  });

  it("Bin step on FZ", () => {
    const d = mk(30, (i) => (i < 10 ? 100 : i < 20 ? 500 : 900));
    const bins = [{ lo: 0, hi: 300 }, { lo: 400, hi: 600 }, { lo: 800, hi: 1000 }];
    const keep1 = applyCollection([d], [step({ bins, keep: [1] })]);
    expect(keep1.ds.n).toBe(10);
    expect(Array.from(keep1.ds.ch.FZ!).every((v) => v === 500)).toBe(true);
    const gap = mk(10, (i) => (i < 5 ? 100 : 350));
    expect(applyCollection([gap], [step({ bins, keep: null })]).ds.n).toBe(5);
    expect(applyCollection([gap], [step({ bins, keep: null, dropBetween: false })]).ds.n).toBe(10);
    expect(applyCollection([gap], [step({ bins, keep: [0], dropBetween: false })]).ds.n).toBe(10);
    const r = applyCollection([d], [step({ bins, keep: [1] })]).reports[0];
    expect(r.bins).toEqual(binStats(d.ch.FZ!, bins, d.ch.ET));
    expect(applyCollection([d], [step({ bins: [] })]).reports[0].note).toBe("no bins set");
  });

  it("Bin step on a raw extra column", () => {
    const d = mk(6, () => 500, 0, { TSTI: Float64Array.from([10, 20, 30, 40, 50, 60]) });
    const r = applyCollection([d], [step({ channel: "TSTI", bins: [{ lo: 25, hi: 45 }], keep: [0] })]);
    expect(r.ds.n).toBe(2);
    expect(Array.from(r.ds.extra!.TSTI)).toEqual([30, 40]);
    expect(applyCollection([d], [step({ channel: "TSTI" })]).reports[0].note).toBe("no bins set");
  });

  it("concat renumber", () => {
    const a = mk(5, () => 1, 100);
    const b = mk(4, () => 2, 7);
    const c = concatDatasets([a, b], "x", { renumber: true });
    expect(c.n).toBe(9);
    expect(Array.from(c.row!)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const et = c.ch.ET!;
    expect(et[0]).toBe(0);
    for (let i = 1; i < 9; i++) expect(et[i]).toBeGreaterThan(et[i - 1]);
    expect(et[5]).toBeCloseTo(et[4] + 0.1);
    expect(Array.from(c.origin!.src).every((v) => v === 0)).toBe(true);
    expect(Array.from(c.origin!.pos)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const r = applyCollection([a, b], [step({ bins: [{ lo: 1.5, hi: 3 }], keep: [0] })], "r", undefined, { renumber: true });
    expect(r.kept.length).toBe(1);
    expect(r.kept[0].length).toBe(9);
    expect(r.kept[0].reduce((s, v) => s + v, 0)).toBe(r.ds.n);
    expect(r.ds.n).toBe(4);
    expect(r.input.n).toBe(9);
    expect(buildInput([a], "q").origin!.src.length).toBe(5);
  });

  it("applySteps without origin", () => {
    const d = mk(10, (i) => i);
    const r = applySteps(d, [step({ bins: [{ lo: 3, hi: 6 }], keep: [0] })]);
    expect(r.ds.n).toBe(4); // last bin includes its hi
    expect(Array.from(r.kept)).toEqual([0, 0, 0, 1, 1, 1, 1, 0, 0, 0]);
  });
});
