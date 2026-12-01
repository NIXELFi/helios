import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as { cmd: string; args: Record<string, unknown> }[], end: { dropped: true } as unknown, hold: null as Promise<void> | null, year: null as number | null }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "bridge_sw_year") return h.year;
    if (cmd === "sw_years_here") return [2026];
    h.calls.push({ cmd, args });
    if (h.hold) await h.hold;
    if (h.end instanceof Error) throw h.end;
    return h.end;
  },
}));

import { busyReasons } from "../../../shell/busy";
import { DRAG_TYPE, __resetDrag, askDrag, beginDrag, isOwnDrag, looksLikeOwn, noteRunningYear, ownDragIds, relOf, type DragFile, type DragSays, type Years } from "../data/drag-out";

const ROOT = "C:/Helios";
const f = (o: Partial<DragFile> = {}): DragFile => ({ id: "f1", name: "Tab.SLDPRT", path: "C:\\Helios\\CAR1\\Tab.SLDPRT", sha: "aa", here: true, older: null, ...o });
const years: Years = { running: null, newest: 2025, of: () => null };
const dt = (types: string[], data: Record<string, string> = {}, names: string[] = []) => ({ types, getData: (t: string) => data[t] ?? "", setData: vi.fn(), effectAllowed: "", files: names.map((name) => ({ name })) }) as unknown as DataTransfer;

beforeEach(() => { h.calls.length = 0; h.end = { dropped: true }; h.hold = null; h.year = null; __resetDrag(); vi.useRealTimers(); });

const over = (dropEffect: string) => { const e = new Event("dragend", { bubbles: true }) as Event & { dataTransfer: unknown }; e.dataTransfer = { dropEffect }; document.body.dispatchEvent(e); };
const press = (pointerType: string) => { const e = new Event("pointerdown", { bubbles: true }) as Event & { pointerType: string }; e.pointerType = pointerType; document.body.dispatchEvent(e); };

describe("what may be dragged out, and why not", () => {
  it("only what is under the Helios folder, whatever its slashes and case", () => {
    expect(relOf("C:\\Helios\\CAR1\\Tab.SLDPRT", ROOT)).toBe("CAR1/Tab.SLDPRT");
    expect(relOf("c:/helios/CAR1/Tab.SLDPRT", "C:\\Helios\\")).toBe("CAR1/Tab.SLDPRT");
    for (const p of ["C:/Helios2/CAR1/Tab.SLDPRT", "C:/Helios", "C:/Helios/", "C:/Helios/../secret.txt", "D:/x", "Tab.SLDPRT"]) expect(relOf(p, ROOT)).toBeNull();
    expect(relOf("C:/Helios/a", null)).toBeNull();
    expect(askDrag([f({ path: "C:/Users/x/Tab.SLDPRT" })], ROOT, years).why).toBe("Tab.SLDPRT is outside the Helios folder.");
  });
  it("what is not here is not, and can be got", () => {
    expect(askDrag([f({ path: null, here: false })], ROOT, years)).toMatchObject({ why: "Tab.SLDPRT is not on this computer.", get: ["f1"] });
    expect(askDrag([f(), f({ id: "f2", path: null, here: false }), f({ id: "f3", path: null, here: false })], ROOT, years)).toMatchObject({ why: "2 of these 3 files are not on this computer.", get: ["f2", "f3"] });
    expect(askDrag([f({ path: null, here: null })], ROOT, years)).toMatchObject({ why: "It is not known yet whether Tab.SLDPRT is on this computer.", get: [] });
    expect(askDrag([], ROOT, years).why).toBe("There is no file to drag.");
  });
  it("what a newer SolidWorks saved is not, by the one that runs, else by the newest here", () => {
    const y = (running: number | null, newest: number | null): Years => ({ running, newest, of: () => 2026 });
    expect(askDrag([f()], ROOT, y(2025, 2026)).why).toBe("Tab.SLDPRT was saved in SolidWorks 2026. SolidWorks 2025 is running and cannot open it.");
    expect(askDrag([f()], ROOT, y(null, 2025)).why).toBe("Tab.SLDPRT was saved in SolidWorks 2026. This computer has 2025, which cannot open it.");
    expect(askDrag([f()], ROOT, y(2026, 2025)).why).toBeNull();
    expect(askDrag([f()], ROOT, y(null, null)).why).toBeNull();
    expect(askDrag([f()], ROOT, years).why).toBeNull();
  });
  it("what is older goes, and says so", () => {
    expect(askDrag([f({ older: { have: 4, newest: 5 } })], ROOT, years)).toEqual({ why: null, warn: "Tab.SLDPRT is older here: v4, and the vault has v5.", get: ["f1"] });
    expect(askDrag([f({ older: { have: null, newest: 5 } })], ROOT, years).warn).toBe("Tab.SLDPRT is older here than in the vault.");
    expect(askDrag([f({ older: { have: 4, newest: 5 } }), f({ id: "f2", older: { have: 1, newest: 2 } })], ROOT, years)).toMatchObject({ warn: "2 of these are older here than in the vault.", get: ["f1", "f2"] });
  });
});

describe("more that cannot be dragged, in clear words", () => {
  const why = (files: DragFile[], root = ROOT, folders = 0) => askDrag(files, root, years, folders).why;
  it("a whole drive is no Helios folder", () => {
    for (const root of ["C:/", "C:\\", "C:", "/"]) expect(why([f()], root)).toBe("The Helios folder is a whole drive, so nothing is dragged out of it. Choose a folder on it in the Vault's settings.");
  });
  it("more than 500", () => {
    expect(why(Array.from({ length: 501 }, (_, i) => f({ id: `f${i}`, name: `${i}.SLDPRT`, path: `C:/Helios/CAR1/${i}.SLDPRT` })))).toBe("These are 501 files. 500 can be dragged at a time.");
    expect(why(Array.from({ length: 500 }, (_, i) => f({ id: `f${i}`, name: `${i}.SLDPRT`, path: `C:/Helios/CAR1/${i}.SLDPRT` })))).toBeNull();
  });
  it("a path longer than Windows drags", () => {
    const at = (n: number) => { const head = "C:/Helios/CAR1/"; const tail = ".SLDPRT"; return head + "x".repeat(n - head.length - tail.length) + tail; };
    expect(why([f({ name: "Long.SLDPRT", path: at(260) })])).toBe("The path of Long.SLDPRT has 260 characters. Windows drags no path longer than 259.");
    expect(why([f({ path: at(259) })])).toBeNull();
  });
  it("folders among the picks", () => {
    expect(why([f()], ROOT, 1)).toBe("A folder is picked as well. Only files are dragged out: pick them without it.");
    expect(why([f()], ROOT, 3)).toBe("3 folders are picked as well. Only files are dragged out: pick them without those.");
    expect(why([], ROOT, 1)).toBe("Only files are dragged out, not folders.");
  });
});

describe("the drag", () => {
  const go = async (o: Partial<Parameters<typeof beginDrag>[1]> = {}) => {
    const said: DragSays[] = [];
    const got: string[][] = [];
    const t = dt([]);
    const e = { preventDefault: vi.fn(), dataTransfer: t };
    const r = await beginDrag(e, { files: [f()], root: ROOT, mayMove: false, windows: true, say: (s) => said.push(s), get: (ids) => got.push(ids), ...o });
    return { r, e, t: t as unknown as { setData: ReturnType<typeof vi.fn>; effectAllowed: string }, said, got };
  };
  it("is Windows's own, of places under the folder, marked as ours", async () => {
    const x = await go({ files: [f(), f({ id: "f2", name: "Rib.SLDPRT", path: "C:/Helios/CAR1/Sub/Rib.SLDPRT" }), f({ id: null, name: "New.SLDPRT", path: "C:/Helios/CAR1/New.SLDPRT" })] });
    expect(x.e.preventDefault).toHaveBeenCalled();
    expect(h.calls).toEqual([{ cmd: "vault_drag_out", args: { files: ["CAR1/Tab.SLDPRT", "CAR1/Sub/Rib.SLDPRT", "CAR1/New.SLDPRT"], mark: '["f1","f2"]' } }]);
    expect(x.said).toEqual([]);
    expect(x.r).toBe(true);
  });
  it("is refused before it begins, gets nothing by itself, and offers to", async () => {
    const x = await go({ files: [f({ path: null, here: false })] });
    expect(x.e.preventDefault).toHaveBeenCalled();
    expect(h.calls).toEqual([]);
    expect(x.said[0]).toMatchObject({ text: "Tab.SLDPRT is not on this computer.", error: true });
    expect(x.got).toEqual([]);
    expect(x.said[0]!.action!.label).toBe("Get it");
    x.said[0]!.action!.run();
    expect(x.got).toEqual([["f1"]]);
  });
  it("of an older one says so first, with the newest to be got", async () => {
    const x = await go({ files: [f({ older: { have: 4, newest: 5 } })] });
    expect(h.calls).toHaveLength(1);
    expect(x.said[0]).toMatchObject({ error: false, text: "Tab.SLDPRT is older here: v4, and the vault has v5." });
    expect(x.said[0]!.action!.label).toBe("Get newest");
  });
  it("of what is not here is a move within Helios for who may move, and says why it is no more", async () => {
    const x = await go({ files: [f({ path: null, here: false })], mayMove: true });
    expect(x.e.preventDefault).not.toHaveBeenCalled();
    expect(x.t.setData).toHaveBeenCalledWith(DRAG_TYPE, '["f1"]');
    expect(x.t.effectAllowed).toBe("move");
    expect(h.calls).toEqual([]);
    // It moved: nothing is wrong, and nothing is said.
    expect(x.said).toEqual([]);
    over("move");
    expect(x.said).toEqual([]);
    over("none");
    expect(x.said).toEqual([]);
  });
  it("that went nowhere says why it was no more than a move", async () => {
    const x = await go({ files: [f({ path: null, here: false })], mayMove: true });
    over("none");
    expect(x.said).toHaveLength(1);
    expect(x.said[0]).toMatchObject({ text: "Tab.SLDPRT is not on this computer.", error: true });
    over("none");
    expect(x.said).toHaveLength(1);
  });
  it("with a pen or a finger is as off Windows, where the button is not there to be held", async () => {
    press("touch");
    const a = await go({ files: [f({ path: null, here: false })] });
    expect(a.said).toEqual([]);
    expect(a.e.preventDefault).toHaveBeenCalled();
    press("pen");
    const b = await go({ mayMove: true });
    expect(b.e.preventDefault).not.toHaveBeenCalled();
    expect(b.t.setData).toHaveBeenCalledWith(DRAG_TYPE, '["f1"]');
    expect(h.calls).toEqual([]);
    press("mouse");
    await go();
    expect(h.calls).toHaveLength(1);
  });
  it("holds the updater until it is over, as the window may stand still meanwhile", async () => {
    let end = () => {};
    h.hold = new Promise<void>((r) => { end = r; });
    const going = go();
    await Promise.resolve();
    expect(busyReasons()).toEqual(["Files are being dragged out of Helios"]);
    end();
    await going;
    expect(busyReasons()).toEqual([]);
    h.hold = null;
    h.end = new Error("no");
    await go();
    expect(busyReasons()).toEqual([]);
  });
  it("anywhere but on Windows is as it was: a move for who may, nothing for others", async () => {
    const a = await go({ windows: false, mayMove: true });
    expect(a.e.preventDefault).not.toHaveBeenCalled();
    expect(a.t.setData).toHaveBeenCalledWith(DRAG_TYPE, '["f1"]');
    const b = await go({ windows: false });
    expect(b.e.preventDefault).toHaveBeenCalled();
    expect([...a.said, ...b.said]).toEqual([]);
    expect(h.calls).toEqual([]);
  });
  it("that Windows would not begin says why", async () => {
    h.end = new Error("a drag is under way");
    const x = await go();
    expect(x.r).toBe(false);
    expect(x.said[0]).toMatchObject({ error: true });
  });
  it("knows the SolidWorks that runs", async () => {
    h.year = 2024;
    await noteRunningYear();
    const x = await go({ files: [f({ sha: "bb" })], windows: true, years: { newest: 2026, of: () => 2025 } } as never);
    expect(x.said[0]!.text).toContain("SolidWorks 2024 is running");
    expect(h.calls).toEqual([]);
  });
});

describe("our own files come back", () => {
  const start = async (hold: Promise<void> | null) => {
    h.hold = hold;
    const t = dt([]);
    return beginDrag({ preventDefault: () => {}, dataTransfer: t }, { files: [f(), f({ id: "f2", name: "Rib.SLDPRT", path: "C:/Helios/CAR1/Rib.SLDPRT" })], root: ROOT, mayMove: false, windows: true, say: () => {}, get: () => {} });
  };
  it("by the mark, whenever that is", () => {
    expect(ownDragIds(dt(["Files", DRAG_TYPE], { [DRAG_TYPE]: '["a","b"]' }))).toEqual(["a", "b"]);
    expect(isOwnDrag(dt([DRAG_TYPE]))).toBe(true);
    // While it hovers a page may not read it.
    expect(ownDragIds(dt(["Files", DRAG_TYPE]))).toEqual([]);
    for (const bad of ["{", "7", '[1,{"x":2}]']) expect(ownDragIds(dt([DRAG_TYPE], { [DRAG_TYPE]: bad }))).toEqual([]);
  });
  it("never by their names: a genuine drop is never a move", async () => {
    let end = () => {};
    const going = start(new Promise<void>((r) => { end = r; }));
    await Promise.resolve();
    expect(ownDragIds(dt(["Files"], {}, ["Tab.SLDPRT", "Rib.SLDPRT"]))).toBeNull();
    end();
    await going;
    expect(ownDragIds(dt(["Files"], {}, ["Tab.SLDPRT", "Rib.SLDPRT"]))).toBeNull();
    // Marked, and not to be read: ours, and nothing to move.
    expect(ownDragIds(dt(["Files", DRAG_TYPE], {}, ["Tab.SLDPRT"]))).toEqual([]);
  });
  it("by their names at most refused: under way, and two seconds after one that was let go of over something", async () => {
    const both = dt(["Files"], {}, ["Tab.SLDPRT", "Rib.SLDPRT"]);
    let end = () => {};
    const going = start(new Promise<void>((r) => { end = r; }));
    await Promise.resolve();
    expect(looksLikeOwn(both)).toBe(true);
    expect(looksLikeOwn(dt(["Files"], {}, ["Other.SLDPRT"]))).toBe(false);
    end();
    await going;
    expect(looksLikeOwn(both)).toBe(true);
    expect(looksLikeOwn(dt(["Files"], {}, ["Tab.SLDPRT", "Other.SLDPRT"]))).toBe(false);
    expect(looksLikeOwn(dt(["Files"]))).toBe(false);
    expect(looksLikeOwn(dt(["text/plain"], {}, ["Tab.SLDPRT"]))).toBe(false);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2_500);
    expect(looksLikeOwn(both)).toBe(false);
  });
  it("not after one that was called off, or that Windows would not begin", async () => {
    for (const end of [{ dropped: false }, new Error("no")]) {
      h.end = end;
      await start(null);
      expect(looksLikeOwn(dt(["Files"], {}, ["Tab.SLDPRT", "Rib.SLDPRT"]))).toBe(false);
    }
  });
  it("files from Explorer are not ours", () => {
    expect(ownDragIds(dt(["Files"], {}, ["Tab.SLDPRT"]))).toBeNull();
    expect(ownDragIds(null)).toBeNull();
  });
});
