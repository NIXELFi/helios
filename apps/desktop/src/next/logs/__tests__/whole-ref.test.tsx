/** A whole run laid over a whole run: by time from each start, in the main run's unit, whatever their rates and lengths. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChannelStore, RateGroup } from "@helios/store";
import type { LoadedSession } from "../../../lib/session";
import { logs } from "../../../lib/logs/logs-store";
import { NxScope } from "../../kit";
import { axisFor, clearRef, compareWhole, currentPair, jumpTo, openRun, pairOf, setRef, showWhole, swapPair, ui, usePair, wholeMenu } from "../model";
import { axisOf, xsFor } from "../compute/axis";
import { subjectOf } from "../compute/lap";
import { colOf, valueAt } from "../compute/column";
import { decimate, lowerX } from "../compute/decimate";
import { layOver, rangeOf, seriesOf } from "../plot";
import { Traces } from "../Traces";
import { Transport } from "../Transport";
import { WholeLine, runMenu } from "../View";
import { meta, synth } from "./synthetic";

/** One ramp per channel, so every moment has its own value. No beacon, no laps. */
function plain(id: string, o: { startS: number; seconds: number; hz: number; unit: string; of: (t: number) => number; extra?: boolean }): LoadedSession {
  const n = Math.round(o.seconds * o.hz) + 1;
  const time = BigInt64Array.from({ length: n }, (_, i) => BigInt(Math.round((o.startS + i / o.hz) * 1e6)));
  const cols: [string, Float64Array][] = [["gps.speed", Float64Array.from({ length: n }, (_, i) => o.of(i / o.hz))]];
  if (o.extra !== false) cols.push(["engine.rpm", new Float64Array(n).fill(5000)]);
  const store = new ChannelStore();
  store.addRateGroup(RateGroup.fromColumns({ id: "g", nominalRateHz: o.hz, time, columns: new Map(cols) }), cols.map(([c]) => meta(c, c === "gps.speed" ? o.unit : "rpm", { decimals: 1 })));
  return { id, label: id, store, color: "#fff", visible: true, lapConfig: { mode: "none" }, laps: null, channelOverrides: {}, sourcePath: `/logs/${id}.csv` };
}
// Main: 60 s at 100 Hz from 12.5 s, km/h. Reference: 40 s at 20 Hz from 300 s, m/s.
const A = plain("drive A1", { startS: 12.5, seconds: 60, hz: 100, unit: "km/h", of: (t) => 36 + t });
const B = plain("drive B2", { startS: 300, seconds: 40, hz: 20, unit: "m/s", of: (t) => 10 + t / 2, extra: false });
const C = plain("drive C3", { startS: 0, seconds: 90, hz: 10, unit: "m/s", of: (t) => t });

function load(list: LoadedSession[], id = list[0]!.id): void {
  logs.store.setState({ sessions: list, primaryId: null, phase: "ready" });
  logs.lapSelection.set({ main: null, ref: null, overlays: [] });
  ui.setState({ whole: false, wholeRefs: {} });
  logs.setCurrent(id);
  logs.view.set({ ...logs.view.get(), zoomRange: null });
}
beforeEach(() => { localStorage.clear(); load([A, B, C]); });
afterEach(() => { document.body.innerHTML = ""; });

describe("lined up", () => {
  it("by time from each run's own start, at any rate", () => {
    const p = pairOf([A, B], A.id, logs.lapSelection.get(), false, B.id);
    const laid = layOver(axisFor(p, "distance")!, p.ref, []);
    expect(laid.axis.mode).toBe("time");
    expect(laid.compare).toBeNull();
    expect(p.refRef).toBeNull();
    const s = seriesOf("gps.speed", laid);
    for (const t of [0, 0.02, 7.31, 20, 39.99]) {
      const us = A.store.extentUs().startUs + t * 1e6;
      const refUs = laid.ref!.usOf(laid.axis.xOf(us));
      expect(refUs).toBeCloseTo(300e6 + t * 1e6, 3);
      expect(valueAt(s.main!, us)).toBeCloseTo(36 + t, 6);
      // m/s of the reference, as km/h.
      expect(s.ref!.map(valueAt(s.ref!.col, refUs)!)).toBeCloseTo((10 + t / 2) * 3.6, 6);
    }
    expect(valueAt(s.ref!.col, laid.ref!.usOf(50))).toBeNull();
    expect(laid.axis.len).toBeCloseTo(60, 6);
    expect(rangeOf([s], laid)!.hi).toBeGreaterThan(108);
  });
  it("draws what it reads", () => {
    const p = pairOf([A, B], A.id, logs.lapSelection.get(), false, B.id);
    const laid = layOver(axisFor(p)!, p.ref, []);
    const c = colOf(B.store, "gps.speed")!;
    const xs = xsFor({ ...laid.ref!, cacheOn: laid.ref!.subject, key: "k" }, c);
    expect(xs.xs[0]).toBeCloseTo(0, 9);
    expect(xs.xs[20 * 13]).toBeCloseTo(13, 9);
  });
  it("leaves out a run over itself, one that is gone, and a lap on screen", () => {
    const sel = logs.lapSelection.get();
    expect(pairOf([A, B], A.id, sel, false, A.id).ref).toBeNull();
    expect(pairOf([A], A.id, sel, false, B.id).ref).toBeNull();
    const L = synth({ id: "user:lapped" });
    expect(pairOf([L, B], L.id, sel, false, B.id).ref).toBeNull();
    expect(pairOf([L, B], L.id, sel, true, B.id).ref!.session).toBe(B);
  });
  it("draws two runs of 10 minutes at 100 Hz well inside a frame", () => {
    const x = plain("x", { startS: 0, seconds: 600, hz: 100, unit: "m/s", of: (t) => Math.sin(t) });
    const y = plain("y", { startS: 50, seconds: 600, hz: 100, unit: "m/s", of: (t) => Math.cos(t) });
    const laid = layOver(axisOf(subjectOf(x, null)!, "time"), subjectOf(y, null), []);
    const s = seriesOf("gps.speed", laid);
    const draw = (): number => {
      let n = 0;
      for (const [col, place] of [[s.main!, { xOf: laid.axis.xOf, subject: laid.axis.main }], [s.ref!.col, laid.ref!]] as const) {
        const q = xsFor({ ...place, cacheOn: place.subject, key: "k" }, col);
        decimate(q.xs, col.t, col.v, q.i0, 0, lowerX(q.xs, 600), 0, 1200 / 600, col.gapUs, false, () => n++, () => n++);
      }
      return n;
    };
    draw();
    for (let i = 0; i < 20; i++) draw();
    expect(draw()).toBeLessThanOrEqual(2 * (1201 * 4 + 8));
  });
});

describe("picking", () => {
  it("from the menus, kept by run, cleared and traded", () => {
    compareWhole(B.id);
    expect(currentPair().ref!.session.id).toBe(B.id);
    expect(wholeMenu(currentPair()).flatMap((m) => (m && typeof m === "object" && "label" in m ? [`${m.label}${m.checked ? " *" : ""}`] : []))).toEqual(["drive B2 *", "drive C3", "Swap the two", "Clear the reference"]);
    logs.cursor.emit(12.5e6 + 10e6);
    logs.view.set({ ...logs.view.get(), zoomRange: { startUs: 12.5e6 + 5e6, endUs: 12.5e6 + 55e6 } });
    swapPair();
    expect(currentPair().run!.id).toBe(B.id);
    expect(currentPair().ref!.session.id).toBe(A.id);
    expect(logs.cursor.get()).toBe(310e6);
    expect(logs.view.get().zoomRange).toEqual({ startUs: 305e6, endUs: 340e6 });
    // A third run has none of its own; going back finds the one there was.
    openRun(C.id);
    expect(currentPair().ref).toBeNull();
    openRun(A.id);
    expect(currentPair().ref!.session.id).toBe(B.id);
    clearRef();
    expect(currentPair().ref).toBeNull();
  });
  it("opening the reference trades places", () => {
    compareWhole(B.id);
    openRun(B.id);
    expect(currentPair().ref!.session.id).toBe(A.id);
  });
  it("from the sidebar, also from a run without laps", () => {
    const item = runMenu(B, [A, B, C]).find((m) => m && typeof m === "object" && "label" in m && m.label === "Compare") as { why?: string | null; run: () => void };
    expect(item.why ?? null).toBeNull();
    item.run();
    expect(currentPair().ref!.session.id).toBe(B.id);
  });
  it("leaves laps as they were", () => {
    const L = synth({ id: "user:l1" }), M = synth({ id: "user:l2", lapTimes: [32, 31.5] });
    load([L, M, B]);
    const before = currentPair();
    expect(before.mainRef).not.toBeNull();
    const labels = (x: LoadedSession) => runMenu(x, [L, M, B]).flatMap((m) => (m && typeof m === "object" && "label" in m ? [m.label] : []));
    expect(labels(M).filter((x) => /^Compare/.test(x))).toEqual(["Compare with its lap 2"]);
    setRef({ sessionId: M.id, lapIndex: 2 });
    expect(currentPair().refRef).toEqual({ sessionId: M.id, lapIndex: 2 });
    // A run without laps takes the screen to whole runs; back on laps, the lap reference is still there.
    expect(labels(B).filter((x) => /^Compare/.test(x))).toEqual(["Compare the whole runs"]);
    compareWhole(B.id);
    expect(currentPair().main!.lap).toBeNull();
    expect(currentPair().ref!.session.id).toBe(B.id);
    expect(labels(M).filter((x) => /^Compare/.test(x))).toEqual(["Compare with its lap 2", "Compare the whole runs"]);
    showWhole(false);
    expect(currentPair().mainRef).toEqual(before.mainRef);
    expect(currentPair().refRef).toEqual({ sessionId: M.id, lapIndex: 2 });
    jumpTo(currentPair().main!.startUs + 1e6);
    expect(currentPair().ref!.lap).not.toBeNull();
  });
});

function Screen() {
  const pair = usePair();
  const layout = { id: "t", label: "T", panes: [{ id: "p1", kind: "trace" as const, channels: ["gps.speed"], h: 120 }, { id: "p2", kind: "trace" as const, channels: ["engine.rpm"], h: 120 }] };
  return <NxScope><Transport pair={pair} /><Traces pair={pair} laid={layOver(axisFor(pair)!, pair.ref, [])} layout={layout} compact={false} />{pair.ref && !pair.mainRef && <WholeLine pair={pair} />}</NxScope>;
}

describe("on screen", () => {
  it("names the reference, its value and the difference at the cursor, and says how they are lined up", async () => {
    const { container } = render(<Screen />);
    fireEvent.click(screen.getByText("Compare with..."));
    fireEvent.click(await screen.findByText("drive B2"));
    act(() => logs.cursor.emit(12.5e6 + 20e6));
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(container.querySelector("[data-t=whole-ref]")!.textContent).toBe("B240 s");
    const [speed, rpm] = [...container.querySelectorAll("[data-t=ref-readout]")];
    expect(container.querySelector("[data-v='gps.speed']")!.textContent).toBe("56.0");
    expect(speed!.textContent).toBe("B272.0-16.0");
    expect(rpm!.textContent).toBe("B2does not have it");
    expect(container.querySelector("[data-t=whole-line]")!.textContent).toBe("B2 is laid over A1 by time, both from their start. B2 ends 20 s earlier. Distance and the delta need laps.SwapClear");
    // Past the end of the shorter one there is nothing to read.
    act(() => logs.cursor.emit(12.5e6 + 50e6));
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(speed!.textContent).toBe("B2");
    fireEvent.click(screen.getByText("Clear"));
    expect(container.querySelector("[data-t=whole-line]")).toBeNull();
    expect(container.querySelector("[data-t=ref-readout]")).toBeNull();
  });
  it("says when the reference is the longer one", () => {
    compareWhole(C.id);
    const { container } = render(<Screen />);
    expect(container.querySelector("[data-t=whole-line]")!.textContent).toContain("C3 runs 30 s longer; swap the two to see its end.");
  });
});
