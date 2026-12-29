// Small React kit over the new look's `nx-*` classes (copied in ./kit.css),
// mirroring apps/desktop/src/next/kit so Tire Lab reads as part of Helios.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconCheck, IconChevronDown, IconChevronRight, type Icon as TablerIcon } from "@tabler/icons-react";
import { useFold } from "../lib/folds";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Icon({ as: As, size = 16, className }: { as: TablerIcon; size?: number; className?: string }) {
  return <As size={size} stroke={1.75} aria-hidden className={cx("nx-ic", className)} />;
}

export function Btn({
  children,
  onClick,
  filled,
  sm,
  disabled,
  busy,
  title,
  danger,
  icon,
}: {
  children: ReactNode;
  onClick?: () => void;
  filled?: boolean;
  sm?: boolean;
  disabled?: boolean;
  busy?: boolean;
  title?: string;
  danger?: boolean;
  icon?: TablerIcon;
}) {
  return (
    <button
      type="button"
      className={cx("nx-btn", filled && "nx-filled", sm && "nx-sm", danger && "nx-danger")}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      title={title}
      onClick={() => !disabled && onClick?.()}
    >
      {icon && <Icon as={icon} />}
      {children}
    </button>
  );
}

/** Toolbar / row icon button. */
export function Tb({ icon, label, onClick, pressed, disabled, className }: { icon: TablerIcon; label: string; onClick?: () => void; pressed?: boolean; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      className={cx("nx-tb", className)}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick?.();
      }}
    >
      <Icon as={icon} />
    </button>
  );
}

/** Text command (link-like). */
export function Cmd({ children, onClick, disabled, title }: { children: ReactNode; onClick?: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" className="nx-cmd" aria-disabled={disabled || undefined} title={title} onClick={() => !disabled && onClick?.()}>
      {children}
    </button>
  );
}

export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; disabled?: boolean }[] }) {
  return (
    <div className="nx-seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-disabled={o.disabled || undefined}
          onClick={() => !o.disabled && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text field that commits on blur / Enter (Escape reverts). */
export function TextField({
  value,
  onCommit,
  placeholder,
  sm,
  area,
  rows = 3,
  width,
  soft,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  sm?: boolean;
  area?: boolean;
  rows?: number;
  width?: number | string;
  soft?: boolean;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    if (text !== value) onCommit(text);
  };
  return (
    <label className={cx("nx-field", sm && "nx-sm", area && "nx-area", soft && "nx-soft")} style={{ width }}>
      {area ? (
        <textarea rows={rows} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} />
      ) : (
        <input
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setText(value);
          }}
        />
      )}
    </label>
  );
}

const fmtNum = (v: number | null) => (v === null || !Number.isFinite(v) ? "" : String(Number(v.toPrecision(8))));

/** Numeric field; empty input commits `null` only when `allowEmpty`. */
export function NumField({
  value,
  onCommit,
  unit,
  sm = true,
  width = 88,
  allowEmpty,
  placeholder,
  title,
  dim,
}: {
  value: number | null;
  onCommit: (v: number | null) => void;
  unit?: string;
  sm?: boolean;
  width?: number;
  allowEmpty?: boolean;
  placeholder?: string;
  title?: string;
  dim?: boolean;
}) {
  const [text, setText] = useState(fmtNum(value));
  // The field shows a rounded value: leaving it untouched must not write the rounding back.
  const typed = useRef(false);
  const reset = () => {
    typed.current = false;
    setText(fmtNum(value));
  };
  useEffect(reset, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    // A dimmed value isn't set yet, so typing the number it already shows sets it.
    if (!typed.current || (!dim && text.trim() === fmtNum(value))) return reset();
    typed.current = false;
    if (text.trim() === "") {
      if (allowEmpty && value !== null) onCommit(null);
      else setText(fmtNum(value));
      return;
    }
    const v = Number(text);
    if (Number.isFinite(v) && (dim || v !== value)) onCommit(v);
    else setText(fmtNum(value));
  };
  return (
    <label className={cx("nx-field nx-numfield", sm && "nx-sm")} style={{ width }} title={title}>
      <input
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        className={dim ? "nx-q" : undefined}
        // onChange stays silent when the typed text equals the old one; onInput doesn't.
        onInput={() => (typed.current = true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") reset();
        }}
      />
      {unit && <span className="nx-unit nx-q">{unit}</span>}
    </label>
  );
}

/** Pop-up menu button: a native select dressed as `nx-popup`. */
export function Popup<T extends string>({
  value,
  onChange,
  options,
  sm,
  width,
  disabled,
  title,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
  sm?: boolean;
  width?: number | string;
  disabled?: boolean;
  title?: string;
}) {
  const cur = options.find((o) => o.value === value);
  return (
    <span className={cx("nx-popup tl-popup", sm && "nx-sm")} style={{ width }} aria-disabled={disabled || undefined} title={title}>
      <span className="nx-cut">{cur?.label ?? "—"}</span>
      <Icon as={IconChevronDown} size={14} />
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}

export function Check({ checked, onChange, children, disabled, title }: { checked: boolean | "mixed"; onChange: (v: boolean) => void; children?: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      className="nx-checkrow"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(checked !== true);
      }}
    >
      <span className="nx-check">{checked === "mixed" ? <span className="nx-dash" /> : checked ? <IconCheck size={12} stroke={3} /> : null}</span>
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="tl-switchrow" onClick={() => onChange(!checked)}>
      <span className="nx-switch" aria-checked={checked}>
        <i />
      </span>
      {label}
    </button>
  );
}

export function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="nx-facts">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** An inspector section. With a `fold` id its heading opens and closes it, and
 *  `summary` says what is inside while it is closed. */
export function Sec({ title, actions, children, className, fold, defaultOpen = false, summary }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; fold?: string; defaultOpen?: boolean; summary?: ReactNode }) {
  if (fold)
    return (
      <FoldSec title={title} actions={actions} className={className} fold={fold} defaultOpen={defaultOpen} summary={summary}>
        {children}
      </FoldSec>
    );
  return (
    <section className={cx("nx-sec", className)}>
      {(title || actions) && (
        <div className="nx-sechead">
          {title && <h3 className="nx-s12 nx-b6 nx-q">{title}</h3>}
          {actions && <div className="tl-secacts">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

function FoldSec({ title, actions, children, className, fold, defaultOpen, summary }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; fold: string; defaultOpen: boolean; summary?: ReactNode }) {
  const [open, setOpen] = useFold(fold, defaultOpen);
  return (
    <section className={cx("nx-sec tl-foldsec", !open && "tl-closed", className)}>
      <div className="nx-sechead">
        <FoldHead open={open} onToggle={() => setOpen(!open)} summary={summary}>
          <h3 className="nx-s12 nx-b6">{title}</h3>
        </FoldHead>
        {open && actions && <div className="tl-secacts">{actions}</div>}
      </div>
      {open && children}
    </section>
  );
}

/** The clickable heading of anything that folds. */
export function FoldHead({ open, onToggle, summary, children }: { open: boolean; onToggle: () => void; summary?: ReactNode; children: ReactNode }) {
  return (
    <button type="button" className="tl-foldhead" aria-expanded={open} onClick={onToggle}>
      <span className="tl-chev">
        <Icon as={IconChevronRight} size={14} />
      </span>
      {children}
      {!open && summary !== undefined && summary !== null && summary !== "" && <span className="tl-foldsum nx-cut">{summary}</span>}
    </button>
  );
}

/** A folding block of the main pane, with an h2 heading. */
export function FoldBlock({ title, fold, defaultOpen = true, summary, actions, children }: { title: ReactNode; fold: string; defaultOpen?: boolean; summary?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useFold(fold, defaultOpen);
  return (
    <div className="tl-block">
      <div className="tl-h">
        <FoldHead open={open} onToggle={() => setOpen(!open)} summary={summary}>
          <h2>{title}</h2>
        </FoldHead>
        {open && actions && <div className="tl-hacts">{actions}</div>}
      </div>
      {open && children}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="nx-empty">
      <h2 className="nx-h-pane">{title}</h2>
      {children && <p className="nx-q">{children}</p>}
      {action}
    </div>
  );
}

export type Tone = "q" | "ok" | "warn" | "bad" | "accent";

export function Tag({ children, tone = "q", title }: { children: ReactNode; tone?: Tone; title?: string }) {
  return (
    <span className={cx("tl-tag", `tl-${tone}`)} title={title}>
      {children}
    </span>
  );
}

export function Confirm({ title, body, confirm, danger, extra, onConfirm, onCancel }: { title: string; body: ReactNode; confirm: string; danger?: boolean; /** A third way out, between Cancel and the main button. */ extra?: ReactNode; onConfirm: () => void; onCancel: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onCancel]);
  return (
    <div className="nx-scrim nx-center" onClick={onCancel}>
      <div className="nx-dialog" role="alertdialog" onClick={(e) => e.stopPropagation()}>
        <h2 className="nx-h-pane">{title}</h2>
        <div className="nx-dialogbody">{body}</div>
        <div className="nx-acts">
          <Btn onClick={onCancel}>Cancel</Btn>
          {extra}
          <Btn filled danger={danger} onClick={onConfirm}>
            {confirm}
          </Btn>
        </div>
      </div>
    </div>
  );
}
