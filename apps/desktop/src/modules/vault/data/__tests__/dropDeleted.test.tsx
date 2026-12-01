import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ add: vi.fn(), write: vi.fn(async () => {}), there: false, toast: vi.fn() }));
vi.mock("../toast", () => ({ toast: h.toast }));
vi.mock("../useAddLocalFile", () => ({ useAddLocalFile: () => ({ run: h.add }), sha256Hex: async () => "sha" }));
vi.mock("@tauri-apps/plugin-fs", () => ({ mkdir: vi.fn(async () => {}), writeFile: h.write, exists: vi.fn(async () => h.there), stat: vi.fn(async () => ({ readonly: true })) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => ({ dropped: true }) }));
import { useVaultDropImport } from "../useVaultDropImport";
import { __resetDrag, beginDrag } from "../drag-out";

const folders: never[] = [];
let results: ReturnType<typeof useVaultDropImport>["results"] = [];
let shown: ReturnType<typeof useVaultDropImport>;
function Host(p: { deleted?: (r: string) => boolean | null; ask?: (n: string[]) => Promise<boolean>; refuse?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const d = useVaultDropImport({ enabled: true, containerRef: box, vaultId: "v", folders, selectedFolder: null, vaultRoot: "/r", standsInDeleted: p.deleted, askDeleted: p.ask, refuseExisting: p.refuse });
  results = d.results;
  shown = d;
  return <div ref={box} data-testid="box" />;
}
const drop = async (p: Parameters<typeof Host>[0], names = ["hub.SLDPRT"], own?: string) => {
  const r = render(<Host {...p} />);
  const files = names.map((name) => ({ name, arrayBuffer: async () => new ArrayBuffer(2) }));
  const e = new Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
  e.dataTransfer = { types: ["Files", ...(own ? [own] : [])], getData: () => '["f1"]', files, items: files.map((f) => ({ kind: "file", webkitGetAsEntry: () => null, getAsFile: () => f })) };
  await act(async () => { r.getByTestId("box").dispatchEvent(e); await new Promise((x) => setTimeout(x, 20)); });
  r.unmount();
};
beforeEach(() => { h.add.mockReset(); h.add.mockResolvedValue({ ok: true, lockAcquired: true, alreadyExisted: false }); h.write.mockClear(); h.there = false; document.elementFromPoint = () => null; });

describe("a drop of a name that stands in Deleted", () => {
  it("asks before anything is written, and a no writes nothing", async () => {
    const ask = vi.fn(async () => false);
    await drop({ deleted: (r) => r === "hub.SLDPRT", ask }, ["hub.SLDPRT", "new.SLDPRT"]);
    expect(ask).toHaveBeenCalledWith(["hub.SLDPRT"]);
    expect(h.add.mock.calls.map((c) => c[1].relativePath)).toEqual(["new.SLDPRT"]);
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(results[0]).toMatchObject({ name: "hub.SLDPRT", ok: false });
  });
  it("a yes adds it, and the answer is kept", async () => {
    h.add.mockResolvedValue({ ok: true, lockAcquired: true, alreadyExisted: true, existing: { versionNum: 4, same: false } });
    await drop({ deleted: () => true, ask: async () => true });
    expect(results[0]).toMatchObject({ ok: true, existing: { versionNum: 4, same: false }, mine: true });
  });
  it("nothing is added while Deleted is not known", async () => {
    await drop({ deleted: () => null, ask: async () => true });
    expect(h.add).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });
});
it("with refuseExisting nothing that is there is written over, read only or not", async () => {
  h.there = true;
  await drop({ refuse: true });
  expect(h.write).not.toHaveBeenCalled();
  h.there = false;
  await drop({ refuse: true });
  expect(h.write.mock.calls[0]!.at(2 as never)).toEqual({ createNew: true });
});

it("our own files, dragged out and dropped back, are never added", async () => {
  await drop({}, ["hub.SLDPRT"], "application/x-helios-vault-files");
  expect(h.add).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  // Somebody else's are, as ever.
  await drop({}, ["hub.SLDPRT"]);
  expect(h.add).toHaveBeenCalledTimes(1);
});

const OWN = "application/x-helios-vault-files";
const drag = (type: string, types: string[], names: string[] = []) => {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: { dropEffect: string } };
  e.dataTransfer = { types, getData: () => "[]", files: names.map((name) => ({ name })), items: [], dropEffect: "" } as never;
  return e;
};
const draggedOut = () => beginDrag({ preventDefault: () => {}, dataTransfer: {} as never }, { files: [{ id: "f1", name: "hub.SLDPRT", path: "C:/Helios/CAR1/hub.SLDPRT", sha: "a", here: true, older: null }], root: "C:/Helios", mayMove: true, windows: true, say: () => {}, get: () => {} });

it("files of the names that were just dragged out, without our mark, are refused and it says what to do", async () => {
  await draggedOut();
  await drop({});
  expect(h.add).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.toast.mock.calls).toEqual([["It looks like the file that was just dragged out of Helios, so it was neither added nor moved. To add it all the same, drop it again in two seconds.", "error"]]);
  __resetDrag();
  await drop({});
  expect(h.add).toHaveBeenCalledTimes(1);
});

it("what shows where a drop would go is gone after every drop, wherever and whosever it is", () => {
  const r = render(<Host />);
  const box = r.getByTestId("box");
  for (const end of [
    () => box.dispatchEvent(drag("drop", ["Files", OWN], ["hub.SLDPRT"])),
    () => box.dispatchEvent(drag("drop", ["text/plain"])),
    () => document.body.dispatchEvent(drag("drop", ["Files"], ["x.txt"])),
    () => document.body.dispatchEvent(drag("dragend", [])),
    // It became one of ours under the pointer: the mark was not seen at first.
    () => box.dispatchEvent(drag("dragover", ["Files", OWN])),
  ]) {
    act(() => void box.dispatchEvent(drag("dragover", ["Files"])));
    expect(shown.dragActive).toBe(true);
    act(() => void end());
    expect(shown.dragActive).toBe(false);
    expect(shown.hoverFolderId).toBeNull();
  }
  r.unmount();
});

it("an own drag is no drop target of the import", () => {
  const r = render(<Host />);
  const e = drag("dragover", ["Files", OWN]);
  r.getByTestId("box").dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
  r.unmount();
});
