import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { __resetPartPreviews, hasPartPreview, needsLightBacking, setRemotePreview, usePartPreview } from "../usePartPreview";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const ROOT = "/Users/x/Helios";
const PATH = `${ROOT}/SDM27/27-SU-A031.SLDPRT`;
const pic = (url = "data:image/png;base64,AA") => ({ url, width: 400, height: 300, kind: "cutout" as const, luma: 120 });
const ready = (sha: string | null = SHA_A, url?: string) => ({ status: "ready", preview: pic(url), sha256: sha });

beforeEach(() => {
  __resetPartPreviews();
  invoke.mockReset();
  localStorage.setItem("helios.vault.localFolder", ROOT);
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("usePartPreview", () => {
  it("asks the native side with the vault folder, the path and the sha", async () => {
    invoke.mockResolvedValue(ready());
    const { result } = renderHook(() => usePartPreview(PATH, SHA_A.toUpperCase(), { size: "thumb" }));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.preview?.width).toBe(400);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("part_preview", { root: ROOT, path: PATH, sha256: SHA_A, size: "thumb" });
  });

  it("shares one request between rows and paints a known file at once", async () => {
    invoke.mockResolvedValue(ready());
    const a = renderHook(() => usePartPreview(PATH, SHA_A));
    const b = renderHook(() => usePartPreview(PATH, SHA_A));
    await waitFor(() => expect(a.result.current.status).toBe("ready"));
    expect(b.result.current.status).toBe("ready");
    const seen: string[] = [];
    renderHook(() => {
      const s = usePartPreview(PATH, SHA_A);
      seen.push(s.status);
      return s;
    });
    expect(seen[0]).toBe("ready");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("does not ask for files that cannot have one", () => {
    const { result } = renderHook(() => usePartPreview(`${ROOT}/SDM27/Upright_V4_ansys.wbpz`, SHA_A));
    expect(result.current.status).toBe("unsupported");
    expect(renderHook(() => usePartPreview(null, null, { name: "a.sldprt" })).result.current.status).toBe("missing");
    expect(renderHook(() => usePartPreview(PATH, SHA_A, { enabled: false })).result.current.status).toBe("loading");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says none when the file holds no picture", async () => {
    invoke.mockResolvedValue({ status: "none", preview: null, sha256: SHA_A });
    const { result } = renderHook(() => usePartPreview(PATH, SHA_A));
    await waitFor(() => expect(result.current.status).toBe("none"));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("never shows a picture of other content under this sha", async () => {
    invoke.mockResolvedValue(ready(SHA_B));
    const { result } = renderHook(() => usePartPreview(PATH, SHA_A));
    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.preview).toBeNull();
  });

  it("drops the old picture when the content changes", async () => {
    invoke.mockImplementation((_c, a: { sha256: string }) =>
      a.sha256 === SHA_A ? Promise.resolve(ready(SHA_A)) : new Promise(() => {}),
    );
    const { result, rerender } = renderHook(({ sha }) => usePartPreview(PATH, sha), { initialProps: { sha: SHA_A } });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ sha: SHA_B });
    expect(result.current).toEqual({ status: "loading", preview: null });
  });

  it("resolves an older version from what this machine has seen", async () => {
    invoke.mockImplementation((c) => Promise.resolve(c === "cached_part_preview" ? ready(SHA_B) : null));
    const { result } = renderHook(() => usePartPreview(null, SHA_B, { name: "a.SLDASM" }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["cached_part_preview"]);
  });

  it("is missing, not failed, when nothing here has the content", async () => {
    invoke.mockResolvedValue(null);
    const { result } = renderHook(() => usePartPreview(null, SHA_B, { name: "a.sldprt" }));
    await waitFor(() => expect(result.current.status).toBe("missing"));
  });

  it("falls back to the cache, then retries, when the file cannot be read", async () => {
    vi.useFakeTimers();
    let locked = true;
    invoke.mockImplementation((c) => {
      if (c === "cached_part_preview") return Promise.resolve(null);
      return locked ? Promise.reject("read: being used by another process") : Promise.resolve(ready());
    });
    const { result } = renderHook(() => usePartPreview(PATH, SHA_A));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(result.current.status).toBe("failed");
    locked = false;
    await act(() => vi.advanceTimersByTimeAsync(4100));
    expect(result.current.status).toBe("ready");
  });

  it("stops retrying a file that stays locked", async () => {
    vi.useFakeTimers();
    invoke.mockImplementation((c) => (c === "part_preview" ? Promise.reject("locked") : Promise.resolve(null)));
    renderHook(() => usePartPreview(PATH, SHA_A));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(invoke.mock.calls.filter((c) => c[0] === "part_preview")).toHaveLength(3);
  });

  it("runs a few at a time and never starts rows that scrolled away", async () => {
    const release: (() => void)[] = [];
    invoke.mockImplementation(
      (_c, a: { sha256: string }) => new Promise((r) => release.push(() => r(ready(a.sha256)))),
    );
    const sha = (i: number) => i.toString(16).padStart(64, "0");
    const rows = Array.from({ length: 200 }, (_, i) =>
      renderHook(() => usePartPreview(`${ROOT}/SDM27/p${i}.sldprt`, sha(i), { size: "thumb" })),
    );
    await act(async () => {});
    expect(invoke).toHaveBeenCalledTimes(4);
    // Scroll on: everything but the last ten rows unmounts.
    rows.slice(0, 190).forEach((r) => r.unmount());
    for (let n = 0; n < 40 && release.length; n++) {
      await act(async () => release.splice(0).forEach((f) => f()));
    }
    expect(rows[199]!.result.current.status).toBe("ready");
    expect(invoke.mock.calls.length).toBeLessThanOrEqual(14);
  });

  it("does nothing useful outside the desktop app and does not throw", async () => {
    invoke.mockImplementation(() => {
      throw new Error("no __TAURI_INTERNALS__");
    });
    const { result, unmount } = renderHook(() => usePartPreview(PATH, SHA_A));
    await waitFor(() => expect(result.current.status).toBe("failed"));
    unmount();
  });

  it("without a vault folder only the cache is asked", async () => {
    localStorage.clear();
    invoke.mockResolvedValue(null);
    const { result } = renderHook(() => usePartPreview(PATH, SHA_A));
    await waitFor(() => expect(result.current.status).toBe("missing"));
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["cached_part_preview"]);
  });
});

describe("helpers", () => {
  it("knows which files can have a picture", () => {
    expect(hasPartPreview("A.SLDPRT")).toBe(true);
    expect(hasPartPreview("a.slddrw")).toBe(true);
    expect(hasPartPreview("a.sldprt.bak")).toBe(false);
    expect(hasPartPreview(null)).toBe(false);
  });
  it("flags parts too dark for the dark stage", () => {
    expect(needsLightBacking({ ...pic(), luma: 30 })).toBe(true);
    expect(needsLightBacking({ ...pic(), luma: 120 })).toBe(false);
    expect(needsLightBacking({ ...pic(), luma: 30, kind: "sheet" })).toBe(false);
  });
});

describe("pictures from the server", () => {
  const native = (kept: unknown = ready()) => invoke.mockImplementation(async (cmd: string) => { if (cmd !== "keep_part_preview") return null; if (kept instanceof Error) throw kept; return kept; });
  const server = (has: Record<string, string | null> = {}, cuts: Record<string, string | null | undefined> = {}) => {
    const kept = vi.fn(async (shas: string[]) => new Map(shas.filter((x) => x in has).map((x) => [x, { png: has[x]!, drawing: false }])));
    const cut = vi.fn(async (x: string) => (x in cuts ? { png: cuts[x] ?? null, drawing: false } : null));
    setRemotePreview({ kept, cut });
    return { kept, cut };
  };
  const ask = (sha: string, o = {}) => renderHook(() => usePartPreview(null, sha, { name: "a.SLDPRT", remote: true, ...o }));

  it("a whole strip is one call, and what is kept is never cut again", async () => {
    native();
    const shas = Array.from({ length: 12 }, (_, i) => String(i % 10).repeat(63) + (i % 2));
    const uniq = [...new Set(shas)];
    const sv = server(Object.fromEntries(uniq.map((x) => [x, "QUJD"])));
    const hooks = uniq.map((x) => ask(x, { size: "thumb" }));
    for (const h of hooks) await waitFor(() => expect(h.result.current.status).toBe("ready"));
    expect(sv.kept).toHaveBeenCalledTimes(1);
    expect(sv.kept.mock.calls[0]![0].sort()).toEqual([...uniq].sort());
    expect(sv.cut).not.toHaveBeenCalled();
  });
  it("the stage and the strip share one picture, even while it waits", async () => {
    native();
    const sv = server({}, { [SHA_A]: "QUJD" });
    const a = ask(SHA_A);
    const b = ask(SHA_A, { size: "thumb" });
    const c = ask(SHA_A);
    for (const h of [a, b, c]) await waitFor(() => expect(h.result.current.status).toBe("ready"));
    expect(sv.kept).toHaveBeenCalledTimes(1);
    expect(sv.cut).toHaveBeenCalledTimes(1);
  });
  it("cuts four at once, and none that was scrolled past", async () => {
    native();
    const open: (() => void)[] = [];
    const cut = vi.fn((_: string) => new Promise<{ png: string; drawing: boolean }>((ok) => open.push(() => ok({ png: "QUJD", drawing: false }))));
    setRemotePreview({ kept: async () => new Map(), cut });
    const hooks = Array.from({ length: 9 }, (_, i) => ask(String(i).repeat(64)));
    await waitFor(() => expect(cut).toHaveBeenCalledTimes(4));
    const running = new Set(cut.mock.calls.map((x) => x[0]));
    hooks.forEach((h, i) => { if (!running.has(String(i).repeat(64))) h.unmount(); });
    act(() => open.splice(0).forEach((f) => f()));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(cut).toHaveBeenCalledTimes(4);
  });
  it("never asks for lists, nor again for what is not known or cannot be kept here", async () => {
    native();
    const sv = server();
    const list = renderHook(() => usePartPreview(null, SHA_A, { name: "a.SLDPRT" }));
    await waitFor(() => expect(list.result.current.status).toBe("missing"));
    const one = ask(SHA_B);
    await waitFor(() => expect(sv.cut).toHaveBeenCalledTimes(1));
    one.unmount();
    ask(SHA_B);
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(sv.cut).toHaveBeenCalledTimes(1);
    expect(sv.kept).toHaveBeenCalledTimes(1);
    native(new Error("no such command"));
    const s2 = server({ [SHA_A]: "QUJD" });
    const x = ask(SHA_A);
    await waitFor(() => expect(s2.kept).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    x.unmount();
    ask(SHA_A);
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(s2.kept).toHaveBeenCalledTimes(1);
  });
  it("starts when someone signs in while a picture is missing", async () => {
    native();
    const { result } = ask(SHA_A);
    await waitFor(() => expect(result.current.status).toBe("missing"));
    act(() => { server({}, { [SHA_A]: null }); });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("keep_part_preview", expect.objectContaining({ png: null })));
  });
});
