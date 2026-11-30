import { describe, expect, it } from "vitest";
import type { AvailablePlugin } from "../../../modules/marketplace/data/useMarketplace";
import { browseGroups, catalogue, factLine, fromBundled, fromPlugin, iconOf, isHere, permLine, permWords, plain } from "../model";
import { readPlace } from "../place";

const plug = (id: string, o: Partial<AvailablePlugin> = {}): AvailablePlugin => ({ id, name: id.toUpperCase(), subteam: "s", isRecommended: false, version: "1.0.0", manifest: { format: 1, id, name: id, version: "1.0.0", entry: "i", sdk: "^1.0.0", permissions: [] }, permissions: [], installedVersion: null, publishedAt: "2026-11-01", ...o });
const T = new Map([["s", { id: "s", name: "Suspension", code: "SUS" }]]);
const lap = fromBundled({ id: "lap", name: "Lap", subteam: "x", version: "0.1.0", description: "d", baseUrl: "/plugins/lap" }, { version: "1.0.0", permissions: ["file.write"] });

describe("catalogue", () => {
  it("keeps an installed plugin that is no longer offered, and the bundled one wins its id", () => {
    const c = catalogue([plug("a"), plug("lap")], [plug("gone", { installedVersion: "0.9.0", installedStatus: "yanked" })], [lap], T);
    expect(c.map((i) => i.id).sort()).toEqual(["a", "gone", "lap"]);
    expect(c.find((i) => i.id === "lap")!.bundled).not.toBeNull();
  });
  it("reads the bundled version from its manifest, not from the card", () => {
    expect(lap.version).toBe("1.0.0");
    expect(fromBundled(lap.bundled!, null).version).toBeNull();
  });
  it("says what matters about each", () => {
    expect(factLine(fromPlugin(plug("a", { installedVersion: "0.9.0" }), T))).toBe("1.0.0 is out, you have 0.9.0");
    expect(factLine(fromPlugin(plug("a", { installedVersion: "1.1.0", isPreview: true }), T))).toBe("Preview 1.1.0, not approved");
    expect(factLine(fromPlugin(plug("a", { isRecommended: true }), T))).toBe("Suspension, suggested");
    expect(fromPlugin(plug("a", { subteam: "dead" }), T).team).toBe("A subteam that is gone");
  });
  it("a preview never counts as an update", () => {
    expect(fromPlugin(plug("a", { installedVersion: "0.1.0", isPreview: true }), T).update).toBe(false);
  });
  it("filters, and puts my subteam's suggestions first", () => {
    const items = catalogue([plug("z", { isRecommended: true, subteam: "o" }), plug("m", { isRecommended: true }), plug("a")], [], [lap], T);
    const g = browseGroups(items, "all", "", new Set(["s"]));
    expect(g.here.map((i) => i.id)).toEqual(["lap"]);
    expect(g.rest.map((i) => i.id)).toEqual(["m", "z", "a"]);
    expect(browseGroups(items, "here", "", new Set()).rest).toEqual([]);
    expect(browseGroups(items, "s", "", new Set()).rest.every((i) => i.teamId === "s" && !isHere(i))).toBe(true);
    expect(browseGroups(items, "all", "zzz", new Set()).rest).toEqual([]);
  });
});

describe("permissions", () => {
  it("never hides one it does not know, and marks the dangerous one", () => {
    const w = permWords(["storage", "engine:matlab", "new.thing"]);
    expect(w.map((x) => x.high)).toEqual([false, true, false]);
    expect(w[2]!.short).toBe("new.thing");
    expect(permLine([])).toBe("Draws and computes only");
    expect(permLine(["storage", "file.read"])).toBe("Keep its own settings, 1 more");
  });
  it("draws only an icon carried in the manifest", () => {
    expect(iconOf("https://x/y.png")).toBeNull();
    expect(iconOf("icon.png")).toBeNull();
    expect(iconOf("data:text/html,x")).toBeNull();
    expect(iconOf("data:image/png;base64,AA")).toMatch(/^data/);
  });
});

it("words", () => expect(plain("Reject it \u2014 use Add to Marketplace")).toBe("Reject it, use Send a plugin"));
it("a place from anywhere is safe", () => {
  expect(readPlace({ view: "run" })).toEqual({ view: "browse" });
  expect(readPlace({ view: "run", id: "x" })).toEqual({ view: "run", id: "x" });
});
