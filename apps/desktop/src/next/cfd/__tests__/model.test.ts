import { describe, expect, it } from "vitest";
import sdm26 from "../../../modules/cfd/editor/templates/sdm26.json";
import { PRESET_OPTION_B } from "../../../modules/cfd/lib/presets";
import type { CycleStats, OptimizationStudy, SweepPoint, SweepStudy } from "../../../modules/cfd/state/types";
import { applyParams, changeWords, changes, fieldAt, presetSets, readTyped, setPipes, shown, type Raw } from "../model/fields";
import { brief, gasPath } from "../model/gaspath";
import { against, covers, designName, meanOver, nextRunNo, runNumbers, valueAt } from "../model/runs";
import { DEFAULT_PREFS, DEFAULT_STUDY, presetOf, runProblems, studyParams, studyProblems, sweepParams } from "../model/setup";
import { ductsFor, lift, localDeg } from "../model/waves";
import { nextRound } from "../refine";
import { num, signed } from "../parts/Panes";

const raw = sdm26 as unknown as Raw;
const pt = (rpm: number): SweepPoint => ({ rpm, convergedCycle: 9, nCyclesRun: 30, lastCycle: { brakeTorqueNm: 50 } as CycleStats, nonconservationMax: 0, wallTimeS: 1, stepCount: 1, cycles: [] });
const sweep = (id: string, startedAt: number, rpms: number[], p: Partial<SweepStudy> = {}): SweepStudy => ({ id, kind: "sweep", status: "done", configPath: "/a/sdm27_b.json", startedAt, params: {} as never, points: rpms.map(pt), ...p });

describe("inputs", () => {
  it("shows every digit the file holds and reads it back unchanged", () => {
    const f = fieldAt("exhaust_collector.length")!;
    expect(shown(0.130665, 1000)).toBe("130.665");
    expect(readTyped("130.665", f)).toEqual({ ok: true, value: 0.130665, note: null });
    expect(shown(0.00856, 1000)).toBe("8.56");
    expect(shown(undefined)).toBe("");
  });
  it("converts units and says so, refuses the rest with a reason", () => {
    const f = { ...fieldAt("exhaust_collector.length")! };
    expect(readTyped("9.65 in", f)).toEqual({ ok: true, value: 0.24511, note: "9.65 in is 245.11 mm" });
    expect(readTyped("9000", f)).toMatchObject({ ok: false });
    expect(readTyped("12 bar", f)).toMatchObject({ ok: false });
    expect(readTyped("abc", f)).toMatchObject({ ok: false });
    expect(readTyped("", fieldAt("plenum.volume")!)).toMatchObject({ ok: false });
    expect(readTyped("1500 cc", fieldAt("plenum.volume")!)).toMatchObject({ ok: true, value: 0.0015 });
  });
  it("counts pipes that moved together as one change", () => {
    const next = setPipes(raw, "intake_pipes", "length", 0.262);
    const c = changes(raw, next);
    expect(c).toHaveLength(1);
    expect(changeWords(c)).toBe("Runner 262");
    expect(changes(raw, structuredClone(raw))).toEqual([]);
  });
  it("finds changes to keys it has no words for", () => {
    const next = structuredClone(raw);
    (next.physics as Raw).limiter = 2;
    expect(changes(raw, next).map((c) => c.id)).toEqual(["physics.limiter"]);
  });
  it("writes a study's values into the file, followers too, and names what it cannot", () => {
    const r = applyParams(raw, { runner_length: 0.2, plenum_volume: 0.002, "primary_diameter_in[1]": 0.03, woschni_c1_combustion: 2 }, [{ leader: "runner_length", follower: "runner_diameter_out" }]);
    const pipes = r.raw.intake_pipes as Raw[];
    expect(pipes.every((p) => p.length === 0.2 && p.diameter_out === 0.2)).toBe(true);
    expect((r.raw.plenum as Raw).volume).toBe(0.002);
    expect((r.raw.exhaust_primaries as Raw[]).map((p) => p.diameter)).toEqual([0.032, 0.03, 0.034, 0.034]);
    expect(r.left).toEqual(["woschni_c1_combustion"]);
    expect((raw.intake_pipes as Raw[])[0]!.length).toBe(0.245);
  });
  it("knows which values a preset overrides", () => {
    expect(presetSets("physics.fmep_c", PRESET_OPTION_B.overrides)).toBe(0.00075);
    expect(presetSets("combustion.spark_advance", PRESET_OPTION_B.overrides)).toBeNull();
    expect(presetOf(PRESET_OPTION_B.overrides)).toBe("Option B");
    expect(presetOf([])).toBe("As the file says");
  });
});

describe("gas path", () => {
  it("is drawn from the file", () => {
    const p = gasPath(raw)!;
    expect(p.two).toBe(true);
    expect(p.dims.map((d) => `${d.label} ${d.value} ${d.unit}`)).toEqual(["Restrictor 20 mm", "Plenum 1.5 L", "Runner 245 mm", "Primary 308 mm", "Secondary 392 mm", "Collector 130.665 mm"]);
    expect(gasPath({} as Raw)).toBeNull();
  });
  it("does not offer to type over pipes that differ", () => {
    const next = structuredClone(raw);
    (next.intake_pipes as Raw[])[2]!.length = 0.25;
    const d = gasPath(next)!.dims.find((x) => x.id === "runner")!;
    expect(d.value).toBe("245 to 250");
    expect(d.edit).toBeUndefined();
    expect(brief("292.071943968")).toBe("292.07");
  });
});

describe("runs", () => {
  it("keep their number, and older ones take the next in order", () => {
    const a = [sweep("a", 1, [4000, 9000]), sweep("b", 2, [4000, 9000], { runNo: 7 }), sweep("c", 3, [4000, 9000])];
    expect([...runNumbers(a).values()]).toEqual([1, 7, 8]);
    expect(nextRunNo(a)).toBe(9);
    expect(designName("C:\\x\\sdm27_intake_b.json")).toBe("SDM27 intake b");
  });
  it("are measured against a whole finished curve, not a stopped or short one", () => {
    const full = sweep("full", 1, [4000, 9000, 14000]);
    const stopped = sweep("stop", 2, [4000, 9000, 14000], { status: "cancelled" });
    const short = sweep("short", 3, [8000, 9000]);
    const now = sweep("now", 4, [4000, 9000, 14000]);
    expect(covers(short, now)).toBe(false);
    expect(against([full, stopped, short, now], now, null)?.id).toBe("full");
    expect(against([full, now], now, "none")).toBeNull();
    expect(against([full, short, now], now, "short")?.id).toBe("short");
  });
  it("never read a value that was not run", () => {
    const s = [{ x: 4000, y: 40 }, { x: 6000, y: 60 }];
    expect(valueAt(s, 5000)).toBe(50);
    expect(valueAt(s, 3000)).toBeNull();
    expect(meanOver(s, 3000, 5000)).toBeNull();
    expect(meanOver(s, 4000, 6000)).toBe(50);
  });
  it("say numbers plainly", () => {
    expect(num(12345.678, 1)).toBe("12,345.7");
    expect(num(-0.0001, 2)).toBe("0.00");
    expect(signed(-1234, 0)).toBe("-1,234");
    expect(signed(0.0001, 2)).toBe("0.00");
  });
});

describe("setting up", () => {
  it("refuses what the solver would refuse", () => {
    expect(runProblems(DEFAULT_PREFS)).toEqual([]);
    expect(runProblems({ ...DEFAULT_PREFS, to: 30000 })[0]).toMatch(/out of range/);
    expect(runProblems({ ...DEFAULT_PREFS, cycles: 1e9 })[0]).toMatch(/Max cycles/);
    expect(sweepParams({ ...DEFAULT_PREFS, list: "8000, 6000" }, []).rpmList).toEqual([6000, 8000]);
  });
  it("starts a study only with something to vary, and sends held pairs", () => {
    const w = (p: string) => p;
    expect(studyProblems(DEFAULT_STUDY, w)[0]!.text).toMatch(/at least one/);
    const s = { ...DEFAULT_STUDY, bounds: [{ path: "runner_diameter_in", enabled: true, perElement: 1, min: 0.03, max: 0.04, step: null, lockToFollower: true }] };
    expect(studyProblems(s, w)).toEqual([]);
    expect(studyParams(s, []).lockedPairs).toEqual([{ leader: "runner_diameter_in[1]", follower: "runner_diameter_out[1]" }]);
    expect(studyProblems({ ...s, agg: "at-rpm", atRpm: 7500 }, w)[0]!.text).toMatch(/7,500/);
  });
});

describe("waves", () => {
  it("turn the crank to each cylinder's own cycle", () => {
    expect(localDeg(23760, 0, raw)).toBe(0);
    expect(localDeg(23760, 1, raw)).toBe(540);
    expect(localDeg(23760, 3, raw)).toBe(360);
    expect(lift({ open: 350, close: 585 }, 467.5)).toBeCloseTo(1);
    expect(lift({ open: 350, close: 585 }, 10)).toBe(0);
  });
  it("follow the pipes the solver joins", () => {
    const pipes = ["plenum", "runner", "runner", "runner", "runner", "primary", "primary", "primary", "primary", "secondary", "secondary", "collector"].map((role, index) => ({ role, label: role, nCells: 10, lengthM: 1, index }));
    const w = { manifest: { pipes, nCylinders: 4 } } as never;
    expect(ductsFor(w, 0).map((d) => d.pipe)).toEqual([0, 1, 5, 9, 11]);
    expect(ductsFor(w, 1).map((d) => d.pipe)).toEqual([0, 2, 6, 10, 11]);
    expect(ductsFor(w, 3).map((d) => d.pipe)).toEqual([0, 4, 8, 9, 11]);
  });
});

describe("narrowing", () => {
  const s = { status: "done", objectiveDirection: "maximize" } as OptimizationStudy;
  const ar = { studyId: "x", roundsLeft: 2, round: 1, totalRounds: 3, lastBest: 50 };
  it("goes on only while a round gains enough", () => {
    expect(nextRound(ar, s, 51)).toBe(true);
    expect(nextRound(ar, s, 50.1)).toBe(false);
    expect(nextRound({ ...ar, roundsLeft: 0 }, s, 60)).toBe(false);
    expect(nextRound(ar, { ...s, status: "cancelled" } as OptimizationStudy, 60)).toBe(false);
  });
});
