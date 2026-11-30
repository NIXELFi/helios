import { useSyncExternalStore } from "react";
import { currentTheme } from "@helios/ui";
import type { AvailablePlugin, MyInstallRow } from "../../modules/marketplace/data/useMarketplace";
import type { ReviewItem } from "../../modules/marketplace/data/useReview";
import { BUNDLED_PLUGINS, type BundledPlugin } from "../../modules/marketplace/bundled";
import type { LoadedPlugin } from "../../modules/marketplace/runtime/loader";
import { launchBundled, launchInstalled, launchPreview } from "../../modules/marketplace/runtime/launch";
import type { CanFn } from "../../modules/org/data/useOrgData";
import { catalogue, fromBundled, say, type Item, type TeamRef } from "./model";

function makeStore<T>(initial: T) {
  let v = initial;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(next: T) {
      if (Object.is(next, v)) return;
      v = next;
      for (const s of [...subs]) s();
    },
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
  };
}
const useStoreOf = <T,>(s: { subscribe: (cb: () => void) => () => void; get: () => T }): T => useSyncExternalStore(s.subscribe, s.get, s.get);

/** What the team's server says. Null: signed out, or not asked yet. */
export interface MarketData {
  available: AvailablePlugin[];
  installed: AvailablePlugin[];
  rows: MyInstallRow[] | null;
  /** One good answer came. Until then an empty list is unknown. */
  loaded: boolean;
  loading: boolean;
  error: string | null;
  loadedAt: Date | null;
  /** Names by account, for authors and reviewers. Empty until it answered. */
  names: ReadonlyMap<string, string>;
  teams: TeamRef[];
  teamById: ReadonlyMap<string, TeamRef>;
  can: CanFn;
  canAnywhere: (cap: string) => boolean;
  capsLoading: boolean;
  /** Reloads both lists; views with their own data watch `token`. */
  refetch: () => void;
  forget: (id: string) => void;
  token: number;
}
export const marketStore = makeStore<MarketData | null>(null);
export const useMarket = (): MarketData | null => useStoreOf(marketStore);

/* ---------- bundled ---------- */

type Manifest = { version?: string; permissions?: string[]; description?: string };
const manifests = makeStore<ReadonlyMap<string, Manifest>>(new Map());
let asked = false;
/** The version a bundled plugin really is, from its own manifest, which ships in the app. */
export function readBundled(): void {
  if (asked) return;
  asked = true;
  for (const b of BUNDLED_PLUGINS)
    void fetch(`${b.baseUrl}/manifest.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
      .then((m) => m && manifests.set(new Map([...manifests.get(), [b.id, m]])))
      .catch(() => {});
}
let memo: { key: readonly unknown[]; items: Item[] } | null = null;
/** Everything there is to show, signed in or not. */
export function itemsOf(m: MarketData | null): Item[] {
  const key = [m?.available, m?.installed, m?.teamById, manifests.get()];
  if (memo && memo.key.every((k, i) => k === key[i])) return memo.items;
  const bundled = BUNDLED_PLUGINS.map((b) => fromBundled(b, manifests.get().get(b.id) ?? null));
  const items = catalogue(m?.available ?? [], m?.installed ?? [], bundled, m?.teamById ?? new Map());
  memo = { key, items };
  return items;
}
export function useItems(): Item[] {
  const m = useMarket();
  useStoreOf(manifests);
  return itemsOf(m);
}

/* ---------- running plugins ---------- */

export interface Session {
  id: string;
  name: string;
  state: "opening" | "running" | "failed";
  plugin: LoadedPlugin | null;
  error: string | null;
  preview: boolean;
  bundled: BundledPlugin | null;
  /** The theme it was told at the start. The protocol has no way to tell it later. */
  theme: "light" | "dark";
  /** Opening again makes a new frame. */
  run: number;
}
const sessions = makeStore<readonly Session[]>([]);
export const useSessions = (): readonly Session[] => useStoreOf(sessions);
export const sessionOf = (id: string): Session | undefined => sessions.get().find((s) => s.id === id);

function put(s: Session) {
  const l = sessions.get();
  sessions.set(l.some((x) => x.id === s.id) ? l.map((x) => (x.id === s.id ? s : x)) : [...l, s]);
}

async function start(s: Omit<Session, "state" | "plugin" | "error" | "theme" | "run">, load: () => Promise<LoadedPlugin>): Promise<void> {
  const run = (sessionOf(s.id)?.run ?? 0) + 1;
  const base: Session = { ...s, state: "opening", plugin: null, error: null, theme: currentTheme() === "dark" ? "dark" : "light", run };
  put(base);
  try {
    const plugin = await load();
    // Closed, or opened again, while it was loading.
    if (sessionOf(s.id)?.run !== run) return;
    put({ ...base, state: "running", plugin });
  } catch (e) {
    if (sessionOf(s.id)?.run === run) put({ ...base, state: "failed", error: say(e) });
  }
}

/** Opens it, unless it is already running. `again` starts it over. */
export function runItem(i: Item, again = false): void {
  const now = sessionOf(i.id);
  if (now && now.state !== "failed" && !again && now.preview === i.preview) return;
  if (i.bundled) void start({ id: i.id, name: i.name, preview: false, bundled: i.bundled }, () => launchBundled(i.bundled!));
  else if (i.plugin && i.installed) void start({ id: i.id, name: i.name, preview: i.preview, bundled: null }, () => launchInstalled(i.plugin!));
}
export function runPreview(r: ReviewItem): void {
  void start({ id: r.pluginId, name: r.manifest.name || r.name, preview: true, bundled: null }, () => launchPreview(r));
}
export function closeSession(id: string): void {
  sessions.set(sessions.get().filter((s) => s.id !== id));
}
/** Signed out: what ran under that account stops. What ships with Helios needs no account. */
export function dropSessions(): void {
  sessions.set(sessions.get().filter((s) => s.bundled));
}
