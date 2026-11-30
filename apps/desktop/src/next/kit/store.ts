import { useCallback, useEffect, useRef, useState } from "react";

/** A view preference on this computer: a size, a fold, an order. Never data. */
export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
export function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota or private mode: the in memory value still holds */
  }
}

/** `useState` that remembers under `key` (null: does not remember). */
export function useStored<T>(key: string | null, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (key ? readStored(key, fallback) : fallback));
  const k = useRef(key);
  useEffect(() => {
    if (k.current === key) return;
    k.current = key;
    setV(key ? readStored(key, fallback) : fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const put = useCallback((next: T) => {
    setV(next);
    if (k.current) writeStored(k.current, next);
  }, []);
  return [v, put];
}

/**
 * Half typed words belong to their object and survive Esc, arrows, modules and
 * relaunch: check-in notes, asks, reasons. Key by object, such as `note:<fileId>`.
 */
const DRAFT = "helios.next.draft.";
const draftSubs = new Map<string, Set<() => void>>();
/** Whose words: on a shared computer the next person never finds, or sends, somebody else's. */
let owner = "";
const keyFor = (key: string): string => `${DRAFT}${owner ? `${owner}:` : ""}${key}`;
export function setDraftOwner(id: string | null | undefined): void {
  const next = id ?? "";
  if (next === owner) return;
  owner = next;
  for (const set of draftSubs.values()) for (const s of set) s();
}
export const readDraft = (key: string): string => readStored<string>(keyFor(key), "");
export function writeDraft(key: string, text: string): void {
  if (text.trim()) writeStored(keyFor(key), text.slice(0, 16_384));
  else {
    try {
      localStorage.removeItem(keyFor(key));
    } catch { /* same */ }
  }
  for (const s of draftSubs.get(key) ?? []) s();
}
export function useDraft(key: string): [string, (v: string) => void] {
  const [v, setV] = useState(() => readDraft(key));
  useEffect(() => {
    setV(readDraft(key));
    const sub = () => setV(readDraft(key));
    const set = draftSubs.get(key) ?? new Set();
    set.add(sub);
    draftSubs.set(key, set);
    return () => void set.delete(sub);
  }, [key]);
  return [v, useCallback((t: string) => { setV(t); writeDraft(key, t); }, [key])];
}
