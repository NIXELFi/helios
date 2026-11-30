import { describe, expect, it } from "vitest";
import { subjectOf, lapTrace, lapName, metersAt, usAtMeters } from "../compute/lap";
import { compareLaps, sectorTimes, evenEdges, bestTogether } from "../compute/compare";
import { cornersOf, cornerTimes } from "../compute/corners";
import { valueAt, colOf } from "../compute/column";
import { decimate } from "../compute/decimate";
import { autoRange, gridFor, gridText } from "../compute/range";
import { findingsOf, loaderFindings } from "../compute/findings";
import { cleanTrack, fitTrack, noFixOf } from "../compute/geo";
import { axisOf, overlayOn } from "../compute/axis";
import { meta, synth } from "./synthetic";
import { ChannelStore, RateGroup } from "@helios/store";

const s = synth();
const lap = (i: number) => subjectOf(s, i)!;

describe("a lap", () => {
  it("is cut where the beacon says, with out and in not counted", () => {
    expect(s.laps!.laps.map((l) => lapName(s.laps!.laps, s.laps!.laps.indexOf(l)))).toEqual(["Out", "Lap 1", "Lap 2", "Lap 3", "In"]);
  });
  it("has a trace that begins and ends exactly on its edges", () => {
    const l = s.laps!.laps[1]!;
    const t = lapTrace(s, l, "gps.speed")!;
    expect(t.t[0]).toBe(l.startUs);
    expect(t.t[t.t.length - 1]).toBe(l.endUs);
    expect(Number.isFinite(t.v[0]!)).toBe(true);
  });
  it("goes along its distance and back", () => {
    const m = lap(1);
    for (const f of [0, 0.1, 0.5, 0.93, 1]) expect(metersAt(m, usAtMeters(m, f * m.len))).toBeCloseTo(f * m.len, 3);
  });
  it("reads nothing before the run, after it, or in a dropout", () => {
    const c = colOf(s.store, "gps.speed")!;
    expect(valueAt(c, -1)).toBeNull();
    expect(valueAt(c, c.t[c.t.length - 1]! + 1)).toBeNull();
    const st = new ChannelStore();
    st.addRateGroup(RateGroup.fromColumns({ id: "g", nominalRateHz: 10, time: BigInt64Array.from([0n, 100000n, 200000n, 300000n, 9000000n, 9100000n]), columns: new Map([["x", Float64Array.from([1, 2, 3, 4, 5, 6])]]) }), [meta("x", "")]);
    const x = colOf(st, "x")!;
    expect(valueAt(x, 150000)).toBeCloseTo(2.5);
    expect(valueAt(x, 5_000_000)).toBeNull();
  });
});

describe("two laps", () => {
  it("end at the gap, whatever their distances integrate to", () => {
    const other = synth({ id: "user:b", lapTimes: [31, 30.2], speedScale: 1.03 });
    for (const [a, b] of [[lap(1), lap(2)], [lap(3), subjectOf(other, 1)!]] as const) {
      const c = compareLaps(a, b)!;
      const gap = a.lap!.durationS - b.lap!.durationS;
      expect(c.gap).toBeCloseTo(gap, 9);
      expect(c.deltaAt(a.len)).toBeCloseTo(gap, 6);
      expect(c.deltaAt(0)).toBeCloseTo(0, 6);
    }
  });
  it("says when they are not the same length", () => {
    const other = synth({ id: "user:c", speedScale: 1.06 });
    expect(compareLaps(lap(1), subjectOf(other, 1)!)!.fair).toBe(false);
    expect(compareLaps(lap(1), lap(2))!.fair).toBe(true);
  });
  it("is the same point of the lap across, not the same time", () => {
    const ax = axisOf(lap(1), "distance");
    const o = overlayOn(ax, lap(2));
    expect(o.xOf(lap(2).endUs)).toBeCloseTo(ax.len, 6);
    expect(o.usOf(ax.len / 2)).toBeCloseTo(usAtMeters(lap(2), lap(2).len / 2), 0);
  });
});

describe("sectors", () => {
  it("sum to the lap at any sample rate", () => {
    for (const hz of [10, 20, 100]) {
      const r = synth({ hz, lapTimes: [62.418, 63] });
      for (const n of [2, 3, 5]) {
        const t = sectorTimes(subjectOf(r, 1)!, evenEdges(n))!;
        expect(t.reduce((a, b) => a + b, 0)).toBeCloseTo(r.laps!.laps[1]!.durationS, 6);
      }
    }
  });
  it("together are never slower than the best lap", () => {
    const all = [1, 2, 3].map((i) => sectorTimes(lap(i), evenEdges(3)));
    const b = bestTogether(all)!;
    expect(b.total).toBeLessThanOrEqual(Math.min(...s.laps!.laps.filter((l) => l.trusted).map((l) => l.durationS)) + 1e-9);
  });
});

describe("corners", () => {
  it("are found on one lap: two corners are T1 and T2, whatever the laps", () => {
    expect(cornersOf(lap(3)).map((c) => c.name)).toEqual(["T1", "T2"]);
    expect(cornersOf(lap(3))[0]!.at).toBeCloseTo(0.2, 0);
  });
  it("gain what the lap gains, to the millisecond", () => {
    const c = compareLaps(lap(3), lap(2))!;
    const t = cornerTimes(c, cornersOf(lap(3)));
    expect(Math.round(t.reduce((a, b) => a + b, 0) * 1000)).toBe(Math.round(c.gap * 1000));
  });
});

describe("drawing", () => {
  it("keeps a one sample spike at any zoom", () => {
    const n = 50_000;
    const t = Float64Array.from({ length: n }, (_, i) => i * 1000);
    const v = new Float64Array(n);
    v[31_337] = 99;
    for (const px of [1200, 120, 12]) {
      const ys: number[] = [];
      decimate(t, t, v, 0, 0, n, 0, px / (n * 1000), Infinity, false, (_x, y) => ys.push(y), (_x, y) => ys.push(y));
      expect(Math.max(...ys)).toBe(99);
      expect(ys.length).toBeLessThanOrEqual(px * 4 + 8);
    }
  });
  it("breaks the line at a gap and at a missing number", () => {
    const t = Float64Array.from([0, 1, 2, 100, 101, 102]);
    const v = Float64Array.from([1, 1, 1, 1, NaN, 1]);
    let moves = 0;
    decimate(t, t, v, 0, 0, 6, 0, 10, 20, false, () => moves++, () => {});
    expect(moves).toBe(3);
  });
  it("gives throttle its own scale and never clips in silence", () => {
    const c = colOf(s.store, "gps.speed")!;
    const r = autoRange({ windows: [{ col: c, startUs: 0, endUs: 1e12 }] })!;
    expect(r.clipHi || r.clipLo).toBe(false);
    const v = Float64Array.from({ length: 2000 }, (_, i) => (i === 700 ? 1e6 : Math.sin(i / 9)));
    const spiky = { ...c, t: Float64Array.from(v, (_, i) => i), v };
    const q = autoRange({ windows: [{ col: spiky, startUs: 0, endUs: 2000 }] })!;
    expect(q.clipHi).toBe(true);
    expect(q.hi).toBeLessThan(2);
    const pct = autoRange({ registry: { min: 0, max: 100, units: "%" }, windows: [{ col: { ...c, v: new Float64Array(c.v.length).fill(12) }, startUs: 0, endUs: 1e12 }] })!;
    expect(pct.lo).toBeLessThan(0);
    expect(pct.hi).toBeGreaterThan(100);
  });
  it("writes round gridlines", () => {
    expect(gridFor({ lo: -8, hi: 108 }, 3).map((g) => gridText(g, 50))).toContain("50");
    expect(gridText(0.25, 0.25)).toBe("0.25");
    expect(gridText(4000, 2000)).toBe("4,000");
  });
});

describe("position", () => {
  it("is not destroyed by a start without a fix", () => {
    const r = synth({ noGps: 8 });
    const t = cleanTrack(r)!;
    const f = fitTrack(t, 400, 230, { l: 10, r: 10, t: 10, b: 10 });
    const xs = [...t.x].map(f.X);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(150);
    expect(noFixOf(r)!.endUs / 1e6).toBeCloseTo(8, 0);
  });
  it("keeps the shape of the ground", () => {
    const t = cleanTrack(s)!;
    const f = fitTrack(t, 800, 200, { l: 0, r: 0, t: 0, b: 0 });
    const w = Math.max(...[...t.x].map(f.X)) - Math.min(...[...t.x].map(f.X));
    const h = Math.max(...[...t.y].map(f.Y)) - Math.min(...[...t.y].map(f.Y));
    expect(w / h).toBeCloseTo(160 / 120, 1);
  });
});

describe("findings", () => {
  const oil = (units: string, stated: boolean) => synth({
    extra: (t) => ({ "engine.oil_pressure": t > 40 && t < 40.5 ? 60 : 320, "engine.rpm": t < 2 ? 0 : 9000 }),
    extraMeta: { "engine.oil_pressure": { units, display_name: "Oil Pressure", warn: 200, alarm: 100, ...(stated ? { source_units: units } : { source_units: undefined }) }, "engine.rpm": { units: "rpm" } },
  });
  it("finds a low side alarm with where, how long and how low", () => {
    const f = findingsOf(oil("kPa", true), undefined, { list: [] });
    const x = f.list[0]!;
    expect(x.red).toBe(true);
    expect(x.title).toBe("Oil Pressure under 100 kPa");
    expect(x.text).toMatch(/^Lap 2, 0\.5 s while running\. Lowest 60/);
    expect(f.limits).toHaveLength(1);
  });
  it("never raises a limit in a unit the file does not state", () => {
    const f = findingsOf(oil("kPa", false), undefined, { list: [] });
    expect(f.list.some((x) => x.red)).toBe(false);
    expect(f.list.find((x) => x.kind === "unit")!.title).toBe("Oil Pressure: unit not confirmed");
    expect(f.limits).toHaveLength(0);
  });
  it("does not count a stopped engine", () => {
    const r = synth({ extra: () => ({ "engine.oil_pressure": 0, "engine.rpm": 0 }), extraMeta: { "engine.oil_pressure": { units: "kPa", display_name: "Oil Pressure", warn: 200, alarm: 100 }, "engine.rpm": { units: "rpm" } } });
    expect(findingsOf(r).list.some((x) => x.kind === "limit")).toBe(false);
  });
  it("says flat, only beside a sibling that moves", () => {
    const r = synth({ extra: (t) => ({ "drivetrain.wheel_speed_fl": t, "drivetrain.wheel_speed_rr": 0 }) });
    const f = findingsOf(r).list.filter((x) => x.kind === "flat");
    expect(f.map((x) => x.channelId)).toEqual(["drivetrain.wheel_speed_rr"]);
  });
  it("gathers the loader's warnings", () => {
    const w = [...Array(12)].map((_, i) => `channel \`Col ${i}\` semantic-mapped to \`x.y${i}\` (Thing ${i})`);
    const f = loaderFindings([...w, "column `Mode` has 412/800 non-empty cells that failed to parse as number"]);
    expect(f.map((x) => x.title)).toEqual(["12 columns matched by name", "Mode is not all numbers"]);
    expect(f[1]!.text).toBe("412 of 800 cells are not numbers.");
  });
});
