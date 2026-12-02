import { beforeEach, describe, expect, it } from "vitest";
import { WORKSPACES } from "../../../workspaces";
import { builtins, insertPane, layoutFromWorkspace, skippedText, loadLayouts, saveLayouts, validLayouts, LAYOUTS_KEY, type Pane } from "../layouts";
import { assignHues } from "../hues";
import { channelName, cutMiddle, fmtValue, lapTime, shortRunName } from "../names";
import { lapExpressionError } from "../Panel";
import { unknownRefs } from "../MathPanel";
import type { Workspace } from "../../../workspaces/types";

beforeEach(() => localStorage.clear());

describe("layouts", () => {
  it("bring the shipped workspaces over once, without the invented alarms and the tires wired to nothing", () => {
    const o = layoutFromWorkspace(WORKSPACES.find((w) => w.id === "overview")!);
    expect(JSON.stringify(o.panes)).not.toContain("alarm_panel");
    expect(o.skipped).toHaveLength(2);
    expect(o.label).toBe("From Overview");
  });
  it("give throttle its own scale, not the 0 to 15000 of its old chart", () => {
    const o = layoutFromWorkspace(WORKSPACES.find((w) => w.id === "overview")!);
    const tps = o.panes.find((p) => p.kind === "trace" && p.channels.includes("engine.tps")) as Extract<Pane, { kind: "trace" }>;
    expect(tps.range).toBeUndefined();
  });
  it("keep channels laid over each other as they were, and the tiles in their order", () => {
    const chart = (y: number, ids: string[], o: object = {}) => ({ id: `c${y}`, widgetType: "strip_chart", config: { channels: ids.map((id) => ({ id, color: "#fff" })), ...o }, x: 0, y, w: 1, h: 1 });
    const w = { id: "x", label: "X", color: "#fff", tiles: [
      { id: "h", widgetType: "histogram", config: { channelId: "engine.rpm", bins: 3 }, x: 0, y: 0, w: 1, h: 1 },
      chart(1, ["engine.tps", "engine.aps"], { yMin: 0, yMax: 15000 }),
      chart(2, ["a", "b", "c", "d", "e"]),
      chart(3, ["engine.rpm"], { yMin: 0, yMax: 15000 }),
    ] } as unknown as Workspace;
    const l = layoutFromWorkspace(w);
    expect(l.panes.map((p) => (p.kind === "trace" ? p.channels.join("+") : p.kind))).toEqual(["widget", "engine.tps+engine.aps", "a+b+c+d", "e", "engine.rpm"]);
    const [, both, , , rpm] = l.panes as Extract<Pane, { kind: "trace" }>[];
    expect(both!.range).toBeUndefined();
    expect(rpm!.range).toEqual([0, 15000]);
  });
  it("keep each laid-over channel's own scale, and still keep TPS and APS apart", () => {
    const chart = (y: number, chs: object[]) => ({ id: `c${y}`, widgetType: "strip_chart", config: { channels: chs }, x: 0, y, w: 1, h: 1 });
    const w = { id: "x", label: "X", color: "#fff", tiles: [
      chart(0, [{ id: "engine.rpm", yMin: 0, yMax: 14000 }, { id: "engine.lambda", yMin: 0.7, yMax: 1.3 }, { id: "engine.map" }]),
      chart(1, [{ id: "engine.tps" }]), chart(2, [{ id: "engine.aps" }]), chart(3, [{ id: "imu.lat_g" }]),
    ] } as unknown as Workspace;
    const l = layoutFromWorkspace(w);
    const first = l.panes[0] as Extract<Pane, { kind: "trace" }>;
    expect(first.range).toBeUndefined();
    expect(first.ranges).toEqual({ "engine.rpm": [0, 14000], "engine.lambda": [0.7, 1.3] });
    const ids = l.panes.map((p) => (p.kind === "trace" ? p.channels[0] : ""));
    expect(Math.abs(ids.indexOf("engine.tps") - ids.indexOf("engine.aps"))).toBeGreaterThan(1);
    expect(validLayouts({ version: 1, layouts: [{ id: "a", label: "A", panes: [first, { ...first, id: "bad", ranges: { x: [5, 1] } }] }] })![0]!.panes.map((p) => p.id)).toEqual([first.id]);
  });
  it("skip a tile nobody knows instead of crashing at every launch", () => {
    const w = { id: "x", label: "X", color: "#fff", tiles: [{ id: "a", widgetType: "from_the_future", config: {}, x: 0, y: 0, w: 1, h: 1 }, { id: "b", widgetType: "histogram", config: { channelId: "engine.rpm", bins: 3 }, x: 0, y: 0, w: 1, h: 1 }] } as unknown as Workspace;
    const l = layoutFromWorkspace(w);
    expect(l.panes).toHaveLength(1);
    expect(l.skipped).toEqual(["a kind Helios does not know"]);
    expect(skippedText(["alarm panel", "Tires (tire grid)", "alarm panel"])).toBe("3 tiles not carried over: alarm panel, Tires (tire grid).");
  });
  it("never write into the shipped workspaces", () => {
    loadLayouts();
    const before = localStorage.getItem("helios.workspaces.v1");
    saveLayouts(loadLayouts());
    expect(localStorage.getItem("helios.workspaces.v1")).toBe(before);
    expect(localStorage.getItem(LAYOUTS_KEY)).toContain('"version":1');
  });
  it("survive a bad blob and one bad pane", () => {
    localStorage.setItem(LAYOUTS_KEY, "{nope");
    expect(loadLayouts().map((l) => l.id)).toContain("driver");
    const got = validLayouts({ version: 1, layouts: [{ id: "a", label: "A", panes: [{ id: "p", kind: "trace", channels: ["engine.rpm"], h: 80 }, { id: "q", kind: "widget", type: "alarm_panel", config: {}, h: 80 }, { id: "r", kind: "what", h: 1 }, null] }] })!;
    expect(got[0]!.panes.map((p) => p.id)).toEqual(["p"]);
  });
  it("keep TPS and APS apart", () => {
    for (const l of builtins()) {
      const ids = l.panes.map((p) => (p.kind === "trace" ? p.channels[0] : ""));
      ids.forEach((id, i) => { if (id === "engine.aps") expect([ids[i - 1], ids[i + 1]]).not.toContain("engine.tps"); });
    }
    const panes: Pane[] = [{ id: "a", kind: "trace", channels: ["engine.rpm"], h: 80 }, { id: "b", kind: "trace", channels: ["engine.tps"], h: 80 }, { id: "c", kind: "trace", channels: ["engine.map"], h: 80 }];
    const out = insertPane(panes, { id: "n", kind: "trace", channels: ["engine.aps"], h: 80 }, "b").map((p) => p.id);
    expect(Math.abs(out.indexOf("n") - out.indexOf("b"))).toBeGreaterThan(1);
  });
  it("never color a pane beside the delta like a gain", () => {
    expect(assignHues(["imu.lat_g"], new Set(["imu.lat_g"])).get("imu.lat_g")).not.toBe("lat");
    expect(assignHues(["engine.aps", "engine.tps"]).get("engine.aps")).not.toBe(assignHues(["engine.aps", "engine.tps"]).get("engine.tps"));
  });
});

describe("words", () => {
  it("name the pedal and the plate in full", () => {
    expect(channelName({ id: "engine.aps", display_name: "Accelerator Pedal" })).toBe("Accelerator Pedal (APS)");
    expect(channelName({ id: "engine.tps", display_name: "Throttle Position" })).toBe("Throttle Position (TPS)");
  });
  it("write times and values one way", () => {
    expect(lapTime(62.418)).toBe("62.418");
    expect(lapTime(119.9996)).toBe("2:00.000");
    expect(fmtValue(-0.001, { decimals: 2 })).toBe("0.00");
    expect(fmtValue(2639, { decimals: 0 })).toBe("2,639");
  });
  it("tell runs apart by the part that differs", () => {
    const a = { id: "1", label: "SDM27_2026-11-21_AX_R4" };
    const b = { id: "2", label: "SDM27_2026-11-21_AX_R3" };
    expect(shortRunName(a, [a, b])).toBe("R4");
    expect(cutMiddle("a".repeat(71), 19)).toHaveLength(19);
  });
  it("refuse a lap expression that could never match", () => {
    expect(lapExpressionError("gps.speed < 5 && previous_sample(gps.speed, 0) >= 5")).toMatch(/previous_sample cannot be used here/);
    expect(lapExpressionError("gps.speed < 5")).toBeNull();
    expect(lapExpressionError("gps.speed <")).not.toBeNull();
  });
  it("know earlier math channels, not later ones", () => {
    expect(unknownRefs(["engine.rpm", "math.a", "math.b"], ["engine.rpm"], ["math.a"])).toEqual(["math.b"]);
  });
});
