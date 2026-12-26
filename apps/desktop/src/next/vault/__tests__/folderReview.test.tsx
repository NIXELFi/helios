/** Folders in Deleted come back one by one, and a folder delete asks again when more came in. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
vi.mock("../../part3d", () => ({ PartStage: () => null }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}), useUser: () => ({ id: "me" }) }));

import { NxScope } from "../../kit/scope";
import { BrowserContext, type Ask, type Browser } from "../ctx";
import { DeletedInspector, restoreOf } from "../DeletedPane";
import { Asks, FolderDeleteLine } from "../Lines";
import { groupDeleted } from "../../../modules/vault/lib/deletedGroups";
import type { Folder, VaultFile } from "../../../modules/vault/data/types";

const gone = { deleted_at: "2026-12-22T10:00:00Z", deleted_by: "me", delete_batch: "b1" };
const folder = (id: string, parent: string | null, o = {}) => ({ id, vault_id: "v", parent_id: parent, name: id, created_at: "x", ...o }) as Folder;
const file = (id: string, at: string | null, o = {}) => ({ id, vault_id: "v", folder_id: at, name: `${id}.SLDPRT`, latest: null, ...o }) as unknown as VaultFile;
const folders = [folder("Top", null, gone), folder("Left", "Top", gone), folder("Deep", "Left", gone), folder("Right", "Top", gone)];
const files = [file("t", "Top", gone), file("l", "Left", gone), file("d", "Deep", gone), file("r", "Right", gone)];
const A = "b:b1";

const verbs = { restoreFolder: vi.fn(), restoreFolderOnly: vi.fn(), restoreFiles: vi.fn(), deleteFolder: vi.fn() };
const say = vi.fn(), openLine = vi.fn();
let ask: Ask | null = null;
const put = (el: ReactElement, over: Record<string, unknown> = {}, live: VaultFile[] = [], who: Record<string, string> = {}) => {
  const states = new Map(live.map((f) => [f.id, { here: "current", who: who[f.id] ? "other" : "nobody", lock: who[f.id] ? { user_id: who[f.id] } : null, draft: false, saved: "saved", local: null }]));
  const b = {
    v: { me: "me", verbs, nameOf: (u: string) => ({ lena: "Lena", otto: "Otto" })[u] ?? "Someone", perms: { ready: true, canEdit: true, isVaultAdmin: true }, fileById: new Map(live.map((f) => [f.id, f])), folderById: new Map(), states, deletedFiles: files, deletedFolders: folders, localFiles: [], lockByFile: new Map(), ...over },
    say, openLine, setAsk: (a: Ask | null) => { ask = a; }, ask, filesOf: () => live, pickRows: vi.fn(),
  } as unknown as Browser;
  return <NxScope><BrowserContext.Provider value={b}>{el}</BrowserContext.Provider></NxScope>;
};
const confirm = () => document.querySelector('[data-t="delete-folder-confirm"]')!;
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
beforeEach(() => { ask = null; say.mockReset(); openLine.mockReset(); for (const f of Object.values(verbs)) f.mockReset().mockResolvedValue({ ok: true, text: "" }); verbs.restoreFiles.mockResolvedValue({ done: ["x"], failed: [], stopped: false }); });
afterEach(cleanup);

describe("putting back", () => {
  it("a folder inside the one deleted comes back alone", async () => {
    render(put(<DeletedInspector lead={`${A}/Left`} ids={new Set([`${A}/Left`])} stageH={100} />));
    await click("Put back");
    expect(verbs.restoreFolderOnly).toHaveBeenCalledWith("Left");
    expect(verbs.restoreFolder).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith("Left is back, not checked out.");
  });
  it("the folder that was deleted brings everything back, as one", async () => {
    const r = render(put(<DeletedInspector lead={A} ids={new Set([A])} stageH={100} />));
    await click(/Put 4 files back/);
    expect(verbs.restoreFolder).toHaveBeenCalledWith("Top");
    r.unmount();
    render(put(<DeletedInspector lead={`${A}/Top`} ids={new Set([`${A}/Top`])} stageH={100} />));
    await click("Put back");
    expect(verbs.restoreFolder).toHaveBeenCalledTimes(2);
    expect(verbs.restoreFolderOnly).not.toHaveBeenCalled();
  });
  it("what is left of a delete is asked for once: the first call brings all of it", async () => {
    render(put(<DeletedInspector lead={A} ids={new Set([A])} stageH={100} />, { deletedFolders: [folder("Right", "Top", gone), folder("Rear", "Top", gone)], deletedFiles: [files[0], files[3]] }));
    await click(/Put 2 files back/);
    expect(verbs.restoreFolder).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith("Put 2 folders back, not checked out.");
  });
  it("a folder and what is in it, both picked, is that folder", () => {
    const acts = groupDeleted(files, folders);
    const r = restoreOf(new Set([`${A}/Left`, `${A}/Deep`, `${A}/d`, `${A}/r`]), acts);
    expect(r.folders.map((f) => f.id)).toEqual(["Left"]);
    expect(r.files.map((f) => f.id)).toEqual(["r"]);
    expect([...r.only]).toEqual(["Left"]);
  });
  it("prints what the server said, or what came back one by one", async () => {
    verbs.restoreFolderOnly.mockResolvedValue({ ok: true, text: "", say: "Put 1 of the 2 files of Left back." });
    render(put(<DeletedInspector lead={`${A}/Left`} ids={new Set([`${A}/Left`])} stageH={100} />));
    await click("Put back");
    expect(say).toHaveBeenCalledWith("Put 1 of the 2 files of Left back.");
  });
});

describe("deleting a folder", () => {
  const top = folder("Top", null);
  const a = file("a", "Top"), b = file("b", "Top");
  it("sends what the question named", async () => {
    render(put(<FolderDeleteLine folder={top} />, {}, [a]));
    await act(async () => { fireEvent.click(confirm()); });
    expect(verbs.deleteFolder).toHaveBeenCalledWith("Top", { files: ["a"], held: [] });
    expect(openLine).toHaveBeenCalledWith(null);
  });
  it("asks again when a file came in since, and then sends that too", async () => {
    verbs.deleteFolder.mockResolvedValueOnce({ ok: false, text: "", now: { files: [{ id: "a", name: "a.SLDPRT" }, { id: "b", name: "b.SLDPRT" }], held: [] } });
    render(put(<FolderDeleteLine folder={top} />, {}, [a]));
    const go = () => act(async () => { fireEvent.click(confirm()); });
    await go();
    expect(openLine).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("b.SLDPRT was added since");
    await go();
    expect(verbs.deleteFolder).toHaveBeenLastCalledWith("Top", { files: ["a", "b"], held: [] });
    expect(openLine).toHaveBeenCalledWith(null);
  });
  it("what the list learned meanwhile is not agreed to by itself", async () => {
    const r = render(put(<FolderDeleteLine folder={top} />, {}, [a]));
    r.rerender(put(<FolderDeleteLine folder={top} />, {}, [a, b]));
    await act(async () => { fireEvent.click(confirm()); });
    expect(verbs.deleteFolder).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("b.SLDPRT was added since");
  });
  it("a check out made since opens the question about that", async () => {
    verbs.deleteFolder.mockResolvedValueOnce({ ok: false, text: "", now: { files: [{ id: "a", name: "a.SLDPRT" }], held: [{ id: "a", name: "a.SLDPRT", user: "lena" }] } });
    render(put(<FolderDeleteLine folder={top} />, {}, [a]));
    await act(async () => { fireEvent.click(confirm()); });
    expect(ask).toMatchObject({ kind: "deleteHeld", ids: ["a"], held: [{ who: "Lena", file: { id: "a" } }] });
  });
  it("so does that question itself", async () => {
    ask = { kind: "deleteHeld", ids: ["a", "b"], folder: top, held: [{ file: a, who: "Lena" }] };
    verbs.deleteFolder.mockResolvedValueOnce({ ok: false, text: "", now: { files: [{ id: "a", name: "a.SLDPRT" }, { id: "b", name: "b.SLDPRT" }], held: [{ id: "a", name: "a.SLDPRT", user: "lena" }, { id: "b", name: "b.SLDPRT", user: "otto" }] } });
    const r = render(put(<Asks />, {}, [a, b], { a: "lena" }));
    await click("Delete");
    expect(verbs.deleteFolder).toHaveBeenCalledWith("Top", { files: ["a", "b"], held: ["a"] });
    expect(ask).toMatchObject({ kind: "deleteHeld", held: [{ who: "Lena" }, { who: "Otto" }] });
    r.rerender(put(<Asks />, {}, [a, b], { a: "lena" }));
    expect(document.body.textContent).toContain("Otto checked b.SLDPRT out since");
    await click("Delete");
    expect(verbs.deleteFolder).toHaveBeenLastCalledWith("Top", { files: ["a", "b"], held: ["a", "b"] });
  });
});
