import { beforeEach, describe, expect, it, vi } from "vitest";

const launch = vi.hoisted(() => ({ launchInstalled: vi.fn(), launchBundled: vi.fn(), launchPreview: vi.fn() }));
vi.mock("../../../modules/marketplace/runtime/launch", () => launch);
import { closeSession, dropSessions, runItem, sessionOf } from "../store";
import { fromBundled, fromPlugin, type Item } from "../model";

const loaded = { manifest: { name: "A", version: "1.0.0", permissions: [] }, baseUrl: "x", entryHtml: "" };
const item = (id: string, o: object = {}): Item => fromPlugin({ id, name: id, subteam: null, isRecommended: false, version: "1.0.0", manifest: {} as never, permissions: [], installedVersion: "1.0.0", publishedAt: "", ...o }, new Map());
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("running plugins", () => {
  beforeEach(() => {
    for (const f of Object.values(launch)) f.mockReset().mockResolvedValue(loaded);
    for (const id of ["a", "b", "lap"]) closeSession(id);
  });
  it("opening again goes to the one that runs; starting over makes a new frame", async () => {
    runItem(item("a"));
    await tick();
    expect(sessionOf("a")).toMatchObject({ state: "running", run: 1 });
    runItem(item("a"));
    expect(launch.launchInstalled).toHaveBeenCalledTimes(1);
    runItem(item("a"), true);
    await tick();
    expect(sessionOf("a")!.run).toBe(2);
  });
  it("what was closed while loading does not come back", async () => {
    runItem(item("a"));
    closeSession("a");
    await tick();
    expect(sessionOf("a")).toBeUndefined();
  });
  it("a refused launch says why and can be tried again", async () => {
    launch.launchInstalled.mockRejectedValueOnce(new Error("this computer has v0.9.0, not v1.0.0."));
    runItem(item("a"));
    await tick();
    expect(sessionOf("a")).toMatchObject({ state: "failed", error: "This computer has v0.9.0, not v1.0.0." });
    runItem(item("a"));
    await tick();
    expect(sessionOf("a")!.state).toBe("running");
  });
  it("an approved copy does not stay hidden behind a running preview", async () => {
    runItem(item("a", { isPreview: true }));
    await tick();
    runItem(item("a"));
    await tick();
    expect(sessionOf("a")).toMatchObject({ preview: false, run: 2 });
  });
  it("signing out stops the account's plugins and keeps what ships with Helios", async () => {
    runItem(item("a"));
    runItem(fromBundled({ id: "lap", name: "Lap", subteam: "", version: "1", description: "", baseUrl: "/x" }, null));
    await tick();
    dropSessions();
    expect(sessionOf("a")).toBeUndefined();
    expect(sessionOf("lap")).toBeDefined();
  });
});
