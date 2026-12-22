/** The browser itself, with its panes stubbed: what "check out..." from elsewhere opens, and what "Show them" shows. */
import { act, cleanup, render, renderHook, screen, fireEvent } from "@testing-library/react";
import { useNote } from "../../kit";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ place: null as unknown, go: (() => {}) as (p: unknown) => void, list: null as null | { groups: { command?: unknown }[] }, plan: null as unknown }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}), useUser: () => ({ id: "me" }) }));
vi.mock("../../shell", async (o) => ({ ...(await o() as object), ModuleBar: () => null, useModuleActive: () => true, useModuleKeys: () => {}, useCommands: () => {}, useFocusOnShow: () => {}, useShell: () => ({ open: () => {}, openSearch: () => {} }), useModulePlace: () => { const [p, go] = useState(h.place); h.go = go; return [p, go, false]; } }));
vi.mock("../AssemblyPane", async () => { const { forwardRef } = await import("react"); return { AssemblyPane: forwardRef((p: { ask?: { id: string } | null }) => <div>what is in {p.ask?.id ?? "nothing"}</div>) }; });
vi.mock("../ListPane", async () => { const { forwardRef } = await import("react"); return { ListPane: forwardRef((p: never) => { h.list = p; return null; }) }; });
vi.mock("../FileInspector", () => ({ FileInspector: ({ file }: { file: { name: string } }) => <div><Menu /><span>details of {file.name}</span><button data-t="file-checkout">Check out</button></div>, LocalInspector: () => null, MiniOf: () => null }));
vi.mock("../FolderInspector", () => ({ FolderInspector: () => null }));
vi.mock("../PlanInspector", () => ({ PlanInspector: ({ plan, files }: { plan: unknown; files: { name: string }[] }) => { h.plan = plan; return <div>several: {files.map((f) => f.name).join(", ")}</div>; } }));
vi.mock("../VersionStrip", () => ({ DayStrip: () => null, VersionStrip: () => null, HERE: "here" }));
vi.mock("../versions", () => ({ useFileVersions: () => ({ versions: [], error: null, refetch: () => {} }) }));
vi.mock("../Places", () => ({ Places: () => null }));
vi.mock("../FirstRun", () => ({ FirstRun: () => null, welcomed: () => true }));
vi.mock("../SwChanges", () => ({ SwChanges: () => null }));
vi.mock("../SyncSwitch", () => ({ SyncSwitch: () => null }));
// Floating things need the frame's host.
vi.mock("../../kit", async (o) => ({ ...(await o<object>()), ConfirmDialog: (p: { title: string; confirm: string; list?: string[]; onConfirm: () => void; onClose: () => void }) => <div><h2>{p.title}</h2><p>{p.list?.join(", ")}</p><button onClick={p.onClose}>Cancel</button><button onClick={p.onConfirm}>{p.confirm}</button></div> }));
vi.mock("../Lines", () => ({ Asks: () => null, DeleteLine: () => null, MoveLine: () => null, NameLine: () => null, movedNote: () => ({ text: "" }) }));
vi.mock("../EveryonePane", () => ({ EVERYONE_BY: [], EVERYONE_SORT: [], EveryonePane: () => <Menu />, useEveryoneArranged: () => ({ by: "person", sort: { id: "age", dir: "desc" } }) }));
vi.mock("../../../modules/vault/data/useVaultDropImport", () => ({ useVaultDropImport: () => ({ importing: false, results: [], total: 0, dragActive: false, hoverFolderId: null, clearResults: () => {} }) }));
vi.mock("../../../modules/vault/data/useVaultRole", () => ({ useCanCreateVault: () => false }));

import { View, clearButUndo, useNoteLife } from "../View";
import { useBrowser } from "../ctx";
import { checkOutAll } from "../menus";
import { vaultStore, type VaultServices } from "../services/store";
import type { FileState } from "../state";
import type { VaultFile } from "../../../modules/vault/data/types";

/** Stands in a pane: what a menu there would call. */
function Menu() { const b = useBrowser(); return <button onClick={() => b.showAssembly!("b")}>Show it</button>; }
const file = (id: string): VaultFile => ({ id, vault_id: "v", folder_id: null, name: `${id}.SLDPRT`, latest_version_id: "v4", created_at: "x", published_at: "x", created_by: "me", latest: { id: "v4", file_id: id, version_num: 4, sha256: "four", size_bytes: 10, author_id: null, comment: null, parent_version_id: null, revision: null, created_at: "2026-11-01" } });
const behind: FileState = { here: "behind", who: "nobody", lock: null, draft: false, saved: "saved", local: { basename: "a", relativePath: "a", absolutePath: "/h/a", sha256: "three", sizeBytes: 1, readonly: true }, localNum: 3, baseNum: null };
const verbs = { checkOut: vi.fn(), get: vi.fn(), move: vi.fn(async () => ({ moved: [], failed: [] })) };
function put() {
  const files = ["a", "b", "c"].map(file);
  vaultStore.set({
    me: "me", access: { status: "member" }, vaultsState: "ready", vaults: [], vaultId: "v", vault: { id: "v", name: "V" }, vaultPath: "/h", root: "/r", rootMissing: false, localFiles: [], offlineSince: null, locksError: null, filesError: null, foldersError: null, lockByFile: new Map(), locks: [], loadedAt: null, scanError: null,
    perms: { ready: true, canEdit: true, isVaultAdmin: false }, asked: new Set(), nameOf: () => "X", states: new Map(files.map((f) => [f.id, behind])), fileById: new Map(files.map((f) => [f.id, f])), folderById: new Map(), folders: [], files, versionsByFileId: new Map(),
    watched: { isWatched: () => false, toggle() {} }, verbs, mode: "manual", unmatched: [], blockedSolverOutput: [], autoAdd: { adding: null, failures: [], lastAdded: [] }, deletedFiles: [], deletedFolders: [], lookups: { failed: 0, waiting: 0 }, swDocs: [], refresh: () => {}, setVault: () => null,
  } as unknown as VaultServices);
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
afterEach(() => { cleanup(); localStorage.clear(); });

it("6. opened to be checked out: the file, its button under the keyboard, and nothing done", async () => {
  put();
  h.place = null;
  render(<View />);
  await act(async () => h.go({ kind: "file", fileId: "b", then: "checkout" }));
  await settle();
  expect(screen.getByText("details of b.SLDPRT")).toBeTruthy();
  expect(document.activeElement?.getAttribute("data-t")).toBe("file-checkout");
  expect(verbs.checkOut).not.toHaveBeenCalled();
});

it("8. what a Get left is selected with Show them; 7. the list of updates has a Get", async () => {
  put();
  h.place = { kind: "newer" };
  verbs.get.mockResolvedValue({ op: "getLatest", total: 3, ok: 1, done: ["a"], aborted: false, stopped: false, status: "", failedCount: 1, outcomes: [{ id: "b", name: "b.SLDPRT", kind: "failed", reason: "Download failed" }, { id: "c", name: "c.SLDPRT", kind: "skipped", reason: "Kept your local changes" }] });
  render(<View />);
  await settle();
  render(<>{h.list!.groups[0]!.command as never}</>);
  fireEvent.click(screen.getByText(/^Get 3, /));
  await settle();
  expect(verbs.get).toHaveBeenCalledWith(["a", "b", "c"]);
  fireEvent.click(screen.getByText("Show them"));
  await settle();
  expect(screen.getByText("several: b.SLDPRT, c.SLDPRT")).toBeTruthy();
});

it("files dragged onto a folder are moved unasked when it is one, and asked about when more", async () => {
  put();
  const v = vaultStore.get()!;
  vaultStore.set({ ...v, perms: { ...v.perms, isVaultAdmin: true }, folderById: new Map([["f1", { id: "f1", name: "Chassis", parent_id: null }]]) } as unknown as VaultServices);
  h.place = null;
  render(<View />);
  await settle();
  const drop = (ids: string[], to: string | null) => act(async () => (h.list as unknown as { onMoveDrop: (ids: string[], to: string | null) => void }).onMoveDrop(ids, to));
  await drop(["a"], "f1");
  expect(verbs.move.mock.calls).toEqual([[["a"], "f1", { vaultId: "v" }]]);
  verbs.move.mockClear();
  await drop(["a", "b", "c"], "f1");
  expect(verbs.move).not.toHaveBeenCalled();
  expect(screen.getByText("Move 3 files to Chassis?")).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  expect(verbs.move).not.toHaveBeenCalled();
  expect(screen.queryByText("Move 3 files to Chassis?")).toBeNull();
  await drop(["a", "b"], "f1");
  await act(async () => fireEvent.click(screen.getByText("Move 2 files")));
  expect(verbs.move.mock.calls).toEqual([[["a", "b"], "f1", { vaultId: "v" }]]);
  verbs.move.mockClear();
  // All of them are in it already.
  await drop(["a", "b"], null);
  expect(verbs.move).not.toHaveBeenCalled();
  expect(screen.queryByText(/^Move \d/)).toBeNull();
});

it("a server note leaves when the server answers, held under a sentence or not; an Undo outlives what is over", () => {
  const off = { offlineSince: "x", states: new Map() } as unknown as VaultServices;
  const on = { states: off.states } as unknown as VaultServices;
  const r = renderHook(({ v }) => { const n = useNote(); useNoteLife(n.note, n.clear, v); return n; }, { initialProps: { v: off } });
  act(() => r.result.current.show({ text: "Needs the server.", tone: "error", server: true }));
  act(() => r.result.current.show({ text: "Copied." }));
  expect(r.result.current.note?.under?.server).toBe(true);
  r.rerender({ v: on });
  expect(r.result.current.note?.text).toBe("Copied.");
  expect(r.result.current.note?.under).toBeUndefined();
  const clear = vi.fn();
  clearButUndo({ text: "Copied.", under: { text: "Moved.", action: { label: "Undo", run: () => {} } } }, clear);
  clearButUndo({ text: "Copied.", under: { text: "Bad.", tone: "error" } }, clear);
  clearButUndo({ text: "Moved.", action: { label: "Undo", run: () => {} } }, clear);
  expect(clear.mock.calls).toEqual([["top"], []]);
});

it("a check out of several that throws says so, it is never silent", async () => {
  const say = vi.fn();
  const b = { say, v: { verbs: { checkOutMany: () => Promise.reject(new Error("fetch failed")) } } } as never;
  await checkOutAll(b, ["a", "b"]);
  expect(say).toHaveBeenCalledTimes(1);
  expect(say.mock.calls[0]![0]).toMatchObject({ tone: "error" });
  expect(say.mock.calls[0]![0].text).toMatch(/^The check out stopped\./);
});

it.each([["Checked out", { kind: "everyone" }], ["a folder", { kind: "folder", folderId: null, file: "b" }]])("\"Show what's in it\" from %s opens the assembly there and then", async (_from, place) => {
  put();
  h.place = place;
  render(<View />);
  await settle();
  await act(async () => fireEvent.click(screen.getByText("Show it")));
  await settle();
  expect(screen.getByText("what is in b")).toBeTruthy();
});
