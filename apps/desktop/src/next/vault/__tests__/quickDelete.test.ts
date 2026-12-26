import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("../services/store", async (o) => ({ ...(await o() as object), vaultStore: { get: () => h.now } }));

import { deleteOrAsk, quickDeleteWhyNot } from "../Lines";
import type { Browser } from "../ctx";

const file = (id: string) => ({ id, name: `${id}.SLDPRT`, latest: { version_num: 2 } });
const st = (o: Record<string, unknown> = {}) => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: null, localNum: 2, baseNum: null, ...o });
const vault = (states: Record<string, ReturnType<typeof st>>) => ({
  fileById: new Map(Object.keys(states).map((id) => [id, file(id)])),
  states: new Map(Object.entries(states)),
}) as never;

describe("which deletes ask first", () => {
  it("a file nobody has, saved and in a version, goes at once", () => {
    expect(quickDeleteWhyNot(vault({ a: st() }), ["a"])).toBeNull();
    expect(quickDeleteWhyNot(vault({ a: st({ here: "notHere" }), b: st({ here: "behind" }) }), ["a", "b"])).toBeNull();
  });
  it("asks when someone has it, I have it, or the lock list has not answered", () => {
    expect(quickDeleteWhyNot(vault({ a: st({ who: "other" }) }), ["a"])).toBe("held");
    expect(quickDeleteWhyNot(vault({ a: st({ who: "me" }) }), ["a"])).toBe("mine");
    expect(quickDeleteWhyNot(vault({ a: st({ who: "asking" }) }), ["a"])).toBe("held");
  });
  it("asks when something here is in no version or may be unsaved", () => {
    expect(quickDeleteWhyNot(vault({ a: st({ here: "edited" }) }), ["a"])).toBe("only here");
    expect(quickDeleteWhyNot(vault({ a: st({ draft: true }) }), ["a"])).toBe("only here");
    expect(quickDeleteWhyNot(vault({ a: st({ here: "reading" }) }), ["a"])).toBe("only here");
    expect(quickDeleteWhyNot(vault({ a: st({ saved: "unknown" }) }), ["a"])).toBe("open");
  });
  it("asks for many files", () => {
    expect(quickDeleteWhyNot(vault({ a: st(), b: st(), c: st(), d: st() }), ["a", "b", "c", "d"])).toBe("many");
  });
});

describe("delete from the menu", () => {
  const browser = (v: unknown, whereUsed?: Browser["whereUsed"]) => {
    const deleteFiles = vi.fn(async (ids: readonly string[]) => ({ done: [...ids], result: null }));
    const b = { v: { ...(v as object), verbs: { deleteFiles } }, openLine: vi.fn(), say: vi.fn(), whereUsed } as unknown as Browser;
    return { b, deleteFiles };
  };
  beforeEach(() => { h.now = null; });

  it("deletes at once with Undo when nothing uses it", async () => {
    const v = vault({ a: st() });
    h.now = v;
    const { b, deleteFiles } = browser(v, async () => []);
    await deleteOrAsk(b, ["a"]);
    expect(deleteFiles).toHaveBeenCalledWith(["a"]);
    expect(b.openLine).not.toHaveBeenCalled();
    expect((b.say as ReturnType<typeof vi.fn>).mock.calls[0]![0].action.label).toBe("Undo");
  });
  it("asks when an assembly uses it, when that cannot be read, or when it changed meanwhile", async () => {
    const v = vault({ a: st() });
    h.now = v;
    for (const whereUsed of [async () => [{ parentFileId: "asm" }], async () => { throw new Error("offline"); }, undefined]) {
      const { b, deleteFiles } = browser(v, whereUsed as never);
      await deleteOrAsk(b, ["a"]);
      expect(b.openLine).toHaveBeenCalledWith({ kind: "delete", ids: ["a"] });
      expect(deleteFiles).not.toHaveBeenCalled();
    }
    h.now = vault({ a: st({ who: "other" }) });
    const { b, deleteFiles } = browser(v, async () => []);
    await deleteOrAsk(b, ["a"]);
    expect(b.openLine).toHaveBeenCalled();
    expect(deleteFiles).not.toHaveBeenCalled();
  });
  it("does not open the question over a file picked while it looked, and offers it instead", async () => {
    const v = vault({ a: st() });
    h.now = v;
    let ids = new Set(["a"]);
    const { b, deleteFiles } = browser(v, (async () => { ids = new Set(["b"]); return [{ parentFileId: "asm" }]; }) as never);
    (b as { selNow?: () => ReadonlySet<string> }).selNow = () => ids;
    await deleteOrAsk(b, ["a"]);
    expect(b.openLine).not.toHaveBeenCalled();
    expect(deleteFiles).not.toHaveBeenCalled();
    const note = (b.say as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(note.text).toContain("a.SLDPRT");
    expect(note.action.label).toBe("Delete...");
    note.action.run();
    expect(b.openLine).toHaveBeenCalledWith({ kind: "delete", ids: ["a"] });
  });
  it("still asks when the selection is what it was", async () => {
    const v = vault({ a: st() });
    h.now = v;
    const { b } = browser(v, (async () => [{ parentFileId: "asm" }]) as never);
    (b as { selNow?: () => ReadonlySet<string> }).selNow = () => new Set(["a"]);
    await deleteOrAsk(b, ["a"]);
    expect(b.openLine).toHaveBeenCalledWith({ kind: "delete", ids: ["a"] });
  });
});

describe("review fixes", () => {
  const base = (extra: Record<string, unknown> = {}) => {
    const files = [
      { id: "a", name: "a.SLDPRT", created_at: "2026-11-01T00:00:00Z", latest: { version_num: 2, created_at: "2026-11-01T00:00:00Z" } },
      { id: "pdf", name: "spec.pdf", created_at: "2026-11-01T00:00:00Z", latest: { version_num: 1, created_at: "2026-11-01T00:00:00Z" } },
      { id: "asm", name: "top.SLDASM", created_at: "2026-11-01T00:00:00Z", latest: { version_num: 4, created_at: "2026-11-01T00:00:00Z" } },
    ];
    return { files, fileById: new Map(files.map((f) => [f.id, f])), states: new Map([["a", st()], ["pdf", st()], ["asm", st()]]), ...extra } as never;
  };
  const NOW = Date.parse("2026-12-09T12:00:00Z");
  it("a part asks first while anyone has an assembly checked out (a reference not checked in is not seen)", () => {
    const v = base();
    (v as { states: Map<string, unknown> }).states.set("asm", st({ who: "other" }));
    expect(quickDeleteWhyNot(v, ["a"], NOW)).toBe("assembly out");
    // A file no assembly can use is not held by that.
    expect(quickDeleteWhyNot(v, ["pdf"], NOW)).toBeNull();
  });
  it("a file checked in or added in the last ten minutes asks first", () => {
    const v = base();
    (v as { fileById: Map<string, { latest: { created_at: string } }> }).fileById.get("pdf")!.latest.created_at = "2026-12-09T11:55:00Z";
    expect(quickDeleteWhyNot(v, ["pdf"], NOW)).toBe("recent");
  });
  it("pressing Delete again while the first is under way does nothing more", async () => {
    const v = vault({ a: st() });
    h.now = v;
    let release!: () => void;
    const whereUsed = vi.fn(() => new Promise<[]>((r) => { release = () => r([]); }));
    const deleteFiles = vi.fn(async (ids: readonly string[]) => ({ done: [...ids], result: null }));
    const b = { v: { ...(v as object), verbs: { deleteFiles } }, openLine: vi.fn(), say: vi.fn(), whereUsed } as unknown as Browser;
    const first = deleteOrAsk(b, ["a"]);
    await deleteOrAsk(b, ["a"]);
    release();
    await first;
    expect(whereUsed).toHaveBeenCalledTimes(1);
    expect(deleteFiles).toHaveBeenCalledTimes(1);
    expect(b.say).toHaveBeenCalledTimes(1);
  });
});
