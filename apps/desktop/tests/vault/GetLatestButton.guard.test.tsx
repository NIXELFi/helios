import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { GetLatestButton } from "../../src/modules/vault/components/RowActions";

// Get Latest on a row whose local copy has un-checked-in edits used to write
// the vault bytes straight over them. It now asks first.
const dlCalls = vi.hoisted(() => [] as string[]);
const dlGuards = vi.hoisted(() => [] as Array<(() => Promise<boolean>) | undefined>);
vi.mock("../../src/modules/vault/data/useDownloadVersion", () => ({
  useDownloadVersion: () => ({
    run: (_sha: string, dest: string, _signal?: unknown, stillOk?: () => Promise<boolean>) => { dlCalls.push(dest); dlGuards.push(stillOk); return Promise.resolve(true); },
    loading: false,
    error: null,
  }),
}));
// What is on disk, and when it was last written.
const disk = vi.hoisted(() => new Map<string, number>());
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: (p: string) => Promise.resolve(disk.has(p)),
  stat: (p: string) => (disk.has(p) ? Promise.resolve({ size: 4, mtime: new Date(disk.get(p)!) }) : Promise.reject(new Error("not found"))),
  readFile: vi.fn(),
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../../src/modules/vault/data/toast", () => ({ toast: (m: string) => { toasts.push(m); } }));
vi.mock("../../src/modules/vault/data/fs-readonly", () => ({
  setReadonly: vi.fn().mockResolvedValue(undefined),
  flipSwReadonly: vi.fn(),
}));
vi.mock("../../src/modules/vault/data/sync-ledger", () => ({ ledgerRecord: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn().mockResolvedValue(null), open: vi.fn() }));

const base = {
  fileId: "f1",
  fileName: "frame.sldprt",
  folderId: null,
  latestSha: "abc",
  vaultRoot: "C:/Vault",
  folders: [],
};

beforeEach(() => { dlCalls.length = 0; dlGuards.length = 0; disk.clear(); toasts.length = 0; });

describe("GetLatestButton overwrite guard", () => {
  it("downloads straight away when the local copy is clean", async () => {
    render(<GetLatestButton {...base} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /get latest/i })); });
    await waitFor(() => expect(dlCalls).toHaveLength(1));
    expect(screen.queryByText(/overwrite your changes/i)).toBeNull();
  });

  it("asks before overwriting local edits, and Keep my copy downloads nothing", async () => {
    render(<GetLatestButton {...base} localModified />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /get latest/i })); });
    expect(screen.getByText(/overwrite your changes to frame\.sldprt/i)).toBeInTheDocument();
    expect(dlCalls).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /keep my copy/i })); });
    expect(dlCalls).toHaveLength(0);
  });

  it("downloads after the user confirms the discard", async () => {
    render(<GetLatestButton {...base} localModified />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /get latest/i })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /discard my changes/i })); });
    await waitFor(() => expect(dlCalls).toEqual(["C:/Vault/frame.sldprt"]));
  });

  it("downloads nothing while the folder scan has not landed (edits cannot be known yet)", async () => {
    // Manual mode shows Download on every row, also before the first scan.
    disk.set("C:/Vault/frame.sldprt", 1000);
    render(<GetLatestButton {...base} variant="manual" scanReady={false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /download/i })); });
    await new Promise((r) => setTimeout(r, 30));
    expect(dlCalls).toHaveLength(0);
    expect(toasts.join(" ")).toMatch(/still scanning/i);
  });

  it("downloads nothing over a file the scan gave no copy for but that IS on disk", async () => {
    disk.set("C:/Vault/frame.sldprt", 1000);
    render(<GetLatestButton {...base} scanReady localSeen={false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /get latest/i })); });
    await waitFor(() => expect(toasts.join(" ")).toMatch(/could not be read/i));
    expect(dlCalls).toHaveLength(0);
  });

  it("a save between the click and the write is seen: the download is told to check right before it lands", async () => {
    disk.set("C:/Vault/frame.sldprt", 1000);
    render(<GetLatestButton {...base} scanReady localSeen />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /get latest/i })); });
    await waitFor(() => expect(dlCalls).toHaveLength(1));
    const guard = dlGuards[0];
    expect(guard).toBeTypeOf("function");
    expect(await guard!()).toBe(true);
    disk.set("C:/Vault/frame.sldprt", 2000); // saved again
    expect(await guard!()).toBe(false);
  });
});
