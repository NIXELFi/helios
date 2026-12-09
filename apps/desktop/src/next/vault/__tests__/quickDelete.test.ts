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
});
