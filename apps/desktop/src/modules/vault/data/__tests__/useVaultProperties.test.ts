/**
 * useVaultProperties — incremental property cache (2026-11-16).
 *
 * The old hook re-pulled every file's properties (a request per 300 files)
 * on each catalog change and never stopped a superseded pull, so one added
 * file into a 3,000-file vault cost ~10 property requests × 4–6 overlapping
 * copies. These tests pin the incremental behaviour.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const inCalls: string[][] = [];
let failNext = false;
/** Set: a request waits for it. */
let gate: Promise<void> | null = null;
const PROPS: Record<string, unknown[] | null> = {};
const client = {
  from: (_t: string) => ({
    select: (_s: string) => ({
      in: async (_c: string, ids: string[]) => {
        inCalls.push(ids);
        if (gate) await gate;
        if (failNext) return { data: null, error: { message: "offline" } };
        return {
          data: ids.map((id) => ({ id, file_id: `f-${id}`, properties: PROPS[id] ?? null })),
          error: null,
        };
      },
    }),
  }),
};
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));

import {
  useVaultProperties,
  useVaultPropertiesState,
  __resetVaultProperties,
  versionIdsToFetch,
  buildPropertiesMap,
  DEBOUNCE_MS,
  MAX_WAIT_MS,
  SW_RECHECK_MS,
  type CachedVersionProps,
} from "../useVaultProperties";

const file = (id: string, vid: string | null, name = `${id}.csv`) =>
  ({ id, latest_version_id: vid, name }) as never;

beforeEach(() => {
  __resetVaultProperties();
  failNext = false;
  gate = null;
  vi.useFakeTimers();
  inCalls.length = 0;
  for (const k of Object.keys(PROPS)) delete PROPS[k];
});
afterEach(() => vi.useRealTimers());

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 10);
  });
}

describe("pure helpers", () => {
  it("fetches uncached ids, and re-checks only SOLIDWORKS files cached as empty", () => {
    const T = 1_000_000_000;
    const cache = new Map<string, CachedVersionProps>([
      ["v1", { fileId: "a", properties: null, checkedAt: T }],
      ["v2", { fileId: "b", properties: null, checkedAt: T }],
      ["v3", { fileId: "c", properties: [{ name: "Material", value: "Al" } as never], checkedAt: T }],
      ["v5", { fileId: "f", properties: null, checkedAt: T }],
    ]);
    const files = [
      file("a", "v1", "a.csv"), file("b", "v2", "b.SLDPRT"), file("c", "v3"),
      file("d", "v4"), file("e", null), file("f", "v5", "f.sldasm"),
    ];
    // Just checked: only the never-cached id.
    expect(versionIdsToFetch(files, cache, T + 1_000)).toEqual(["v4"]);
    // After the recheck window: SOLIDWORKS "none" rows are asked again, the csv is not.
    expect(versionIdsToFetch(files, cache, T + SW_RECHECK_MS)).toEqual(["v2", "v4", "v5"]);
  });

  it("builds the map keyed by the current file id, skipping empty rows", () => {
    const p = [{ name: "Material", value: "Al" }] as never;
    const cache = new Map<string, CachedVersionProps>([
      ["v1", { fileId: "old", properties: p, checkedAt: 0 }],
      ["v2", { fileId: "b", properties: null, checkedAt: 0 }],
    ]);
    const map = buildPropertiesMap([file("a", "v1"), file("b", "v2")], cache);
    expect([...map.keys()]).toEqual(["a"]);
  });
});

describe("useVaultProperties", () => {
  it("only fetches the new file's version after an add", async () => {
    PROPS.v1 = [{ name: "Material", value: "Al" }];
    const { result, rerender } = renderHook(
      (p: { files: never[] }) => useVaultProperties("vault" as never, p.files),
      { initialProps: { files: [file("a", "v1", "a.sldprt"), file("b", "v2")] } },
    );
    await flush();
    expect(inCalls).toEqual([["v1", "v2"]]);
    expect(result.current?.get("a")).toEqual(PROPS.v1);

    inCalls.length = 0;
    rerender({ files: [file("a", "v1", "a.sldprt"), file("b", "v2"), file("c", "v3")] });
    await flush();
    expect(inCalls).toEqual([["v3"]]);
    // The old map stays visible (not reset to null) through the refresh.
    expect(result.current?.get("a")).toEqual(PROPS.v1);
  });

  it("coalesces a burst of catalog changes into one fetch", async () => {
    const { rerender } = renderHook(
      (p: { files: never[] }) => useVaultProperties("vault" as never, p.files),
      { initialProps: { files: [file("a", "v1")] } },
    );
    rerender({ files: [file("a", "v1"), file("b", "v2")] });
    rerender({ files: [file("a", "v1"), file("b", "v2"), file("c", "v3")] });
    await flush();
    expect(inCalls).toEqual([["v1", "v2", "v3"]]);
  });

  it("does not re-ask for a SOLIDWORKS file without properties on every change", async () => {
    const { rerender } = renderHook(
      (p: { files: never[] }) => useVaultProperties("vault" as never, p.files),
      { initialProps: { files: [file("a", "v1", "a.sldprt")] } },
    );
    await flush();
    inCalls.length = 0;
    rerender({ files: [file("a", "v1", "a.sldprt"), file("b", "v2")] });
    await flush();
    expect(inCalls).toEqual([["v2"]]);
  });

  it("still refreshes during a burst that never pauses (max wait)", async () => {
    const { rerender } = renderHook(
      (p: { files: never[] }) => useVaultProperties("vault" as never, p.files),
      { initialProps: { files: [file("a", "v1")] } },
    );
    const files: never[] = [file("a", "v1")];
    for (let i = 2; i < 20; i++) {
      files.push(file(`f${i}`, `v${i}`));
      rerender({ files: [...files] });
      await act(async () => { await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100); });
    }
    // 18 changes × 650 ms ≈ 11.7 s with no pause: at least two refreshes ran.
    expect(inCalls.length).toBeGreaterThanOrEqual(2);
    expect(MAX_WAIT_MS).toBeLessThan(18 * (DEBOUNCE_MS - 100));
  });

  it("resets on a vault switch", async () => {
    PROPS.v1 = [{ name: "Material", value: "Al" }];
    const { result, rerender } = renderHook(
      (p: { vault: string; files: never[] }) => useVaultProperties(p.vault as never, p.files),
      { initialProps: { vault: "A", files: [file("a", "v1")] } },
    );
    await flush();
    expect(result.current?.size).toBe(1);
    rerender({ vault: "B", files: [file("x", "v9")] });
    expect(result.current).toBeNull();
    await flush();
    expect(result.current?.size).toBe(0);
    expect(inCalls.at(-1)).toEqual(["v9"]);
  });
});

describe("one cache for Search, Today and the Vault filter", () => {
  it("a second user of the hook downloads nothing again", async () => {
    PROPS.v1 = [{ name: "Material", value: "Al" }];
    const files = [file("a", "v1")];
    const one = renderHook(() => useVaultProperties("vault" as never, files));
    await flush();
    expect(one.result.current?.get("a")).toEqual(PROPS.v1);
    const two = renderHook(() => useVaultProperties("vault" as never, files));
    await flush();
    expect(two.result.current?.get("a")).toEqual(PROPS.v1);
    expect(inCalls).toEqual([["v1"]]);
  });
  it("two at once share one download", async () => {
    const files = [file("a", "v1")];
    const one = renderHook(() => useVaultProperties("vault" as never, files));
    const two = renderHook(() => useVaultProperties("vault" as never, files));
    await flush();
    expect(inCalls).toEqual([["v1"]]);
    expect(one.result.current?.size).toBe(0);
    expect(two.result.current?.size).toBe(0);
  });
  it("says when the download failed, so nobody waits for it", async () => {
    failNext = true;
    const { result } = renderHook(() => useVaultPropertiesState("vault" as never, [file("a", "v1")]));
    await flush();
    expect(result.current).toEqual({ map: null, failed: true });
  });
  const held = () => { let open = () => {}; gate = new Promise<void>((r) => { open = r; }); return open; };
  it("whoever waits for a download gets it, also when the one who began it is gone", async () => {
    PROPS.v1 = [{ name: "Material", value: "Al" }];
    const files = Array.from({ length: 301 }, (_, i) => file(`f${i}`, `v${i}`));
    const open = held();
    const one = renderHook(() => useVaultProperties("vault" as never, files));
    const two = renderHook(() => useVaultProperties("vault" as never, files));
    await flush();
    expect(inCalls).toHaveLength(1);
    one.unmount();
    open();
    await flush();
    expect(inCalls.map((c) => c.length)).toEqual([300, 1]);
    expect(two.result.current?.get("f1")).toEqual(PROPS.v1);
  });
  it("a failed download is said too when the one who began it is gone", async () => {
    const files = [file("a", "v1")];
    const open = held();
    const one = renderHook(() => useVaultPropertiesState("vault" as never, files));
    const two = renderHook(() => useVaultPropertiesState("vault" as never, files));
    await flush();
    one.unmount();
    failNext = true;
    open();
    await flush();
    expect(two.result.current.failed).toBe(true);
  });
  it("another vault stops the download of the last one", async () => {
    const files = Array.from({ length: 301 }, (_, i) => file(`f${i}`, `v${i}`));
    const open = held();
    const { rerender } = renderHook((p: { vault: string; files: never[] }) => useVaultProperties(p.vault as never, p.files), { initialProps: { vault: "A", files } });
    await flush();
    rerender({ vault: "B", files: [file("x", "v999")] });
    open();
    await flush();
    expect(inCalls.map((c) => c.length)).toEqual([300, 1]);
    expect(inCalls[1]).toEqual(["v999"]);
  });
});
