import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ add: vi.fn(), write: vi.fn(async () => {}), there: false }));
vi.mock("../useAddLocalFile", () => ({ useAddLocalFile: () => ({ run: h.add }), sha256Hex: async () => "sha" }));
vi.mock("@tauri-apps/plugin-fs", () => ({ mkdir: vi.fn(async () => {}), writeFile: h.write, exists: vi.fn(async () => h.there), stat: vi.fn(async () => ({ readonly: true })) }));
import { useVaultDropImport } from "../useVaultDropImport";

const folders: never[] = [];
let results: ReturnType<typeof useVaultDropImport>["results"] = [];
function Host(p: { deleted?: (r: string) => boolean | null; ask?: (n: string[]) => Promise<boolean>; refuse?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const d = useVaultDropImport({ enabled: true, containerRef: box, vaultId: "v", folders, selectedFolder: null, vaultRoot: "/r", standsInDeleted: p.deleted, askDeleted: p.ask, refuseExisting: p.refuse });
  results = d.results;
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
