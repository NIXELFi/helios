import { describe, expect, it, vi } from "vitest";
import { moveInTurn, movedText, moveAsk, type MoveDeps } from "../move-files";
import type { Lock, VaultFile } from "../types";

const file = (id: string, folder: string | null = null) => ({ id, name: `${id}.SLDPRT`, folder_id: folder }) as unknown as VaultFile;
const deps = (o: Partial<MoveDeps> = {}, files = ["a", "b", "c"].map((x) => file(x))): MoveDeps => ({
  file: (id) => files.find((f) => f.id === id),
  lockOf: () => null, locksKnown: () => true, me: "me", nameOf: () => "Ann Lee",
  run: async () => true, error: () => null, left: () => null, same: () => true, ...o,
});

describe("several files moved at once", () => {
  it("go one after the other", async () => {
    let at = 0, most = 0;
    const order: string[] = [];
    const r = await moveInTurn(["a", "b", "c"], "f1", deps({ run: async (f) => { most = Math.max(most, ++at); await new Promise((x) => setTimeout(x, 2)); at--; order.push(f.id); return true; } }));
    expect(most).toBe(1);
    expect(order).toEqual(["a", "b", "c"]);
    expect(r.moved.map((f) => f.id)).toEqual(["a", "b", "c"]);
  });
  it("leave what somebody else has checked out, and all while who has it is not known", async () => {
    const run = vi.fn(async () => true);
    const lockOf = (id: string) => (id === "b" ? ({ user_id: "ann" } as Lock) : id === "c" ? ({ user_id: "me" } as Lock) : null);
    const r = await moveInTurn(["a", "b", "c"], "f1", deps({ run, lockOf }));
    expect(r.moved.map((f) => f.id)).toEqual(["a", "c"]);
    expect(r.failed).toEqual([{ name: "b.SLDPRT", why: "Ann Lee has it checked out" }]);
    run.mockClear();
    const q = await moveInTurn(["a"], "f1", deps({ run, locksKnown: () => false }));
    expect(run).not.toHaveBeenCalled();
    expect(q.failed).toEqual([{ name: "a.SLDPRT", why: "the vault has not said who has it" }]);
  });
  it("look each time, and stop when another vault is open", async () => {
    let same = true;
    const r = await moveInTurn(["a", "gone", "b"], "f1", deps({ same: () => same, run: async () => { same = false; return true; } }));
    expect(r.moved.map((f) => f.id)).toEqual(["a"]);
    expect(r.failed.map((x) => x.why)).toEqual(["another vault is open", "another vault is open"]);
    expect((await moveInTurn(["gone"], "f1", deps())).failed).toEqual([{ name: "One file", why: "it is not in the vault anymore" }]);
  });
  it("say what did not go, and go on", async () => {
    const r = await moveInTurn(["a", "b", "c"], "f1", deps({ run: async (f) => f.id !== "b", error: () => "A file of that name is there.", left: () => null }));
    expect(movedText(r, "Chassis")).toEqual({ text: "Moved 2 files to Chassis. b.SLDPRT stayed: A file of that name is there.", error: true });
    expect(movedText({ moved: [file("a")], failed: [], left: [] }, "Chassis")).toEqual({ text: "Moved a.SLDPRT to Chassis.", error: false });
    expect(movedText({ moved: [], failed: [{ name: "a.SLDPRT", why: "x" }, { name: "b.SLDPRT", why: "y" }], left: [] }, "Chassis")).toEqual({ text: "Nothing was moved. 2 files stayed: x.", error: true });
    expect(movedText({ moved: [file("a")], failed: [], left: [file("a")] }, "Chassis")!.text).toBe("Moved a.SLDPRT to Chassis. The copy on this computer of a.SLDPRT stayed in the old folder.");
    expect(movedText({ moved: [], failed: [], left: [] }, "Chassis")).toBeNull();
  });
  it("what is there already is no move", async () => {
    const run = vi.fn(async () => true);
    const r = await moveInTurn(["a"], "f1", deps({ run }, [file("a", "f1")]));
    expect(run).not.toHaveBeenCalled();
    expect(r).toEqual({ moved: [], failed: [], left: [] });
  });
  it("one that throws is one that stayed", async () => {
    const r = await moveInTurn(["a", "b"], "f1", deps({ run: async (f) => { if (f.id === "a") throw new Error("disk"); return true; } }));
    expect(r.failed).toEqual([{ name: "a.SLDPRT", why: "disk" }]);
    expect(r.moved.map((f) => f.id)).toEqual(["b"]);
  });
  it("are asked about by number and folder when more than one", () => {
    expect(moveAsk(["a"], "f1", (id) => file(id), "Chassis")).toEqual({ ids: ["a"], ask: null });
    expect(moveAsk(["a", "b", "there"], "f1", (id) => file(id, id === "there" ? "f1" : null), "Chassis")).toEqual({ ids: ["a", "b"], ask: "Move 2 files to Chassis, for everyone?" });
    expect(moveAsk(["there"], "f1", (id) => file(id, "f1"), "Chassis")).toEqual({ ids: [], ask: null });
  });
});
