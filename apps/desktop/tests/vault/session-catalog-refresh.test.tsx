import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BrowseScreen } from "../../src/modules/vault/screens/BrowseScreen";
import { VaultFilesProvider } from "../../src/modules/vault/data/vault-files-context";
import { publishVaultEvent } from "../../src/modules/vault/data/vault-events";
import { useActiveVault } from "../../src/modules/vault/data/useActiveVault";
import type { VaultCursor } from "../../src/modules/vault/data/vault-cursor";

// How the one catalog of a vault window follows other people's check-ins: what
// realtime gives, and what the count probe then asks the server for.

vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: vi.fn().mockResolvedValue([]),
  readFile: vi.fn().mockResolvedValue(new Uint8Array()),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn().mockResolvedValue(null) }));
vi.mock("../../src/modules/vault/data/WatchedFilesContext", () => ({
  useWatchedFilesContext: () => ({ watched: new Set<string>(), isWatched: () => false, watch: () => {}, unwatch: () => {}, toggle: () => {} }),
}));
// The probe is driven by hand: the session's reaction to a moved count is what is tested.
const probe = vi.hoisted(() => ({ onChange: null as null | ((prev: unknown, next: unknown) => void) }));
vi.mock("../../src/modules/vault/data/useVaultCursor", () => ({
  useVaultCursor: (_id: unknown, opts: { onChange: (prev: unknown, next: unknown) => void }) => { probe.onChange = opts.onChange; },
}));

const T = (n: number) => `2026-11-30T10:00:${String(n).padStart(2, "0")}.000000+00:00`;
const embed = (id: string, fileId: string, num: number, at: string) => ({ id, file_id: fileId, version_num: num, sha256: `sha-${id}`, size_bytes: 1, author_id: "u2", comment: null, parent_version_id: null, revision: null, created_at: at });

interface Call { m: string; args: unknown[] }
let serverFiles: Array<Record<string, unknown>>;
let serverVersions: Array<{ id: string; file_id: string; created_at: string }>;
let queries: Array<{ table: string; calls: Call[] }>;

/** A stand-in for the server: every builder method is recorded, the await answers. */
function client(): SupabaseClient {
  const answer = (table: string, calls: Call[]) => {
    const has = (m: string) => calls.some((c) => c.m === m);
    const arg = (m: string) => calls.find((c) => c.m === m)?.args;
    const range = arg("range") as [number, number] | undefined;
    const page = <R,>(rows: R[]) => (range ? rows.slice(range[0], range[1] + 1) : rows);
    if (table === "vaults") return { data: [{ id: "v1", name: "sdm26", created_at: "x", created_by: "u1" }], error: null };
    if (table === "folders") return { data: has("not") ? [] : page([{ id: "fo1", vault_id: "v1", parent_id: null, name: "chassis", created_at: "x" }]), error: null };
    if (table === "files") {
      if (has("not")) return { data: [], error: null };
      const ids = arg("in")?.[1] as string[] | undefined;
      return { data: page(ids ? serverFiles.filter((f) => ids.includes(f.id as string)) : serverFiles), error: null };
    }
    if (table === "versions" && (has("gt") || has("gte"))) {
      const since = (arg("gte") ?? arg("gt"))![1] as string;
      const rows = serverVersions.filter((v) => (has("gte") ? v.created_at >= since : v.created_at > since));
      return { data: [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)), error: null };
    }
    if (table === "locks" && has("insert")) return { data: { id: "l1", file_id: "fa", user_id: "u1", acquired_at: T(40), released_at: null, force_released_by: null }, error: null };
    if (has("maybeSingle")) return { data: null, error: null };
    return { data: [], error: null };
  };
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1", email: "u1@x.com" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    // An editor: the row actions show.
    rpc: (name: string) => Promise.resolve({ data: name === "pdm_can_edit_in" ? true : name === "pdm_is_admin" ? false : null, error: null }),
    from: (table: string) => {
      const calls: Call[] = [];
      queries.push({ table, calls });
      const node: any = new Proxy({}, {
        get: (_t, m: string) => {
          if (m === "then") return (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(answer(table, calls)).then(ok, no);
          return (...args: unknown[]) => { calls.push({ m, args }); return node; };
        },
      });
      return node;
    },
  } as unknown as SupabaseClient;
}

const has = (q: { calls: Call[] }, m: string) => q.calls.some((c) => c.m === m);
/** Full catalog pulls: the first page of a files read that names no ids and is not the Deleted list. */
const catalogPulls = () => queries.filter((q) => q.table === "files" && !has(q, "in") && !has(q, "not") && q.calls.some((c) => c.m === "range" && c.args[0] === 0)).length;
const idReads = () => queries.filter((q) => q.table === "files" && has(q, "in") && q.calls.some((c) => c.m === "range" && c.args[0] === 0)).map((q) => q.calls.find((c) => c.m === "in")!.args[1]);

/** As VaultHome does it: the catalog is of the active vault, known once the vault list is in. */
function Tree() {
  const { activeVaultId } = useActiveVault();
  return (
    <VaultFilesProvider vaultId={activeVaultId ?? undefined}>
      <BrowseScreen />
    </VaultFilesProvider>
  );
}

async function mount() {
  render(
    <SupabaseAuthProvider client={client()}>
      <Tree />
    </SupabaseAuthProvider>,
  );
  await waitFor(() => expect(screen.getAllByText("sdm26").length).toBeGreaterThan(0));
  await waitFor(() => expect(catalogPulls()).toBeGreaterThan(0));
  await waitFor(() => expect(probe.onChange).not.toBeNull());
  // Let the first catalog land in state.
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
}
const cursor = (versions: number, liveFiles = 1): VaultCursor => ({ liveFiles, versions, liveFolders: 1, activeLocks: 0 });

describe("the vault catalog and other people's check-ins", () => {
  beforeEach(() => {
    queries = [];
    probe.onChange = null;
    serverVersions = [{ id: "a1", file_id: "fa", created_at: T(10) }];
    serverFiles = [{ id: "fa", vault_id: "v1", folder_id: "fo1", name: "frame.sldprt", latest_version_id: "a1", created_at: "x", deleted_at: null, latest: embed("a1", "fa", 1, T(10)) }];
  });

  it("a check-in that realtime delivered does not make the next probe pull the whole catalog again", async () => {
    await mount();
    const pulls = catalogPulls();
    // A teammate checks in v2 of the frame. Realtime patches the row.
    serverVersions.push({ id: "a2", file_id: "fa", created_at: T(20) });
    serverFiles = [{ ...serverFiles[0]!, latest_version_id: "a2", latest: embed("a2", "fa", 2, T(20)) }];
    await act(async () => {
      publishVaultEvent("v1", "versions", { eventType: "INSERT", new: { ...embed("a2", "fa", 2, T(20)), properties: null }, old: null });
      await new Promise((r) => setTimeout(r, 20));
    });
    // The probe then sees one more version.
    await act(async () => {
      probe.onChange!(cursor(1), cursor(2));
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(catalogPulls()).toBe(pulls);
    expect(idReads()).toEqual([]);
    // It did ask which versions are new, for this vault only.
    const delta = queries.find((q) => q.table === "versions" && (has(q, "gt") || has(q, "gte")));
    expect(delta).toBeDefined();
    expect(delta!.calls).toContainEqual({ m: "eq", args: ["files.vault_id", "v1"] });
  });

  it("a check-in that realtime missed is re-read by id, not with the whole catalog", async () => {
    await mount();
    const pulls = catalogPulls();
    serverVersions.push({ id: "a2", file_id: "fa", created_at: T(20) });
    serverFiles = [{ ...serverFiles[0]!, latest_version_id: "a2", latest: embed("a2", "fa", 2, T(20)) }];
    await act(async () => {
      probe.onChange!(cursor(1), cursor(2));
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(idReads()).toEqual([["fa"]]);
    expect(catalogPulls()).toBe(pulls);
  });

  it("a teammate's first check-in of a draft arrives as a bare row and is re-read, so it has its version", async () => {
    await mount();
    const pulls = catalogPulls();
    // The draft and its v1 were hidden from me. Publishing it changes no count:
    // all I get is the files UPDATE, which carries no version.
    const bare = { id: "fb", vault_id: "v1", folder_id: "fo1", name: "new-part.sldprt", latest_version_id: "b1", created_at: "x", deleted_at: null, published_at: T(30) };
    serverFiles = [...serverFiles, { ...bare, latest: embed("b1", "fb", 1, T(5)) }];
    act(() => {
      publishVaultEvent("v1", "files", { eventType: "UPDATE", new: bare, old: { id: "fb" } });
      publishVaultEvent("v1", "files", { eventType: "UPDATE", new: bare, old: { id: "fb" } });
    });
    // One read for the one file, and no catalog pull.
    await waitFor(() => expect(idReads()).toEqual([["fb"]]), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(idReads()).toEqual([["fb"]]);
    expect(catalogPulls()).toBe(pulls);
  });

  it("a row Check Out re-reads that one row, not every page of the catalog", async () => {
    await mount();
    // Into the folder that holds the file ("chassis" shows in the tree and as a row).
    fireEvent.click(screen.getAllByText("chassis")[0]!);
    const btn = await screen.findByRole("button", { name: /^check out$/i });
    const pulls = catalogPulls();
    await act(async () => {
      fireEvent.click(btn);
      await new Promise((r) => setTimeout(r, 500));
    });
    expect(queries.some((q) => q.table === "locks" && has(q, "insert"))).toBe(true);
    expect(idReads()).toEqual([["fa"]]);
    expect(catalogPulls()).toBe(pulls);
  });
});
