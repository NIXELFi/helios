import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { loadRecentSessions, loadSessionMeta } from "../../../lib/app-state";
import { labelFromPath, userSessionIdFor } from "../../../lib/load-user-session";
import { readStored, writeStored } from "../../kit";
import { nav } from "../../shell";


/* ---------- files opened here, newest first ---------- */

const KEY = (uid: string) => `helios.next.today.opened.${uid}`;
const LIMIT = 12;
const subs = new Set<() => void>();
let cacheKey = "";
let cache: string[] = [];

function read(uid: string): string[] {
  const k = KEY(uid);
  if (k !== cacheKey) {
    cacheKey = k;
    const v = readStored<unknown>(k, []);
    cache = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  }
  return cache;
}
export function recordOpened(uid: string, fileId: string): void {
  const prev = read(uid);
  if (prev[0] === fileId) return;
  cache = [fileId, ...prev.filter((x) => x !== fileId)].slice(0, LIMIT);
  writeStored(KEY(uid), cache);
  for (const s of subs) s();
}
export function useOpened(uid: string | null): readonly string[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => (uid ? read(uid) : NONE),
    () => NONE,
  );
}
const NONE: readonly string[] = [];

/** The vault file a place points at, whatever else the Vault keeps in it. */
export function placeFile(place: unknown): string | null {
  if (!place || typeof place !== "object") return null;
  const p = place as Record<string, unknown>;
  for (const k of ["fileId", "file"]) if (typeof p[k] === "string" && p[k]) return p[k] as string;
  return null;
}
/** A file that stayed on screen for a moment counts as opened. Arrowing past it does not. */
export function watchOpened(uid: string, restMs = 1500): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  let last: string | null = null;
  const look = () => {
    const c = nav.current();
    const id = c?.module === "vault" ? placeFile(c.place) : null;
    if (id === last) return;
    last = id;
    if (t) clearTimeout(t);
    if (id) t = setTimeout(() => recordOpened(uid, id), restMs);
  };
  const off = nav.subscribe(look);
  return () => {
    off();
    if (t) clearTimeout(t);
  };
}

/* ---------- the day Helios was last open here ---------- */

const dayKey = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function rollDay(stored: { day: string; prev: string | null } | null, today: string): { day: string; prev: string | null } {
  if (!stored || typeof stored.day !== "string") return { day: today, prev: null };
  return stored.day === today ? stored : { day: today, prev: stored.day };
}
/** The calendar day this account last had Helios open on this computer, before today. */
export function usePrevDay(uid: string | null, now: Date): string | null {
  const today = dayKey(now);
  const [prev, set] = useState<string | null>(null);
  useEffect(() => {
    if (!uid) return;
    const k = `helios.next.today.day.${uid}`;
    const next = rollDay(readStored(k, null), today);
    writeStored(k, next);
    set(next.prev);
  }, [uid, today]);
  return prev;
}

/** The log last opened on this computer. */
export function useLastLog(active: boolean): { path: string; name: string } | null {
  const [p, set] = useState<string | null>(null);
  useEffect(() => {
    if (active) set(loadRecentSessions()[0] ?? null);
  }, [active]);
  return useMemo(() => (p ? { path: p, name: loadSessionMeta(userSessionIdFor(p))?.label?.trim() || labelFromPath(p) } : null), [p]);
}
