/** Files dragged onto a folder of the classic tree: one question, one after the other, one refetch, and what stayed is said. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: {} as Record<string, unknown>, run: vi.fn(), error: null as Error | null, left: null as string | null, toast: vi.fn(), tree: null as null | { onMoveFiles?: (ids: string[], to: string | null) => void } }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({ rpc: async () => ({ data: null, error: null }), from: () => ({}) }), useUser: () => ({ id: "u1" }) }));
vi.mock("../../src/modules/vault/data/useVaultSession", () => ({ useVaultSession: () => h.session }));
vi.mock("../../src/modules/vault/data/useMoveFile", () => ({ useMoveFile: () => ({ run: h.run, loading: false, error: null, get errorRef() { return { current: h.error }; }, get leftRef() { return { current: h.left }; } }) }));
vi.mock("../../src/modules/vault/data/toast", () => ({ toast: h.toast }));
vi.mock("../../src/modules/vault/data/WatchedFilesContext", () => ({ useWatchedFilesContext: () => ({ isWatched: () => false, toggle: () => {} }) }));
vi.mock("../../src/modules/vault/data/vault-files-context", () => ({ useFolderFiles: () => [] }));
vi.mock("../../src/modules/vault/data/useVaultProperties", () => ({ useVaultProperties: () => null }));
vi.mock("../../src/modules/vault/components/FolderTree", async (o) => ({ ...(await o<object>()), FolderTree: (p: never) => { h.tree = p; return null; } }));
vi.mock("../../src/modules/vault/components/FileTable", () => ({ FileTable: () => null }));
vi.mock("../../src/modules/vault/components/BulkActionBar", () => ({ BulkActionBar: () => null }));
vi.mock("../../src/modules/vault/components/RecentActivity", () => ({ RecentActivity: () => null }));
vi.mock("../../src/modules/vault/components/VaultSearch", () => ({ VaultSearch: () => null }));
vi.mock("../../src/modules/vault/components/SwChangesBanner", () => ({ SwChangesBanner: () => null }));
vi.mock("../../src/modules/vault/components/LocalDeleteBanner", () => ({ LocalDeleteBanner: () => null }));
vi.mock("../../src/modules/vault/components/VaultWarningBanner", () => ({ VaultWarningBanner: () => null }));
vi.mock("../../src/modules/vault/components/UnmatchedFilesBanner", () => ({ UnmatchedFilesBanner: () => null }));
vi.mock("../../src/modules/vault/components/SolverOutputNotice", () => ({ SolverOutputNotice: () => null }));
vi.mock("../../src/modules/vault/components/ManualDownloadAll", () => ({ ManualDownloadAll: () => null }));

import { BrowseScreen } from "../../src/modules/vault/screens/BrowseScreen";

const file = (id: string, folder: string | null = null) => ({ id, vault_id: "v1", folder_id: folder, name: `${id}.SLDPRT`, latest_version_id: null, created_at: "x" });
const refetch = vi.fn(), rescan = vi.fn();
const base = (o: Record<string, unknown> = {}) => ({
  user: { id: "u1" }, vault: { id: "v1", name: "CAR1" }, vaultId: "v1", vaults: [{ id: "v1", name: "CAR1" }], vaultsLoading: false,
  perms: { isAdmin: false, canEdit: true, isVaultAdmin: true },
  folders: [{ id: "f1", vault_id: "v1", parent_id: null, name: "Chassis", created_at: "x" }], foldersLoading: false, foldersError: null, refetchFolders: vi.fn(),
  locks: [], locksError: null, refetchLocks: vi.fn(), heliosRoot: null, vaultFolderPath: null, setHeliosRoot: vi.fn(), vaultArchived: false, downloadMode: "manual", autoSyncEnabled: false, leaveOut: null, setSyncBusy: vi.fn(),
  localFiles: [], rootMissing: false, openInSw: new Set(), rescan, allFiles: [file("a"), file("b"), file("c"), file("there", "f1")], allFilesError: null, refetchAllFiles: refetch, refreshFolder: vi.fn(), refreshIds: vi.fn(),
  refetchDeleted: vi.fn(), refetchDeletedFolders: vi.fn(), peopleNames: new Map([["u2", "Ann Lee"]]), holderEmailById: new Map([["u2", "Ann Lee"]]), unmatched: [], blockedSolverOutput: [], autoAdd: {}, refetchAfterAdd: vi.fn(), versionsByFileId: new Map(), ...o,
});
const drop = async (ids: string[], to: string | null) => act(async () => { h.tree!.onMoveFiles!(ids, to); await new Promise((r) => setTimeout(r, 5)); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
beforeEach(() => { h.session = base(); h.run.mockReset(); h.run.mockResolvedValue(true); h.error = null; h.left = null; for (const f of [h.toast, refetch, rescan]) f.mockReset(); });
afterEach(cleanup);

describe("files dragged onto a folder of the tree", () => {
  it("one is moved unasked", async () => {
    render(<BrowseScreen />);
    await drop(["a"], "f1");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.run.mock.calls.map((c) => [c[0].id, c[1]])).toEqual([["a", "f1"]]);
    expect(h.toast.mock.calls).toEqual([["Moved a.SLDPRT to Chassis."]]);
  });
  it("several are asked about, by number and folder, and a no moves nothing", async () => {
    render(<BrowseScreen />);
    await drop(["a", "b", "there"], "f1");
    expect(h.run).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveTextContent("Move 2 files to Chassis, for everyone?");
    fireEvent.click(screen.getByText("Cancel"));
    await settle();
    expect(h.run).not.toHaveBeenCalled();
  });
  it("a yes moves them one after the other, reads the list once, and says what stayed", async () => {
    let at = 0, most = 0;
    h.run.mockImplementation(async () => { most = Math.max(most, ++at); await new Promise((r) => setTimeout(r, 3)); at--; return true; });
    h.session = base({ locks: [{ id: "l", file_id: "b", user_id: "u2", released_at: null }] });
    render(<BrowseScreen />);
    await drop(["a", "b", "c"], "f1");
    fireEvent.click(screen.getByText("Move 3"));
    await settle();
    expect(most).toBe(1);
    expect(h.run.mock.calls.map((c) => c[0].id)).toEqual(["a", "c"]);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(h.toast.mock.calls).toEqual([["Moved 2 files to Chassis. b.SLDPRT stayed: Ann Lee has it checked out.", "error"]]);
  });
  it("none is while who has what is not known", async () => {
    for (const o of [{ locks: null }, { locksError: new Error("x") }]) {
      h.session = base(o);
      render(<BrowseScreen />);
      await drop(["a"], "f1");
      expect(h.run).not.toHaveBeenCalled();
      expect(h.toast.mock.calls.at(-1)![0]).toBe("Nothing was moved. a.SLDPRT stayed: the vault has not said who has it.");
      cleanup();
    }
  });
  it("another vault that was opened meanwhile is not touched", async () => {
    const r = render(<BrowseScreen />);
    await drop(["a", "b"], "f1");
    h.session = base({ vaultId: "v2", vault: { id: "v2", name: "CAR2" } });
    r.rerender(<BrowseScreen />);
    if (screen.queryByText("Move 2")) fireEvent.click(screen.getByText("Move 2"));
    await settle();
    expect(h.run).not.toHaveBeenCalled();
  });
  it("who may not move has no such thing", () => {
    h.session = base({ perms: { isAdmin: false, canEdit: true, isVaultAdmin: false } });
    render(<BrowseScreen />);
    expect(h.tree!.onMoveFiles).toBeUndefined();
  });
});
