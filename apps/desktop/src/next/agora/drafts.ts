import { useEffect, useSyncExternalStore } from "react";
import { useBusy } from "../shell";
import type { AgoraServices } from "./services";

/**
 * What was typed over a ledger line or a part and not saved yet. Kept outside the
 * pane, which goes when another row is picked, together with what the typing
 * started from: a save still sees what somebody else changed in the meantime.
 */
const kept = new Map<string, unknown>();
let rows: ReadonlySet<string> = new Set();
const subs = new Set<() => void>();
const tell = () => { rows = new Set(kept.keys()); for (const s of subs) s(); };
export const lineDraft = (id: number): string => `txn:${id}`;
export const partDraft = (id: string): string => `part:${id}`;

export const draftFor = <T,>(key: string): T | undefined => kept.get(key) as T | undefined;
/** Null lets it go. Only a row that starts or stops having one is told: typing draws no list again. */
export function keepDraft(key: string, d: unknown): void {
  const had = kept.has(key);
  if (d === null) kept.delete(key); else kept.set(key, d);
  if (had !== kept.has(key)) tell();
}
export const resetDrafts = (): void => { kept.clear(); tell(); };
/** The rows with something not saved. */
export const useDrafts = (): ReadonlySet<string> => useSyncExternalStore((cb) => { subs.add(cb); return () => void subs.delete(cb); }, () => rows, () => rows);

/** Quit and an update ask first, whatever is on screen. One whose row is gone goes too. */
export function useDraftsBusy(a: AgoraServices | null): void {
  const all = [...useDrafts()];
  const lines = all.filter((k) => k.startsWith("txn:")).length, parts = all.length - lines;
  useBusy("agora:lines", !lines ? null : lines === 1 ? "A ledger line has changes that are not saved" : `${lines} ledger lines have changes that are not saved`);
  useBusy("agora:parts", !parts ? null : parts === 1 ? "A request has changes that are not saved" : `${parts} requests have changes that are not saved`);
  const txns = a && a.finAt !== null ? a.fin.txns : null, byId = a && a.purAt !== null ? a.byId : null;
  useEffect(() => {
    if (txns) { const there = new Set(txns.map((t) => lineDraft(t.id))); for (const k of [...kept.keys()]) if (k.startsWith("txn:") && !there.has(k)) keepDraft(k, null); }
    if (byId) for (const k of [...kept.keys()]) if (k.startsWith("part:") && !byId.has(k.slice(5))) keepDraft(k, null);
  }, [txns, byId]);
}
