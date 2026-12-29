/* A tile stays on screen while its channel, its run, or the run's laps and data change under it.
 * It must show the new ones at once, not only after the playhead moves. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { CursorEmitter, type Lap, type LapSet } from "@helios/lib";
import type { ChannelSlice } from "@helios/store";
import { numericReadoutWidget } from "../src/numeric-readout";
import { roundGaugeWidget } from "../src/round-gauge";
import { steeringWheelWidget } from "../src/steering-wheel";
import { timeReportWidget } from "../src/time-report";
import { channelReportWidget } from "../src/channel-report";
import { sectorTableWidget } from "../src/sector-table";
import { valuesTableWidget } from "../src/values-table";
import { histogramWidget } from "../src/histogram";
import { xyPlotWidget } from "../src/xy-plot";
import { gpsTrackWidget } from "../src/gps-track";
import type { OverlaySession, Widget } from "../src/types";

const drawn: string[] = [];
let draws = 0;
let real: typeof HTMLCanvasElement.prototype.getContext;
beforeEach(() => {
  drawn.length = 0;
  draws = 0;
  real = HTMLCanvasElement.prototype.getContext;
  const ctx = new Proxy({}, {
    get: (_t, p) => {
      if (p === "fillText") return (s: string) => { drawn.push(s); };
      if (p === "clearRect") return () => { draws++; };
      if (p === "measureText") return () => ({ width: 10 });
      return () => {};
    },
  });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as typeof real;
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 300, height: 200, left: 0, top: 0, right: 300, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { HTMLCanvasElement.prototype.getContext = real; vi.restoreAllMocks(); });

const S = 1_000_000;
const slice = (data: Record<string, (i: number) => number>): ChannelSlice => ({
  time: BigInt64Array.from({ length: 61 }, (_, i) => BigInt(i * S)),
  data: new Map(Object.entries(data).map(([k, f]) => [k, Float64Array.from({ length: 61 }, (_, i) => f(i))])),
  range: { startUs: 0, endUs: 60 * S + 1 },
});
const laps = (...ends: number[]): LapSet => {
  const list: Lap[] = ends.map((e, i) => ({ index: i + 1, startUs: (ends[i - 1] ?? 0) * S, endUs: e * S, durationS: e - (ends[i - 1] ?? 0), distanceM: 100, trusted: true }));
  return { laps: list, bestLapIndex: 0, cacheKey: ends.join() };
};
const run = (s: ChannelSlice, l: LapSet | null = null, id = "run"): OverlaySession => ({ id, label: id, color: "#fff", slice: s, range: s.range, isPrimary: true, laps: l });
const cursor = new CursorEmitter();
const show = <C,>(w: Widget<C>, config: C, o: OverlaySession) => (
  <w.Render config={config} slice={o.slice} cursorEmitter={cursor} timeRange={o.range} overlays={[o]} laps={o.laps} />
);

describe("a gauge follows its channel and its run while the playhead stands still", () => {
  const two = run(slice({ a: () => 11, b: () => 22 }));
  const next = run(slice({ a: () => 33 }), null, "next");
  it("number", () => {
    const c = { ...numericReadoutWidget.defaultConfig, channelId: "a", decimals: 0 };
    const r = render(show(numericReadoutWidget, c, two));
    screen.getByText("11");
    r.rerender(show(numericReadoutWidget, { ...c, channelId: "b" }, two));
    screen.getByText("22");
    r.rerender(show(numericReadoutWidget, c, next));
    screen.getByText("33");
  });
  for (const [name, w] of [["round gauge", roundGaugeWidget], ["steering wheel", steeringWheelWidget]] as const) {
    it(name, () => {
      const widget = w as unknown as Widget<{ channelId: string }>;
      const c = { ...widget.defaultConfig, channelId: "a", decimals: 0 };
      const says = (n: string) => drawn.some((t) => t.includes(n));
      const r = render(show(widget, c, two));
      expect(says("11")).toBe(true);
      drawn.length = 0;
      r.rerender(show(widget, { ...c, channelId: "b" }, two));
      expect(says("22")).toBe(true);
      drawn.length = 0;
      r.rerender(show(widget, c, next));
      expect(says("33")).toBe(true);
    });
  }
});

describe("the same run cut into other laps", () => {
  const s = slice({ "gps.speed": () => 20, a: (i) => i });
  it("time report", () => {
    const r = render(show(timeReportWidget, timeReportWidget.defaultConfig, run(s, laps(30, 60))));
    expect(r.container.querySelectorAll("tbody tr")).toHaveLength(2);
    r.rerender(show(timeReportWidget, timeReportWidget.defaultConfig, run(s, laps(20, 40, 60))));
    expect(r.container.querySelectorAll("tbody tr")).toHaveLength(3);
  });
  it("channel report", () => {
    const c = { ...channelReportWidget.defaultConfig, channelIds: ["a"] };
    const r = render(show(channelReportWidget, c, run(s, laps(30, 60))));
    const before = r.container.querySelectorAll("tbody tr").length;
    r.rerender(show(channelReportWidget, c, run(s, laps(20, 40, 60))));
    expect(r.container.querySelectorAll("tbody tr")).toHaveLength(before + 1);
  });
  it("sector table", () => {
    const r = render(show(sectorTableWidget, sectorTableWidget.defaultConfig, run(s, laps(30, 60))));
    const before = r.container.innerHTML;
    r.rerender(show(sectorTableWidget, sectorTableWidget.defaultConfig, run(s, laps(20, 40, 60))));
    expect(r.container.innerHTML).not.toBe(before);
  });
});

describe("the same run with a channel worked out again", () => {
  it("values table statistics", () => {
    const c = { ...valuesTableWidget.defaultConfig, channelIds: ["a"], showStats: true };
    const r = render(show(valuesTableWidget, c, run(slice({ a: () => 5 }))));
    expect(r.container.textContent).not.toContain("7");
    r.rerender(show(valuesTableWidget, c, run(slice({ a: (i) => (i ? 7 : 5) }))));
    expect(r.container.textContent).toContain("7");
  });
  it("plots of a run beside the main one", () => {
    const main = run(slice({ a: (i) => i, b: (i) => i, "gps.lat": (i) => 33 + i / 1e4, "gps.lon": (i) => -111 + i / 1e4 }));
    const beside = (k: number) => ({ ...run(slice({ a: (i) => k * i, b: (i) => i, "gps.lat": (i) => 33 + (k * i) / 1e4, "gps.lon": (i) => -111 + i / 1e4 }), null, "beside"), isPrimary: false });
    for (const [w, over] of [
      [histogramWidget, { channelId: "a" }],
      [xyPlotWidget, { xChannelId: "a", yChannelId: "b" }],
      [gpsTrackWidget, { latChannelId: "gps.lat", lonChannelId: "gps.lon", basemap: "none" }],
    ] as unknown as [Widget<object>, object][]) {
      const config = { ...w.defaultConfig, ...over };
      const both = (k: number) => <w.Render config={config} slice={main.slice} cursorEmitter={cursor} timeRange={main.range} overlays={[main, beside(k)]} />;
      const r = render(both(1));
      const before = draws;
      r.rerender(both(2));
      expect(draws, w.type).toBeGreaterThan(before);
      r.unmount();
    }
  });
});
