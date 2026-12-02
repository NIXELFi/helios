import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
import { Icon } from "./Icon";
import { Command } from "./Button";
import { announce } from "./scope";
import type { ToastStore, ToastItem } from "../../lib/toast";

export interface NoteSpec {
  text: ReactNode;
  /** Spoken to a screen reader when `text` is not a string. */
  say?: string;
  tone?: "plain" | "error";
  action?: { label: string; run: () => void; keep?: boolean; busy?: boolean; why?: string | null };
  /** It failed because the server did not answer: gone when it answers again. */
  server?: boolean;
  /** Is the action still possible? Asked when things change; false takes the note away. */
  still?: () => boolean;
  /** An Undo or an error a plain sentence came over: it stays, drawn above, and is back alone when the sentence goes. */
  under?: NoteSpec;
}

/** A note that waits for the person: it can undo something, or it says what went wrong. */
export const noteStays = (n: NoteSpec): boolean => !!n.action || n.tone === "error";
/** The next note on screen. A plain sentence never pushes out one that stays: it goes on top of it. */
export function stackNote<T extends NoteSpec>(prev: T | null, next: T): T {
  if (!prev || noteStays(next)) return next;
  const held = noteStays(prev) ? { ...prev, under: undefined } : prev.under;
  return held ? { ...next, under: held } : next;
}
/** The top note, or the Undo or error held under it. */
export type NotePart = "top" | "under";
/** Nothing named: every note goes. `"top"`: the top one goes and the one under it comes back. `"under"`: only that one goes. */
export function dropNote<T extends NoteSpec>(n: T | null, which?: NotePart): T | null {
  if (!n || !which) return null;
  if (which === "under") return { ...n, under: undefined };
  return (n.under as T | undefined) ?? null;
}
/** The Undo a key presses: the one on the note, or the one held under a plain sentence. */
export function undoOf(n: NoteSpec | null, label: RegExp = /^Undo/): { run: () => void; which: NotePart } | null {
  if (n?.action && label.test(n.action.label)) return { run: n.action.run, which: "top" };
  if (n?.under?.action && label.test(n.under.action.label)) return { run: n.under.action.run, which: "under" };
  return null;
}
/** Ctrl+Z on a note: takes the Undo off the screen first, so it can never run twice, then runs it. False when there is none. */
export function pressUndo(n: NoteSpec | null, clear: (which?: NotePart) => void, label?: RegExp): boolean {
  const u = undoOf(n, label);
  if (!u) return false;
  clear(u.which);
  u.run();
  return true;
}

/** Long enough to read, then out of the way. Anything that can be undone, or went wrong, stays. */
const PLAIN_MS = 9000;

/** One per pane. A new one replaces the last, except that a plain sentence goes on top of an Undo or an error, which stay. A plain sentence leaves by itself. */
export function useNote() {
  const [note, setNote] = useState<(NoteSpec & { id: number }) | null>(null);
  const id = note?.id;
  const stays = !note || noteStays(note);
  useEffect(() => {
    if (stays) return;
    const t = setTimeout(() => setNote((n) => (n?.id === id ? dropNote(n, "top") : n)), PLAIN_MS);
    return () => clearTimeout(t);
  }, [id, stays]);
  const show = useCallback((n: NoteSpec) => {
    setNote((prev) => stackNote(prev, { ...n, id: Date.now() + Math.random() }));
    announce(typeof n.text === "string" ? n.text : (n.say ?? ""));
  }, []);
  /** Nothing named wipes every note; the bar names the one its Dismiss is on. */
  const clear = useCallback((which?: NotePart) => setNote((n) => dropNote(n, which)), []);
  /** Shows this one alone: for what an action of the note says next. */
  const replace = useCallback((n: NoteSpec) => {
    setNote({ ...n, id: Date.now() + Math.random() });
    announce(typeof n.text === "string" ? n.text : (n.say ?? ""));
  }, []);
  return useMemo(() => ({ note, show, clear, replace }), [note, show, clear, replace]);
}

/** Put it at the foot of the pane where the act happened. A held Undo or error is drawn above the sentence on top of it. */
export function NoteBar({ note, onClear }: { note: NoteSpec | null; onClear: (which?: NotePart) => void }) {
  if (!note) return null;
  if (!note.under) return <OneNote note={note} onClear={() => onClear("top")} />;
  return <><OneNote note={note.under} onClear={() => onClear("under")} /><OneNote note={{ ...note, under: undefined }} onClear={() => onClear("top")} /></>;
}

/** When each action was first shown, in order: Ctrl+Z presses the newest Undo on screen. */
const shownAt = new WeakMap<object, number>();
let shownSeq = 0;
const seqOf = (a: object | undefined): number | undefined => {
  if (!a) return undefined;
  if (!shownAt.has(a)) shownAt.set(a, ++shownSeq);
  return shownAt.get(a);
};

function OneNote({ note, onClear }: { note: NoteSpec; onClear: () => void }) {
  return (
    <div className="nx-note" role={note.tone === "error" ? "alert" : "status"} data-seq={seqOf(note.action)}>
      <span className={note.tone === "error" ? "nx-danger nx-notetext" : "nx-notetext"}>{note.text}</span>
      {note.action && (
        <Command
          testId="undo"
          busy={note.action.busy}
          why={note.action.why}
          onClick={() => {
            const a = note.action!;
            if (!a.keep) onClear();
            a.run();
          }}
        >
          {note.action.label}
        </Command>
      )}
      <button type="button" className="nx-tb nx-notex" aria-label="Dismiss" data-tip="Dismiss" onClick={onClear}><Icon as={IconX} size={14} /></button>
    </div>
  );
}

/** Messages an existing hook sends to a ToastStore, drawn as notes. Errors stay until dismissed. */
export function ToastNotes({ store }: { store: ToastStore }) {
  const items = useSyncExternalStore<ToastItem[]>(
    useCallback((cb) => {
      let first = true;
      return store.subscribe((i) => {
        latest.set(store, i);
        if (first) first = false;
        else cb();
      });
    }, [store]),
    () => latest.get(store) ?? EMPTY,
    () => EMPTY,
  );
  const last = items[items.length - 1];
  useEffect(() => {
    if (last) announce(last.message);
  }, [last]);
  if (!last) return null;
  return <NoteBar note={{ text: last.message, tone: last.tone === "error" ? "error" : "plain", ...(last.action ? { action: last.action } : {}) }} onClear={() => store.dismiss(last.id)} />;
}
const EMPTY: ToastItem[] = [];
const latest = new WeakMap<ToastStore, ToastItem[]>();
