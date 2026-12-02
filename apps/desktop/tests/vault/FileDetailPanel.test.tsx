import { describe, it, expect, vi } from "vitest";
import { render, screen, within, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FileDetailPanel } from "../../src/modules/vault/screens/FileDetailPanel";

// The detail panel now renders GetVersionButton per version, which pulls in
// the Tauri dialog/fs plugins. Mock them so rendering never touches a real
// Tauri runtime (the buttons aren't clicked in these tests).
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn().mockResolvedValue(null),
  save: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../src/modules/vault/data/fs-readonly", () => ({
  setReadonly: vi.fn().mockResolvedValue(undefined),
  flipSwReadonly: vi.fn(),
}));
// The panel renders ReferencesPanel (Contains / Where-Used); stub the data
// hooks so this suite's lightweight mock client doesn't need the refs chains.
// ReferencesPanel has its own dedicated test.
vi.mock("../../src/modules/vault/data/useReferences", () => ({
  useContains: () => ({ data: [], loading: false, error: null }),
  useWhereUsed: () => ({ data: [], loading: false, error: null }),
}));
const setRevRun = vi.hoisted(() => vi.fn().mockResolvedValue({ id: "vv1", revision: 1 }));
vi.mock("../../src/modules/vault/data/useSetRevision", () => ({
  useSetRevision: () => ({ run: setRevRun, loading: false, error: null }),
}));
// PropertiesPanel resolves via useFileProperties (parse local / download);
// stub it so this suite's lightweight client isn't driven into a real Tauri path.
vi.mock("../../src/modules/vault/data/useFileProperties", () => ({
  useFileProperties: () => ({ props: [], loading: false }),
}));

function mockClient(versions: any[] = []): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => {
      if (table === "versions") {
        // useVersions: .select().eq().order().range()
        return {
          select: () => ({
            eq: () => ({ order: () => ({ range: (from: number, to: number) => Promise.resolve({ data: versions.slice(from, to + 1), error: null }) }) }),
          }),
        };
      }
      return { select: () => Promise.resolve({ data: [], error: null }) };
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  } as any;
}

const files = [
  { id: "file-1", vault_id: "v1", folder_id: "fl1", name: "frame.sldprt", latest_version_id: null, created_at: "x" },
];

describe("<FileDetailPanel>", () => {
  it("shows the placeholder when no file is selected", () => {
    render(
      <SupabaseAuthProvider client={mockClient()}>
        <FileDetailPanel fileId={null} files={files as any} />
      </SupabaseAuthProvider>,
    );
    expect(screen.getByText(/select a file/i)).toBeInTheDocument();
  });

  it("V13: shows the selected file's NAME in the header", async () => {
    render(
      <SupabaseAuthProvider client={mockClient()}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} />
      </SupabaseAuthProvider>,
    );
    await waitFor(() => expect(screen.getByText("frame.sldprt")).toBeInTheDocument());
  });

  it("shows a Get button per version when a vault folder + folders are provided", async () => {
    const versions = [
      { id: "vv1", file_id: "file-1", version_num: 1, sha256: "s1", size_bytes: 1, author_id: null, comment: "first", parent_version_id: null, created_at: "2026-01-01" },
    ];
    render(
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} vaultRoot="/v" folders={[]} />
      </SupabaseAuthProvider>,
    );
    expect(await screen.findByRole("button", { name: /^get$/i })).toBeInTheDocument();
  });

  it("offers Set Revision to editors and calls the RPC with the file id", async () => {
    setRevRun.mockClear();
    const versions = [
      { id: "vv1", file_id: "file-1", version_num: 1, sha256: "s1", size_bytes: 1, author_id: null, comment: "first", parent_version_id: null, revision: null, created_at: "2026-01-01" },
    ];
    render(
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} vaultRoot="/v" folders={[]} canEdit />
      </SupabaseAuthProvider>,
    );
    const btn = await screen.findByRole("button", { name: /set revision/i });
    fireEvent.click(btn);
    // Set Revision now asks first — nothing is stamped until confirmed.
    expect(setRevRun).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /set revision/i }));
    await waitFor(() => expect(setRevRun).toHaveBeenCalledWith("file-1"));
  });

  it("hides Set Revision when the user cannot edit", async () => {
    const versions = [
      { id: "vv1", file_id: "file-1", version_num: 1, sha256: "s1", size_bytes: 1, author_id: null, comment: "first", parent_version_id: null, revision: null, created_at: "2026-01-01" },
    ];
    render(
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} />
      </SupabaseAuthProvider>,
    );
    await screen.findByRole("button", { name: /^get$/i }).catch(() => null);
    expect(screen.queryByRole("button", { name: /set revision/i })).toBeNull();
  });

  it("disables Restore on old versions when the user is known not to hold the checkout", async () => {
    const versions = [
      { id: "vv2", file_id: "file-1", version_num: 2, sha256: "s2", size_bytes: 1, author_id: null, comment: "second", parent_version_id: "vv1", created_at: "2026-01-02" },
      { id: "vv1", file_id: "file-1", version_num: 1, sha256: "s1", size_bytes: 1, author_id: null, comment: "first", parent_version_id: null, created_at: "2026-01-01" },
    ];
    const { rerender } = render(
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} vaultRoot="/v" folders={[]} canEdit heldByMe={false} vaultId={"v1" as any} />
      </SupabaseAuthProvider>,
    );
    const restore = await screen.findByRole("button", { name: /^restore$/i });
    expect(restore).toBeDisabled();
    expect(restore.getAttribute("title")).toMatch(/check the file out first/i);

    // Holding the checkout (or not knowing) leaves it enabled.
    rerender(
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} vaultRoot="/v" folders={[]} canEdit heldByMe vaultId={"v1" as any} />
      </SupabaseAuthProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /^restore$/i })).toBeEnabled());
  });

  it("disables Restore while my checked-out copy here has changes that are not checked in", async () => {
    // Restore writes the old version over the working copy; edits were never a version.
    const versions = [
      { id: "vv2", file_id: "file-1", version_num: 2, sha256: "s2", size_bytes: 1, author_id: null, comment: "second", parent_version_id: "vv1", created_at: "2026-01-02" },
      { id: "vv1", file_id: "file-1", version_num: 1, sha256: "s1", size_bytes: 1, author_id: null, comment: "first", parent_version_id: null, created_at: "2026-01-01" },
    ];
    const panel = (sha: string) => (
      <SupabaseAuthProvider client={mockClient(versions)}>
        <FileDetailPanel fileId={"file-1" as any} files={files as any} vaultRoot="/v" folders={[]} canEdit heldByMe vaultId={"v1" as any}
          scanReady localFile={{ absolutePath: "/v/frame.sldprt", sha256: sha }} />
      </SupabaseAuthProvider>
    );
    const { rerender } = render(panel("my-edits"));
    const restore = await screen.findByRole("button", { name: /^restore$/i });
    expect(restore).toBeDisabled();
    expect(restore.getAttribute("title")).toMatch(/changes that are not checked in/i);
    fireEvent.click(restore);
    expect(screen.queryByRole("button", { name: /restore as latest/i })).toBeNull();

    // The copy IS the newest version: nothing to lose, Restore works as before.
    rerender(panel("S2"));
    await waitFor(() => expect(screen.getByRole("button", { name: /^restore$/i })).toBeEnabled());
  });

  it("V13: handles a selectedFile that no longer exists in the file list", async () => {
    render(
      <SupabaseAuthProvider client={mockClient()}>
        <FileDetailPanel fileId={"deleted-file" as any} files={files as any} />
      </SupabaseAuthProvider>,
    );
    expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
    // It must NOT show the generic "no versions yet" empty state for a file
    // that simply doesn't exist.
    expect(screen.queryByText(/no versions yet/i)).toBeNull();
  });
});
