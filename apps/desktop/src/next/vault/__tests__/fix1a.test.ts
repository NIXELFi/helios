import { describe, expect, it } from "vitest";
import type { Folder } from "../../../modules/vault/data/types";
import { ageBand, filterEveryone, groupEveryone, shortPath, type EveryoneRow } from "../EveryonePane";
import { diffPixels } from "../pictureDiff";
import { throughTo, upFrom } from "../rows";
import { changeText, sizeChange } from "../Viewer";
import { named, refusal, unclear } from "../words";

const f = (id: string, parent_id: string | null): Folder => ({ id, parent_id, vault_id: "v", name: id, created_at: "x" });
const list = [f("CAD", null), f("Solidworks", "CAD"), f("Models", "Solidworks"), f("Uprights", "Models"), f("Arms", "Models")];
const kids = new Map<string | null, Folder[]>();
for (const x of list) kids.set(x.parent_id, [...(kids.get(x.parent_id) ?? []), x]);
const byId = new Map(list.map((x) => [x.id, x]));

describe("a folder that only holds the next one", () => {
  it("is one row with the way through it", () => {
    expect(throughTo(list[0]!, kids, () => false).map((x) => x.name)).toEqual(["CAD", "Solidworks", "Models"]);
  });
  it("is a place as soon as it holds a file", () => {
    expect(throughTo(list[0]!, kids, (id) => id === "Solidworks").map((x) => x.name)).toEqual(["CAD", "Solidworks"]);
  });
  it("is passed on the way up too", () => {
    expect(upFrom("Uprights", byId, kids, () => false)).toBe("Models");
    expect(upFrom("Models", byId, kids, () => false)).toBe(null);
    expect(upFrom("Models", byId, kids, (id) => id === "CAD")).toBe("CAD");
  });
});

describe("who has what", () => {
  const now = Date.parse("2026-11-29T14:00:00Z");
  const row = (id: string, who: string, days: number, path = "Chassis/SES", over: Partial<EveryoneRow> = {}): EveryoneRow => ({ lock_id: id, file_id: id, file_name: `${id}.SLDPRT`, vault_id: "v", vault_name: "SDM27", folder_id: path, user_id: who, acquired_at: new Date(now - days * 86_400_000).toISOString(), is_draft: false, deleted_at: null, who, path, ...over });
  const rows = [row("Boss_20", "Luca", 52), row("Shim 20", "Hana", 3, "Suspension/Models"), row("a", "Luca", 60), row("z", "me", 1, "x", { vault_id: "w", vault_name: "SDM26" })];
  it("is found by name, person or folder", () => {
    expect(filterEveryone(rows, "luca").length).toBe(2);
    expect(filterEveryone(rows, "boss 20 chassis").map((r) => r.file_id)).toEqual(["Boss_20"]);
    expect(filterEveryone(rows, "hana chassis")).toEqual([]);
  });
  it("longest first, by person, with another vault apart", () => {
    const s = { id: "age" as const, dir: "desc" as const };
    expect(groupEveryone(rows, "vault", s, "v", "me").map((g) => [g.title, g.items.map((r) => r.file_id)])).toEqual([["SDM27", ["a", "Boss_20", "Shim 20"]], ["SDM26, read only here", ["z"]]]);
    expect(groupEveryone(rows, "person", s, "v", "me").map((g) => g.title)).toEqual(["You", "Hana", "Luca"]);
  });
  it("ages and paths in words", () => {
    expect(ageBand(rows[0]!.acquired_at, now)).toBe("Over a month");
    expect(ageBand(rows[1]!.acquired_at, now)).toBe("Over a day");
    expect(shortPath("Suspension/CAD/Models/Uprights")).toBe("Models / Uprights");
  });
});

describe("two pictures", () => {
  const W = 20;
  const H = 20;
  const pic = (draw: (x: number, y: number) => number) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = draw(x, y); if (v >= 0) d.set([v, v, v, 255], (y * W + x) * 4); }
    return d;
  };
  const body = (x: number, y: number) => (x >= 4 && x < 14 && y >= 4 && y < 16 ? 160 : -1);
  it("the same part is the same, also with an outline that moved by one pixel", () => {
    expect(diffPixels(pic(body), pic(body), W, H).changed).toBe(0);
    expect(diffPixels(pic(body), pic((x, y) => (x >= 4 && x < 15 && y >= 4 && y < 16 ? 160 : -1)), W, H).changed).toBe(0);
  });
  it("a new ear is marked where it is", () => {
    const d = diffPixels(pic(body), pic((x, y) => (x >= 13 && x < 18 && y >= 6 && y < 11 ? 160 : body(x, y))), W, H);
    expect(d.changed).toBeGreaterThan(5);
    expect(d.box![0]).toBeGreaterThanOrEqual(13 / W);
  });
  it("sizes and properties in words", () => {
    expect(sizeChange(18_200_000, 18_400_000)).toMatch(/larger$/);
    expect(sizeChange(10, 10)).toBe("the same size");
    expect(sizeChange(null, 10)).toBe(null);
    expect(changeText("", "7075-T6")).toBe("7075-T6, added");
    expect(changeText("6061", "")).toBe("6061, removed");
  });
});

describe("notes name their object", () => {
  it("in full", () => {
    expect(named("27-SU-0310 Upright LF.SLDPRT", "Checked in v15.")).toBe("27-SU-0310 Upright LF.SLDPRT is v15.");
    expect(named("a.SLDPRT", "Given back.")).toBe("a.SLDPRT: given back.");
    expect(named("a.SLDPRT", "SolidWorks may hold newer changes.")).toBe("a.SLDPRT: SolidWorks may hold newer changes.");
  });
  it("and no machine speaks in them", () => {
    expect(refusal("canceling statement due to statement timeout")).toBe("The server took too long.");
    expect(unclear("TypeError: Failed to fetch")).toBe(true);
    expect(unclear("canceling statement due to statement timeout")).toBe(false);
  });
});
