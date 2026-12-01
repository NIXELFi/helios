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
}

/** Long enough to read, then out of the way. Anything that can be undone, or went wrong, stays. */
const PLAIN_MS = 9000;

/** One per pane. A new one replaces the last; it never stacks and never expires while it can be undone. A plain sentence leaves by itself. */
export function useNote() {
  const [note, setNote] = useState<(NoteSpec & { id: number }) | null>(null);
  const id = note?.id;
  const stays = !note || !!note.action || note.tone === "error";
  useEffect(() => {
    if (stays) return;
    const t = setTimeout(() => setNote((n) => (n?.id === id ? null : n)), PLAIN_MS);
    return () => clearTimeout(t);
  }, [id, stays]);
  const show = useCallback((n: NoteSpec) => {
    setNote({ ...n, id: Date.now() + Math.random() });
    announce(typeof n.text === "string" ? n.text : (n.say ?? ""));
  }, []);
  const clear = useCallback(() => setNote(null), []);
  return useMemo(() => ({ note, show, clear }), [note, show, clear]);
}

/** Put it at the foot of the pane where the act happened. */
export function NoteBar({ note, onClear }: { note: NoteSpec | null; onClear: () => void }) {
  if (!note) return null;
  return (
    <div className="nx-note" role={note.tone === "error" ? "alert" : "status"}>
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
