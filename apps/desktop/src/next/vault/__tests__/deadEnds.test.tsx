/** Every state has a way on, in words that are on a button. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const h = vi.hoisted(() => ({ list: null as null | Record<string, unknown>, open: vi.fn(), sync: null as null | Record<string, unknown>, flat: [] as { fileId: string | null }[] }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}), useUser: () => ({ id: "me" }) }));
vi.mock("../useSavedAt", () => ({ useSavedAt: () => null }));
vi.mock("../../part3d", () => ({ PartStage: () => null }));
const usage = vi.hoisted(() => vi.fn((): { data: never[] | null; loading: boolean; error: Error | null } => ({ data: [], loading: false, error: null })));
vi.mock("../../../modules/vault/data/useReferences", () => ({ useWhereUsed: usage, useContains: () => ({ data: [] }) }));
vi.mock("../../../modules/vault/data/useSwYears", () => ({ useSwYears: () => ({ yearOf: () => null, newestHere: null }), movesUp: () => null, tooNew: () => null, noType: () => null }));
vi.mock("../../../modules/vault/data/useInContext", () => ({ useInContext: () => null }));
vi.mock("../../../modules/vault/data/useFileProperties", () => ({ useFileProperties: () => ({ props: null, notDownloaded: false, loading: false }) }));
vi.mock("../../../modules/vault/data/useRecentVersions", () => ({ useRecentVersions: () => ({ data: [], error: null, forIds: () => [], refetch: () => {} }) }));
vi.mock("../../../modules/vault/data/useVaultBom", () => ({ useVaultBom: () => ({ data: { refs: new Map() }, error: null, refetch: () => {} }) }));
vi.mock("../../../modules/vault/lib/bom", () => ({ assemblyMasses: () => new Map(), bomRoot: () => ({}), bomToCsv: () => "", bomTotals: () => ({ distinctParts: 2, totalInstances: 2, totalMass: 0, missingMassCount: 0 }), flattenBom: () => h.flat, buildBomTree: () => [{ fileId: "a", name: "a", quantity: 1, massGrams: null, children: [] }, { fileId: "b", name: "b", quantity: 1, massGrams: null, children: [] }] }));
vi.mock("../SyncSwitch", () => ({ SyncSwitch: () => null }));
vi.mock("../cells", () => ({ HereCell: () => null, WithCell: () => null, RowPicture: () => null, hereMark: () => null }));
vi.mock("../../shell", async (o) => ({ ...(await o() as object), useShell: () => ({ open: h.open }) }));
vi.mock("../../kit", async (o) => ({ ...(await o() as object), PartPicture: () => null, DataList: (p: Record<string, unknown>) => { h.list = p; return null; } }));

import { BrowserContext, type Browser, type Line } from "../ctx";
import { DeleteLine, FileLine } from "../Lines";
import { FileInspector } from "../FileInspector";
import { FolderInspector } from "../FolderInspector";
import { PlanInspector } from "../PlanInspector";
import { AssemblyPane } from "../AssemblyPane";
import { StatusBar } from "../StatusBar";
import { SyncPanel, syncLine } from "../services/SyncPanel";
import { checkInWhy, getVersionWhy, giveBackWhy, putBackWhy } from "../guards";
import { fileMenu, folderMenu } from "../menus";
import { planGet } from "../plan";
import { jobs } from "../services/jobs";
import { syncStore, vaultStore, type VaultServices } from "../services/store";
import { computeStates, type FileState } from "../state";
import { getResult, factLine } from "../words";
import { TickLine, type MenuItem } from "../../kit";
import type { Folder, Lock, VaultFile } from "../../../modules/vault/data/types";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import { IDLE_AUTO_ADD } from "../../../modules/vault/data/useAutoAddDrafts";

const file = (id = "a", over: Partial<VaultFile> = {}): VaultFile => ({ id, vault_id: "v", folder_id: "fo", name: `${id}.SLDPRT`, latest_version_id: "v16", created_at: "x", published_at: "x", created_by: "me", latest: { id: "v16", file_id: id, version_num: 16, sha256: "s16", size_bytes: 1000, author_id: "o", comment: null, parent_version_id: null, revision: null, created_at: "2026-11-20T00:00:00Z" }, ...over });
const folder: Folder = { id: "fo", vault_id: "v", parent_id: null, name: "U", created_at: "x" };
const local = (id: string, sha: string, readonly = false): LocalFile => ({ basename: `${id}.SLDPRT`, relativePath: `U/${id}.SLDPRT`, absolutePath: `/h/U/${id}.SLDPRT`, sha256: sha, sizeBytes: 1, readonly });
const lock = (u: string): Lock => ({ id: "l", file_id: "a", user_id: u, acquired_at: "2026-11-10T00:00:00Z", released_at: null, force_released_by: null });
const s = (o: Partial<FileState>): FileState => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: local("a", "s16"), localNum: 16, baseNum: null, ...o });
const verbs = { giveBack: vi.fn(), giveBackMany: vi.fn(), getVersion: vi.fn(), checkIn: vi.fn(), checkInMany: vi.fn(), get: vi.fn(), checkOut: vi.fn() };

function setup(rows: [VaultFile, FileState][], over: Partial<VaultServices> = {}, line: Line | null = null) {
  const files = rows.map(([f]) => f);
  const v = {
    me: "me", vaultId: "v", vault: { id: "v", name: "SDM27" }, vaultPath: "/h", rootMissing: false, localFiles: [], offlineSince: null, locksError: null, filesError: null, foldersError: null, lockByFile: new Map(), locks: [], loadedAt: null, scanError: null,
    perms: { ready: true, canEdit: true, isVaultAdmin: false }, asked: new Set(), nameOf: () => "Otto Other", states: new Map(rows.map(([f, st]) => [f.id, st])), fileById: new Map(files.map((f) => [f.id, f])), folderById: new Map([["fo", folder]]), folders: [folder], files,
    watched: { isWatched: () => false, toggle() {} }, verbs, mode: "manual", unmatched: [], autoAdd: IDLE_AUTO_ADD, deletedFiles: [], deletedFolders: [], lookups: { failed: 0, waiting: 0 }, root: "/r", refresh: () => {}, ...over,
  } as unknown as VaultServices;
  vaultStore.set(v);
  const b = {
    v, place: { kind: "folder", folderId: null }, pins: [], sel: { ids: new Set(), anchor: null, lead: null, hand: true }, armed: true, file: files[0] ?? null, scrub: null, line, plan: null, ask: null, viewer: null, notes: false,
    say: vi.fn(), openLine: vi.fn(), openFile: vi.fn(), get: vi.fn(), setPlan: vi.fn(), setSel: vi.fn(), go: vi.fn(), setScrub: vi.fn(), openViewer: vi.fn(), checkOut: vi.fn(), setPin: vi.fn(), filesOf: (ids: Iterable<string>) => { const x = new Set(ids); return files.filter((f) => x.has(f.id) || x.has("folder:fo")); }, rowById: () => undefined,
  };
  const draw = (el: ReactElement) => render(<BrowserContext.Provider value={b as unknown as Browser}>{el}</BrowserContext.Provider>);
  return { b: b as unknown as Browser & { [k: string]: ReturnType<typeof vi.fn> }, v, draw };
}
const item = (m: MenuItem[], re: RegExp) => m.find((x): x is Extract<MenuItem, { label: string }> => !!x && typeof x === "object" && "label" in x && re.test(String(x.label))) as { label: string; why?: string | null; run: () => void } | undefined;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { for (const f of Object.values(verbs)) f.mockReset().mockResolvedValue({ ok: true, text: "" }); h.open.mockReset(); h.list = null; h.flat = []; jobs.reset(); syncStore.set(null); });
afterEach(cleanup);

describe.each(["delete", "deleteFromVault"] as const)("Single file %s", (kind) => {
  const show = () => {
    const st = s(kind === "delete" ? {} : { here: "notHere", local: null });
    const { b, draw } = setup([[file(), st]], {}, kind === "delete" ? { kind, ids: ["a"] } : { kind, fileId: "a" });
    draw(<FileLine file={file()} st={st} />);
    return b;
  };
  it("waits for the assembly check and allows Cancel", () => {
    usage.mockReturnValueOnce({ data: null, loading: true, error: null });
    const b = show();
    expect(document.querySelector("[data-commit]")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByText("Cancel"));
    expect(b.openLine).toHaveBeenCalledWith(null);
  });
  it("tells the user if usage is unknown before allowing confirmation", () => {
    usage.mockReturnValueOnce({ data: null, loading: false, error: new Error("offline") });
    show();
    expect(screen.getByText(/Could not read where it is used/)).toBeInTheDocument();
    expect(document.querySelector("[data-commit]")).not.toHaveAttribute("aria-disabled");
  });
});

describe("Deleting several files", () => {
  it("names the part and its assembly even if another file's check failed", async () => {
    const { b, draw } = setup([[file(), s({})], [file("b"), s({})], [file("car", { name: "car.SLDASM" }), s({})]]);
    b.whereUsed = vi.fn(async (id: string) => {
      if (id === "b") throw new Error("offline");
      return [{ parentFileId: "car" }];
    });
    draw(<DeleteLine ids={["a", "b"]} />);
    expect(await screen.findByText(/a\.SLDPRT is used in car\.SLDASM/)).toBeInTheDocument();
    expect(screen.getByText(/Could not check where b\.SLDPRT is used/)).toBeInTheDocument();
  });

  it("stops waiting for a check that does not answer, and says so", async () => {
    vi.useFakeTimers();
    try {
      const ids = ["a", "b", "c", "d"];
      const { b, draw } = setup(ids.map((id) => [file(id), s({})]));
      b.whereUsed = vi.fn(() => new Promise<never>(() => {}));
      draw(<DeleteLine ids={ids} />);
      expect(document.querySelector("[data-commit]")).toHaveAttribute("aria-disabled", "true");
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(screen.getByText(/Could not check where 4 files are used/)).toBeInTheDocument();
      expect(document.querySelector("[data-commit]")).not.toHaveAttribute("aria-disabled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("limits concurrent reads and stops scheduling work after closing", async () => {
    const ids = ["a", "b", "c", "d", "e"];
    const { b, draw } = setup(ids.map((id) => [file(id), s({})]));
    let finish!: () => void;
    const pending = new Promise<[]>((resolve) => { finish = () => resolve([]); });
    b.whereUsed = vi.fn(() => pending);
    const view = draw(<DeleteLine ids={ids} />);
    expect(b.whereUsed).toHaveBeenCalledTimes(3);
    expect(screen.getByText(/Checking where these files are used/)).toBeInTheDocument();
    view.unmount();
    finish();
    await flush();
    expect(b.whereUsed).toHaveBeenCalledTimes(3);
  });
});

describe("1. give back while SolidWorks runs", () => {
  const mine = (o: Partial<FileState> = {}) => s({ who: "me", lock: lock("me"), saved: "unknown", ...o });
  it("the menu asks in the check in line, and nothing is done without it", () => {
    const { b, v } = setup([[file(), mine()]]);
    expect(giveBackWhy(v, mine())).toBeNull();
    const i = item(fileMenu(b, ["a"]), /^Give back$/)!;
    expect(i.why).toBeNull();
    i.run();
    expect(verbs.giveBack).not.toHaveBeenCalled();
    expect(b.openLine).toHaveBeenCalledWith({ kind: "checkin", fileId: "a" });
  });
  it("known to be saved goes at once, really open is refused, an edit is refused", () => {
    const { b, v } = setup([[file(), mine({ saved: "saved" })]]);
    item(fileMenu(b, ["a"]), /^Give back$/)!.run();
    expect(verbs.giveBack).toHaveBeenCalledWith("a");
    expect(giveBackWhy(v, mine({ saved: "unsaved" }))).toMatch(/open/);
    expect(giveBackWhy(v, mine({ here: "edited" }))).toMatch(/edited/);
  });
  it("SolidWorks that begins to talk meanwhile is a question too", async () => {
    const { b, v } = setup([[file(), mine({ saved: "saved" })]]);
    verbs.giveBack.mockImplementation(async () => { vaultStore.set({ ...v, states: new Map([["a", mine()]]) }); return { ok: false, needs: "unsaved", text: "x" }; });
    item(fileMenu(b, ["a"]), /^Give back$/)!.run();
    await flush();
    expect(b.openLine).toHaveBeenCalledWith({ kind: "checkin", fileId: "a" });
    expect(b.say).not.toHaveBeenCalled();
  });
  it("an older copy goes back with the tick, and only the lock", async () => {
    const st = mine({ here: "behind", local: local("a", "s11"), localNum: 11 });
    const { draw } = setup([[file(), st]], {}, { kind: "checkin", fileId: "a" });
    draw(<FileLine file={file()} st={st} />);
    fireEvent.click(screen.getByText("Give back"));
    await flush();
    expect(verbs.giveBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("Give back"));
    await flush();
    expect(verbs.giveBack).toHaveBeenCalledWith("a", { asSaved: true });
    expect(verbs.checkIn).not.toHaveBeenCalled();
  });
  it("Get vN over an edit is on, asks for the tick, and passes it on; never under what is open", async () => {
    const st = mine({ here: "twoVersions", local: local("a", "mine"), baseNum: 11 });
    const { v, draw } = setup([[file(), st]], {}, { kind: "getversion", fileId: "a", version: null });
    expect(getVersionWhy(v, st, false)).toBeNull();
    expect(getVersionWhy(v, { ...st, saved: "unsaved" }, false)).toMatch(/open here/);
    draw(<FileLine file={file()} st={st} />);
    expect(screen.getByText("The saved copy is the one")).toBeTruthy();
    fireEvent.click(screen.getByText("Keep mine, get v16"));
    await flush();
    expect(verbs.getVersion).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    fireEvent.click(screen.getByText("Keep mine, get v16"));
    await flush();
    expect(verbs.getVersion).toHaveBeenCalledWith("a", null, { asSaved: true, mine: "keep", seen: "mine" });
  });
});

describe("2. give back many", () => {
  const rows = (saved: FileState["saved"]): [VaultFile, FileState][] => [
    [file("a"), s({ who: "me", saved })], [file("b"), s({ who: "me", saved })], [file("e"), s({ who: "me", here: "edited" })], [file("o"), s({ who: "other" })], [file("u"), s({ who: "me", saved: "unsaved" })], [file("d"), s({ who: "me", draft: true })],
  ];
  it("is in both menus, for what loses nothing, and never Classic's cancel", async () => {
    const { b } = setup(rows("saved"));
    for (const m of [fileMenu(b, ["a", "b", "e", "o", "u", "d"]), folderMenu(b, folder)]) {
      const i = item(m, /^Give back/)!;
      expect(i.label).toBe("Give back 2");
      verbs.giveBackMany.mockResolvedValue({ ok: 2, text: null });
      i.run();
      await flush();
      expect(verbs.giveBackMany).toHaveBeenLastCalledWith(["a", "b"]);
    }
  });
  it("is a plan of those files while nobody knows what SolidWorks holds", () => {
    const { b } = setup(rows("unknown"));
    const i = item(fileMenu(b, ["a", "b", "e", "o", "u", "d"]), /^Give back/)!;
    expect(i.label).toBe("Give back 2...");
    i.run();
    expect(verbs.giveBackMany).not.toHaveBeenCalled();
    expect(b.setPlan).toHaveBeenCalledWith({ op: "checkin", name: "Give back", ids: ["a", "b"] });
  });
  it("the plan's tick gives them back, as saved and promised to make no version", async () => {
    const two = rows("unknown").slice(0, 2);
    const { draw } = setup(two);
    draw(<PlanInspector plan={{ op: "checkin", name: "Give back", ids: ["a", "b"] }} files={two.map(([f]) => f)} />);
    verbs.checkInMany.mockResolvedValue(null);
    expect(screen.queryByText("Give back 2")).toBeNull();
    fireEvent.click(screen.getByText("Give back 2 as saved"));
    fireEvent.click(screen.getByText("Give back 2"));
    await flush();
    expect(verbs.checkInMany).toHaveBeenCalledWith(["a", "b"], null, { asSaved: new Set(["a", "b"]), unchanged: new Set(["a", "b"]) });
  });
});

describe("3 and 7. what is not here, and what is left out", () => {
  const away = (n: number): [VaultFile, FileState][] => Array.from({ length: n }, (_, i) => [file(`n${i}`), s({ here: "notHere", local: null })]);
  const bar = (rows: [VaultFile, FileState][], over: Partial<VaultServices> = {}) => {
    const x = setup(rows, over);
    x.draw(<StatusBar files={rows.map(([f]) => f)} folder={null} />);
    return x;
  };
  it("not downloaded has a Get", () => {
    const { b } = bar(away(3));
    fireEvent.click(screen.getByText(/^Get 3, /));
    expect(b.get).toHaveBeenCalledWith(["n0", "n1", "n2"], []);
  });
  it("above 20 it is a plan, and what is left out is not in it", () => {
    const { b } = bar(away(25), { leaveOut: { test: (f: { name: string }) => (f.name === "n0.SLDPRT" ? { by: "me" } : null) } } as never);
    expect(screen.getByText("25 not downloaded, 1 left out")).toBeTruthy();
    fireEvent.click(screen.getByText(/^Get 24, /));
    expect((b.setPlan as ReturnType<typeof vi.fn>).mock.calls[0]![0].ids).toHaveLength(24);
  });
  it("updates that are all left out say so and can be got", () => {
    const rows: [VaultFile, FileState][] = ["a", "b"].map((id) => [file(id), s({ here: "behind", local: local(id, "s11", true), localNum: 11 })]);
    const { b } = bar(rows, { leaveOut: { test: () => ({ by: "me" }) } } as never);
    expect(screen.getByText("2 updates, 2 left out")).toBeTruthy();
    fireEvent.click(screen.getByText("Get the left out too"));
    expect(b.get).toHaveBeenCalledWith(["a", "b"], []);
  });
  const none = { folders: [], exts: [] };
  const out = { test: () => ({ by: "team", kind: "folder", value: "fo" }), mine: none, team: { folders: ["fo"], exts: [] }, setMine: () => {} };
  it("a folder that is itself left out says so, and its Get is an ordinary one", () => {
    const { b, draw } = setup(away(3), { leaveOut: out } as never);
    draw(<FolderInspector folderId="fo" title="U" files={null} />);
    expect(screen.getByText(/^Left out of downloads for everyone\./)).toBeTruthy();
    expect(screen.queryByText(/Get the left out too/)).toBeNull();
    fireEvent.click(screen.getByText(/^Get 3, /));
    expect(b.get).toHaveBeenCalledWith(["n0", "n1", "n2"], []);
    const menu = folderMenu(b, folder);
    const get = item(menu, /^Get 3, /);
    expect(get?.why ?? null).toBeNull();
    expect(item(menu, /left out too/)).toBeUndefined();
  });
  it("above 20 that Get is a plan too", () => {
    const { b } = setup(away(25), { leaveOut: out } as never);
    item(folderMenu(b, folder), /^Get 25, .*\.\.\.$/)!.run!();
    expect((b.setPlan as ReturnType<typeof vi.fn>).mock.calls[0]![0].ids).toHaveLength(25);
  });
  it("the folder at the side has one too, and says which edits it does not touch", () => {
    const rows: [VaultFile, FileState][] = [...away(2), [file("e"), s({ here: "edited" })]];
    const { b, draw } = setup(rows);
    draw(<FolderInspector folderId="fo" title="U" files={null} />);
    fireEvent.click(screen.getByText(/^Get 2, /));
    expect(b.get).toHaveBeenCalledWith(["n0", "n1"], ["e"]);
  });
});

describe("5. bytes of a known older version, and an entry that names another", () => {
  const base = { folders: [folder], vaultPath: "/h", rootMissing: false, openInSw: new Set<string>(), me: "me", versionNums: new Map([["a:s14", 14], ["a:s11", 11]]), versionsAnswered: new Set(["a:s14", "a:s11"]), cadRunning: false, kept: new Set<string>() };
  const st = (sha: string, led: string, who: string | null, o: object = {}) => computeStates({ ...base, files: [file()], localFiles: [local("a", sha)], ledger: { "u/a.sldprt": { sha256: led } }, lockByFile: new Map(who ? [["a", { ...lock(who), acquired_at: "2026-11-25T00:00:00Z" }]] : []), ...o }).get("a")!;
  it("are an older copy when I do not have it", () => {
    for (const [sha, led, num] of [["s14", "s11", 14], ["s11", "s16", 11]] as const)
      for (const who of [null, "o"]) expect([st(sha, led, who).here, st(sha, led, who).localNum]).toEqual(["behind", num]);
  });
  it("stay an edit when I have it, or nobody said who has it", () => {
    expect(st("s14", "s11", "me").here).toBe("edited");
    expect(st("s11", "s16", "me").here).toBe("edited");
    expect(st("s11", "s16", null, { lockByFile: null }).here).toBe("edited");
  });
});

describe("8. how a Get went", () => {
  const out = (id: string, kind: "failed" | "skipped", reason: string) => ({ id, name: `${id}.SLDPRT`, kind, reason });
  const r = (outcomes: ReturnType<typeof out>[]) => ({ op: "getLatest", total: 12, ok: 9, done: Array(9).fill("x"), outcomes, aborted: false, stopped: false, status: "", failedCount: 1 }) as never;
  it("names them, ends every sentence, and counts edits it did not touch", () => {
    expect(getResult(r([out("A", "skipped", "Kept your local changes"), out("B", "skipped", "Kept your local changes"), out("C", "failed", "Download failed")]), 2).text)
      .toBe("Got 9 of 12. 1 file did not arrive: C.SLDPRT, download failed. 2 files were left as they are: A.SLDPRT and B.SLDPRT, kept your local changes. 2 edited files were not touched.");
    expect(getResult(r([out("A", "skipped", "One"), out("B", "skipped", "Two"), out("C", "skipped", "Three")])).text).toBe("Got 9 of 12. 3 files were left as they are: A.SLDPRT, one; B.SLDPRT, two; and 1 more.");
  });
  const panel = (status: object, rows: [VaultFile, FileState][]) => {
    const x = setup(rows, { mode: "auto" });
    syncStore.set({ enabled: true, resume: () => {}, status: { busy: false, totalTasks: 0, completedTasks: 0, lastRunAt: new Date().toISOString(), repeatBlocked: [], activeFiles: [], lastFailed: 0, lastHeldBack: 0, heldBack: [], failedFiles: [], ...status } as never });
    render(<SyncPanel close={() => {}} />);
    return x;
  };
  const away = (id: string): [VaultFile, FileState] => [file(id), s({ here: "notHere", local: null })];
  it("sync names up to three that did not arrive, and Try again gets them", () => {
    panel({ lastFailed: 4, failedFiles: ["a", "b", "c", "d"].map((id) => ({ id, name: `${id}.SLDPRT` })) }, ["a", "b", "c", "d"].map(away));
    expect(screen.getByText(/a\.SLDPRT, b\.SLDPRT, c\.SLDPRT and 1 more/)).toBeTruthy();
    fireEvent.click(screen.getByText("Try again"));
    expect(verbs.get).toHaveBeenCalledWith(["a", "b", "c", "d"]);
  });
  it("what is not fetched again can still be got", () => {
    panel({ repeatBlocked: ["a.SLDPRT"] }, [away("a")]);
    expect(screen.getByText(/A Get still works/)).toBeTruthy();
  });
  it("4. what is held back is counted and shown", () => {
    panel({ lastHeldBack: 2, heldBack: [{ id: "a", name: "a.SLDPRT" }, { id: "b", name: "b.SLDPRT" }] }, [[file("a"), s({ here: "edited" })], [file("b"), s({ here: "behind" })]]);
    expect(screen.getByText(/^Up to date, 2 kept as they are, /)).toBeTruthy();
    fireEvent.click(screen.getByText("Show"));
    expect(h.open).toHaveBeenCalledWith("vault", { kind: "differs" });
    expect(syncLine(vaultStore.get()!, { busy: false, totalTasks: 0, completedTasks: 0, lastRunAt: new Date().toISOString(), lastHeldBack: 0 })).toMatch(/^Up to date, [^k]*$/);
  });
  it("10. putting back can be stopped", () => {
    const x = setup([]);
    void x;
    const stop = vi.fn();
    const id = jobs.begin("restore", ["a", "b"], stop);
    jobs.update(id, { phase: "running" });
    render(<SyncPanel close={() => {}} />);
    fireEvent.click(screen.getByText("Stop"));
    expect(stop).toHaveBeenCalled();
  });
});

describe("9. the two lists of more than one, and the line of a loose file", () => {
  it("the line offers the version it talks about", () => {
    const st = s({ here: "edited", local: local("a", "mine") });
    const { b, draw } = setup([[file(), st]], {}, { kind: "replace", fileId: "a" });
    draw(<FileLine file={file()} st={st} />);
    expect(screen.queryByText(/put that back first/)).toBeNull();
    fireEvent.click(screen.getByText("Get v16..."));
    expect(b.openLine).toHaveBeenCalledWith({ kind: "getversion", fileId: "a", version: null });
  });
  it("a right click in the assembly is about all that is selected", () => {
    const asm = file("top", { name: "top.SLDASM" });
    const { draw } = setup([[asm, s({})], [file("a"), s({ here: "notHere", local: null })], [file("b"), s({ here: "notHere", local: null })]]);
    draw(<AssemblyPane inPlace={["top"]} onPeek={() => {}} />);
    const p = h.list as unknown as { groups: { items: { key: string }[] }[]; menu: (i: unknown, k: ReadonlySet<string>) => MenuItem[] };
    const [x, y] = p.groups[0]!.items;
    expect(item(p.menu(x, new Set([x!.key, y!.key])), /^Get 2/)).toBeTruthy();
    // One that is not in the selection is on its own.
    expect(item(p.menu(x, new Set([y!.key])), /^Get v16$/)).toBeTruthy();
  });
});

describe("the Assembly view gets everything in it that is older or missing", () => {
  const asm = file("top", { name: "top.SLDASM" });
  it("counts what is older here or not here, and gets just those the multi-select way", () => {
    h.flat = [{ fileId: "a" }, { fileId: "b" }, { fileId: "c" }, { fileId: "e" }, { fileId: null }];
    const { b, draw } = setup([[asm, s({})], [file("a"), s({ here: "behind", localNum: 12 })], [file("b"), s({ here: "notHere", local: null })], [file("c"), s({})], [file("e"), s({ here: "edited" })]]);
    draw(<AssemblyPane inPlace={["top"]} onPeek={() => {}} />);
    const btn = screen.getByText(/^Get 2 older or missing$/);
    fireEvent.click(btn);
    // The edited one is named, not got over.
    expect(b.get).toHaveBeenCalledWith(["a", "b"], ["e"]);
  });
  it("is off when everything is here and newest", () => {
    h.flat = [{ fileId: "c" }];
    const { b, draw } = setup([[asm, s({})], [file("c"), s({})]]);
    draw(<AssemblyPane inPlace={["top"]} onPeek={() => {}} />);
    const btn = screen.getByText("Get older or missing").closest("button")!;
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(btn);
    expect(b.get).not.toHaveBeenCalled();
  });
  it("asks first with a plan above twenty", () => {
    const many = Array.from({ length: 21 }, (_, i) => file(`p${i}`));
    h.flat = many.map((f) => ({ fileId: f.id }));
    const { b, draw } = setup([[asm, s({})], ...many.map((f): [VaultFile, FileState] => [f, s({ here: "notHere", local: null })])]);
    draw(<AssemblyPane inPlace={["top"]} onPeek={() => {}} />);
    fireEvent.click(screen.getByText(/^Get 21 older or missing\.\.\.$/));
    expect(b.setPlan).toHaveBeenCalledWith(expect.objectContaining({ op: "get", name: "top.SLDASM" }));
    expect(b.get).not.toHaveBeenCalled();
  });
});

describe("11. and 12. why a Get is off, and one that nobody else fetches", () => {
  const draw = (f: VaultFile, st: FileState) => { const x = setup([[f, st]]); x.draw(<FileInspector file={f} st={st} versions={[]} stageH={0} side={false} />); return x; };
  const open = { here: "behind" as const, local: local("a", "s11", true), localNum: 11, saved: "unsaved" as const };
  it("an older copy that is open says that first, whoever has it", () => {
    for (const who of ["me", "nobody", "other"] as const) {
      draw(file(), s({ ...open, who, lock: who === "nobody" ? null : lock(who) }));
      expect(document.querySelector(".nx-vault-why")?.textContent).toMatch(/^It is open here/);
      cleanup();
    }
  });
  it("a solver file of the vault can be got alone, not with many", () => {
    const f = file("a", { name: "file.rst" });
    const st = s({ here: "notStored", local: null, localNum: null });
    const { b, v } = draw(f, st);
    fireEvent.click(document.querySelector('[data-t="file-get"]')!);
    expect(b.get).toHaveBeenCalledWith(["a"]);
    expect(item(fileMenu(b, ["a"]), /^Get v16$/)?.why).toBeNull();
    expect(planGet([{ file: f, st }]).will).toEqual([]);
    expect(item(folderMenu(b, folder), /^Get/)?.why).toBeTruthy();
    expect(checkInWhy(v, { ...st, who: "me" })).toBe("There is no copy on this computer");
    expect(factLine(f, st, () => "")).toMatch(/v16 in the vault/);
  });
});

it("small: whoever does not have it is told what they can do, and the ticks have the menu of the versions", () => {
  const { v } = setup([]);
  expect(putBackWhy(v, s({ here: "edited" }), file())).toBe("It was edited here. Get v16 first.");
  expect(putBackWhy(v, s({ here: "edited", who: "me" }), file())).toMatch(/throw it away/);
  const menu = vi.fn();
  render(<TickLine label="Versions" value="a" onChange={() => {}} menu={menu} items={[{ id: "a", label: "v1", date: "", person: null, note: null, tag: null, describe: "v1" } as never]} />);
  fireEvent.contextMenu(screen.getByRole("option"));
  expect(menu).toHaveBeenCalledWith("a", expect.anything());
});

describe("new files held back from auto add (2026-12-02)", () => {
  it("the sync panel says how many and where, and its buttons answer", () => {
    const addHeld = vi.fn();
    const skipHeld = vi.fn();
    setup([], { mode: "auto", autoAdd: { ...IDLE_AUTO_ADD, held: { count: 325, where: "Engine/VRLI/V1/_temp", names: ["a.dll", "b.pak"] }, addHeld, skipHeld } });
    syncStore.set({ enabled: true, resume: () => {}, status: { busy: false, totalTasks: 0, completedTasks: 0, lastRunAt: null, repeatBlocked: [], activeFiles: [], lastFailed: 0, lastHeldBack: 0, heldBack: [], failedFiles: [] } as never });
    render(<SyncPanel close={() => {}} />);
    expect(screen.getByText(/325 new files turned up in Engine\/VRLI\/V1\/_temp/)).toBeTruthy();
    expect(screen.getByText(/a\.dll, b\.pak and 323 more/)).toBeTruthy();
    fireEvent.click(screen.getByText("Add all 325"));
    expect(addHeld).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Not these"));
    expect(skipHeld).toHaveBeenCalledTimes(1);
  });
  it("says nothing when nothing is held", () => {
    setup([], { mode: "auto" });
    syncStore.set({ enabled: true, resume: () => {}, status: { busy: false, totalTasks: 0, completedTasks: 0, lastRunAt: null, repeatBlocked: [], activeFiles: [], lastFailed: 0, lastHeldBack: 0, heldBack: [], failedFiles: [] } as never });
    render(<SyncPanel close={() => {}} />);
    expect(screen.queryByTestId("autoadd-held")).toBeNull();
  });
});
