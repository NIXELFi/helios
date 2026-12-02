import { useLayoutEffect, useRef, type ReactNode } from "react";
import { IconX, type TablerIcon } from "@tabler/icons-react";
import { DRAWS_FRAME, Icon, Portal, ToolButton, cx, leave } from "../kit";
import { dragProps } from "../shell/Window";
import { useTrap } from "./trap";
import "./system.css";

/**
 * A window of its own over the app: Settings, Help, Reports. The module behind
 * stays as it is. Esc closes the top thing only, so a dialog opened from here
 * goes first. The caption buttons of a frameless window stay reachable.
 */
export function Panel(p: PanelProps) {
  return (
    <Portal>
      <Body {...p} />
    </Portal>
  );
}

export interface PanelProps {
  label: string;
  onClose: () => void;
  children: ReactNode;
  /** `window` is the big one with its own list, `card` fits what it holds. */
  size?: "window" | "card" | "small";
  className?: string;
  /** Esc and the close button do nothing while this says why. */
  hold?: string | null;
}

function Body({ label, onClose, children, size = "window", className, hold }: PanelProps) {
  const ref = useTrap<HTMLDivElement>(() => {
    if (!hold) onClose();
  });
  const scrim = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scrim.current;
    return () => leave(el);
  }, []);
  return (
    <div ref={scrim} className={cx("nx-sys-scrim", DRAWS_FRAME && "nx-sys-caps")} onPointerDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <div className="nx-sys-drag" {...dragProps} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={cx("nx-sys-panel", `nx-sys-${size}`, className)}>
        {children}
      </div>
    </div>
  );
}

/** The close button of a panel: top right on both systems, where the panel is not a window of the OS. */
export function PanelClose({ onClose, why }: { onClose: () => void; why?: string | null }) {
  return <ToolButton className="nx-sys-x" icon={IconX} label="Close" keys="Escape" why={why} onClick={onClose} />;
}

export interface SideItem<T extends string> {
  id: T;
  label: string;
  icon: TablerIcon;
  count?: number | null;
  dot?: string;
}
export type SideEntry<T extends string> = SideItem<T> | { head: string };

/** The panel's own list, drawn like the sidebar. Arrows move and open. */
export function SideList<T extends string>({ label, items, value, onChange, children }: { label: string; items: readonly SideEntry<T>[]; value: T; onChange: (id: T) => void; children?: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  return (
    <nav
      ref={ref}
      className="nx-sys-side nx-scroll"
      aria-label={label}
      onKeyDown={(e) => {
        const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!d || (e.target as HTMLElement).tagName === "INPUT") return;
        const rows = [...(ref.current?.querySelectorAll<HTMLElement>("[data-side]") ?? [])];
        const i = rows.indexOf(document.activeElement as HTMLElement);
        const n = rows[i + d];
        if (!n) return;
        e.preventDefault();
        n.focus();
        n.click();
      }}
    >
      <h2 className="nx-sys-sidehead">{label}</h2>
      {children}
      {items.map((it) =>
        "head" in it ? (
          <div key={`h${it.head}`} className="nx-subh">{it.head}</div>
        ) : (
          <button key={it.id} type="button" className="nx-srow" data-side={it.id} aria-current={it.id === value ? "page" : undefined} onClick={() => onChange(it.id)}>
            <Icon as={it.icon} />
            <span className="nx-cut">{it.label}</span>
            {it.count ? <span className="nx-ct">{it.count.toLocaleString("en-US")}</span> : null}
            {it.dot && <i className="nx-rowdot" role="img" aria-label={it.dot} />}
          </button>
        ),
      )}
    </nav>
  );
}

/** A titled group of rows. */
export function Rows({ title, aside, children, note }: { title: string; aside?: ReactNode; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="nx-sys-rows" aria-label={title}>
      <div className="nx-sys-rowhead">
        <h3 className="nx-h-pane">{title}</h3>
        {aside}
      </div>
      {children}
      {note && <p className="nx-q nx-s12 nx-sys-note">{note}</p>}
    </section>
  );
}

/** Words at the left, the control at the right. `error` prints under the words, on the row it belongs to. */
export function Row({ label, note, error, icon, children }: { label: ReactNode; note?: ReactNode; error?: ReactNode; icon?: ReactNode; children?: ReactNode }) {
  return (
    <div className="nx-sys-row">
      {icon}
      <div className="nx-sys-rowwords">
        <div className="nx-b5">{label}</div>
        {note && <div className="nx-q nx-s12 nx-seltext">{note}</div>}
        {error && <div className="nx-danger nx-s12" role="alert">{error}</div>}
      </div>
      {children && <div className="nx-sys-rowctl">{children}</div>}
    </div>
  );
}

/** One of a few, shown as pictures. */
export function PictureChoice<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: readonly { id: T; label: string; picture: ReactNode }[]; onChange: (id: T) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className="nx-sys-choice"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const n = items[items.findIndex((i) => i.id === value) + d];
        if (!n) return;
        onChange(n.id);
        ref.current?.querySelector<HTMLElement>(`[data-pick="${n.id}"]`)?.focus();
      }}
    >
      {items.map((i) => (
        <button key={i.id} type="button" role="radio" data-pick={i.id} aria-checked={i.id === value} tabIndex={i.id === value ? 0 : -1} onClick={() => onChange(i.id)}>
          <span className="nx-sys-choicepic">{i.picture}</span>
          <span className="nx-sys-choicename">{i.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Keys as caps. */
export function Keys({ text }: { text: string }) {
  return (
    <span className="nx-sys-keys" aria-label={text}>
      {text.split(" ").map((k, i) => <kbd key={i}>{k}</kbd>)}
    </span>
  );
}
