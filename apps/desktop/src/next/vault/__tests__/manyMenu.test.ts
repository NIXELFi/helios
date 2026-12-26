/** The menu of several files has what the menu of one has, where it can apply to each. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fileMenu } from "../menus";
import { vaultStore, type VaultServices } from "../services/store";
import type { Browser } from "../ctx";
import type { MenuItem } from "../../kit";

const folder = { id: "fo", vault_id: "v", parent_id: null, name: "U", created_at: "x" };
const file = (id: string, latest = true) => ({ id, vault_id: "v", folder_id: "fo", name: `${id}.SLDPRT`, latest_version_id: latest ? "v1" : null, created_by: "me", latest: latest ? { id: "v1", version_num: 1 } : null });
const st = (id: string, o: Record<string, unknown> = {}) => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: { absolutePath: `/h/U/${id}.SLDPRT` }, localNum: 1, baseNum: null, ...o });
const watched = new Set<string>();

function setup(files: ReturnType<typeof file>[], states: Record<string, ReturnType<typeof st>>) {
  const v = {
    me: "me", vaultPath: "/h", rootMissing: false, localFiles: [], asked: new Set(), locksError: null, offlineSince: null, perms: { ready: true, canEdit: true, isVaultAdmin: false }, lockByFile: new Map(), folders: [folder], folderById: new Map([["fo", folder]]),
    fileById: new Map(files.map((f) => [f.id, f])), states: new Map(Object.entries(states)), files,
    watched: { isWatched: (id: string) => watched.has(id), watch: (id: string) => watched.add(id), unwatch: (id: string) => watched.delete(id), toggle() {} },
    verbs: {},
  } as unknown as VaultServices;
  vaultStore.set(v);
  const b = { v, say: vi.fn(), setAsk: vi.fn(), openLine: vi.fn(), setPlan: vi.fn(), get: vi.fn() } as unknown as Browser;
  return b;
}
const item = (m: MenuItem[], re: RegExp) => m.find((x) => !!x && typeof x === "object" && "label" in x && re.test(String(x.label))) as { label: string; checked?: boolean; run: () => void } | undefined;

beforeEach(() => watched.clear());

describe("several files", () => {
  it("Watch watches each, and then stops watching each", () => {
    const b = setup([file("a"), file("b")], { a: st("a"), b: st("b") });
    const w = item(fileMenu(b, ["a", "b"]), /^Watch$/)!;
    expect(w.checked).toBe(false);
    w.run();
    expect([...watched].sort()).toEqual(["a", "b"]);
    const again = item(fileMenu(b, ["a", "b"]), /^Watch$/)!;
    expect(again.checked).toBe(true);
    again.run();
    expect(watched.size).toBe(0);
  });

  it("copies vault paths, and the paths here of those that are here", async () => {
    const text = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: text }, configurable: true });
    const b = setup([file("a"), file("b")], { a: st("a"), b: st("b", { here: "notHere", local: null }) });
    const m = fileMenu(b, ["a", "b"]);
    item(m, /^Copy vault paths$/)!.run();
    expect(text).toHaveBeenLastCalledWith("U/a.SLDPRT\nU/b.SLDPRT");
    item(m, /^Copy 1 paths on this computer$/)!.run();
    expect(text).toHaveBeenLastCalledWith("/h/U/a.SLDPRT");
  });

  it("Set revisions asks once, for the files with a version and not drafts", () => {
    const b = setup([file("a"), file("b"), file("d", false)], { a: st("a"), b: st("b", { draft: true }), d: st("d", { draft: true }) });
    const r = item(fileMenu(b, ["a", "b", "d"]), /^Set revisions/)!;
    expect(r.label).toBe("Set revisions on 1...");
    r.run();
    expect(b.setAsk).toHaveBeenCalledWith({ kind: "revisions", ids: ["a"] });
  });
});
