import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLogs, type LogsLoaders } from "../logs-store";
import { synth } from "../../../next/logs/__tests__/synthetic";
import { userSessionIdFor } from "../../load-user-session";
import { addRecentSession, loadLapSelection, loadRecentSessions, loadViewStateFor, saveLapSelection, saveViewStateFor, saveSessionMeta } from "../../app-state";
import { Playback } from "../playback";
import { CursorEmitter, ViewStateEmitter } from "@helios/lib";
import type { LoadedSession } from "../../session";

const A = "/l/a.csv", B = "/l/b.csv", C = "/l/c.csv";
const id = userSessionIdFor;
const run = (p: string, lapTimes = [30, 31, 29.5]): LoadedSession => ({ ...synth({ id: id(p), lapTimes }), sourcePath: p, label: p });
const loaders = (over: Partial<Record<string, () => Promise<LoadedSession>>> = {}): LogsLoaders => ({ bundled: async () => [], user: async (p) => (over[p] ? over[p]!() : run(p)) });
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe("boot", () => {
  it("keeps a comparison across runs through a restart (N4)", async () => {
    addRecentSession(B);
    addRecentSession(A);
    const saved = { main: { sessionId: id(A), lapIndex: 2 }, ref: { sessionId: id(B), lapIndex: 3 }, overlays: [] };
    saveLapSelection(saved);
    const l = createLogs(loaders());
    await l.boot();
    await settle();
    expect(l.lapSelection.get()).toEqual(saved);
    expect(loadLapSelection()).toEqual(saved);
  });
  it("does not write its own pick over a person's while their run is missing", async () => {
    addRecentSession(B);
    addRecentSession(A);
    const saved = { main: { sessionId: id(B), lapIndex: 1 }, ref: null, overlays: [] };
    saveLapSelection(saved);
    const l = createLogs(loaders({ [B]: () => Promise.reject(new Error("No such file or directory (os error 2)")) }));
    await l.boot();
    l.flush();
    expect(l.lapSelection.get().main?.sessionId).toBe(id(A));
    expect(loadLapSelection()).toEqual(saved);
  });
  it("keeps a recent that could not be read, and says which way (N22)", async () => {
    addRecentSession(C);
    addRecentSession(B);
    addRecentSession(A);
    const l = createLogs(loaders({ [B]: () => Promise.reject("os error 2"), [C]: () => Promise.reject("bad time `x`") }));
    await l.boot();
    expect(l.get().runs.map((r) => [r.path, r.status])).toEqual([[B, "missing"], [C, "failed"]]);
    expect(loadRecentSessions()).toEqual([A, B, C]);
  });
  it("is ready with nothing to show (N7)", async () => {
    const l = createLogs(loaders());
    await l.boot();
    expect(l.get().phase).toBe("ready");
    expect(l.get().sessions).toEqual([]);
  });
});

describe("opening and removing", () => {
  it("brings the opened file on screen (A9)", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    await l.add([B]);
    expect(l.get().primaryId).toBe(id(B));
  });
  it("says why each file failed and opens the rest (N8)", async () => {
    const l = createLogs(loaders({ [B]: () => Promise.reject(new Error("no headers")) }));
    await l.boot();
    const r = await l.add([B, A, "/l/x.llgx"]);
    expect(r.opened).toHaveLength(1);
    expect(r.failures.map((f) => f.path).sort()).toEqual([B, "/l/x.llgx"]);
    expect(l.get().failures).toHaveLength(2);
  });
  it("two loads at once do not drop each other (N29)", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await Promise.all([l.add([A]), l.add([B])]);
    expect(l.get().sessions.map((s) => s.id).sort()).toEqual([id(A), id(B)].sort());
  });
  it("puts a removed run back where it was, with its name and laps", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    await l.add([B]);
    l.rename(id(A), "Kaden");
    l.lapSelection.set({ main: { sessionId: id(B), lapIndex: 1 }, ref: { sessionId: id(A), lapIndex: 2 }, overlays: [] });
    const back = l.remove(id(A));
    expect(l.lapSelection.get().ref).toBeNull();
    expect(loadRecentSessions()).toEqual([B]);
    back();
    expect(l.get().sessions.map((s) => s.label)).toEqual(["Kaden", B]);
    expect(l.lapSelection.get().ref).toEqual({ sessionId: id(A), lapIndex: 2 });
    expect(loadRecentSessions()).toEqual([B, A]);
  });
  it("removing the last one leaves an empty place, not a loading screen", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    l.remove(id(A));
    expect(l.get().primaryId).toBeNull();
    expect(l.get().phase).toBe("ready");
  });
  it("does not remember a dropped copy", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A], { remember: false });
    expect(loadRecentSessions()).toEqual([]);
    expect(l.get().sessions[0]!.temporary).toBe(true);
  });
});

describe("each run keeps its own view (N6)", () => {
  it("takes nothing of the run before it, not even the zoom history", async () => {
    saveViewStateFor(id(A), { cursorUs: 12_000_000, zoomRange: { startUs: 11_000_000, endUs: 14_000_000 }, datums: [12_500_000] });
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    expect(l.view.get().zoomRange).toEqual({ startUs: 11_000_000, endUs: 14_000_000 });
    l.view.setZoom({ startUs: 11_000_000, endUs: 12_000_000 });
    await l.add([B]);
    expect(l.view.get()).toEqual({ zoomRange: null, datums: [] });
    expect(l.view.popZoom()).toBe(false);
    l.setCurrent(id(A));
    expect(l.view.get().datums).toEqual([12_500_000]);
    expect(l.view.get().zoomRange).toEqual({ startUs: 11_000_000, endUs: 12_000_000 });
    expect(loadViewStateFor(id(B))?.datums).toBeUndefined();
  });
  it("puts whole microseconds on the cursor", async () => {
    saveViewStateFor(id(A), { cursorUs: 12_000_000.7, zoomRange: null });
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    expect(Number.isInteger(l.cursor.get())).toBe(true);
  });
});

describe("laps", () => {
  it("are picked again after the setup changes, and overlays of old laps go (A8, N5)", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    l.lapSelection.set({ main: { sessionId: id(A), lapIndex: 1 }, ref: { sessionId: id(A), lapIndex: 2 }, overlays: [{ sessionId: id(A), lapIndex: 3 }] });
    l.setLapConfig(id(A), { mode: "manual", manual: { crossingsUs: [10e6, 40e6, 60e6] }, speedChannelId: "gps.speed" });
    expect(l.lapSelection.get()).toEqual({ main: { sessionId: id(A), lapIndex: 2 }, ref: { sessionId: id(A), lapIndex: 1 }, overlays: [] });
  });
  it("marked as not counted keep the picks, and the best is found again (A28)", async () => {
    const l = createLogs(loaders());
    await l.boot();
    await l.add([A]);
    const s = l.get().sessions[0]!;
    expect(s.laps!.bestLapIndex).toBe(3);
    l.lapSelection.set({ main: { sessionId: id(A), lapIndex: 1 }, ref: null, overlays: [] });
    l.setLapConfig(id(A), { ...s.lapConfig, trustByIndex: { 3: false }, notesByIndex: { 3: "spin" } });
    const now = l.get().sessions[0]!;
    expect(now.laps!.bestLapIndex).toBe(1);
    expect(now.laps!.laps[3]!.note).toBe("spin");
    expect(l.lapSelection.get().main).toEqual({ sessionId: id(A), lapIndex: 1 });
  });
  it("and math read what a remap points at (N9)", async () => {
    const l = createLogs({ ...loaders(), user: async () => ({ ...synth({ id: id(A), extra: () => ({ "engine.aps": 10, "other.pedal": 70 }) }), sourcePath: A }) });
    await l.boot();
    await l.add([A]);
    l.setMath([{ id: "math.x", display_name: "X", units: "", decimals: 1, color: "#fff", group: "Math", expression: "engine.aps * 2" }]);
    const val = () => l.get().sessions[0]!.store.column("math.x")!.values[5];
    expect(val()).toBe(20);
    l.setOverride(id(A), "engine.aps", "other.pedal");
    expect(val()).toBe(140);
    l.setOverride(id(A), "engine.aps", null);
    expect(val()).toBe(20);
  });
});

describe("a full localStorage", () => {
  it("does not lose the run on screen", async () => {
    const l = createLogs(loaders());
    await l.boot();
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => {});
    await l.add([A]);
    l.setVisible(id(A), true);
    l.setMath([]);
    expect(l.get().sessions).toHaveLength(1);
    set.mockRestore();
    quiet.mockRestore();
  });
});

describe("playback", () => {
  const setup = (ext: { startUs: number; endUs: number } | null) => {
    let now = 0;
    let cb: (() => void) | null = null;
    const cursor = new CursorEmitter();
    const view = new ViewStateEmitter();
    const p = new Playback(cursor, view, () => ext, { now: () => now, frame: (f) => ((cb = f), 1), cancel: () => { cb = null; } });
    return { cursor, view, p, step: (ms: number) => { now += ms; const f = cb; cb = null; f?.(); } };
  };
  it("does not start with nothing to play (N20)", () => {
    const { p } = setup(null);
    p.play();
    expect(p.playing).toBe(false);
  });
  it("runs at its speed, loops, and re-bases on a scrub", () => {
    const { p, cursor, step } = setup({ startUs: 0, endUs: 2_000_000 });
    p.setSpeed(2);
    p.play();
    step(100);
    expect(cursor.get()).toBe(200_000);
    cursor.emit(1_500_000);
    step(100);
    step(100);
    expect(cursor.get()).toBe(1_700_000);
    step(400);
    expect(cursor.get()).toBe(0);
    p.pause();
    step(500);
    expect(cursor.get()).toBe(0);
    expect(p.playing).toBe(false);
  });
  it("stays inside the lap it was given", () => {
    const { p, cursor, step } = setup({ startUs: 0, endUs: 9_000_000 });
    p.window = () => ({ startUs: 1_000_000, endUs: 2_000_000 });
    p.play();
    expect(cursor.get()).toBe(1_000_000);
    step(1200);
    expect(cursor.get()).toBe(1_000_000);
  });
});

it("keeps a hidden run hidden", async () => {
  addRecentSession(A);
  saveSessionMeta(id(A), { visible: false });
  const l = createLogs(loaders());
  await l.boot();
  expect(l.get().sessions[0]!.visible).toBe(false);
  expect(l.get().primaryId).toBe(id(A));
});
