import { describe, expect, it } from "vitest";
import { averageFuel, countRuns, reliability, summarise, summariseParts, summariseTires, totals, speedOf } from "./compute";
import { noTires, type Issue, type Part, type Run, type RunMetrics, type Session, type SourceReport, type Tire, type TireMeasurement } from "./types";
import { tidyName } from "../scan";
import { patternOf, setPattern } from "./wear";

const session = (id: string, date: string, o: Partial<Session> = {}): Session => ({
  id, created_at: "2026-12-01", car: "SDM26", name: id, date, location: "", condition: "dry", folder: "", ambient_c: null, track_c: null,
  humidity_pct: null, wind_kmh: null, fuel_used_l: null, setup_id: "", tires: noTires(), notes: "", ...o,
});
const metrics = (km: number, o: Partial<RunMetrics> = {}): RunMetrics => ({
  samples: 1, durationS: 600, engineS: 360, movingS: 300, distanceM: km * 1000, pushedM: 0, gpsShare: 1,
  odometerM: null, maxSpeedKmh: 70, maxRpm: 12000, maxCoolantC: 90, maxOilTempC: null, minOilPressKpa: null, minBatteryV: null, ...o,
});
const run = (id: string, session_id: string, km: number, o: Partial<Run> = {}): Run => ({
  id, created_at: "", session_id, name: id, path: "", fingerprint: id, driver: "", excluded: false, distance_override_m: null, tires: null, metrics: metrics(km), ...o,
});
const tire = (id: string, o: Partial<Tire> = {}): Tire => ({
  id, created_at: "", serial: id, set_name: "A", corner: "fl", compound: "R20", kind: "SLK", grade: "", date_code: "", size: "", weight_kg: null, circumference_mm: null, mounted: true, new_depth_mm: 5, min_depth_mm: 1, prior_km: 0, status: "active", notes: "", ...o,
});
const reading = (tire_id: string, date: string, mm: number, o: Partial<TireMeasurement> = {}): TireMeasurement => ({
  id: tire_id + date, created_at: "", tire_id, date, before_running: false, inner_mm: mm, middle_mm: mm + 0.5, outer_mm: null, hardness_a: null, notes: "", ...o,
});
const fl = (id: string) => ({ ...noTires(), fl: id });

describe("counting runs", () => {
  it("counts a copied run once, for the earliest test, in whatever order they were imported", () => {
    const s = [session("nov16", "2026-11-16"), session("nov14", "2026-11-14")];
    const rows = countRuns(s, [run("a16", "nov16", 12, { fingerprint: "x" }), run("b16", "nov16", 5), run("a14", "nov14", 12, { fingerprint: "x" })]);
    expect(totals(rows).km).toBe(17);
    expect(rows.find((r) => r.run.id === "a16")!.copyOf!.id).toBe("nov14");
    expect(summarise(s, rows).map((x) => [x.session.id, x.km, x.copies])).toEqual([["nov16", 5, 1], ["nov14", 12, 0]]);
  });
  it("leaves out excluded runs and prefers a typed distance", () => {
    const rows = countRuns([session("s", "2026-01-01")], [run("a", "s", 3, { excluded: true }), run("b", "s", 3, { distance_override_m: 4500 })]);
    expect(totals(rows)).toMatchObject({ km: 4.5, runs: 1 });
  });
  it("never treats hand-entered runs as copies of each other", () => {
    const rows = countRuns([session("s", "2026-01-01")], [1, 2].map((i) => run(`m${i}`, "s", 0, { fingerprint: "", metrics: null, distance_override_m: 1000 })));
    expect(totals(rows).km).toBe(2);
  });
});

describe("fuel", () => {
  it("averages by distance, over the days fuel was recorded", () => {
    const s = [session("a", "2026-01-01", { fuel_used_l: 2 }), session("b", "2026-01-02", { fuel_used_l: 6 }), session("c", "2026-01-03")];
    const sums = summarise(s, countRuns(s, [run("1", "a", 10), run("2", "b", 20), run("3", "c", 100)]));
    expect(averageFuel(sums)).toBeCloseTo(26.67, 2);
  });
});

describe("tires", () => {
  const s = [session("d1", "2026-01-01", { tires: fl("t") }), session("d2", "2026-01-10", { tires: fl("t") })];
  const rows = countRuns(s, [run("1", "d1", 20), run("2", "d2", 20)]);
  it("adds up only the runs it was fitted for", () => {
    const swapped = countRuns(s, [run("1", "d1", 20), run("2", "d2", 7, { tires: fl("u") }), run("3", "d2", 5)]);
    const [t, u] = summariseTires({ tires: [tire("t", { prior_km: 10 }), tire("u")], measurements: [] }, swapped, 25);
    expect([t!.km, u!.km]).toEqual([35, 7]);
  });
  it("projects life from its own readings, at the thinnest point", () => {
    // 5 mm new, 4 mm after 20 km: 0.05 mm/km. 20 km later: 3 mm, 2 mm above the limit.
    const [t] = summariseTires({ tires: [tire("t")], measurements: [reading("t", "2026-01-01", 4)] }, rows, 25);
    expect(t).toMatchObject({ basis: "measured", depth_mm: 4, km_since_measured: 20, due: false, worn: false });
    expect(t!.depth_now_mm).toBeCloseTo(3);
    expect(t!.km_left).toBeCloseTo(40);
    expect(t!.life).toBeCloseTo(0.5);
  });
  it("places a reading taken before running ahead of that day's distance", () => {
    const [t] = summariseTires({ tires: [tire("t")], measurements: [reading("t", "2026-01-10", 4, { before_running: true })] }, rows, 25);
    expect(t!.points.map((p) => p.km)).toEqual([0, 20]);
  });
  it("borrows the compound's rate until it has one, and says so", () => {
    const sums = summariseTires({ tires: [tire("t"), tire("new")], measurements: [reading("t", "2026-01-01", 4)] }, rows, 25);
    expect(sums[1]).toMatchObject({ basis: "compound", km_left: 80 });
  });
  it("does not read a rate out of running that was never logged", () => {
    // 1 mm went before any distance was logged, then 1 mm over 20 km.
    const m = [reading("t", "2025-12-01", 4), reading("t", "2026-01-01", 3)];
    const [t] = summariseTires({ tires: [tire("t")], measurements: m }, rows, 25);
    expect(t!.wear_mm_per_100km).toBeCloseTo(5);
    expect(t!.unlogged_mm).toBeCloseTo(1);
  });
  it("makes no promise without data", () => {
    const [t] = summariseTires({ tires: [tire("t")], measurements: [] }, rows, 25);
    expect(t).toMatchObject({ basis: null, km_left: null, due: true });
  });
  it("ignores a reading that says the tread grew", () => {
    const [t] = summariseTires({ tires: [tire("t")], measurements: [reading("t", "2026-01-01", 5.4)] }, rows, 25);
    expect(t!.km_left).toBeNull();
  });
});

describe("parts", () => {
  const s = [session("a", "2026-01-01"), session("b", "2026-02-01"), session("other", "2026-02-01", { car: "SDM27" })];
  const rows = countRuns(s, [run("1", "a", 10), run("2", "b", 20), run("3", "other", 99)]);
  const part = (o: Partial<Part>): Part => ({
    id: "p", created_at: "", car: "SDM26", name: "Chain", serial: "", system: "Drivetrain", installed_on: "", removed_on: "", prior_km: 0, prior_hours: 0, life_km: null, life_hours: null, notes: "", ...o,
  });
  it("counts its own car's running while it was fitted", () => {
    const [all, late, removed] = summariseParts([part({}), part({ installed_on: "2026-01-15", life_km: 40 }), part({ removed_on: "2026-01-01", prior_km: 5 })], rows);
    expect([all!.km, late!.km, removed!.km]).toEqual([30, 20, 15]);
    expect(late!.used).toBeCloseTo(0.5);
    expect(removed!.on_car).toBe(false);
  });
});

describe("reliability", () => {
  const issue = (o: Partial<Issue>): Issue => ({ id: "i", created_at: "", car: "SDM26", date: "", session_id: "", part_id: "", system: "Engine", title: "", severity: "major", description: "", cause: "", fix: "", fixed_on: "", downtime_min: null, ...o });
  it("counts only real failures against distance", () => {
    const r = reliability([issue({}), issue({ severity: "minor" }), issue({ severity: "stopped", system: "Cooling", fixed_on: "2026-01-01", downtime_min: 30 })], 100);
    expect(r).toMatchObject({ open: 2, failures: 2, km_per_failure: 50, downtime_min: 30 });
    expect(r.by_system[0]).toEqual({ system: "Engine", count: 2, stopped: 0 });
  });
  it("has no rate without a failure", () => expect(reliability([], 100).km_per_failure).toBeNull());
});

describe("wear pattern", () => {
  const at = (date: string, i: number, m: number, o: number) => reading("t", date, 0, { inner_mm: i, middle_mm: m, outer_mm: o });
  const of = (i: number, m: number, o: number) => patternOf([at("2026-01-01", 5, 5, 5), at("2026-02-01", i, m, o)]);
  it("reads a shoulder as camber and the middle or both shoulders as pressure", () => {
    expect(of(3, 3.9, 4.2)).toMatchObject({ camber: "inner", pressure: null });
    expect(of(4.2, 3.9, 3)).toMatchObject({ camber: "outer", pressure: null });
    expect(of(4, 2.8, 4)).toMatchObject({ camber: null, pressure: "high" });
    expect(of(3, 4.2, 3)).toMatchObject({ camber: null, pressure: "low" });
    expect(of(3, 3, 3.1)).toMatchObject({ camber: null, pressure: null });
  });
  it("compares what wore away, not what is left", () => {
    // Uneven when it was new, worn the same everywhere.
    expect(patternOf([at("2026-01-01", 4, 5, 4), at("2026-02-01", 2, 3, 2)])).toMatchObject({ camber: null, pressure: null });
  });
  it("says nothing before there is wear to judge, or without all three depths", () => {
    expect(of(4.8, 4.9, 4.9)).toBeNull();
    expect(patternOf([at("2026-01-01", 5, 5, 5)])).toBeNull();
    expect(patternOf([at("2026-01-01", 5, 5, 5), reading("t", "2026-02-01", 2)])).toBeNull();
  });
  it("speaks for a set only when most of it agrees", () => {
    const inner = of(3, 3.9, 4.2)!, even = of(3, 3, 3.1)!;
    expect(setPattern([inner, inner, inner, even])).toMatchObject({ camber: "inner", pressure: null });
    expect(setPattern([inner, even, even, even])).toMatchObject({ camber: null });
  });
});

describe("test names", () => {
  it("drop the date the folder ends in, unless nothing is left", () => {
    expect(["Engine Cooling Test 10_18_26", "Homecoming_11_21_26", "sdm11.14", "4-16-26_DriverSelection"].map(tidyName))
      .toEqual(["Engine Cooling Test", "Homecoming", "sdm11.14", "4-16-26 DriverSelection"]);
  });
});

describe("speed sources", () => {
  const src = (source: SourceReport["source"], health: SourceReport["health"], distanceM: number, lockups = 0): SourceReport => ({ source, health, distanceM, lockups, used: 1, scale: null, calibrated: false });
  it("adds runs up by distance and counts the runs a sensor failed in", () => {
    const s = speedOf([
      metrics(3, { sources: [src("gps", "good", 3000), src("wheelRl", "dead", 0)], lockups: 0, uncertaintyM: 30 }),
      metrics(1, { sources: [src("gps", "dead", 0), src("wheelRl", "dead", 0), src("wheelRr", "noisy", 1000, 4)], lockups: 4, uncertaintyM: 30 }),
      metrics(0, { sources: [src("gps", "unknown", 0)] }),
      metrics(0.02, { sources: [src("gps", "dead", 0)] }),
      metrics(9),
    ])!;
    const by = Object.fromEntries(s.sources.map((x) => [x.source, x]));
    expect(by.gps).toMatchObject({ runs: 2, faults: { dead: 1 } });
    expect(by.wheelRl).toMatchObject({ share: 0, runs: 2, faults: { dead: 2 } });
    expect(by.wheelRr).toMatchObject({ lockups: 4, faults: { noisy: 1 } });
    expect(by.gps!.share).toBeCloseTo(3000 / 4020);
    expect([s.distance_m, s.uncertainty_m, s.lockups]).toEqual([4020, 60, 4]);
  });
  it("says nothing for runs read before speed was corrected", () => expect(speedOf([metrics(5)])).toBeNull());
});
