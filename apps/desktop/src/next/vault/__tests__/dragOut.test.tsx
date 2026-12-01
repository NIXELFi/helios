import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forwardRef, type ComponentProps } from "react";

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], windows: true, list: null as null | Record<string, (...a: never[]) => unknown>, grid: null as null | Record<string, (...a: never[]) => unknown> }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, args: Record<string, unknown>) => { if (cmd === "vault_drag_out") h.calls.push(args); return cmd === "vault_drag_out" ? { dropped: true } : null; } }));
vi.mock("../../../lib/platform", async (o) => ({ ...(await o<object>()), get IS_WINDOWS() { return h.windows; } }));
vi.mock("../services/jobs", () => ({ useRowJobs: () => new Map(), useFileJob: () => null, jobsStore: {}, useOwn: () => new Set() }));
vi.mock("../usePictured", () => ({ useAnyPicture: () => false }));
// The list hands its rows out; what is asked of it is what is tested.
vi.mock("../../kit", async (o) => ({ ...(await o<object>()), DataList: forwardRef(function L(p: Record<string, never>) { h.list = p as never; return null; }), PictureGrid: forwardRef(function G(p: Record<string, never>) { h.grid = p as never; return null; }) }));

import { DRAG_TYPE, __resetDrag } from "../../../modules/vault/data/drag-out";
import { BrowserContext, type Browser } from "../ctx";
import { dragFile, dragProps, draggedRows } from "../dragOut";
import { ListPane } from "../ListPane";
import { GalleryPane } from "../GalleryPane";
import type { Row } from "../rows";
import type { FileState } from "../state";

const local = (name: string) => ({ basename: name, relativePath: name, absolutePath: `C:\\Helios\\CAR1\\${name}`, sha256: "aa", sizeBytes: 1, readonly: true });
const st = (o: Partial<FileState> = {}, name = "Tab.SLDPRT") => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: local(name), localNum: 3, baseNum: null, ...o }) as FileState;
const file = (id: string, name: string) => ({ id, name, vault_id: "v", folder_id: null, latest_version_id: "x", latest: { version_num: 5 } }) as never;
const row = (id: string, name: string, o: Partial<FileState> = {}): Row => ({ kind: "file", id, name, file: file(id, name), st: st(o, name) });
const folder: Row = { kind: "folder", id: "d1", name: "Sub", folder: { id: "d1", name: "Sub" } as never, count: 0 };
const tab = row("f1", "Tab.SLDPRT"), rib = row("f2", "Rib.SLDPRT"), away = row("f3", "Away.SLDPRT", { here: "notHere", local: null });
const all = new Map([tab, rib, away, folder].map((r) => [r.id, r]));
const say = vi.fn(), get = vi.fn(), move = vi.fn();
const browser = (admin: boolean) => ({ v: { perms: { isVaultAdmin: admin, canEdit: true }, offlineSince: null, root: "C:/Helios", nameOf: () => "x", states: new Map(), files: [], folders: [], folderById: new Map(), vault: { name: "CAR1" } }, say, get, openFolder: () => {} }) as unknown as Browser;
const dt = (types: string[], data: Record<string, string> = {}) => ({ types, getData: (t: string) => data[t] ?? "", setData: vi.fn(), effectAllowed: "", files: [] });
const list = (admin: boolean, picked: string[] = []) => {
  const p: object = { rows: { all: [...all.values()], shown: [...all.values()], byId: all, rolls: new Map(), fileCount: 3 }, groups: [], sel: { ids: new Set(picked), lead: null, anchor: null, hand: true }, onMoveDrop: move, folders: false, empty: null, folderRows: [] };
  render(<BrowserContext.Provider value={browser(admin)}><ListPane {...(p as ComponentProps<typeof ListPane>)} /></BrowserContext.Provider>);
  return h.list! as unknown as { rowProps: (r: Row) => { draggable?: boolean; onDragStart?: (e: unknown) => void }; canDropAt: (r: Row | null, e: unknown) => boolean; onDropAt: (r: Row | null, e: unknown) => void };
};
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { h.calls.length = 0; h.windows = true; for (const f of [say, get, move]) f.mockReset(); __resetDrag(); });
afterEach(cleanup);

describe("a list row", () => {
  it("is dragged out by anybody, with all that is picked", async () => {
    const l = list(false, ["f1", "f2"]);
    expect(l.rowProps(tab).draggable).toBe(true);
    expect(l.rowProps(folder).draggable).toBeUndefined();
    const e = { preventDefault: vi.fn(), stopPropagation: () => {}, dataTransfer: dt([]) };
    l.rowProps(tab).onDragStart!(e);
    await tick();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(h.calls).toEqual([{ files: ["CAR1/Tab.SLDPRT", "CAR1/Rib.SLDPRT"], mark: '["f1","f2"]' }]);
  });
  it("that is not here says so and can be got", async () => {
    list(false).rowProps(away).onDragStart!({ preventDefault: vi.fn(), stopPropagation: () => {}, dataTransfer: dt([]) });
    await tick();
    expect(h.calls).toEqual([]);
    expect(say.mock.calls[0]![0]).toMatchObject({ text: "Away.SLDPRT is not on this computer.", tone: "error" });
    say.mock.calls[0]![0].action.run();
    expect(get).toHaveBeenCalledWith(["f3"]);
  });
  it("off Windows is as it was: for who may move, and nothing for others", () => {
    h.windows = false;
    expect(list(false).rowProps(tab).draggable).toBeUndefined();
    const e = { preventDefault: vi.fn(), stopPropagation: () => {}, dataTransfer: dt([]) };
    list(true).rowProps(tab).onDragStart!(e);
    expect(e.dataTransfer.setData).toHaveBeenCalledWith(DRAG_TYPE, '["f1"]');
    expect(h.calls).toEqual([]);
  });
});

it("folders among the picks are said, not left behind in silence", async () => {
  list(false, ["f1", "d1"]).rowProps(tab).onDragStart!({ preventDefault: vi.fn(), stopPropagation: () => {}, dataTransfer: dt([]) });
  await tick();
  expect(h.calls).toEqual([]);
  expect(say.mock.calls[0]![0].text).toBe("A folder is picked as well. Only files are dragged out: pick them without it.");
});

it("off Windows nothing but a list row, for who may move it, can be dragged", () => {
  h.windows = false;
  expect(dragProps(browser(true), () => [])).toEqual({});
  expect(dragProps(browser(false), () => [], { moves: true })).toEqual({});
  expect(dragProps(browser(true), () => [], { moves: true }).draggable).toBe(true);
});

describe("our own files dropped back on the list", () => {
  const back = (types = ["Files", DRAG_TYPE]) => ({ dataTransfer: dt(types, { [DRAG_TYPE]: '["f1","f2"]' }) });
  it("move for an admin, on a folder", () => {
    const l = list(true);
    expect(l.canDropAt(folder, back())).toBe(true);
    expect(l.canDropAt(tab, back())).toBe(false);
    expect(l.canDropAt(null, back())).toBe(false);
    l.onDropAt(folder, back());
    expect(move.mock.calls).toEqual([[["f1", "f2"], "d1"]]);
  });
  it("do nothing for others", () => {
    const l = list(false);
    expect(l.canDropAt(folder, back())).toBe(false);
    l.onDropAt(folder, back());
    expect(move).not.toHaveBeenCalled();
  });
  it("and files from Explorer are still taken by the import", () => {
    const l = list(false);
    const e = { dataTransfer: dt(["Files"]) };
    expect(l.canDropAt(folder, e)).toBe(true);
    l.onDropAt(folder, e);
    expect(move).not.toHaveBeenCalled();
  });
});

it("a picture of the gallery is dragged out, with all that is picked", async () => {
  const p: object = { rows: { all: [tab, rib], shown: [tab, rib], byId: all, rolls: new Map(), fileCount: 2 }, groups: [{ id: "g", items: [tab, rib] }], folders: [], size: 82, sel: { ids: new Set(["f1", "f2"]), lead: null, anchor: null, hand: true }, empty: null, arranged: null };
  render(<BrowserContext.Provider value={browser(false)}><GalleryPane {...(p as ComponentProps<typeof GalleryPane>)} /></BrowserContext.Provider>);
  const props = (h.grid as unknown as { cellProps: (r: Row) => { onDragStart: (e: unknown) => void } }).cellProps(rib);
  props.onDragStart({ preventDefault: () => {}, stopPropagation: () => {}, dataTransfer: dt([]) });
  await tick();
  expect(h.calls[0]!.files).toEqual(["CAR1/Tab.SLDPRT", "CAR1/Rib.SLDPRT"]);
});

describe("what is known of a file", () => {
  it("is what the rules go by", () => {
    expect(dragFile(file("a", "A"), st())).toMatchObject({ here: true, older: null });
    expect(dragFile(file("a", "A"), st({ here: "behind", localNum: 4 }))).toMatchObject({ here: true, older: { have: 4, newest: 5 } });
    expect(dragFile(file("a", "A"), st({ here: "edited" }))).toMatchObject({ here: true, older: null });
    expect(dragFile(file("a", "A"), st({ here: "notHere", local: null }))).toMatchObject({ here: false, path: null });
    for (const here of ["reading", "noFolder", "unreachable"] as const) expect(dragFile(file("a", "A"), st({ here })).here).toBeNull();
    expect(draggedRows(tab, new Set(["f2", "f3"]), all).map((f) => f.id)).toEqual(["f1"]);
    expect(dragProps(browser(false), () => []).draggable).toBe(true);
  });
});

it("a press inside several picked pictures keeps them, the release narrows", async () => {
  const { PictureGrid } = await vi.importActual<typeof import("../../kit")>("../../kit");
  const onSelect = vi.fn();
  const sel = { ids: new Set(["a", "b"]), lead: "a", anchor: "a", hand: true };
  const r = render(<PictureGrid label="x" groups={[{ id: "g", items: [{ id: "a" }, { id: "b" }] }]} getId={(x) => x.id} getLabel={(x) => x.id} picture={() => <i />} caption={() => <span />} selection={sel} onSelect={onSelect} size={82} cellProps={(x) => ({ draggable: true, title: x.id })} />);
  const cell = r.container.querySelector('[data-id="b"]')!;
  expect(cell.getAttribute("draggable")).toBe("true");
  fireEvent.pointerDown(cell, { button: 0 });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(cell, { detail: 1 });
  expect([...onSelect.mock.calls[0]![0].ids]).toEqual(["b"]);
});
