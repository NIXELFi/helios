import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { damageOf, exceedance, humpOf, matrixOf, meanSpectrum, rainflow, reversed, shareBelow, spectrumOf, tidyStep, type Signal } from "./cycles";
import { unpack, type Track } from "./history";
import { SIGNALS, partOf, partSignal, signalOf, signalsOfParts, type SignalContext } from "./signals";
import type { CarModel } from "./corners";
import type { Part } from "./types";

const wave = (n: number, hz: number, f: (t: number) => number): Signal => ({ x: Float32Array.from({ length: n }, (_, i) => f(i / hz)), hz, starts: [0], top_hz: hz / 2 });
const sin = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t);

describe("rainflow", () => {
  it("matches the standard's example, with the middle of each cycle", () => {
    // ASTM E1049-85, figure 6.
    const x = [-2, 1, -3, 5, -1, 3, -4, 4, -2], c = rainflow(x, 0.1);
    const got = Array.from(c.range, (r, i) => [r, c.mean[i], c.count[i]]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    expect(got).toEqual([[3, -0.5, 0.5], [4, -1, 0.5], [4, 1, 1], [6, 1, 0.5], [8, 0, 0.5], [8, 1, 0.5], [9, 0.5, 0.5]]);
    c.range.forEach((r, i) => expect(Math.abs(x[c.to[i]!]! - x[c.from[i]!]!)).toBe(r));
  });
  it("counts a small bump riding on a corner apart from the corner", () => {
    const s = wave(4000, 100, (t) => 10 * sin(0.1, t) + 2 * sin(5, t)), c = rainflow(s.x, 1);
    const big = c.range.filter((r) => r > 15).length, small = c.range.filter((r) => r > 2 && r < 6).length;
    expect(big).toBeGreaterThanOrEqual(6);
    expect(small).toBeGreaterThan(150);
    // Ignoring moves under 6 leaves the corners alone.
    expect(rainflow(s.x, 6).range.every((r) => r > 6)).toBe(true);
  });
  it("skips what it cannot read, and a flat line has no cycles", () => {
    expect(rainflow([0, NaN, 5, 5, 0], 1).range.length).toBe(2);
    expect(rainflow([3, 3, 3], 0).range.length).toBe(0);
    expect(rainflow([], 1).range.length).toBe(0);
  });
});

describe("damage", () => {
  const curve = [[1e3, 400], [1e6, 200]] as const;
  it("adds up a share of a life for each cycle", () => {
    const c = { range: Float32Array.of(4, 4), mean: Float32Array.of(0, 0), count: Float32Array.of(1, 0.5), from: new Uint32Array(2), to: new Uint32Array(2) };
    const d = damageOf(c, { mpa: 100, still_mpa: 0, rule: "none", uts_mpa: null, curve });
    expect(d[0]).toBeCloseTo(1e-6, 12);
    expect(d[1]).toBeCloseTo(0.5e-6, 12);
    expect(damageOf(c, { mpa: 100, still_mpa: 0, rule: "none", uts_mpa: null, curve: [] })[0]).toBe(0);
  });
  it("makes a steady pull cost more, and gives squeezing no credit", () => {
    expect(reversed(100, 200, "goodman", 400)).toBe(200);
    expect(reversed(100, 100, "swt", null)).toBeCloseTo(141.42, 2);
    expect(reversed(100, -200, "goodman", 400)).toBe(100);
    expect(reversed(100, 200, "none", 400)).toBe(100);
    expect(reversed(100, 500, "goodman", 400)).toBe(Infinity);
    // Without a strength Goodman has nothing to go by.
    expect(reversed(100, 200, "goodman", null)).toBe(100);
  });
});

describe("plots", () => {
  it("keeps every cycle, in tidy steps", () => {
    const c = rainflow(wave(5000, 100, (t) => 8 * sin(0.37, t) + 3 * sin(2.3, t)).x, 0.5), total = c.count.reduce((a, b) => a + b, 0);
    const m = matrixOf([c, c]);
    expect(m.cells.reduce((a, b) => a + b, 0)).toBeCloseTo(2 * total, 6);
    expect(m.range_step).toBe(1);
    const e = exceedance([c]);
    expect(e[0]![0]).toBeCloseTo(Math.max(...c.range), 4);
    expect(e.at(-1)![1]).toBeCloseTo(total, 6);
    expect(e.every((p, i) => !i || (p[0] < e[i - 1]![0] && p[1] >= e[i - 1]![1]))).toBe(true);
    expect([tidyStep(9, 10), tidyStep(31, 30), tidyStep(0, 5)]).toEqual([1, 2, 1]);
    expect(matrixOf([]).rows).toBe(0);
  });
});

describe("frequency", () => {
  it("puts a wave's power where it belongs", () => {
    const s = spectrumOf(wave(20000, 100, (t) => 3 * sin(3.3, t) + 0.5 * sin(14, t)))!;
    // A sine of 3 has a mean square of 4.5.
    const sum = (a: number, b: number) => s.power.reduce((t, p, i) => { const f = (i + 1) * s.df; return f > a && f < b ? t + p * s.df : t; }, 0);
    expect(sum(3, 3.6)).toBeCloseTo(4.5, 1);
    expect(sum(13.5, 14.5)).toBeCloseTo(0.125, 2);
    expect(shareBelow(s, 5)).toBeCloseTo(4.5 / 4.625, 2);
  });
  it("finds the hump on a falling slope, and none where there is none", () => {
    let seed = 7;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    let slow = 0, a = 0, b = 0;
    const w = (2 * Math.PI * 4) / 100, body = wave(60000, 100, () => { slow = 0.995 * slow + rand(); const c = 2 * 0.95 * Math.cos(w) * a - 0.9025 * b + rand() * 0.6; b = a; a = c; return slow * 2 + c; });
    expect(humpOf(spectrumOf(body)!)!).toBeGreaterThan(3.3);
    expect(humpOf(spectrumOf(body)!)!).toBeLessThan(4.7);
    slow = 0;
    expect(humpOf(spectrumOf(wave(60000, 100, () => (slow = 0.98 * slow + rand())))!)).toBeNull();
  });
  it("does not say what was never measured, or guess from a short run", () => {
    const s = { ...wave(4000, 20, (t) => sin(1, t)), top_hz: 2 };
    expect(spectrumOf(s)!.power.length * spectrumOf(s)!.df).toBeLessThanOrEqual(2);
    expect(spectrumOf({ ...wave(1500, 100, (t) => sin(1, t)), starts: [0, 700] })).toBeNull();
    const m = meanSpectrum([spectrumOf(s), spectrumOf(wave(4000, 20, () => 0)), null])!;
    expect(m.power.length).toBe(spectrumOf(s)!.power.length);
    expect(m.power[9]).toBeCloseTo(spectrumOf(s)!.power[9]! / 2, 9);
  });
});

const track = (o: Partial<Track> = {}): Track => ({
  n: 10, starts: [0], imu_hz: 10, dampers: [1, 2, 3, 5].map((v) => new Float32Array(10).fill(v)),
  left: Float32Array.of(1, -1), forward: Float32Array.of(-1, 0.5), speed: Float32Array.of(20, 0), ...o,
});
const answer = (load_n: [number, number, number, number]) => ({ load_n, damper_mm: [0, 0, 0, 0] as [number, number, number, number], link_n: [0, 0] as [number, number], roll_deg: 1 });
const model = { still_n: [600, 600, 700, 700], left: answer([-300, 300, -300, 300]), forward: answer([-200, -200, 200, 200]), air: answer([50, 50, 60, 60]), bars: [{ on: false }, { on: true }], spring_n_per_mm: [40, 40, 45, 45], spring_still_n: [500, 500, 600, 600] } as unknown as CarModel;
const ctx: SignalContext = { model, links: [null, { n_per_g: 200, n_per_mm: 30, blades: [5, 6] }], roll_per_g: [10, 10] };
const xs = (s: ReturnType<typeof signalOf>) => (typeof s === "string" ? s : Array.from(s.x));

describe("signals", () => {
  it("reads what the history holds, and says why when it cannot", async () => {
    const plane = (v: number[]) => { let q = 0; const z = v.map((x) => { const d = x - q; q = x; return (d << 1) ^ (d >> 31); }); return [...z.map((x) => x & 255), ...z.map((x) => (x >> 8) & 255)]; };
    const bytes = [...plane([0, 20, -400, 7, 7, 0, 0, 0, 0, 0]), ...plane([200, -300]), ...plane([0, 40]), ...plane([400, 0])];
    const h = { n: 10, starts: [0, 5], imuHz: 10, dampers: [false, true, false, false], data: deflateSync(Uint8Array.from(bytes)).toString("base64") };
    const t = await unpack(h);
    expect(t.dampers[0]).toBeNull();
    [0, 1, -20, 0.35, 0.35].forEach((v, i) => expect(t.dampers[1]![i]).toBeCloseTo(v, 5));
    expect([t.left[0], t.left[1], t.forward[1], t.speed[0]].map((v) => +v!.toFixed(3))).toEqual([1, -1.5, 0.2, 20]);
    expect(signalOf(t, "damper:fl", ctx)).toBe("sensor");
    await expect(unpack({ ...h, n: 15 })).rejects.toThrow("damaged");
  });
  it("turns dampers and g into forces by the day's setup", () => {
    expect(xs(signalOf(track(), "roll:rear", ctx))[0]).toBe(-2);
    expect(xs(signalOf(track(), "spring:rl", ctx))[0]).toBe(600 + 45 * 3);
    // 200 N per g over 10 mm per g.
    expect(xs(signalOf(track(), "link:rear", ctx))[0]).toBeCloseTo(-40, 5);
    expect(signalOf(track(), "link:front", ctx)).toBe("off");
    expect(signalOf(track(), "tire:fl", { ...ctx, model: null })).toBe("setup");
    expect(xs(signalOf(track(), "tire:fr", ctx))).toEqual([600 + 300 + 200 + 50, 600 - 300 - 100]);
    const g = signalOf(track({ imu_hz: 4 }), "g:side", ctx);
    expect(typeof g !== "string" && [g.hz, g.top_hz]).toEqual([20, 2]);
  });
  it("adds a part's stresses up through each corner, on the side that carries it", () => {
    const point = { name: "Upper arm", still_mpa: 10, cases: [{ load: "turn" as const, g: 2, mpa: 110 }, { load: "braking" as const, g: 1, mpa: 30 }, { load: "power" as const, g: 0.5, mpa: 5 }] };
    const part = (o: Partial<Part>) => ({ id: "p", name: "Arm", side: "", bar: "", fatigue: { points: [{ name: "Hub", cases: [{ load: "wheel", g: 1, mpa: 5 }] }, point], curve: [], source: "" }, ...o }) as unknown as Part;
    const of = (o: Partial<Part>) => xs(signalOf(track(), "part:p:1", { ...ctx, part: { part: part(o), point } }));
    expect(of({ side: "right" })).toEqual([10 + 50 + 20, 10 - 50 - 5]);
    expect(of({ side: "left" })).toEqual([10 - 50 + 20, 10 + 50 - 5]);
    expect(of({})).toEqual([10 + 50 + 20, 10 + 50 - 5]);
    // A place loaded only by the wheel turning is not in the list.
    expect(signalsOfParts([part({})]).map((s) => [s.id, s.name])).toEqual([[partSignal(part({}), 1), "Arm, upper arm"]]);
    expect(partOf("part:p:1", [part({})])!.point.name).toBe("Upper arm");
    expect(partOf("part:q:1", [part({})])).toBeNull();
  });
  it("takes a bar part's stress from the link force on days the bar was on", () => {
    const point = { name: "Blade", link_mpa_per_n: [1, 2, 3, 4, 5, 6, 7] }, part = { id: "b", name: "Blades", bar: "rear", side: "", fatigue: { points: [point], curve: [], source: "" } } as unknown as Part;
    // The worse of blades 5 and 6, at 20 N per mm.
    expect(xs(signalOf(track(), "part:b:0", { ...ctx, part: { part, point } }))[0]).toBeCloseTo(-2 * 20 * 6, 4);
    expect(signalOf(track(), "part:b:0", { ...ctx, part: { part: { ...part, bar: "front" }, point } })).toBe("off");
  });
  it("names every signal once", () => {
    expect(new Set(SIGNALS.map((s) => s.id)).size).toBe(SIGNALS.length);
    for (const s of SIGNALS) expect(["setup", "off", "sensor"].includes(signalOf(track(), s.id, ctx) as string) || typeof signalOf(track(), s.id, ctx) === "object").toBe(true);
  });
});
