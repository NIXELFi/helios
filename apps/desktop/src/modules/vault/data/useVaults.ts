import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import type { QueryResult, Vault } from "./types";

// Every vault list in this window refetches when a vault row changes here
// (e.g. archiving in Settings must reach the Browse screen at once).
const vaultChangeListeners = new Set<() => void>();
export function notifyVaultsChanged(): void {
  for (const l of vaultChangeListeners) l();
}

export const RETRY_MS = 15_000;
/** Coming back to the window asks again at most this often. */
export const FOCUS_MIN_MS = 60_000;
const BACKGROUND_MS = 10 * 60_000;

interface Snapshot { data: Vault[] | null; loading: boolean; error: Error | null }

/**
 * ONE list per client, shared by every useVaults in the window. Each caller
 * used to keep its own copy with its own focus listener: about five mounted at
 * once, so every alt-tab back from SOLIDWORKS sent five identical requests and
 * re-rendered each caller with a new array that held the same four rows.
 */
class VaultList {
  private snap: Snapshot = { data: null, loading: true, error: null };
  private subs = new Set<() => void>();
  private users = 0;
  private uid: string | null = null;
  // Whose list `data` is (null: read before the session was known, with the
  // same client). A failed read keeps it: the vaults did not go away.
  private listOf: string | null | undefined = undefined;
  private running = false;
  private seq = 0;
  private startedAt = 0;
  private again = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private every: ReturnType<typeof setInterval> | null = null;
  private lastFocus = 0;

  constructor(private client: { from: (table: string) => any }) {}

  get = (): Snapshot => this.snap;

  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => { this.subs.delete(cb); };
  };

  private set(next: Partial<Snapshot>): void {
    const s = { ...this.snap, ...next };
    if (s.data === this.snap.data && s.loading === this.snap.loading && s.error === this.snap.error) return;
    this.snap = s;
    for (const cb of Array.from(this.subs)) cb();
  }

  /** Ask now. A request already out answers for this one too, then one more
   *  goes: what changed may have missed the one in flight. One that hangs (a
   *  dead socket after a network change) is not waited for. */
  refetch = (): void => {
    if (this.running && Date.now() - this.startedAt < RETRY_MS) { this.again = true; return; }
    void this.read();
  };

  private async read(): Promise<void> {
    this.running = true;
    const n = ++this.seq;
    this.startedAt = Date.now();
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    const uid = this.uid;
    // Only a list with nothing to show reads as loading: a refresh of the same
    // rows must not re-render every caller twice.
    this.set({ loading: this.snap.data === null, error: null });
    let rows: Vault[] | null = null;
    let err: unknown = null;
    try {
      const res = await this.client.from("vaults").select("*");
      rows = res.data ?? [];
      err = res.error ?? null;
    } catch (e) {
      err = e;
    }
    if (n !== this.seq) return; // a later request took over
    this.running = false;
    // The user changed, or nobody listens any more: this answer is for neither.
    if (uid !== this.uid || this.users === 0) {
      this.again = false;
      if (this.users > 0) void this.read();
      return;
    }
    if (err) {
      const e = err as { message?: unknown };
      this.set({
        error: err instanceof Error ? err : new Error(String(e.message ?? err)),
        data: this.listOf === uid || this.listOf === null ? this.snap.data : null,
        loading: false,
      });
      // It could not be read: asked again on its own, not only when somebody looks.
      this.retry = setTimeout(() => { this.retry = null; this.refetch(); }, RETRY_MS);
    } else {
      this.listOf = uid;
      const same = this.snap.data !== null && JSON.stringify(this.snap.data) === JSON.stringify(rows);
      this.set({ data: same ? this.snap.data : rows, loading: false, error: null });
    }
    if (this.again) { this.again = false; void this.read(); }
  }

  // Other computers learn about a vault change (e.g. an admin archiving last
  // year's car, which stops their auto-sync) when Helios regains focus or
  // every 10 minutes: Helios often runs in the tray for days. One tiny query.
  private onFocus = (): void => {
    const now = Date.now();
    if (this.lastFocus !== 0 && now - this.lastFocus < FOCUS_MIN_MS) return;
    this.lastFocus = now;
    this.refetch();
  };

  /** One caller mounted, as this user. Returns its unmount. */
  use(uid: string | null): () => void {
    const first = this.users === 0;
    this.users += 1;
    const switched = uid !== this.uid;
    this.uid = uid;
    // Another person's list is never shown, not even while theirs loads. A list
    // read before the session was announced stays up meanwhile (this store
    // publishes at once, and blanking it made the whole Vault flash), unless it
    // is empty: signed out, "no vaults" is not an answer about the person.
    const others = typeof this.listOf === "string" && this.listOf !== uid;
    const nobodys = this.listOf === null && uid !== null && this.snap.data?.length === 0;
    if (others || nobodys) {
      this.listOf = undefined;
      this.set({ data: null, loading: true, error: null });
    }
    if (first) {
      vaultChangeListeners.add(this.refetch);
      window.addEventListener("focus", this.onFocus);
      window.addEventListener("online", this.refetch);
      this.every = setInterval(this.refetch, BACKGROUND_MS);
    }
    if (first || switched) this.refetch();
    return () => {
      this.users -= 1;
      if (this.users > 0) return;
      vaultChangeListeners.delete(this.refetch);
      window.removeEventListener("focus", this.onFocus);
      window.removeEventListener("online", this.refetch);
      if (this.every) { clearInterval(this.every); this.every = null; }
      if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    };
  }
}

const lists = new WeakMap<object, VaultList>();
function listFor(client: object): VaultList {
  let l = lists.get(client);
  if (!l) {
    l = new VaultList(client as { from: (table: string) => any });
    lists.set(client, l);
  }
  return l;
}

export function useVaults(): QueryResult<Vault[]> {
  const client = useSupabaseClient();
  const uid = useUser()?.id ?? null;
  const list = listFor(client);
  const snap = useSyncExternalStore(list.subscribe, list.get);
  useEffect(() => list.use(uid), [list, uid]);
  return useMemo(() => ({ ...snap, refetch: list.refetch }), [snap, list]);
}
