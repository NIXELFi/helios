import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { Button, Command } from "./Button";
import { announce } from "./scope";
import { TextArea } from "./Field";
import { useDraft } from "./store";
import { useLayer } from "./layers";
import { goHome } from "./home";
import { OS, buttonOrder } from "./os";
import { useBusy } from "../../shell/busy";

export interface ReachProps {
  /** Names the object in full and who it touches. */
  children: ReactNode;
  /** The commit words, such as `Check in`. Unfilled, always. */
  commit: string;
  /** Used when the note is empty and allowed to be: `Check in without a note`. */
  commitEmpty?: string;
  field?: {
    label: string;
    /** The half typed words are kept under this, such as `note:<fileId>`. */
    draftKey: string;
    /** Empty is refused, and this says why. */
    required?: string;
    rows?: number;
  };
  /** More controls between the field and the buttons. */
  extra?: ReactNode;
  /** Size, progress, result: prints in the same place. */
  status?: ReactNode;
  error?: ReactNode;
  busy?: boolean;
  why?: string | null;
  /** Opens on Cancel: what it does is not what most people came for. */
  safe?: boolean;
  /** What the server or the system said. Only copied. */
  raw?: string | null;
  onCommit: (text: string) => void;
  onClose: () => void;
  testId?: string;
  fieldTestId?: string;
}

let closeOpen: (() => void) | null = null;

/**
 * The line that reaches someone. Opens under the button that reaches; Enter
 * commits, Esc closes and keeps the words. One at a time.
 */
export function ReachLine({ children, commit, commitEmpty, field, extra, status, error, busy, why, safe, raw, onCommit, onClose, testId, fieldTestId }: ReachProps) {
  const [text, setText] = useDraft(field?.draftKey ?? "_");
  const [need, setNeed] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  /** The last thing done here was the act itself, not Cancel. */
  const acted = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const cancel = () => {
    acted.current = false;
    onClose();
  };
  useLayer(!busy, "line", cancel);
  useBusy(`reach:${field?.draftKey ?? commit}`, busy ? `${commit} is being sent` : null);

  useEffect(() => {
    const me = () => close.current();
    if (closeOpen && closeOpen !== me) closeOpen();
    closeOpen = me;
    back.current = document.activeElement;
    const el = box.current;
    ((safe ? el?.querySelector<HTMLElement>("[data-cancel]") : null) ?? el?.querySelector<HTMLElement>("[data-autofocus]") ?? el?.querySelector<HTMLElement>("textarea") ?? el?.querySelector<HTMLElement>("[data-commit]"))?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: "nearest" });
    return () => {
      if (closeOpen === me) closeOpen = null;
      if (document.activeElement !== document.body && !el?.contains(document.activeElement)) return;
      // Done: the button it was opened from may be the opposite verb by now, and one more press must reach nobody.
      if (acted.current) goHome();
      else if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus({ preventScroll: true });
    };
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = () => {
    if (busy) return;
    if (why) {
      // The key was pressed for a reason: go to what is missing and say it.
      box.current?.querySelector<HTMLElement>('input[type="checkbox"], [role="checkbox"], input')?.focus();
      announce(why);
      return;
    }
    const t = field ? text.trim() : "";
    if (field?.required && !t) {
      setNeed(field.required);
      box.current?.querySelector<HTMLElement>("textarea")?.focus();
      return;
    }
    setNeed(null);
    acted.current = true;
    onCommit(t);
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!busy) cancel();
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    const at = e.target as Element;
    const mod = (OS === "mac" ? e.metaKey : e.ctrlKey) && !e.altKey;
    // Mod Enter is the line's key wherever the keyboard is in it, except on Cancel.
    if (mod ? !at.closest("[data-cancel]") : at.tagName === "TEXTAREA") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) go();
    } else if (!mod && at.getAttribute("role") === "checkbox" && at.getAttribute("aria-checked") === "true") {
      // Enter goes on. Space is what takes a tick away.
      e.preventDefault();
      e.stopPropagation();
      box.current?.querySelector<HTMLElement>("[data-commit]")?.focus();
    }
  };
  const words = field && commitEmpty && !text.trim() ? commitEmpty : commit;
  const commitBtn = <Button key="commit" data-commit="" busy={busy} why={why} onClick={go} testId={testId}>{words}</Button>;
  const cancelBtn = <Button key="cancel" data-cancel="" onClick={cancel} why={busy ? "It is being sent" : null}>Cancel</Button>;
  return (
    <div ref={box} className="nx-reach" role="group" aria-label={commit} onKeyDown={onKeyDown}>
      <div className="nx-seltext">{children}</div>
      {field && <TextArea data-t={fieldTestId} label={field.label} placeholder={field.label} rows={field.rows ?? 2} value={text} onChange={setText} readOnly={busy} />}
      {extra}
      {(need || error) && (
        <div className="nx-danger" role="alert">
          {need ?? error}
          {!need && raw && raw !== error && <> <Command onClick={() => void navigator.clipboard?.writeText(raw).then(() => announce("Copied"))}>Copy details</Command></>}
        </div>
      )}
      <div className="nx-acts">
        {status && <span className="nx-q nx-s12 nx-sp">{status}</span>}
        {buttonOrder(commitBtn, cancelBtn)}
      </div>
    </div>
  );
}
