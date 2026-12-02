import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ mkdir: vi.fn(async () => {}), checkIn: vi.fn(), ledger: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({ mkdir: h.mkdir }));
vi.mock("../../../modules/vault/data/useCheckIn", () => ({ useCheckIn: () => ({ run: h.checkIn }) }));
vi.mock("../../../modules/vault/data/useRecordRefs", () => ({ useRecordRefs: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/useRecordProperties", () => ({ useRecordProperties: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/fs-readonly", () => ({ setReadonly: vi.fn(), flipSwReadonly: vi.fn() }));
vi.mock("../../../modules/vault/data/sync-ledger", () => ({ ledgerShaFor: h.ledger }));
vi.mock("../../../modules/vault/data/local-target", () => ({ localTarget: () => "/v/f", mtimeOf: async () => 1, readArrayBuffer: vi.fn(), recordLedger: vi.fn(), relForCtx: () => "f" }));

import { useCheckInFile } from "../../../modules/vault/data/useCheckInFile";
import { useVaultRoot } from "../services/vaultRoot";

describe("check in over a newer version", () => {
  const src = { bytes: new ArrayBuffer(1), path: "/v/f", mtime: 1, fromWorkingCopy: true };
  const base = async (force?: boolean, over?: string | null) => {
    h.checkIn.mockReset();
    h.ledger.mockResolvedValue("mine");
    const { result } = renderHook(() => useCheckInFile());
    await result.current.send({ fileId: "f", vaultId: "v", fileName: "f" } as never, src, null, force, over);
    return h.checkIn.mock.calls[0]![3].baseSha;
  };
  it("sends the version the answer was about, so a newer one is refused by the server", async () => {
    expect(await base()).toBe("mine");
    expect(await base(true, "seven")).toBe("seven");
    // The classic answer names none: as before.
    expect(await base(true)).toBeNull();
  });
});

describe("the folder of a vault that goes away", () => {
  beforeEach(() => { h.mkdir.mockClear(); localStorage.clear(); });
  const at = (o: object) => ({ path: "/Drive/H/V", root: "/Drive/H", missing: false, files: null as number | null, ledger: {}, lastScan: null, rescan: () => 1, ...o });
  it("is not made again after a scan found it, also when it was chosen in this window", () => {
    const r = renderHook((p: Parameters<typeof useVaultRoot>[0]) => useVaultRoot(p), { initialProps: at({ root: "/old", path: "/old/V" }) });
    r.rerender(at({ files: 12 }));
    expect(r.result.current).toBe("fine");
    r.rerender(at({ missing: true, files: 0 }));
    expect(r.result.current).toBe("gone");
    expect(h.mkdir).not.toHaveBeenCalled();
  });
  it("is made once where it was just chosen and nothing is", async () => {
    const r = renderHook((p: Parameters<typeof useVaultRoot>[0]) => useVaultRoot(p), { initialProps: at({ root: "/old", path: "/old/V" }) });
    const there = { path: "/New/H/V", root: "/New/H" };
    await act(async () => { r.rerender(at({ ...there, missing: true, files: 0 })); });
    expect(h.mkdir).toHaveBeenCalledTimes(1);
  });
});
