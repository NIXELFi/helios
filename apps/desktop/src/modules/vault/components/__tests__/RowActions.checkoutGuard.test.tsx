/**
 * Regression for H-9: a second click while the where-used read is out must not
 * fire a concurrent check-out (duplicate lock RPC).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Tauri shims (RowActions imports them at module load).
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("../../data/fs-readonly", () => ({ setReadonly: vi.fn(), flipSwReadonly: vi.fn() }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}) }));

// acquireLock.run — the call we must ensure fires AT MOST once per checkout.
const acquireRun = vi.fn();
vi.mock("../../data/useAcquireLock", () => ({
  useAcquireLock: () => ({ run: acquireRun, loading: false, error: null }),
}));
vi.mock("../../data/useReleaseLock", () => ({ useReleaseLock: () => ({ run: vi.fn(), loading: false, error: null }) }));
vi.mock("../../data/useCheckIn", () => ({ useCheckIn: () => ({ run: vi.fn(), loading: false, error: null }) }));
vi.mock("../../data/useDeleteFile", () => ({ useDeleteFile: () => ({ run: vi.fn(), loading: false, error: null }) }));
vi.mock("../../data/useDownloadVersion", () => ({ useDownloadVersion: () => ({ run: vi.fn(), loading: false, error: null }) }));
vi.mock("../../data/useRecordRefs", () => ({ useRecordRefs: () => ({ run: vi.fn() }) }));
vi.mock("../../data/useRecordProperties", () => ({ useRecordProperties: () => ({ run: vi.fn() }) }));
vi.mock("../../data/useRestoreVersion", () => ({ useRestoreVersion: () => ({ run: vi.fn(), loading: false, error: null }) }));

const toast = vi.hoisted(() => vi.fn());
vi.mock("../../data/toast", () => ({ toast }));
vi.mock("../../data/useReferences", () => ({ fetchWhereUsed: vi.fn().mockResolvedValue([{ id: "p1" }]) }));
vi.mock("../../data/whereUsedWarning", () => ({
  whereUsedWarning: () => ({ message: "Used by 1 assembly." }),
}));

import { CheckOutButton } from "../RowActions";

beforeEach(() => {
  acquireRun.mockReset();
  acquireRun.mockResolvedValue(null); // null = no lock acquired; we only count calls
});

describe("CheckOutButton re-click guard (H-9)", () => {
  it("says where the file is used, asks nothing, and checks out once", async () => {
    render(<CheckOutButton fileId="f1" fileName="frame.SLDPRT" />);
    const btn = screen.getByRole("button", { name: "Check Out" }) as HTMLButtonElement;
    fireEvent.click(btn);
    // The where-used read is still out: the button is held, a second click is nothing.
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    await waitFor(() => expect(acquireRun).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledWith("Used by 1 assembly.", "info");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(btn.disabled).toBe(false));
    expect(acquireRun).toHaveBeenCalledTimes(1);
  });
});
