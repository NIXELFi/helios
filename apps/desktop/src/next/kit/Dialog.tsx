import { useEffect, useRef, type ReactNode } from "react";
import { useModalA11y } from "../../lib/use-modal-a11y";
import { Portal } from "./scope";
import { Button } from "./Button";
import { useLayer } from "./layers";
import { buttonOrder } from "./os";
import { cx } from "./cx";

/** Attached under the toolbar, the object still visible behind. First run, permission, a huge plan: nothing else. */
export function Sheet(p: SheetProps) {
  return (
    <Portal>
      <SheetBody {...p} />
    </Portal>
  );
}

export interface SheetProps { title: ReactNode; children: ReactNode; actions?: ReactNode; onClose: () => void; width?: number; label?: string }

// A component of its own inside the portal, so focus moves when it is really there.
function SheetBody({ title, children, actions, onClose, width = 560, label }: SheetProps) {
  const ref = useModalA11y(true, onClose);
  useLayer(true, "sheet", onClose);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>("[data-autofocus], input, textarea, button") ?? el).focus({ preventScroll: true });
  }, [ref]);
  return (
      <div className="nx-scrim" onPointerDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
        <div ref={ref} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === "string" ? title : undefined)} tabIndex={-1} className="nx-sheet" style={{ width }}>
          <h2 className="nx-h-pane">{title}</h2>
          <div className="nx-sheetbody nx-scroll">{children}</div>
          {actions && <div className="nx-acts">{actions}</div>}
        </div>
      </div>
  );
}

/**
 * Only for what cannot be undone. Cancel has the focus; the key that destroys is
 * never filled and never the default. Never window.confirm.
 */
export function ConfirmDialog(p: ConfirmProps) {
  return (
    <Portal>
      <ConfirmBody {...p} />
    </Portal>
  );
}

export interface ConfirmProps {
  title: string;
  children?: ReactNode;
  confirm: string;
  cancel?: string;
  destructive?: boolean;
  busy?: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
  /** What it touches, by name. */
  list?: readonly ReactNode[];
}

function ConfirmBody({ title, children, confirm, cancel = "Cancel", destructive, busy, error, onConfirm, onClose, list }: ConfirmProps) {
  const ref = useModalA11y(true, () => !busy && onClose());
  const first = useRef<HTMLButtonElement>(null);
  useLayer(true, "dialog", () => !busy && onClose());
  useEffect(() => {
    // A dialog that asks for something starts in its field. Enter in it presses nothing.
    (ref.current?.querySelector<HTMLElement>("input[data-autofocus], textarea[data-autofocus]") ?? first.current)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const yes = (
    <Button key="yes" ref={destructive ? undefined : first} className={cx(destructive && "nx-danger")} busy={busy} onClick={onConfirm}>
      {confirm}
    </Button>
  );
  const no = (
    <Button key="no" ref={destructive ? first : undefined} why={busy ? "Working" : null} onClick={onClose}>
      {cancel}
    </Button>
  );
  return (
      <div className="nx-scrim nx-center" onPointerDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
        <div ref={ref} role="alertdialog" aria-modal="true" aria-label={title} tabIndex={-1} className="nx-dialog">
          <h2 className="nx-h-pane">{title}</h2>
          {children && <div className="nx-dialogbody">{children}</div>}
          {list && list.length > 0 && <ul className="nx-dialoglist nx-scroll">{list.map((l, i) => <li key={i}>{l}</li>)}</ul>}
          {error && <div className="nx-danger" role="alert">{error}</div>}
          <div className="nx-acts">{buttonOrder(yes, no)}</div>
        </div>
      </div>
  );
}
