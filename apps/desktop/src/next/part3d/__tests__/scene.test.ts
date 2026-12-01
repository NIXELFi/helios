import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gpu = vi.hoisted(() => ({ lost: false, models: [] as unknown[] }));
vi.mock("../renderer", async (original) => ({
  ...(await original<typeof import("../renderer")>()),
  createContext: () => ({ gl: { isContextLost: () => gpu.lost, getExtension: () => null }, software: false }),
  PartRenderer: class {
    dark = false;
    setModel(m: unknown) {
      gpu.models.push(m);
    }
    render() {}
    dispose() {}
  },
}));

import { parseReply, type PartModel } from "../mesh";
import { Scene, PARK_MS } from "../scene";
import { reply } from "./fixture";

const SHA = "a".repeat(64);
const model = (over: Record<string, unknown> = {}): PartModel => parseReply(reply(SHA, over))!.model;
let now = 0;
let due: FrameRequestCallback[] = [];
const frame = (ms: number) => {
  now += ms;
  const run = due;
  due = [];
  for (const f of run) f(now);
};
const make = (events = {}, m = model(), turns = true) => {
  const s = new Scene(document.createElement("div"), events);
  s.turns = turns;
  s.resize(600, 400);
  s.setModel(m);
  frame(16);
  return s;
};

beforeEach(() => {
  now = 10_000;
  due = [];
  Object.assign(gpu, { lost: false, models: [] });
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => due.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("turning by itself", () => {
  it("lowers the quality where its frames are slow, and not at its own pace", () => {
    const s = make();
    now += 2000;
    for (let i = 0; i < 100; i++) (s.drift(0.01), frame(34));
    expect(s.state.tier).toBe(0);
    for (let i = 0; i < 30; i++) (s.drift(0.01), frame(120));
    expect(s.state.tier).toBe(2);
    s.dispose();
  });

  it("never turns the fine mesh, and a hand that zooms gets it again", () => {
    const wantsFine = vi.fn();
    const fast = model({ hasFine: true });
    const fine = model({ hasFine: true, detail: "fine" });
    const s = make({ wantsFine }, fast);
    s.zoomBy(4);
    frame(16);
    expect(wantsFine).toHaveBeenCalledTimes(1);
    s.setModel(fine, true);
    frame(16);
    expect(gpu.models.at(-1)).toBe(fine);
    now += 7000;
    s.drift(0.01);
    frame(34);
    expect(gpu.models.at(-1)).toBe(fast);
    expect(wantsFine).toHaveBeenCalledTimes(1);
    s.zoomBy(1.1);
    frame(16);
    expect(wantsFine).toHaveBeenCalledTimes(2);
    s.dispose();
  });

  it("a fit by hand leaves room for the whole turn, about the axis it turns on", () => {
    const s = make();
    s.reduced = true;
    for (const fit of [() => s.fit(), () => s.view("top"), () => s.reset(), () => s.view("front")]) {
      fit();
      frame(16);
      const { scale } = s.state.cam;
      for (let i = 0; i < 24; i++) {
        s.drift(Math.PI / 12);
        frame(34);
        const b = s.state.box;
        const c = s.state.cam;
        const reach = Math.max(Math.abs(b[0] - c.x), Math.abs(b[2] - c.x)) * scale;
        expect(reach).toBeLessThanOrEqual(301);
      }
    }
    s.dispose();
  });
});

describe("a lost context", () => {
  it("that went while parked and does not come back is said", () => {
    const failed = vi.fn();
    const s = make({ failed });
    s.setHidden(true);
    vi.advanceTimersByTime(PARK_MS + 1);
    gpu.lost = true;
    s.canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    vi.advanceTimersByTime(60_000);
    expect(failed).not.toHaveBeenCalled();
    s.setHidden(false);
    frame(16);
    vi.advanceTimersByTime(4100);
    expect(failed).toHaveBeenCalledWith("lost");
    s.dispose();
  });

  it("that comes back in time is not", () => {
    const failed = vi.fn();
    const s = make({ failed });
    s.setHidden(true);
    vi.advanceTimersByTime(PARK_MS + 1);
    gpu.lost = true;
    s.setHidden(false);
    frame(16);
    vi.advanceTimersByTime(1000);
    gpu.lost = false;
    s.canvas.dispatchEvent(new Event("webglcontextrestored"));
    frame(16);
    vi.advanceTimersByTime(10_000);
    expect(failed).not.toHaveBeenCalled();
    s.dispose();
  });
});
