import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { IconSelector } from "@tabler/icons-react";
import { Command, Icon, TextArea, cx, readDraft, writeDraft } from "../../kit";

export function Row({ label, children, top }: { label: string; children: ReactNode; top?: boolean }) {
  return (
    <div className={cx("nx-pj-field", top && "nx-pj-top")}>
      <span className="nx-q">{label}</span>
      <div className="nx-pj-fieldv">{children}</div>
    </div>
  );
}

/** A value that opens a menu or a popover. Dimmed, it is plain text with the reason. */
export function Value({ children, why, label, onOpen, muted, testId }: { children: ReactNode; why?: string | null; label: string; onOpen: (e: MouseEvent<HTMLButtonElement>) => void; muted?: boolean; testId?: string }) {
  if (why) return <span className={cx("nx-pj-val nx-pj-still", muted && "nx-q")} data-tip={why}>{children}</span>;
  return (
    <button type="button" className={cx("nx-pj-val", muted && "nx-q")} aria-haspopup="true" aria-label={label} data-t={testId} onClick={onOpen}>
      {children}
      <Icon as={IconSelector} size={14} />
    </button>
  );
}

const bases = new Map<string, string>();

/**
 * Words being typed into a task belong to that task and field. They survive
 * arrows, modules and a relaunch, a teammate's change does not wipe them, and
 * what was never changed is never written (BUGS-pm B4, B5, B6).
 */
export function useFieldDraft(key: string, saved: string) {
  const [text, setText] = useState<string | null>(() => readDraft(key) || null);
  const k = useRef(key);
  useEffect(() => {
    if (k.current === key) return;
    k.current = key;
    setText(readDraft(key) || null);
  }, [key]);
  const dirty = text !== null && text !== saved;
  // Kept beside the words: after a relaunch they are still compared with what they came from.
  const kept = readDraft(`${key}:base`);
  const base = bases.get(key) ?? (kept ? kept.slice(1) : undefined);
  const set = (v: string) => {
    if (base === undefined) {
      bases.set(key, saved);
      writeDraft(`${key}:base`, `=${saved}`);
    }
    setText(v);
    writeDraft(key, v === saved ? "" : v);
  };
  const clear = () => {
    bases.delete(key);
    writeDraft(`${key}:base`, "");
    setText(null);
    writeDraft(key, "");
  };
  return {
    value: text ?? saved,
    dirty,
    /** Somebody else changed it while these words were being typed. */
    moved: dirty && base !== undefined && base !== saved,
    set,
    clear,
    /** These words come from this value now, not from the one they were started on. */
    rebase: (from: string) => {
      bases.set(key, from);
      writeDraft(`${key}:base`, `=${from}`);
    },
  };
}

/** A title or a description: looks like text, edits in place, commits when left. */
export function InPlace({ draftKey, saved, label, placeholder, why, required, big, asks, onCommit, inputRef }: {
  draftKey: string;
  saved: string;
  label: string;
  placeholder: string;
  why: string | null;
  required?: boolean;
  big?: boolean;
  /** It is somebody else's: committing opens a question, it does not save. */
  asks?: boolean;
  /** Called when it is known: `done(false)` keeps the words, nothing was saved. */
  onCommit: (text: string, done: (ok: boolean) => void) => void;
  inputRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const d = useFieldDraft(draftKey, saved);
  const leave = useRef({ d, onCommit, saved });
  leave.current = { d, onCommit, saved };
  // Esc means no: the blur that follows must not write what was just dropped.
  const dropped = useRef(false);
  const mineAnyway = useRef(false);
  // What is on its way. The store shows it as saved already; it may still be taken back.
  const out = useRef<string | null>(null);
  const moved = d.moved && saved !== out.current;
  const commit = () => {
    if (dropped.current) {
      dropped.current = false;
      return;
    }
    const { d: now } = leave.current;
    // Its words are kept until the answer is there.
    if (out.current !== null && out.current === saved && now.value.trim() === saved) return;
    if (!now.dirty) return now.clear();
    // Somebody changed it meanwhile: the words stay, and the line under the field asks.
    if (moved && !mineAnyway.current) return;
    mineAnyway.current = false;
    const t = now.value.trim();
    if (required && !t) return now.clear();
    if (t === saved.trim()) return now.clear();
    if (t !== now.value) now.set(t);
    out.current = t;
    onCommit(t, (ok) => {
      if (out.current === t) out.current = null;
      if (!ok) return;
      // Typed on since: those words are newer than what was saved.
      const at = leave.current.d;
      if (at.value.trim() === t) at.clear();
      else at.rebase(t);
    });
  };
  if (why) {
    if (!saved && !big) return null;
    return <div className={cx(big ? "nx-h-obj" : "", "nx-seltext nx-pj-words")}>{saved}</div>;
  }
  return (
    <div className="nx-pj-inplacewrap">
      <TextArea
        ref={inputRef}
        className={cx("nx-pj-inplace", big && "nx-pj-bigtext")}
        label={label}
        placeholder={placeholder}
        rows={1}
        maxRows={big ? 4 : 14}
        maxLength={big ? 300 : 8000}
        value={d.value}
        onChange={(v) => d.set(big ? v.replace(/\n/g, " ") : v)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (big || e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            dropped.current = true;
            d.clear();
            e.currentTarget.blur();
            dropped.current = false;
          }
        }}
      />
      {moved && (
        <div className="nx-s12 nx-q nx-pj-moved">
          {/* Pressing these must not leave the field first: leaving it is what saves. */}
          Changed by someone else while you typed. <Command onMouseDown={(e) => e.preventDefault()} onClick={d.clear}>Show theirs</Command>{" "}
          <Command onMouseDown={(e) => e.preventDefault()} onClick={() => { mineAnyway.current = true; commit(); }}>Use mine</Command>
        </div>
      )}
      {d.dirty && !moved && <div className="nx-s12 nx-q nx-pj-moved">Not saved yet. {asks ? (big ? "Enter asks first, then saves it." : "Leaving the field asks first, then saves it.") : big ? "Enter saves it." : "Leave the field to save it."}</div>}
    </div>
  );
}
