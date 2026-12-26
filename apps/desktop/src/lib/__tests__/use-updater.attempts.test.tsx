/* useUpdater records each hand-off to the installer, so a Helios that comes
 * back still on the old version knows the install didn't land (see
 * update-attempts.ts), and takes the record back when the hand-off never
 * happened. */
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const check = vi.fn();
vi.mock("@tauri-apps/plugin-updater", () => ({ check: () => check() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string) => { invoked.push(cmd); return Promise.resolve(); } }));
const invoked: string[] = [];
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "6.7.0" }));

import { useUpdater } from "../use-updater";
import { failedInstallAttempts, recordInstallAttempt } from "../update-attempts";

const update = (downloadAndInstall: () => Promise<void>) => ({
  version: "6.7.1", currentVersion: "6.7.0", body: null, date: null, downloadAndInstall,
});

async function available(dl: () => Promise<void>, more: object = {}) {
  check.mockResolvedValueOnce({ ...update(dl), ...more });
  const r = renderHook(() => useUpdater());
  await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
  expect(r.result.current.state.kind).toBe("available");
  return r;
}

describe("useUpdater install attempts", () => {
  beforeEach(() => { vi.useFakeTimers(); check.mockReset(); });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  it("records the attempt before handing off to the installer", async () => {
    let seenDuringInstall = -1;
    const { result } = await available(async () => {
      seenDuringInstall = failedInstallAttempts("6.7.1", "6.7.0");
    });
    await act(async () => { await result.current.installAndRelaunch(); });
    // On Windows the process exits inside downloadAndInstall, so the record
    // must already be there by then.
    expect(seenDuringInstall).toBe(1);
  });

  it("keeps the window's place first, by Helios's own command", async () => {
    invoked.length = 0;
    let before: string[] = [];
    const { result } = await available(async () => { before = [...invoked]; });
    await act(async () => { await result.current.installAndRelaunch(); });
    expect(before).toContain("keep_window_place");
    expect(invoked.some((c) => c.startsWith("plugin:window-state"))).toBe(false);
  });

  it("takes the record back when the download fails", async () => {
    const { result } = await available(async () => { throw new Error("signature mismatch"); });
    await act(async () => { await result.current.installAndRelaunch(); });
    expect(result.current.state.kind).toBe("offline");
    expect(failedInstallAttempts("6.7.1", "6.7.0")).toBe(0);
  });

  it("forgets the record once the update has landed", async () => {
    recordInstallAttempt("6.7.0", "6.6.2"); // the update we're now running
    check.mockResolvedValueOnce(null);
    const r = renderHook(() => useUpdater());
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(r.result.current.state.kind).toBe("up_to_date");
    expect(localStorage.getItem("helios.updater.installAttempts")).toBeNull();
  });

  it("with `free`, downloads, then installs only once nothing is busy", async () => {
    const download = vi.fn(async () => {});
    const install = vi.fn(async () => {});
    const whole = vi.fn(async () => {});
    const { result } = await available(whole, { download, install });
    let busy = true;
    act(() => void result.current.installAndRelaunch(() => !busy));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(download).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    expect(result.current.state).toMatchObject({ kind: "downloading", waiting: true });
    expect(failedInstallAttempts("6.7.1", "6.7.0")).toBe(0);
    busy = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(install).toHaveBeenCalledTimes(1);
    expect(failedInstallAttempts("6.7.1", "6.7.0")).toBe(1);
    expect(whole).not.toHaveBeenCalled();
  });

  it("asked again while it waits, it goes on", async () => {
    const install = vi.fn(async () => {});
    const { result } = await available(async () => {}, { download: async () => {}, install });
    act(() => void result.current.installAndRelaunch(() => false));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(install).not.toHaveBeenCalled();
    await act(async () => { await result.current.installAndRelaunch(() => false); });
    expect(install).toHaveBeenCalledTimes(1);
  });
});
