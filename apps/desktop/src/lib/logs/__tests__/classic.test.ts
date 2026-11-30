/* What the classic look does with runs, laps and the view is what v6.7.2 did. Each with the new look beside it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLogs, type LogsLoaders } from "../logs-store";
import { buildWidgetProps, sliceFor } from "../widget-slices";
import { synth } from "../../../next/logs/__tests__/synthetic";
import { userSessionIdFor as id } from "../../load-user-session";
import { addRecentSession, loadLapSelection, loadRecentSessions, loadViewStateFor, saveLapSelection, saveSessionMeta, saveViewStateFor } from "../../app-state";
import type { LoadedSession } from "../../session";

const A = "/l/a.csv", B = "/l/b.csv", C = "/l/c.csv";
const run = (p: string): LoadedSession => ({ ...synth({ id: id(p), lapTimes: [30, 31, 29.5] }), sourcePath: p, label: p });
const loaders = (over: Record<string, () => Promise<LoadedSession>> = {}): LogsLoaders => ({ bundled: async () => [], user: async (p) => (over[p] ? over[p]!() : run(p)) });
const make = (classic: boolean, over?: Record<string, () => Promise<LoadedSession>>) => {
  const l = createLogs(loaders(over));
  l.setClassic(classic);
  return l;
};
const later = <T,>() => {
  let ok!: (v: T) => void, no!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { ok = a; no = b; });
  return { promise, ok, no };
};
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe("1 a run that was never looked at", () => {
  it("leaves the playhead where it is (new look: its best lap)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      addRecentSession(A);
      const l = make(classic);
      await l.boot();
      const best = l.get().sessions[0]!.laps!;
      expect(l.cursor.get()).toBe(classic ? 0 : best.laps[best.bestLapIndex]!.startUs);
    }
  });
  it("puts back a saved playhead", async () => {
    addRecentSession(A);
    saveViewStateFor(id(A), { cursorUs: 12_000_000, zoomRange: null });
    const l = make(true);
    await l.boot();
    expect(l.cursor.get()).toBe(12_000_000);
  });
});

describe("2 two loads at once", () => {
  it("both arrive (a fix, kept)", async () => {
    const l = make(true);
    await l.boot();
    await Promise.all([l.add([A]), l.add([B])]);
    expect(l.get().sessions.map((s) => s.id).sort()).toEqual([id(A), id(B)].sort());
  });
});

describe("3 opening a file", () => {
  it("keeps the run on screen (new look: switches)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      addRecentSession(A);
      const l = make(classic);
      await l.boot();
      l.cursor.emit(5_000_000);
      const { opened } = await l.add([B]);
      expect(opened.map((s) => s.id)).toEqual([id(B)]);
      expect(l.get().primaryId).toBe(classic ? id(A) : id(B));
      if (classic) expect(l.cursor.get()).toBe(5_000_000);
    }
  });
  it("takes the first visible one when there was none, and picks no laps", async () => {
    const l = make(true);
    await l.boot();
    await l.add([A, B]);
    expect(l.get().primaryId).toBe(id(A));
    expect(l.lapSelection.get()).toEqual({ main: null, ref: null, overlays: [] });
  });
  it("shows several together, after the last was read", async () => {
    const b = later<LoadedSession>();
    const l = make(true, { [B]: () => b.promise });
    await l.boot();
    const all = l.add([A, B, "/l/x.llgx"]);
    await settle();
    expect(l.get().sessions).toEqual([]);
    b.ok(run(B));
    const r = await all;
    expect(l.get().sessions.map((s) => s.id)).toEqual([id(A), id(B)]);
    expect(new Set(l.get().sessions.map((s) => s.color)).size).toBe(2);
    expect(r.failures).toHaveLength(1);
    expect(loadRecentSessions()).toEqual([B, A]);
  });
  it("reading the run on screen again keeps its view", async () => {
    const l = make(true);
    await l.boot();
    await l.add([A]);
    l.cursor.emit(7_000_000);
    l.view.setZoom({ startUs: 5_000_000, endUs: 9_000_000 });
    await l.add([A]);
    expect(l.get().sessions).toHaveLength(1);
    expect(l.cursor.get()).toBe(7_000_000);
    expect(l.view.get().zoomRange).toEqual({ startUs: 5_000_000, endUs: 9_000_000 });
  });
});

describe("4 another run on screen", () => {
  it("carries the zoom and the markers over (new look: its own)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      const l = make(classic);
      await l.boot();
      await l.add([A, B]);
      l.setCurrent(id(A));
      l.view.setZoom({ startUs: 5_000_000, endUs: 9_000_000 });
      l.view.addDatum(6_000_000);
      l.cursor.emit(7_000_000);
      l.setCurrent(id(B));
      expect(l.view.get()).toEqual(classic
        ? { zoomRange: { startUs: 5_000_000, endUs: 9_000_000 }, datums: [6_000_000] }
        : { zoomRange: null, datums: [] });
      if (classic) {
        expect(l.cursor.get()).toBe(7_000_000);
        // Left with it: kept under the run that had it, and nothing yet under the other.
        expect(loadViewStateFor(id(A))).toEqual({ cursorUs: 7_000_000, zoomRange: { startUs: 5_000_000, endUs: 9_000_000 }, datums: [6_000_000] });
        expect(loadViewStateFor(id(B))).toBeNull();
      }
    }
  });
  it("a saved zoom replaces it, one step back leads to the old one, and no saved markers leaves them", async () => {
    saveViewStateFor(id(B), { cursorUs: 12_000_000, zoomRange: { startUs: 11_000_000, endUs: 14_000_000 } });
    const l = make(true);
    await l.boot();
    await l.add([A, B]);
    l.view.setZoom({ startUs: 5_000_000, endUs: 9_000_000 });
    l.view.addDatum(6_000_000);
    l.setCurrent(id(B));
    expect(l.cursor.get()).toBe(12_000_000);
    expect(l.view.get()).toEqual({ zoomRange: { startUs: 11_000_000, endUs: 14_000_000 }, datums: [6_000_000] });
    l.view.popZoom();
    expect(l.view.get().zoomRange).toEqual({ startUs: 5_000_000, endUs: 9_000_000 });
  });
});

describe("5 a remembered run that cannot be read", () => {
  it("is forgotten, first or later (new look: kept and said)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      for (const p of [C, B, A]) addRecentSession(p);
      const l = make(classic, { [A]: () => Promise.reject("os error 2"), [C]: () => Promise.reject(new Error("bad")) });
      await l.boot();
      expect(loadRecentSessions()).toEqual(classic ? [B] : [A, B, C]);
      expect(l.get().runs.map((r) => r.path)).toEqual(classic ? [] : [A, C]);
      expect(l.get().primaryId).toBe(id(B));
    }
  });
});

describe("6 laps nobody picked", () => {
  it("are saved (new look: not)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      addRecentSession(A);
      const l = make(classic);
      await l.boot();
      l.flush();
      expect(l.lapSelection.get().main).toEqual({ sessionId: id(A), lapIndex: 3 });
      expect(loadLapSelection()).toEqual(classic ? { main: { sessionId: id(A), lapIndex: 3 }, ref: { sessionId: id(A), lapIndex: 1 }, overlays: [] } : null);
    }
  });
  it("only the runs before the first paint can bring back a saved pair", async () => {
    addRecentSession(B);
    addRecentSession(A);
    saveLapSelection({ main: { sessionId: id(A), lapIndex: 2 }, ref: { sessionId: id(B), lapIndex: 3 }, overlays: [] });
    const l = make(true);
    await l.boot();
    l.flush();
    const want = { main: { sessionId: id(A), lapIndex: 2 }, ref: null, overlays: [] };
    expect(l.lapSelection.get()).toEqual(want);
    expect(loadLapSelection()).toEqual(want);
  });
  it("a new lap setup drops the picks in that run and no others", async () => {
    const l = make(true);
    await l.boot();
    await l.add([A, B]);
    l.lapSelection.set({ main: { sessionId: id(A), lapIndex: 1 }, ref: { sessionId: id(B), lapIndex: 2 }, overlays: [{ sessionId: id(A), lapIndex: 3 }] });
    l.setLapConfig(id(A), { mode: "manual", manual: { crossingsUs: [10e6, 40e6, 60e6] }, speedChannelId: "gps.speed" });
    expect(l.lapSelection.get()).toEqual({ main: null, ref: { sessionId: id(B), lapIndex: 2 }, overlays: [] });
  });
  it("a remapped channel leaves the laps", async () => {
    const l = make(true);
    await l.boot();
    await l.add([A]);
    const before = l.get().sessions[0]!.laps;
    l.setOverride(id(A), "gps.speed", l.get().sessions[0]!.store.get("imu.lat_g")!.source_header!);
    expect(l.get().sessions[0]!.laps).toBe(before);
  });
});

describe("7 the rest of the remembered runs", () => {
  it("are read at once and appear together (new look: one by one)", async () => {
    for (const classic of [true, false]) {
      localStorage.clear();
      for (const p of [C, B, A]) addRecentSession(p);
      const asked: string[] = [];
      const b = later<LoadedSession>(), c = later<LoadedSession>();
      const l = make(classic, { [B]: () => (asked.push(B), b.promise), [C]: () => (asked.push(C), c.promise) });
      const done = l.boot();
      await settle();
      expect(l.get().phase).toBe("ready");
      expect(asked).toEqual(classic ? [B, C] : [B]);
      b.ok(run(B));
      await settle();
      expect(l.get().sessions.map((s) => s.id)).toEqual(classic ? [id(A)] : [id(A), id(B)]);
      c.ok(run(C));
      await done;
      expect(l.get().sessions.map((s) => s.id)).toEqual([id(A), id(B), id(C)]);
      expect(l.get().primaryId).toBe(id(A));
    }
  });
  it("one that was opened by hand meanwhile is not read over", async () => {
    addRecentSession(B);
    addRecentSession(A);
    const b = later<LoadedSession>();
    let first = true;
    const l = make(true, { [B]: () => (first ? ((first = false), b.promise) : Promise.resolve(run(B))) });
    const done = l.boot();
    await settle();
    await l.add([B]);
    const mine = l.get().sessions.find((s) => s.id === id(B))!.store;
    b.ok(run(B));
    await done;
    expect(l.get().sessions.find((s) => s.id === id(B))!.store).toBe(mine);
  });
  it("rescue an empty start", async () => {
    saveSessionMeta(id(B), { visible: true });
    addRecentSession(B);
    addRecentSession(A);
    const l = make(true, { [A]: () => Promise.reject("os error 2") });
    await l.boot();
    expect(l.get().primaryId).toBe(id(B));
    expect(l.lapSelection.get().main).toBeNull();
  });
});

it("a tile leaves out the sample at the very end of a run (new look: draws it)", () => {
  const s = run(A);
  const n = (last: boolean) => sliceFor(s, ["gps.speed"], false, last).slice.time.length;
  expect(n(true) - n(false)).toBe(1);
  const w = (last?: boolean) => buildWidgetProps({ widgetType: "strip_chart", config: { channels: [{ id: "gps.speed" }] } as never }, s, [s], last)!.slice.time.length;
  expect(w() - w(false)).toBe(1);
});

it("changing the look keeps the runs and what is on screen", async () => {
  addRecentSession(A);
  const l = make(true);
  await l.boot();
  l.view.setZoom({ startUs: 5_000_000, endUs: 9_000_000 });
  l.setClassic(false);
  expect(l.view.get().zoomRange).toEqual({ startUs: 5_000_000, endUs: 9_000_000 });
  await l.add([B]);
  expect(l.get().primaryId).toBe(id(B));
  expect(l.view.get().zoomRange).toBeNull();
  expect(loadViewStateFor(id(A))?.zoomRange).toEqual({ startUs: 5_000_000, endUs: 9_000_000 });
});
