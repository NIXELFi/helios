import { describe, expect, it } from "vitest";
import type { SimRun } from "../../../modules/sim/api";
import { boardFor, courseLabel, courses, recordSteps } from "../model/boards";
import { byDay, filterRuns, lapBars, lapLoss, moments, sortRuns } from "../model/runs";
import { at, gapTo, lapTrace, outline, slope } from "../model/trace";
import { ended, gap, notRanked, ordinal, span, time } from "../words";

let n = 0;
function run(p: Partial<SimRun> & { best?: number | null } = {}): SimRun {
  n++;
  const best = p.best === undefined ? 60 : p.best;
  const { best: _b, ...rest } = p;
  return {
    formatVersion: 4, sampleRateHz: 100, runId: `r${n}`, dir: "/r", telemetryPath: "/r/t.csv", telemetryBytes: 10, driver: "Tess Holloway", driverId: "t",
    session: null, track: "autocross", trackName: "Autocross 2026", startedAt: "2026-11-20T18:00:00Z", finishedReason: "finished", profile: "wheel", detectedInput: "wheel",
    device: null, physics: null, simVersion: "fsae-sim 0.7.5", synthetic: false, samples: 100, assists: { traction: false, abs: false, autoShift: false },
    laps: best === null ? [] : [{ lap: 1, raw: best, cones: 0, off: 0, total: best, valid: true, sectors: [best / 2, best / 2], sectorCones: [0, 0], startedAtS: 0 }],
    stats: { bestLapS: best, bestLapNumber: best === null ? null : 1, laps: best === null ? 0 : 1, totalCones: 0, totalOffCourse: 0, durationS: 100, distanceM: 685, vehicleModel: 2, physicsRev: 3 },
    ...rest,
  } as unknown as SimRun;
}
const any = { device: null, model: null, era: null };

describe("boards", () => {
  it("shows the busiest controls unless told, and ranks inside them", () => {
    const list = [run({ best: 60 }), run({ best: 61, driverId: "d", driver: "Dev" }), run({ best: 50, driverId: "k", driver: "Kay", profile: "keyboard", detectedInput: "keyboard" })];
    const b = boardFor(list, "autocross", any);
    expect(b.device).toBe("wheel");
    expect(b.board!.entries.map((e) => e.driver)).toEqual(["Tess Holloway", "Dev"]);
    expect(boardFor(list, "autocross", { ...any, device: "keyboard" }).board!.entries).toHaveLength(1);
  });
  it("starts a new board at a new physics revision, driven on this course or not", () => {
    const old = run({});
    const other = run({ track: "endurance", stats: { ...run({}).stats, physicsRev: 4 } as never });
    const b = boardFor([old, other], "autocross", any);
    expect(b.era).toBe(b.currentEra);
    expect(b.board?.entries ?? []).toHaveLength(0);
    expect(b.eras).toHaveLength(2);
    expect(boardFor([old, other], "autocross", { ...any, era: b.eras[1]! }).board!.entries).toHaveLength(1);
  });
  it("falls back when the choice is not on this course, and never throws on none", () => {
    expect(boardFor([], "skidpad", { device: "keyboard", model: 3, era: 9 }).board).toBeNull();
  });
  it("says why some are not ranked", () => {
    expect(boardFor([run({}), run({ driverId: null })], "autocross", any).unranked).toMatch(/^1 /);
  });
  it("lists competition courses always, generated ones when driven", () => {
    expect(courses([]).map((c) => c.track)).toEqual(["autocross", "endurance", "skidpad", "accel"]);
    expect(courses([run({ track: "gen-ax-K7Q2" })]).at(-1)).toMatchObject({ name: "Generated K7Q2", runs: 1 });
    expect(courseLabel("gen-en-ABCD")).toBe("Endurance ABCD");
  });
  it("finds each time the record fell", () => {
    const r = recordSteps([run({ best: 61, startedAt: "2026-11-02T00:00:00Z" }), run({ best: 62, startedAt: "2026-11-01T00:00:00Z", driverId: "d" }), run({ best: 61.5, startedAt: "2026-11-03T00:00:00Z", driverId: "d" }), run({ best: 59, startedAt: null })], "d");
    expect(r.record.map((s) => s.time)).toEqual([62, 61]);
    expect(r.own.map((s) => s.time)).toEqual([62, 61.5]);
  });
});

describe("runs", () => {
  it("filters by every word, by whose, and by ranked", () => {
    const a = run({ session: "Rear bar stiff" });
    const b = run({ driver: "Dev Anand", driverId: "d", track: "gen-ax-K7Q2" });
    const f = { query: "", mine: false, ranked: false, track: null, driverId: "d" };
    expect(filterRuns([a, b], { ...f, query: "tess stiff" })).toEqual([a]);
    expect(filterRuns([a, b], { ...f, query: "k7q2" })).toEqual([b]);
    expect(filterRuns([a, b], { ...f, mine: true })).toEqual([b]);
    expect(filterRuns([a, b], { ...f, mine: true, driverId: null })).toEqual([]);
    expect(filterRuns([a, run({ best: null })], { ...f, ranked: true })).toEqual([a]);
  });
  it("puts a run with no lap last, and an undated one after the dated", () => {
    const a = run({ best: null });
    const b = run({ best: 60 });
    const c = run({ best: 59, startedAt: null });
    expect(sortRuns([a, b, c], "best")).toEqual([c, b, a]);
    expect(sortRuns([c, a, b], "when").at(-1)).toBe(c);
    expect(byDay(sortRuns([c, b], "when")).map((d) => d.at === null)).toEqual([false, true]);
  });
  it("marks records and personal bests", () => {
    const a = run({ best: 61, startedAt: "2026-11-01T00:00:00Z" });
    const b = run({ best: 60, startedAt: "2026-11-02T00:00:00Z" });
    const c = run({ best: 65, startedAt: "2026-11-03T00:00:00Z", driverId: "d" });
    const d = run({ best: 64, startedAt: "2026-11-04T00:00:00Z", driverId: "d" });
    const m = moments([a, b, c, d]);
    expect(m.get(b.runId)).toMatchObject({ kind: "record", previous: 61 });
    expect(m.has(c.runId)).toBe(false);
    expect(m.get(d.runId)!.kind).toBe("pb");
  });
  it("draws laps against this run only, and gives no best to a lap off course", () => {
    const laps = [{ lap: 1, raw: 62, cones: 0, off: 0, total: 62, valid: true, sectors: [31, 31], sectorCones: [0, 0], startedAtS: 0 }, { lap: 2, raw: 58, cones: 0, off: 1, total: 58, valid: false, sectors: [29, 29], sectorCones: [0, 0], startedAtS: 0 }, { lap: 3, raw: 60, cones: 1, off: 0, total: 62, valid: true, sectors: [29.5, 30.5], sectorCones: [1, 0], startedAtS: 0 }];
    const r = run({ laps: laps as never });
    const l = lapLoss(r);
    expect(l[1]!.off).toBe(true);
    expect(l[1]!.sectors.some((s) => s.best)).toBe(false);
    // A cone costs its sector two seconds.
    expect(l[2]!.sectors[0]!.time).toBeCloseTo(31.5);
    expect(l[0]!.sectors[0]!.best).toBe(true);
    expect(l[2]!.sectors[1]!.best).toBe(true);
    expect(lapBars(r)).toHaveLength(3);
    expect(lapBars(run({ best: null }))).toEqual([]);
  });
  it("says purple once a sector, for the lap that set it first", () => {
    const one = (lap: number, total: number) => ({ lap, raw: total, cones: 0, off: 0, total, valid: true, sectors: [30, 31], sectorCones: [0, 0], startedAtS: 0 });
    const l = lapLoss(run({ laps: [one(1, 61), one(2, 61), one(3, 61)] as never }));
    expect(l.map((x) => x.sectors.map((y) => y.best))).toEqual([[true, true], [false, false], [false, false]]);
  });
  it("does not show sector times that cannot be trusted", () => {
    expect(lapLoss(run({ formatVersion: 1 }))[0]!.sectors).toEqual([]);
  });
});

const csv = (k: number, lap = 1) => "time_s,sim.lap,sim.lap_time_s,sim.track_s_m,sim.pos_x,sim.pos_y,drivetrain.vehicle_speed\n" + [...Array(20).keys()].map((i) => `${i},0,0,${i},0,0,10`).join("\n") + "\n" + [...Array(200).keys()].map((i) => `${i},${lap},${(i * k).toFixed(4)},${i},${i},${i * 2},${50 + k}`).join("\n") + "\n";
describe("telemetry", () => {
  it("reads one lap, and is honest about one that is not there", () => {
    const t = lapTrace(csv(0.1), 1)!;
    expect(t.s).toHaveLength(200);
    expect(t.laps).toEqual([1]);
    expect(Number.isNaN(t.rpm[0]!)).toBe(true);
    expect(lapTrace(csv(0.1), 2)).toBeNull();
    expect(lapTrace("", 1)).toBeNull();
    expect(lapTrace("a,b\n1,2\n", 1)).toBeNull();
  });
  it("drops distance that goes backwards", () => {
    const back = csv(0.1) + "1,1,20.1,50,0,0,10\n1,1,20.2,210,0,0,10\n";
    expect(lapTrace(back, 1)!.s.at(-1)).toBe(210);
    expect(lapTrace(back, 1)!.s).toHaveLength(201);
  });
  it("measures the gap at the same place", () => {
    const g = gapTo(lapTrace(csv(0.11), 1)!, lapTrace(csv(0.1), 1)!, 10);
    expect(g[0]!.gap).toBeCloseTo(0);
    expect(g[10]!.gap).toBeCloseTo(1.99);
    expect(slope(g).every((v) => v > 0)).toBe(true);
  });
  it("interpolates inside and holds at the ends", () => {
    expect(at([0, 10], [0, 100], 5)).toBe(50);
    expect(at([0, 10], [0, 100], 99)).toBe(100);
    expect(Number.isNaN(at([], [], 1))).toBe(true);
  });
  it("thins an outline", () => expect(outline(lapTrace(csv(0.1), 1)!, 10).length).toBe(20));
});

describe("words", () => {
  it("has no dash for nothing", () => {
    expect(time(null)).toBe("");
    expect(time(35.2)).toBe("35.200");
    expect(time(119.9997)).toBe("2:00.000");
    expect(time(120.845)).toBe("2:00.845");
    expect(gap(0.0001)).toBe("0.000");
    expect(gap(-0.2)).toBe("-0.200");
    expect([1, 2, 3, 11, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "11th", "22nd"]);
    expect(span(125)).toBe("2 min 5 s");
    expect(ended(run({ finishedReason: null }))).toBeNull();
    expect(notRanked(run({}))).toBeNull();
    for (const r of [run({ driverId: null }), run({ best: null }), run({ synthetic: true }), run({ assists: { traction: true, abs: true, autoShift: true } })]) expect(notRanked(r)).not.toMatch(/[–—]/);
  });
});
