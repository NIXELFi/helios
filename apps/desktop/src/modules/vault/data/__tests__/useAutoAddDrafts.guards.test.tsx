/**
 * useAutoAddDrafts — the guards added after 2026-12-02. A MATLAB installer
 * downloaded into a vault folder unpacked 1,252 files beside itself, and auto
 * add vaulted 325 of them as drafts. Pointing Helios at another folder to make
 * it stop did not stop it: a pass only ended on a vault switch, and the empty
 * list a folder change leaves behind read as "keep going".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { LocalFile } from "../useLocalFolderScan";

const stat = vi.fn();
vi.mock("@tauri-apps/plugin-fs", () => ({
  stat: (...args: unknown[]) => stat(...args),
}));

vi.mock("../sync-ledger", async (orig) => {
  const real = await orig<typeof import("../sync-ledger")>();
  return { ...real, loadLedger: vi.fn(async () => real.emptyLedger()) };
});

// Each add is held open until the test releases it (or all are released at once).
const addCalls: Array<{ path: string; resolve: () => void }> = [];
let autoRelease = false;
const run = vi.fn(
  (_vault: string, f: LocalFile) =>
    new Promise<{ ok: true; lockAcquired: boolean; alreadyExisted: boolean }>((resolve) => {
      const done = () => resolve({ ok: true, lockAcquired: true, alreadyExisted: false });
      if (autoRelease) done();
      else addCalls.push({ path: f.relativePath, resolve: done });
    }),
);
vi.mock("../useAddLocalFile", () => ({
  useAddLocalFile: () => ({ run, loading: false, error: null }),
}));

import { useAutoAddDrafts, AUTO_ADD_BURST, splitBurst } from "../useAutoAddDrafts";

const ROOT_A = "C:/Users/me/Downloads/VAULT/SDM27";
const ROOT_B = "C:/Users/me/OneDrive/Documents/cad/SDM27";
const lf = (rel: string, root = ROOT_A, sha = `sha-${rel}`): LocalFile => ({
  basename: rel.split("/").pop()!,
  relativePath: rel,
  absolutePath: `${root}/${rel}`,
  sha256: sha,
  sizeBytes: 10,
});
const many = (n: number, dir = "drop", root = ROOT_A) => Array.from({ length: n }, (_, i) => lf(`${dir}/f${i}.csv`, root));
const added = () => run.mock.calls.map((c) => (c[1] as LocalFile).relativePath);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => {
  addCalls.length = 0;
  autoRelease = false;
  run.mockClear();
  stat.mockReset();
  stat.mockResolvedValue({ mtime: new Date(Date.now() - 60_000) });
});

type P = { root: string | null; unmatched: LocalFile[]; enabled?: boolean };
const mount = (initial: P, onAdded = vi.fn()) =>
  renderHook((p: P) => useAutoAddDrafts({ vaultId: "v1" as never, enabled: p.enabled ?? true, root: p.root, unmatched: p.unmatched, onAdded }), { initialProps: initial });

describe("a vault folder change stops auto add", () => {
  it("stops after the in-flight file when the folder changes, even though the list goes empty", async () => {
    const files = many(5);
    const onAdded = vi.fn();
    const { rerender } = mount({ root: ROOT_A, unmatched: files }, onAdded);
    await waitFor(() => expect(addCalls.length).toBe(1));
    // The user points Helios somewhere else to make it stop. The scan of the new
    // folder has not landed, so the session hands over [] (the old code read
    // that as "a snapshot gap, keep going" and added the other four).
    rerender({ root: ROOT_B, unmatched: [] });
    addCalls.shift()!.resolve();
    await settle();
    expect(added()).toEqual(["drop/f0.csv"]);
    expect(addCalls.length).toBe(0);
  });

  it("never adds a file that is not under the current folder", async () => {
    autoRelease = true;
    mount({ root: ROOT_B, unmatched: [lf("a.csv", ROOT_A), lf("b.csv", ROOT_B)] });
    await waitFor(() => expect(added()).toEqual(["b.csv"]));
    await settle();
    expect(added()).toEqual(["b.csv"]);
  });

  it("adds nothing while there is no folder", async () => {
    autoRelease = true;
    mount({ root: null, unmatched: [lf("a.csv")] });
    await settle();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("installer and program files are never added by themselves", () => {
  it("skips the unpacked installer and adds the real part next to it", async () => {
    autoRelease = true;
    const v1 = "Engine/Intake System/SDM27Intake/VRLI/V1";
    mount({
      root: ROOT_A,
      unmatched: [
        lf(`${v1}/matlab_R2026b_Windows.exe`),
        lf(`${v1}/_temp_matlab_R2026b_Windows/bin/win64/libmwCEF.dll`),
        lf(`${v1}/_temp_matlab_R2026b_Windows/bin/win64/cef_locales/lv_NEUTER.pak`),
        lf(`${v1}/base.SLDPRT`),
      ],
    });
    await waitFor(() => expect(added()).toEqual([`${v1}/base.SLDPRT`]));
    await settle();
    expect(added()).toEqual([`${v1}/base.SLDPRT`]);
  });
});

describe("a big batch of new files waits to be asked", () => {
  it("holds more than AUTO_ADD_BURST new files and says how many and where", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 1, "Aero/Drop");
    const { result } = mount({ root: ROOT_A, unmatched: files });
    await waitFor(() => expect(result.current.held?.count).toBe(AUTO_ADD_BURST + 1));
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(result.current.held?.where).toBe("Aero/Drop");
  });

  it("adds exactly AUTO_ADD_BURST without asking", async () => {
    autoRelease = true;
    const { result } = mount({ root: ROOT_A, unmatched: many(AUTO_ADD_BURST) });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(AUTO_ADD_BURST));
    expect(result.current.held).toBeNull();
  });

  it("adds the held files once the user says so", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 5);
    const onAdded = vi.fn();
    const { result } = mount({ root: ROOT_A, unmatched: files }, onAdded);
    await waitFor(() => expect(result.current.held).not.toBeNull());
    act(() => result.current.addHeld());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(files.length));
    expect(result.current.held).toBeNull();
    expect(onAdded).toHaveBeenCalled();
  });

  it("an approval covers only the files it was for, not new ones that turn up after", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 1);
    const { result, rerender } = mount({ root: ROOT_A, unmatched: files });
    await waitFor(() => expect(result.current.held).not.toBeNull());
    act(() => result.current.addHeld());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(files.length));
    // The installer keeps unpacking: a second wave right after the first.
    const wave = many(AUTO_ADD_BURST + 1, "drop2");
    rerender({ root: ROOT_A, unmatched: wave });
    await waitFor(() => expect(result.current.held?.count).toBe(wave.length));
    expect(run).toHaveBeenCalledTimes(files.length);
  });

  it("'not these' leaves them alone for good this session", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 1);
    const { result, rerender } = mount({ root: ROOT_A, unmatched: files });
    await waitFor(() => expect(result.current.held).not.toBeNull());
    act(() => result.current.skipHeld());
    expect(result.current.held).toBeNull();
    rerender({ root: ROOT_A, unmatched: [...files] }); // the next scan
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(result.current.held).toBeNull();
  });

  it("counts what was just added, so a slow trickle is held too", async () => {
    autoRelease = true;
    const first = many(20, "a");
    const { result, rerender } = mount({ root: ROOT_A, unmatched: first });
    await waitFor(() => expect(run).toHaveBeenCalledTimes(20));
    // Ten more a minute later: 30 in the window is over the line.
    rerender({ root: ROOT_A, unmatched: many(10, "b") });
    await waitFor(() => expect(result.current.held?.count).toBe(10));
    expect(run).toHaveBeenCalledTimes(20);
  });

  it("a folder change forgets what was held and what was approved", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 1);
    const { result, rerender } = mount({ root: ROOT_A, unmatched: files });
    await waitFor(() => expect(result.current.held).not.toBeNull());
    rerender({ root: ROOT_B, unmatched: [] });
    await waitFor(() => expect(result.current.held).toBeNull());
  });

  it("turning auto add off forgets what was held", async () => {
    autoRelease = true;
    const files = many(AUTO_ADD_BURST + 1);
    const { result, rerender } = mount({ root: ROOT_A, unmatched: files });
    await waitFor(() => expect(result.current.held).not.toBeNull());
    rerender({ root: ROOT_A, unmatched: files, enabled: false });
    await waitFor(() => expect(result.current.held).toBeNull());
  });
});

describe("splitBurst", () => {
  const c = many(30);
  it("passes everything under the line", () => {
    expect(splitBurst(c.slice(0, 10), new Set(), 0)).toEqual({ go: c.slice(0, 10), held: [] });
  });
  it("holds the unapproved ones over the line, lets approved ones through", () => {
    const all = many(AUTO_ADD_BURST + 6); // 5 approved, 26 new
    const approved = new Set(all.slice(0, 5).map((f) => f.relativePath.toLowerCase()));
    const r = splitBurst(all, approved, 0);
    expect(r.go).toEqual(all.slice(0, 5));
    expect(r.held).toEqual(all.slice(5));
    // Exactly at the line, the new ones go too.
    expect(splitBurst(all.slice(0, AUTO_ADD_BURST + 5), approved, 0).held).toEqual([]);
  });
  it("counts recent adds against the line", () => {
    expect(splitBurst(c.slice(0, 6), new Set(), AUTO_ADD_BURST - 5).held).toHaveLength(6);
  });
});
