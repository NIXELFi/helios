/** "Look at the disk now" against the real scan hook: thrown away, overlapping and failed scans. */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ scans: [] as { done: (entries: unknown[]) => void }[], auto: true }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((c: string) => (c === "scan_vault_folder" ? new Promise((r) => h.scans.push({ done: (entries) => r({ rootExists: true, entries, openInSw: [] }) })) : Promise.resolve(null))),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ readDir: vi.fn(async () => { throw new Error("no"); }), readFile: vi.fn(), stat: vi.fn(), watch: vi.fn(async () => () => {}) }));

import { useLocalFolderScan } from "../../../modules/vault/data/useLocalFolderScan";
import { useFreshScan, SCAN_PATIENCE_MS } from "../services/freshScan";

const entry = (sha: string) => ({ basename: "f.SLDPRT", relativePath: "f.SLDPRT", absolutePath: "/v/f.SLDPRT", sha256: sha, sizeBytes: 1, readonly: false });
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const end = async (i: number, sha: string) => { await act(async () => { h.scans[i]!.done([entry(sha)]); await new Promise((r) => setTimeout(r, 5)); }); };

async function setup() {
  const r = renderHook(({ paused }: { paused: boolean }) => {
    const s = useLocalFolderScan("/v", { paused });
    return { s, fresh: useFreshScan(s.lastScan, s.refetch, "/v") };
  }, { initialProps: { paused: false } });
  await tick();
  await end(0, "one");
  return r;
}

beforeEach(() => { h.scans.length = 0; });

describe("freshScan", () => {
  it("answers true with what the new scan saw", async () => {
    const r = await setup();
    let ok: boolean | null = null;
    act(() => void r.result.current.fresh().then((v) => (ok = v)));
    await tick();
    expect(ok).toBeNull();
    await end(1, "two");
    await tick();
    expect(ok).toBe(true);
    expect(r.result.current.s.files![0]!.sha256).toBe("two");
  });
  it("a scan that was thrown away is asked again, and never counts", async () => {
    const r = await setup();
    let ok: boolean | null = null;
    act(() => void r.result.current.fresh().then((v) => (ok = v)));
    await tick();
    r.rerender({ paused: true });
    await end(1, "two");
    await tick();
    expect(ok).toBeNull();
    expect(r.result.current.s.files![0]!.sha256).toBe("one");
    expect(h.scans).toHaveLength(3);
    await end(2, "three");
    await tick();
    expect(ok).toBe(true);
    expect(r.result.current.s.files![0]!.sha256).toBe("three");
  });
  it("two calls that overlap are both answered by the later scan, at once", async () => {
    const r = await setup();
    const got: boolean[] = [];
    act(() => void r.result.current.fresh().then((v) => got.push(v)));
    await tick();
    act(() => void r.result.current.fresh().then((v) => got.push(v)));
    await tick();
    // Never two scans of one folder at once (each hashes everything on a cold
    // cache): the later call's scan begins when the running one ends.
    expect(h.scans).toHaveLength(2);
    // The one that was replaced says nothing.
    await end(1, "two");
    expect(got).toEqual([]);
    expect(h.scans).toHaveLength(3);
    await end(2, "three");
    await tick();
    expect(got).toEqual([true, true]);
  });
  it("one that never ends is not a yes", async () => {
    const r = await setup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ok: boolean | null = null;
    act(() => void r.result.current.fresh().then((v) => (ok = v)));
    await act(async () => { await vi.advanceTimersByTimeAsync(SCAN_PATIENCE_MS + 10); });
    vi.useRealTimers();
    expect(ok).toBe(false);
  });
});
