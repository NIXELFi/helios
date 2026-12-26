import { describe, expect, it } from "vitest";
import { countRuns, stageOf, summariseParts, type BarState } from "./compute";
import { cyclesToFail, damageAt, noLoads } from "./fatigue";
import { noTires, type Loads, type Part, type Run, type Session } from "./types";

const at = (g: number, n: number) => { const v = Array<number>(Math.round(g * 10)).fill(0); v[Math.round(g * 10) - 1] = n; return v; };
const loads = (o: Partial<Loads> = {}): Loads => ({ ...noLoads(), ...o });
const day = (id: string, date: string, o: Partial<Session> = {}): Session => ({ id, created_at: "", car: "A", name: id, date, location: "", condition: "dry", folder: "", ambient_c: null, track_c: null, humidity_pct: null, wind_kmh: null, fuel_used_l: null, setup_id: "", tires: noTires(), notes: "", ...o });
const run = (session_id: string, km: number, l: Loads | null, o: Partial<Run> = {}): Run => ({ id: session_id + km, created_at: "", session_id, name: "", path: "", fingerprint: session_id + km, driver: "", excluded: false, distance_override_m: null, tires: null, metrics: { samples: 1, durationS: 1, engineS: 3600, movingS: 1, distanceM: km * 1000, pushedM: 0, gpsShare: 1, odometerM: null, maxSpeedKmh: 60, maxRpm: 0, maxCoolantC: null, maxOilTempC: null, minOilPressKpa: null, minBatteryV: null, loads: l }, ...o });
const part = (o: Partial<Part> = {}): Part => ({ id: "p", created_at: "", car: "A", name: "p", serial: "", system: "Suspension", installed_on: "", removed_on: "", prior_km: 0, prior_hours: 0, life_km: null, life_hours: null, notes: "", ...o });
const CURVE: [number, number][] = [[1e3, 300], [1e5, 200], [1e7, 150]];
const one = (p: Part, s: Session[], r: Run[], bars?: Map<string, Record<"front" | "rear", BarState>>) => summariseParts([p], countRuns(s, r), bars)[0]!;

describe("the material curve", () => {
  it("goes through its points, between them on a log-log line, and on past the ends", () => {
    expect(cyclesToFail(200, CURVE)).toBeCloseTo(1e5, -1);
    expect(cyclesToFail(Math.sqrt(300 * 200), CURVE)).toBeCloseTo(1e4, -1);
    expect(cyclesToFail(-200, CURVE)).toBeCloseTo(1e5, -1);
    expect(cyclesToFail(400, CURVE)).toBeLessThan(1e3);
    expect(cyclesToFail(100, CURVE)).toBeGreaterThan(1e9);
  });
  it("does not trip on a flat stretch or an empty curve", () => {
    expect(cyclesToFail(90, [[1e3, 300], [1e5, 100], [1e6, 100]])).toBeGreaterThan(1e6);
    expect(cyclesToFail(200, [])).toBe(Infinity);
    expect(cyclesToFail(0, CURVE)).toBe(Infinity);
  });
});

describe("damage", () => {
  it("scales stress with g from the standing load, and adds the shares up", () => {
    const p = { name: "x", still_mpa: 50, cases: [{ load: "braking" as const, g: 1, mpa: 200 }] };
    expect(damageAt(p, CURVE, loads({ braking: at(1, 1000) }), {})).toBeCloseTo(0.01, 4);
    const half = damageAt(p, CURVE, loads({ braking: at(0.5, 1000) }), {});
    expect(half).toBeCloseTo(1000 / cyclesToFail(125, CURVE), 8);
  });
  it("loads a left part in right turns only", () => {
    const p = { name: "x", cases: [{ load: "turn" as const, g: 1, mpa: 200 }] };
    const l = loads({ turnLeft: at(1, 5000), turnRight: at(1, 1000) });
    expect(["left", "right", ""].map((side) => +damageAt(p, CURVE, l, { side: side as "left" }).toFixed(3))).toEqual([0.01, 0.05, 0.06]);
  });
  it("takes the worst blade setting until one is known", () => {
    const p = { name: "x", roll_mpa_per_mm: [20, 10] };
    const roll = Array<number>(20).fill(0); roll[19] = 100;
    const d = (blade: number | null) => damageAt(p, CURVE, loads({ rollFront: roll }), { bar: "front", blade });
    expect(d(null)).toBe(d(1));
    expect(d(2)).toBeLessThan(d(1));
    expect(damageAt(p, CURVE, loads({ rollFront: roll }), { bar: "rear" })).toBe(0);
  });
});

describe("which days a part counts", () => {
  const days = [day("d1", "2026-04-01", { setup_id: "on" }), day("d2", "2026-04-02", { setup_id: "off" }), day("d3", "2026-04-03")];
  const roll = Array<number>(20).fill(0); roll[19] = 10;
  const runs = [run("d1", 10, loads({ rollFront: roll })), run("d2", 20, loads({ rollFront: roll })), run("d3", 5, loads({ rollFront: roll }))];
  const bars = new Map([["on", { front: { on: true, blade: 2 }, rear: { on: null, blade: null } }], ["off", { front: { on: false, blade: null }, rear: { on: null, blade: null } }]]);
  it("a roll bar follows the setup sheets, and counts days that do not say", () => {
    const p = one(part({ bar: "front" }), days, runs, bars);
    expect(p.km).toBe(15);
    expect(p.cycles.roll).toBe(20);
    expect(p.days.map((d) => [d.session.id, d.on, d.why])).toEqual([["d3", true, "unknown"], ["d2", false, "sheet"], ["d1", true, "sheet"]]);
  });
  it("a choice by hand wins over the sheet, for any part", () => {
    expect(one(part({ bar: "front", days: { d2: true, d3: false } }), days, runs, bars).km).toBe(30);
    expect(one(part({ days: { d1: false } }), days, runs, bars).km).toBe(25);
  });
  it("a typed distance stands for the days up to its date, and later days still add", () => {
    const p = one(part({ typed_km: 100, typed_to: "2026-04-02", bar: "front" }), days, runs, bars);
    expect(p.km).toBe(105);
    expect(p.estimated_km).toBe(100);
    // 30 cycles in 35 km of running, for 100 km, and the 10 of the last day.
    expect(p.cycles.roll).toBeCloseTo((30 / 35) * 100 + 10, 6);
    expect(one(part({ typed_km: 100 }), days, runs, bars).km).toBe(100);
  });
  it("estimates what a log could not say, from the same kind of running", () => {
    const s = [day("a", "2026-01-01", { running: "autocross" }), day("b", "2026-01-02", { running: "straights" }), day("c", "2026-01-03", { running: "autocross" })];
    const r = [run("a", 10, loads({ braking: at(1, 100) })), run("b", 10, loads({ braking: at(1, 20) })), run("c", 5, null)];
    const p = one(part(), s, r);
    expect(p.cycles.braking).toBeCloseTo(170, 6);
    expect(p.estimated_km).toBe(5);
  });
  it("the fatigue life is its worst place, and can be the tightest limit", () => {
    const f = { points: [{ name: "lug", cases: [{ load: "braking" as const, g: 1, mpa: 200 }] }, { name: "bore", cases: [{ load: "braking" as const, g: 1, mpa: 300 }] }], curve: CURVE, source: "" };
    const p = one(part({ fatigue: f, life_km: 1000 }), days, [run("d1", 10, loads({ braking: at(1, 100) }))]);
    expect([p.worst, +p.fatigue!.toFixed(3), +p.used!.toFixed(3)]).toEqual(["bore", 0.1, 0.1]);
    expect(one(part(), days, runs).fatigue).toBeNull();
  });
});

it("splits the season at the competition", () => {
  const s = [day("a", "2026-04-01"), day("b", "2026-05-15", { competition: true }), day("c", "2026-11-14"), day("x", "2026-04-01", { car: "B" })];
  expect(s.map((d) => stageOf(d, s))).toEqual(["before", "competition", "after", null]);
  expect(one(part(), s, [run("a", 1, null), run("b", 2, null), run("c", 4, null)]).by_stage).toEqual({ before: 1, competition: 2, after: 4 });
});
