import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";

/**
 * The bridge ops as the add-in drives them: Rust emits `bridge://op`, the
 * handler answers through `bridge_respond`. What each op does to the vault and
 * to the copy on disk is asserted on the hooks it calls.
 */

const h = vi.hoisted(() => ({
  listeners: new Map<string, (e: { payload: unknown }) => unknown>(),
  replies: [] as { id: string; result: Record<string, unknown> }[],
  checkIn: vi.fn(),
  download: vi.fn(),
  downloadError: { current: null as Error | null },
  add: vi.fn(),
  ledgerShaFor: vi.fn(),
  ledgerRecord: vi.fn(),
  loadLedger: vi.fn(),
  flip: vi.fn(),
  toast: vi.fn(),
  osNotify: vi.fn(),
  ready: [] as boolean[],
  mtimes: [] as (number | null)[],
  exists: vi.fn(),
  stat: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (e: { payload: unknown }) => unknown) => {
    h.listeners.set(name, cb);
    return Promise.resolve(() => h.listeners.delete(name));
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args: { reply: { id: string; result: Record<string, unknown> } }) => {
    if (cmd === "bridge_respond") h.replies.push(args.reply);
    if (cmd === "bridge_ui_ready") h.ready.push((args as unknown as { ready: boolean }).ready);
    return Promise.resolve(null);
  },
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readFile: () => Promise.resolve(new Uint8Array([1, 2, 3])),
  exists: (p: string) => h.exists(p),
  stat: (p: string) => h.stat(p),
}));
vi.mock("../data/useCheckIn", () => ({ useCheckIn: () => ({ run: h.checkIn }) }));
vi.mock("../data/useDownloadVersion", () => ({
  useDownloadVersion: () => ({ run: h.download, errorRef: h.downloadError }),
}));
vi.mock("../data/useAddLocalFile", () => ({ useAddLocalFile: () => ({ run: h.add }) }));
vi.mock("../data/useVaults", () => ({ useVaults: () => ({ data: [{ id: "vault-1", name: "SDM27" }] }) }));
vi.mock("../data/useVaultFolder", async (orig) => ({
  ...(await orig<typeof import("../data/useVaultFolder")>()),
  useVaultFolder: () => ({ root: "C:/Vault" }),
}));
vi.mock("../data/sync-ledger", () => ({
  ledgerShaFor: (...a: unknown[]) => h.ledgerShaFor(...a),
  ledgerRecord: (...a: unknown[]) => h.ledgerRecord(...a),
  loadLedger: (...a: unknown[]) => h.loadLedger(...a),
}));
vi.mock("../data/local-target", () => ({ mtimeOf: () => Promise.resolve(h.mtimes.length > 1 ? h.mtimes.shift() : h.mtimes[0] ?? null) }));
vi.mock("../data/fs-readonly", () => ({ flipSwReadonly: (...a: unknown[]) => h.flip(...a), NOT_PROTECTED: (n: string) => `${n} not protected` }));
vi.mock("../data/toast", () => ({ toast: (...a: unknown[]) => h.toast(...a) }));
vi.mock("../data/notify", () => ({ osNotify: (...a: unknown[]) => h.osNotify(...a) }));

import { BridgeOpHandler, STALE_IN_ADDIN } from "../BridgeOpHandler";
import { activeBridgeOps } from "../data/bridge-ops";
import { __resetBusy, busyReasons } from "../../../shell/busy";

const PATH = "C:\\Vault\\SDM27\\Chassis\\frame.SLDPRT";
const REL = "Chassis/frame.SLDPRT";
const STALE =
  "A newer version (v8) was checked in after your copy was made, so checking it in would replace that work. Get the latest, redo your change, then check in.";

let nextId = 0;
/** Emit one op as Rust does and wait for the handler's reply. */
async function op(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = `op-${++nextId}`;
  await waitFor(() => expect(h.listeners.has("bridge://op")).toBe(true));
  void h.listeners.get("bridge://op")!({ payload: { id, ...payload } });
  await waitFor(() => expect(h.replies.some((r) => r.id === id)).toBe(true));
  return h.replies.find((r) => r.id === id)!.result;
}

beforeEach(() => {
  h.listeners.clear();
  h.replies.length = 0;
  h.ready.length = 0;
  __resetBusy();
  for (const m of [h.checkIn, h.download, h.add, h.ledgerShaFor, h.ledgerRecord, h.loadLedger, h.flip, h.toast, h.osNotify, h.exists, h.stat]) m.mockReset();
  h.downloadError.current = null;
  h.mtimes = [1000];
  h.ledgerShaFor.mockResolvedValue(undefined);
  h.loadLedger.mockResolvedValue({ entries: {} });
  h.exists.mockResolvedValue(true);
  h.stat.mockResolvedValue({ readonly: false });
  view = render(<BridgeOpHandler />);
});

let view: ReturnType<typeof render>;

describe("whether there is anybody to run an op", () => {
  it("is said once the handler listens, and again when it goes", async () => {
    await waitFor(() => expect(h.ready).toEqual([true]));
    expect(h.listeners.has("bridge://op")).toBe(true);
    view.unmount();
    expect(h.ready).toEqual([true, false]);
  });

  it("an op is named while it runs, and holds the updater; also when it fails", async () => {
    for (const p of [{ op: "restore", sha: "s", destPath: PATH }, { op: "getLatest", sha: "s", destPath: PATH }]) {
      let end: (v: boolean) => void = () => {};
      h.exists.mockResolvedValue(false);
      h.download.mockImplementation(() => new Promise((res, rej) => { end = (ok) => (ok ? res(true) : rej(new Error("no"))); }));
      const asked = op(p);
      await waitFor(() => expect(h.download).toHaveBeenCalled());
      expect(activeBridgeOps()).toEqual([`op-${nextId}`]);
      expect(busyReasons()).toEqual(["The vault is sending or getting files"]);
      end(p.op === "restore");
      await asked;
      await waitFor(() => expect(activeBridgeOps()).toEqual([]));
      expect(busyReasons()).toEqual([]);
      h.download.mockReset();
    }
  });

  it("what the bridge does by itself holds the updater too", async () => {
    await waitFor(() => expect(h.listeners.has("bridge://busy")).toBe(true));
    h.listeners.get("bridge://busy")!({ payload: 2 });
    h.listeners.get("bridge://busy")!({ payload: 1 });
    expect(busyReasons()).toHaveLength(1);
    h.listeners.get("bridge://busy")!({ payload: 0 });
    expect(busyReasons()).toEqual([]);
  });
});

describe("bridge check-in", () => {
  it("sends the version the copy was made from, and records the new one after", async () => {
    h.ledgerShaFor.mockResolvedValue("sha-v7");
    h.checkIn.mockResolvedValue({ id: "ver-9", version_num: 9, sha256: "sha-v9" });

    const r = await op({ op: "checkin", fileId: "f1", path: PATH, comment: null, latestSha: "sha-v7", draft: false });

    expect(h.ledgerShaFor).toHaveBeenCalledWith("vault-1", REL);
    const opts = h.checkIn.mock.calls[0]![3];
    // Without a base the server skips its guard, and an older copy silently
    // becomes the newest version over a teammate's.
    expect(opts.baseSha).toBe("sha-v7");
    expect(opts.latestSha).toBe("sha-v7");
    expect(opts.source).toBe("bridge");
    // Or the next check-in of this file is refused as stale against this one.
    expect(h.ledgerRecord).toHaveBeenCalledWith("vault-1", REL, "sha-v9");
    expect(r).toEqual({ ok: true, versionNum: 9, versionId: "ver-9", savedAgain: false });
  });

  it("sends no base when this computer has no record of the copy", async () => {
    h.checkIn.mockResolvedValue({ id: "ver-2", version_num: 2, sha256: "sha-v2" });
    const r = await op({ op: "checkin", fileId: "f1", path: PATH, comment: "c", latestSha: "sha-v1", draft: false });
    expect(h.checkIn.mock.calls[0]![3].baseSha).toBeNull();
    expect(r.ok).toBe(true);
  });

  it("sends no base for a file that has no version yet", async () => {
    h.ledgerShaFor.mockResolvedValue("sha-of-a-file-that-was-here-before");
    h.checkIn.mockResolvedValue({ id: "ver-1", version_num: 1, sha256: "sha-v1" });
    await op({ op: "checkin", fileId: "f1", path: PATH, comment: null, latestSha: null, draft: true });
    expect(h.checkIn.mock.calls[0]![3].baseSha).toBeNull();
  });

  it("passes the server's refusal on and points at the Helios window", async () => {
    h.ledgerShaFor.mockResolvedValue("sha-v7");
    h.checkIn.mockImplementation(async (_id: string, _b: ArrayBuffer, _c: string | null, o: { onError: (e: Error) => void }) => {
      o.onError(new Error(STALE));
      return null;
    });
    const r = await op({ op: "checkin", fileId: "f1", path: PATH, comment: null, latestSha: "sha-v8", draft: false });
    expect(r).toEqual({ ok: false, error: `${STALE} ${STALE_IN_ADDIN}` });
    expect(h.ledgerRecord).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.stringContaining("frame.SLDPRT"), "error");
  });

  it("leaves a copy that was saved again during the upload out of the ledger and says so", async () => {
    h.mtimes = [1000, 2000];
    h.checkIn.mockResolvedValue({ id: "ver-9", version_num: 9, sha256: "sha-v9" });
    const r = await op({ op: "checkin", fileId: "f1", path: PATH, comment: null, latestSha: "sha-v8", draft: false });
    // Rust reads savedAgain and does not mark the newer edit read-only.
    expect(r).toMatchObject({ ok: true, savedAgain: true });
    expect(h.ledgerRecord).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.stringContaining("saved again"), "error");
  });

  it("reads nothing outside the vault folder", async () => {
    const r = await op({ op: "checkin", fileId: "f1", path: "C:\\Users\\me\\.ssh\\id_rsa", comment: null });
    expect(r.ok).toBe(false);
    expect(h.checkIn).not.toHaveBeenCalled();
  });
});

describe("bridge get latest and restore", () => {
  it("get latest still refuses a writable copy", async () => {
    const r = await op({ op: "getLatest", sha: "sha-v8", destPath: PATH });
    expect(r.ok).toBe(false);
    expect(h.download).not.toHaveBeenCalled();
  });

  it("a restore puts the vault version back over the checked-out copy", async () => {
    // A checked-out copy is writable by definition. Sent as a get latest, the
    // undo of a check-out could never put anything back.
    h.download.mockResolvedValue(true);
    const r = await op({ op: "restore", sha: "sha-v8", destPath: PATH });
    expect(h.download).toHaveBeenCalledWith("sha-v8", PATH, undefined, expect.any(Function));
    expect(h.ledgerRecord).toHaveBeenCalledWith("vault-1", REL, "sha-v8");
    expect(r).toEqual({ ok: true });
  });

  it("a copy saved while the bytes were on their way is not replaced", async () => {
    const said: boolean[] = [];
    h.mtimes = [1000, 1000, 2000];
    h.download.mockImplementation(async (_s: string, _p: string, _sig: unknown, stillOk: () => Promise<boolean>) => {
      said.push(await stillOk(), await stillOk());
      return false;
    });
    expect((await op({ op: "restore", sha: "sha-v8", destPath: PATH })).ok).toBe(false);
    expect(said).toEqual([true, false]);
    expect(h.ledgerRecord).not.toHaveBeenCalled();
  });

  it("a restore writes nothing outside the vault folder", async () => {
    const r = await op({ op: "restore", sha: "sha-v8", destPath: "C:\\Windows\\Start Menu\\x.exe" });
    expect(r.ok).toBe(false);
    expect(h.download).not.toHaveBeenCalled();
  });

  it("says why a download did not land", async () => {
    h.stat.mockResolvedValue({ readonly: true });
    h.download.mockResolvedValue(false);
    h.downloadError.current = new Error("The process cannot access the file because it is being used by another process. (os error 32)");
    const r = await op({ op: "getLatest", sha: "sha-v8", destPath: PATH });
    expect(r).toEqual({ ok: false, error: expect.stringContaining("os error 32") });
    expect(h.ledgerRecord).not.toHaveBeenCalled();
  });
});

describe("what a check-out is told about the copy", () => {
  const key = "chassis/frame.sldprt";
  const ask = () => op({ op: "ledger", path: PATH });

  it("answers with the version this computer last put there", async () => {
    h.loadLedger.mockResolvedValue({ entries: { [key]: { sha256: "sha-v8", recordedAt: "t" } } });
    expect(await ask()).toEqual({ ok: true, sha: "sha-v8" });
    expect(h.loadLedger).toHaveBeenCalledWith("vault-1");
  });

  it("answers nothing for a copy it has no live record of", async () => {
    expect(await ask()).toEqual({ ok: true, sha: null });
    h.loadLedger.mockResolvedValue({ entries: { [key]: { sha256: "sha-v8", recordedAt: "t", away: true } } });
    expect(await ask()).toEqual({ ok: true, sha: null });
    h.loadLedger.mockResolvedValue({ entries: { [key]: { sha256: "sha-v8", recordedAt: "t", deletedAt: "t" } } });
    expect(await ask()).toEqual({ ok: true, sha: null });
  });
});

describe("bridge events", () => {
  it("records the version a check-out found the copy to be", async () => {
    await waitFor(() => expect(h.listeners.has("bridge://ledger")).toBe(true));
    h.listeners.get("bridge://ledger")!({ payload: { path: PATH, sha: "sha-v8" } });
    expect(h.ledgerRecord).toHaveBeenCalledWith("vault-1", REL, "sha-v8");
    h.ledgerRecord.mockClear();
    h.listeners.get("bridge://ledger")!({ payload: { path: "D:\\elsewhere\\x.sldprt", sha: "sha-v8" } });
    expect(h.ledgerRecord).not.toHaveBeenCalled();
  });

  it("has SOLIDWORKS load the newer bytes a check-out fetched", async () => {
    await waitFor(() => expect(h.listeners.has("bridge://sw-flip")).toBe(true));
    const flip = h.listeners.get("bridge://sw-flip")!;
    flip({ payload: { path: PATH, readonly: false, marked: true, reason: "checkin", reload: true } });
    expect(h.flip).toHaveBeenLastCalledWith(PATH, false, { reason: "checkin", reload: true });
    // An older shell sends no reload: in place, as before.
    flip({ payload: { path: PATH, readonly: false, marked: true, reason: "checkin" } });
    expect(h.flip).toHaveBeenLastCalledWith(PATH, false, { reason: "checkin", reload: false });
  });

  it("shows a refusal in Helios, since the task pane does not keep it on screen", async () => {
    await waitFor(() => expect(h.listeners.has("bridge://note")).toBe(true));
    h.listeners.get("bridge://note")!({ payload: { message: "frame.SLDPRT has changes that are not in the vault" } });
    expect(h.toast).toHaveBeenCalledWith("frame.SLDPRT has changes that are not in the vault", "error");
    expect(h.osNotify).toHaveBeenCalledWith("Helios Vault", "frame.SLDPRT has changes that are not in the vault");
  });
});
