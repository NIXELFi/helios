import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ v: {} as Record<string, unknown>, invoke: vi.fn(), listeners: [] as (() => void)[] }));
vi.mock("../ctx", () => ({ useBrowser: () => ({ v: h.v, checkOut: vi.fn(), setPlan: vi.fn(), openFile: vi.fn() }) }));
vi.mock("../guards", () => ({ checkOutWhy: () => null }));
vi.mock("../FileInspector", () => ({ MiniOf: () => null }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_: string, f: () => void) => { h.listeners.push(f); return () => {}; } }));

import { SwChanges } from "../SwChanges";
import { useSwDocs } from "../../../modules/vault/data/useSwDocs";

const DOC = { path: "C:/H/V/Corner.SLDASM", dirty: true, readOnly: true, visible: true };
const put = (docs: unknown[]) => {
  h.v = { swDocs: docs, files: [{ id: "a", name: "Corner.SLDASM", folder_id: null, vault_id: "v" }], folders: [], vaultPath: "C:/H/V", states: new Map([["a", { who: "nobody", lock: null }]]), nameOf: () => "Ada" };
};

beforeEach(() => {
  vi.useFakeTimers();
  h.invoke.mockReset();
  h.listeners.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the note about unsaved changes in SolidWorks", () => {
  it("is hidden for these changes, and back for the next ones in the same file", () => {
    put([DOC]);
    const { rerender } = render(<SwChanges />);
    fireEvent.click(screen.getByText("Hide"));
    expect(screen.queryByTestId?.("sw-changes") ?? document.querySelector("[data-t=sw-changes]")).toBeNull();
    // SolidWorks is busy for a moment: still hidden.
    put([]);
    rerender(<SwChanges />);
    act(() => void vi.advanceTimersByTime(8_000));
    put([DOC]);
    rerender(<SwChanges />);
    expect(document.querySelector("[data-t=sw-changes]")).toBeNull();
    // Saved or closed, and changed again later.
    put([]);
    rerender(<SwChanges />);
    act(() => void vi.advanceTimersByTime(21_000));
    put([DOC]);
    rerender(<SwChanges />);
    expect(document.querySelector("[data-t=sw-changes]")).not.toBeNull();
  });
});

describe("what SolidWorks holds", () => {
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  it("is asked when SolidWorks says something, when the window comes back, and now and then", async () => {
    h.invoke.mockResolvedValue([]);
    const { result } = renderHook(() => useSwDocs(true));
    await flush();
    expect(result.current).toEqual([]);
    h.invoke.mockResolvedValue([DOC]);
    h.listeners.forEach((f) => f());
    await flush();
    expect(result.current).toEqual([DOC]);
    h.invoke.mockResolvedValue([]);
    window.dispatchEvent(new Event("focus"));
    await flush();
    expect(result.current).toEqual([]);
    h.invoke.mockResolvedValue([DOC]);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(result.current).toEqual([DOC]);
  });
});
