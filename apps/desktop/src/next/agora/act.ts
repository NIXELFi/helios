import { useSyncExternalStore } from "react";
import { announce, dropNote, isUnreached, stackNote, type NotePart, type NoteSpec } from "../kit";
import { agoraNow } from "./services";

/**
 * Writes. A key is busy until the server answered and the lists were read again,
 * so money is never shown as saved before it is. One flight per key. The result
 * prints in one note at the foot of the list.
 */
interface State { saving: ReadonlyMap<string, string>; note: (NoteSpec & { id: number }) | null }
let state: State = { saving: new Map(), note: null };
const subs = new Set<() => void>();
const put = (p: Partial<State>) => {
  state = { ...state, ...p };
  for (const s of subs) s();
};
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export const useSaving = (): ReadonlyMap<string, string> => useSyncExternalStore(sub, () => state.saving, () => state.saving);
export const useAgoraNote = () => useSyncExternalStore(sub, () => state.note, () => null);
export const savingNow = (key: string): boolean => state.saving.has(key);

let seq = 1;
export function say(text: string, tone: "plain" | "error" = "plain", action?: NoteSpec["action"]): void {
  if (!text) return;
  const id = seq++;
  // A plain sentence goes on top of an Undo or an error; they stay.
  put({ note: stackNote(state.note, { id, text, tone, action }) });
  announce(text);
  // A plain sentence leaves by itself, like everywhere else. An error or anything that can be undone stays.
  clearTimeout(leaving);
  if (tone === "plain" && !action) leaving = setTimeout(() => { if (state.note?.id === id) dropAgoraNote("top"); }, 9000);
}
let leaving: ReturnType<typeof setTimeout> | undefined;
export const clearNote = (): void => put({ note: null });
/** The bar's Dismiss: the top note goes and the one under it comes back, or `"under"` takes only that one. */
export const dropAgoraNote = (which?: NotePart): void => put({ note: dropNote(state.note, which) });
/** The shape the shipped hooks take. */
export const flash = (msg: string, error = false): void => say(msg, error ? "error" : "plain");

const raw = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));
/** A refusal of ours: printed as it is, whatever words it holds. */
export class Refused extends Error {}
/** No answer to a write: it may have landed all the same. */
export const LOST = "No answer from the server. It may or may not have gone. Look before you send it again.";
export const isLost = (e: unknown): boolean => !(e instanceof Refused) && (isUnreached(raw(e)) || /\b50[24]\b|gateway|timed out/i.test(raw(e)));

/** For a read that failed. Nothing is said about what was or was not changed. */
export const errText = (e: unknown): string => {
  const m = raw(e);
  if (e instanceof Refused) return m;
  if (/jwt expired|invalid jwt/i.test(m)) return "Your sign in ran out. Sign in again.";
  return isUnreached(m) ? "No answer from the server." : m ? m[0]!.toUpperCase() + m.slice(1) : "That did not work.";
};
/** For a write that failed: a refusal says why, a lost answer says that nobody knows. */
export const writeText = (e: unknown): string => (isLost(e) ? LOST : errText(e));

/** Forget everything (sign out). */
export function resetAct(): void {
  put({ saving: new Map(), note: null });
}

export interface ActOptions { done?: string | null; undo?: { label: string; run: () => void }; what?: string; quiet?: boolean }

/** Returns true when it landed, or the sentence that says why not. */
export async function act(keys: string | readonly string[], fn: () => Promise<unknown>, o: ActOptions = {}): Promise<true | string> {
  const ks = typeof keys === "string" ? [keys] : keys;
  if (ks.some((k) => state.saving.has(k))) return "It is being saved.";
  put({ saving: new Map([...state.saving, ...ks.map((k) => [k, o.what ?? "Saving"] as const)]), note: o.quiet ? state.note : null });
  try {
    await fn();
    await agoraNow()?.reload();
    if (o.done) say(o.done, "plain", o.undo);
    return true;
  } catch (e) {
    const m = writeText(e);
    // Part of it may have landed: the list says the truth.
    await agoraNow()?.reload();
    if (!o.quiet) say(m, "error");
    return m;
  } finally {
    const next = new Map(state.saving);
    for (const k of ks) next.delete(k);
    put({ saving: next });
  }
}

export function copyWord(text: string): void {
  if (!navigator.clipboard) { say("The clipboard is not available.", "error"); return; }
  navigator.clipboard.writeText(text).then(() => say("Copied."), () => say("The clipboard is not available.", "error"));
}
