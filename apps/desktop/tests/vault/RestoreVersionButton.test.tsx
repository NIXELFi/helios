import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RestoreVersionButton } from "../../src/modules/vault/components/RowActions";

const roCalls = vi.hoisted(() => [] as Array<{ path: string; readonly: boolean }>);
vi.mock("../../src/modules/vault/data/fs-readonly", () => ({
  setReadonly: (path: string, readonly: boolean) => { roCalls.push({ path, readonly }); return Promise.resolve(); },
  flipSwReadonly: vi.fn(),
}));
const dlCalls = vi.hoisted(() => [] as Array<{ sha: string; dest: string }>);
const dlGuards = vi.hoisted(() => [] as Array<(() => Promise<boolean>) | undefined>);
const dlResult = vi.hoisted(() => ({ ok: true }));
vi.mock("../../src/modules/vault/data/useDownloadVersion", () => ({
  useDownloadVersion: () => ({
    run: (sha: string, dest: string, _signal?: unknown, stillOk?: () => Promise<boolean>) => { dlCalls.push({ sha, dest }); dlGuards.push(stillOk); return Promise.resolve(dlResult.ok); },
    loading: false, error: null,
  }),
}));
// What is on disk, and when it was last written.
const disk = vi.hoisted(() => new Map<string, number>());
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: (p: string) => Promise.resolve(disk.has(p)),
  stat: (p: string) => (disk.has(p) ? Promise.resolve({ size: 4, mtime: new Date(disk.get(p)!) }) : Promise.reject(new Error("not found"))),
  readFile: vi.fn(),
}));
const ledgerCalls = vi.hoisted(() => [] as Array<[string, string, string]>);
vi.mock("../../src/modules/vault/data/sync-ledger", () => ({
  ledgerRecord: (v: string, rel: string, sha: string) => { ledgerCalls.push([v, rel, sha]); return Promise.resolve(); },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue("/tmp/fake.sldprt"),
  save: vi.fn().mockResolvedValue("/tmp/picked-save.sldprt"),
}));

let capturedRpc: { name: string; args: any } | null = null;

const RESTORED_ROW = {
  id: "v3", file_id: "f1", version_num: 3, sha256: "sha-old",
  size_bytes: 4, author_id: "u1", comment: "Restored from v2", parent_version_id: "v2", created_at: "2026-06-10",
};

function mockClient(rpcError: any = null): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: (name: string, args: any) => {
      capturedRpc = { name, args };
      return Promise.resolve({ data: rpcError ? null : RESTORED_ROW, error: rpcError });
    },
  } as any;
}

function wrap(client: SupabaseClient, children: React.ReactNode) {
  return <SupabaseAuthProvider client={client}>{children}</SupabaseAuthProvider>;
}

const v2 = {
  id: "v2", file_id: "f1", version_num: 2, sha256: "sha-old",
  size_bytes: 4, author_id: "u1", comment: "older rev", parent_version_id: null, created_at: "2026-01-01",
};

describe("RestoreVersionButton (SW-PDM rollback — non-destructive)", () => {
  beforeEach(() => { capturedRpc = null; ledgerCalls.length = 0; roCalls.length = 0; dlCalls.length = 0; dlGuards.length = 0; disk.clear(); dlResult.ok = true; });

  it("a copy on disk that the scan gave no file for: nothing is restored over it", async () => {
    disk.set("/v/a.bin", 1000);
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} localSeen={false} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(capturedRpc).toBeNull();
    expect(dlCalls).toHaveLength(0);
  });

  it("a save between the confirm and the write is seen: the download checks right before it lands", async () => {
    disk.set("/v/a.bin", 1000);
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} localSeen />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await waitFor(() => expect(dlCalls).toHaveLength(1));
    const guard = dlGuards[0];
    expect(guard).toBeTypeOf("function");
    expect(await guard!()).toBe(true);
    disk.set("/v/a.bin", 2000); // saved again
    expect(await guard!()).toBe(false);
  });

  it("a copy saved after the scan read it: nothing is restored over it", async () => {
    disk.set("/v/a.bin", 1000); // its bytes cannot be shown to be what the scan read
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} localSeen localSha={"b".repeat(64)} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await new Promise((r) => setTimeout(r, 50));
    expect(capturedRpc).toBeNull();
    expect(dlCalls).toHaveLength(0);
  });

  it("says that changes here would be replaced when the copy has not been read yet, and only then", async () => {
    const { unmount } = render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    expect(await screen.findByText(/has not been read yet/i)).toBeInTheDocument();
    unmount();
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} localSeen />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    await screen.findByRole("button", { name: /restore as latest/i });
    expect(screen.queryByText(/has not been read yet/i)).toBeNull();
  });

  it("renders nothing when the version has no sha256", () => {
    const { container } = render(wrap(mockClient(),
      <RestoreVersionButton version={{ ...v2, sha256: "" } as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} />));
    expect(container.querySelector("button")).toBeNull();
  });

  it("confirms first, calls pdm_restore_version, then materializes the restored content read-only", async () => {
    const onDone = vi.fn();
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} onDone={onDone} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    // Nothing happens server-side until the confirm is accepted.
    expect(capturedRpc).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await waitFor(() => expect(capturedRpc?.name).toBe("pdm_restore_version"));
    expect(capturedRpc?.args).toMatchObject({ p_file_id: "f1", p_version_id: "v2" });
    // Local copy gets the restored bytes and goes read-only (the RPC released
    // the lock — this is a check-in, not a check-out).
    await waitFor(() => expect(dlCalls).toContainEqual({ sha: "sha-old", dest: "/v/a.bin" }));
    expect(roCalls).toContainEqual({ path: "/v/a.bin", readonly: true });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("surfaces the RPC error (e.g. no lock held) and offers Retry; no download happens", async () => {
    render(wrap(mockClient({ message: "check the file out first — restoring a version checks in that version's content" }),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    const btn = await screen.findByRole("button", { name: /retry/i });
    expect(btn).toHaveAttribute("title", expect.stringContaining("check the file out"));
    expect(dlCalls).toHaveLength(0);
    expect(roCalls).toHaveLength(0);
  });

  it("still signals done when the local materialization fails (vault row is already correct)", async () => {
    dlResult.ok = false;
    const onDone = vi.fn();
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} onDone={onDone} />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(roCalls).toHaveLength(0); // failed download never flips read-only
  });

  it("records the restored content in the sync ledger when a vaultId is supplied", async () => {
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} vaultId="vault-1" />));
    fireEvent.click(screen.getByRole("button", { name: /^restore$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /restore as latest/i }));
    await waitFor(() => expect(ledgerCalls).toContainEqual(["vault-1", "a.bin", "sha-old"]));
  });

  it("is disabled with the reason as its tooltip when told the user doesn't hold the checkout", () => {
    render(wrap(mockClient(),
      <RestoreVersionButton version={v2 as any} fileId={"f1" as any} fileName="a.bin" folderId={null} vaultRoot="/v" folders={[]} disabledReason="Check the file out first" />));
    const btn = screen.getByRole("button", { name: /^restore$/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Check the file out first");
    fireEvent.click(btn);
    expect(screen.queryByRole("button", { name: /restore as latest/i })).toBeNull();
    expect(capturedRpc).toBeNull();
  });
});
