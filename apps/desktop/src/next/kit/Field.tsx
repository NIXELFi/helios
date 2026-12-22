import {
  forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
  type InputHTMLAttributes, type KeyboardEvent as RKeyboardEvent, type ReactNode, type TextareaHTMLAttributes,
} from "react";
import { IconCalendar, IconCheck, IconChevronLeft, IconChevronRight, IconMinus, IconPlus, IconSelector, IconX, type TablerIcon } from "@tabler/icons-react";
import { Icon } from "./Icon";
import { cx } from "./cx";
import { openMenu, openPopover, type MenuItem } from "./float";
import { dateText, toDate } from "./format";

/* ---------- text ---------- */

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "size" | "value">;

export const TextField = forwardRef<HTMLInputElement, InputProps & {
  value: string;
  onChange: (v: string) => void;
  icon?: TablerIcon;
  soft?: boolean;
  small?: boolean;
  error?: string | null;
  trailing?: ReactNode;
  /** Accessible name; the placeholder is used when there is none. */
  label?: string;
}>(function TextField({ value, onChange, icon, soft, small, error, trailing, label, className, style, ...p }, ref) {
  const id = useId();
  return (
    <span className={cx("nx-fieldwrap", className)} style={style}>
      <label className={cx("nx-field", soft && "nx-soft", small && "nx-sm", (p.disabled || p.readOnly) && "nx-still")}>
        {icon && <Icon as={icon} size={14} />}
        <input
          ref={ref}
          type="text"
          spellCheck={false}
          autoComplete="off"
          {...p}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label ?? p["aria-label"] ?? p.placeholder}
          aria-invalid={error ? true : p["aria-invalid"]}
          aria-describedby={error ? id : p["aria-describedby"]}
        />
        {trailing}
      </label>
      {error && <span id={id} className="nx-fielderr" role="alert">{error}</span>}
    </span>
  );
});

/**
 * A draft that commits on Enter or blur and reverts on Esc. Use it for every
 * inline edit: it never writes while typing and never writes what did not change.
 */
export function DraftField({ value, onCommit, validate, ...p }: Omit<Parameters<typeof TextField>[0], "value" | "onChange" | "ref"> & {
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skip = useRef(false);
  const commit = () => {
    if (skip.current) {
      skip.current = false;
      return;
    }
    if (draft === null) return;
    if (draft === value) {
      setDraft(null);
      return;
    }
    const bad = validate?.(draft) ?? null;
    if (bad) {
      setError(bad);
      return;
    }
    setDraft(null);
    setError(null);
    onCommit(draft);
  };
  return (
    <TextField
      {...p}
      value={draft ?? value}
      error={error}
      onChange={(v) => {
        setDraft(v);
        setError(null);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        p.onKeyDown?.(e);
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          skip.current = true;
          e.currentTarget.blur();
          skip.current = false;
        } else if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
          setError(null);
        }
      }}
    />
  );
}

/** Grows from `rows` to five lines. Enter is the caller's; Shift Enter adds a line. */
export const TextArea = forwardRef<HTMLTextAreaElement, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value"> & {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  maxRows?: number;
}>(function TextArea({ value, onChange, label, maxRows = 5, rows = 2, className, ...p }, ref) {
  const el = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => el.current!);
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = "auto";
    const lh = parseFloat(getComputedStyle(t).lineHeight) || 16;
    t.style.height = `${Math.min(lh * maxRows + 12, Math.max(lh * rows + 12, t.scrollHeight))}px`;
  }, [value, rows, maxRows]);
  return (
    <span className={cx("nx-field nx-area", className)}>
      <textarea ref={el} rows={rows} {...p} aria-label={label ?? p.placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </span>
  );
});

/* ---------- number ---------- */

/** What a typed string means: a number, empty, or not a number. */
export function readNumber(text: string): number | null | undefined {
  const t = text.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export interface NumberFieldProps {
  value: number | null | undefined;
  /** Called once, and only with a number the person typed that differs. */
  onCommit: (v: number | null) => void;
  format?: (v: number) => string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  allowEmpty?: boolean;
  disabled?: boolean;
  small?: boolean;
  width?: number;
  placeholder?: string;
}

/** Never commits what was displayed, never NaN, one commit per Enter. */
export function NumberField({ value, onCommit, format, unit, min, max, step, label, allowEmpty = false, disabled, small, width, placeholder }: NumberFieldProps) {
  const shown = value === null || value === undefined || !Number.isFinite(value) ? "" : format ? format(value) : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  const commit = (): boolean => {
    if (draft === null) return true;
    if (draft === shown) {
      setDraft(null);
      setError(null);
      return true;
    }
    const n = readNumber(draft);
    if (n === undefined) return setError("Not a number"), false;
    if (n === null && !allowEmpty) {
      setDraft(null);
      setError(null);
      return true;
    }
    if (n !== null && min !== undefined && n < min) return setError(`At least ${min}`), false;
    if (n !== null && max !== undefined && n > max) return setError(`At most ${max}`), false;
    setDraft(null);
    setError(null);
    if (n !== (value ?? null)) onCommit(n);
    return true;
  };
  return (
    <TextField
      small={small}
      className="nx-numfield"
      style={width ? { width } : undefined}
      value={draft ?? shown}
      disabled={disabled}
      placeholder={placeholder}
      label={label}
      inputMode="decimal"
      error={error}
      onChange={(v) => {
        setDraft(v);
        setError(null);
      }}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        if (!done.current) commit();
        done.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (commit()) {
            done.current = true;
            e.currentTarget.blur();
          }
        } else if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
          setError(null);
        } else if (step && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          const base = readNumber(draft ?? shown);
          if (typeof base !== "number") return;
          e.preventDefault();
          const d = (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 10 : 1);
          let n = Number((base + d).toPrecision(12));
          if (min !== undefined) n = Math.max(min, n);
          if (max !== undefined) n = Math.min(max, n);
          setDraft(String(n));
        }
      }}
      trailing={unit ? <span className="nx-q nx-unit">{unit}</span> : undefined}
    />
  );
}

/* ---------- popup, check, switch, radio ---------- */

export interface Option<T extends string> {
  id: T;
  label: string;
  lead?: ReactNode;
  why?: string | null;
}

export function Popup<T extends string>({ value, options, onChange, label, placeholder = "None", small, disabled, width, why }: {
  value: T | null;
  options: readonly (Option<T> | "-")[];
  onChange: (id: T) => void;
  label: string;
  placeholder?: string;
  small?: boolean;
  disabled?: boolean;
  width?: number | string;
  why?: string | null;
}) {
  const now = options.find((o): o is Option<T> => o !== "-" && o.id === value);
  const off = disabled || !!why;
  return (
    <button
      type="button"
      className={cx("nx-popup", small && "nx-sm")}
      style={width ? { width } : undefined}
      aria-haspopup="menu"
      aria-label={`${label}, ${now?.label ?? placeholder}`}
      aria-disabled={off || undefined}
      data-tip={why ?? undefined}
      onClick={(e) =>
        !off &&
        openMenu(
          e.currentTarget,
          options.map((o): MenuItem => (o === "-" ? "-" : { label: o.label, lead: o.lead, checked: o.id === value, why: o.why, run: () => o.id !== value && onChange(o.id) })),
          { label },
        )
      }
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.currentTarget.click();
        }
      }}
    >
      {now?.lead}
      <span className={cx("nx-cut", !now && "nx-q")}>{now?.label ?? placeholder}</span>
      <Icon as={IconSelector} size={14} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, children, why, mixed }: { checked: boolean; onChange: (v: boolean) => void; label?: string; children?: ReactNode; why?: string | null; mixed?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={mixed ? "mixed" : checked} aria-label={label} aria-disabled={why ? true : undefined} data-tip={why ?? undefined} className="nx-checkrow" onClick={() => !why && onChange(!checked)}>
      <span className="nx-check" aria-hidden>
        {mixed ? <i className="nx-dash" /> : checked ? <Icon as={IconCheck} size={12} stroke={2.6} /> : null}
      </span>
      {children && <span>{children}</span>}
    </button>
  );
}

export function Switch({ checked, onChange, label, why }: { checked: boolean; onChange: (v: boolean) => void; label: string; why?: string | null }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-disabled={why ? true : undefined} data-tip={why ?? undefined} className="nx-switch" onClick={() => !why && onChange(!checked)}>
      <i />
    </button>
  );
}

export function RadioList<T extends string>({ value, options, onChange, label }: { value: T | null; options: readonly (Option<T> & { note?: string })[]; onChange: (id: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const live = options.filter((o) => !o.why);
        const i = live.findIndex((o) => o.id === value);
        const n = live[Math.max(0, Math.min(live.length - 1, i + d))];
        if (!n) return;
        onChange(n.id);
        ref.current?.querySelector<HTMLElement>(`[data-radio="${n.id}"]`)?.focus();
      }}
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          data-radio={o.id}
          aria-checked={o.id === value}
          aria-disabled={o.why ? true : undefined}
          tabIndex={o.id === value || (value === null && i === 0) ? 0 : -1}
          data-tip={o.why ?? undefined}
          className="nx-optrow"
          onClick={() => !o.why && onChange(o.id)}
        >
          <span className="nx-radio" aria-hidden />
          <span>
            {o.label}
            {o.note && <span className="nx-q nx-s12 nx-block">{o.note}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Two actions on one number. */
export function Stepper({ value, onChange, min = 0, max = 9999, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  return (
    <span className="nx-stepper" role="group" aria-label={label}>
      <NumberField value={value} onCommit={(n) => n !== null && onChange(Math.max(min, Math.min(max, Math.round(n))))} min={min} max={max} step={1} label={label} small width={56} />
      <button type="button" aria-label="Less" aria-disabled={value <= min || undefined} onClick={() => value > min && onChange(value - 1)}><Icon as={IconMinus} size={14} /></button>
      <button type="button" aria-label="More" aria-disabled={value >= max || undefined} onClick={() => value < max && onChange(value + 1)}><Icon as={IconPlus} size={14} /></button>
    </span>
  );
}

/* ---------- date ---------- */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Reads `12/8`, `Dec 8`, `2026-12-08`, `today`, `tomorrow`, `fri`. Local calendar days only. */
export function readDate(text: string, now: Date = new Date()): string | null | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const day = (n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  if (t === "today") return day(0);
  if (t === "tomorrow") return day(1);
  const wd = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].findIndex((w) => t.length >= 3 && w.startsWith(t));
  if (wd >= 0) return day(((wd - now.getDay() + 6) % 7) + 1);
  const check = (y: number, m: number, d: number): string | undefined => {
    const r = new Date(y, m - 1, d);
    return r.getFullYear() === y && r.getMonth() === m - 1 && r.getDate() === d ? iso(r) : undefined;
  };
  // A year left out means the next time that day comes round, within half a year back.
  const nearest = (m: number, d: number) => {
    const y = now.getFullYear();
    const back = new Date(y, m - 1, d).getTime() < now.getTime() - 183 * 864e5;
    return check(back ? y + 1 : y, m, d);
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return check(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t);
  if (m) return m[3] ? check(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1]!, +m[2]!) : nearest(+m[1]!, +m[2]!);
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(t);
  if (m) {
    const mi = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].findIndex((x) => x.startsWith(m![1]!));
    if (mi < 0) return undefined;
    return m[3] ? check(+m[3], mi + 1, +m[2]!) : nearest(mi + 1, +m[2]!);
  }
  return undefined;
}

export function DateField({ value, onCommit, onEnter, label, small, disabled, allowEmpty = true, min, why }: {
  /** `YYYY-MM-DD`, a local calendar day. */
  value: string | null;
  onCommit: (v: string | null) => void;
  /** Enter, after what was typed is taken: the day the field now has. Not called while it is not a day. */
  onEnter?: (v: string | null) => void;
  label: string;
  small?: boolean;
  disabled?: boolean;
  allowEmpty?: boolean;
  min?: string | null;
  why?: string | null;
}) {
  const shown = value ? dateText(value.slice(0, 10)) : "";
  const full = value ? toDate(value.slice(0, 10)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  // Only what was typed. The long form while focused is not a draft: committing it would undo a newer value.
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const dropped = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const put = useCallback((v: string | null) => {
    setDraft(null);
    setError(null);
    if (v !== (value ? value.slice(0, 10) : null)) onCommit(v);
  }, [onCommit, value]);
  /** The day it has now, or undefined when what was typed is not one. */
  const commit = (): string | null | undefined => {
    const had = value ? value.slice(0, 10) : null;
    if (draft === null) return had;
    const v = draft === full || draft === shown ? had : readDate(draft);
    if (v === null && !allowEmpty) {
      setDraft(null);
      return had;
    }
    if (v === undefined || (v !== had && v && min && v < min)) {
      setError(v === undefined ? "Not a date" : `Not before ${dateText(min!)}`);
      return undefined;
    }
    put(v);
    return v;
  };
  const off = disabled || !!why;
  return (
    <span ref={box} className="nx-datefield" data-tip={why ?? undefined}>
      <TextField
        small={small}
        value={draft ?? (focused ? full : shown)}
        label={label}
        disabled={off}
        error={error}
        placeholder="No date"
        onFocus={(e) => {
          setFocused(true);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(v) => {
          setDraft(v);
          setError(null);
        }}
        onBlur={() => {
          setFocused(false);
          if (!dropped.current) commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const v = commit();
            if (v === undefined || !onEnter) return;
            // It may close what this is in, and that takes the focus away: it was committed already.
            dropped.current = true;
            onEnter(v);
            dropped.current = false;
          } else if (e.key === "Escape" && (draft !== null || full)) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(null);
            setError(null);
            // The blur runs before the draft is gone.
            dropped.current = true;
            e.currentTarget.blur();
            dropped.current = false;
          } else if (e.key === "ArrowDown" && e.altKey) {
            e.preventDefault();
            box.current?.querySelector<HTMLButtonElement>("button")?.click();
          }
        }}
        trailing={
          <button
            type="button"
            className="nx-fieldbtn"
            aria-label={`${label}, calendar`}
            aria-haspopup="true"
            tabIndex={-1}
            aria-disabled={off || undefined}
            onClick={(e) => {
              if (off) return;
              e.preventDefault();
              // Back to the words, not to this button: there Enter goes on, here it would open the month again.
              const take = (v: string | null, close: () => void) => {
                put(v);
                close();
                box.current?.querySelector("input")?.focus({ preventScroll: true });
              };
              openPopover(box.current!, (close) => <MonthGrid value={value?.slice(0, 10) ?? null} min={min ?? null} onPick={(v) => take(v, close)} onClear={allowEmpty && value ? () => take(null, close) : undefined} />, { label, width: 248, align: "start" });
            }}
          >
            <Icon as={IconCalendar} size={14} />
          </button>
        }
      />
    </span>
  );
}

/** A month, Sunday first. Arrows move a day, Page keys a month. */
export function MonthGrid({ value, min, onPick, onClear }: { value: string | null; min?: string | null; onPick: (v: string) => void; onClear?: () => void }) {
  const today = iso(new Date());
  const [at, setAt] = useState(value ?? today);
  const grid = useRef<HTMLDivElement>(null);
  const d = toDate(at);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const start = new Date(d.getFullYear(), d.getMonth(), 1 - first.getDay());
  const move = (days: number, months = 0) => {
    const n = months ? new Date(d.getFullYear(), d.getMonth() + months, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + months + 1, 0).getDate())) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
    setAt(iso(n));
  };
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true });
  }, [at]);
  const onKeyDown = (e: RKeyboardEvent) => {
    const step: Record<string, () => void> = {
      ArrowLeft: () => move(-1), ArrowRight: () => move(1), ArrowUp: () => move(-7), ArrowDown: () => move(7),
      PageUp: () => move(0, -1), PageDown: () => move(0, 1),
    };
    const f = step[e.key];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    f();
  };
  return (
    <div className="nx-month" onKeyDown={onKeyDown}>
      <div className="nx-monthhead">
        <button type="button" className="nx-tb" aria-label="Previous month" onClick={() => move(0, -1)}><Icon as={IconChevronLeft} /></button>
        <span className="nx-b6">{d.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</span>
        <button type="button" className="nx-tb" aria-label="Next month" onClick={() => move(0, 1)}><Icon as={IconChevronRight} /></button>
      </div>
      <div ref={grid} className="nx-monthgrid" role="grid" aria-label={d.toLocaleDateString("en-US", { month: "long", year: "numeric" })}>
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((w) => <span key={w} className="nx-q nx-s12" aria-hidden>{w}</span>)}
        {Array.from({ length: 42 }, (_, i) => {
          const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          const k = iso(day);
          const off = !!min && k < min;
          return (
            <button
              key={k}
              type="button"
              data-day={k}
              tabIndex={k === at ? 0 : -1}
              aria-label={day.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
              aria-pressed={k === value}
              aria-current={k === today ? "date" : undefined}
              aria-disabled={off || undefined}
              className={cx(day.getMonth() !== d.getMonth() && "nx-q")}
              onClick={() => !off && onPick(k)}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      {onClear && <button type="button" className="nx-cmd nx-monthclear" onClick={onClear}>No date</button>}
    </div>
  );
}

/* ---------- tokens ---------- */

export interface TokenOption { id: string; label: string; lead?: ReactNode }

/** People, subteams, links: chosen things as tokens, with type ahead. */
export function TokenField({ value, options, onChange, label, placeholder = "Add", disabled }: { value: readonly string[]; options: readonly TokenOption[]; onChange: (ids: string[]) => void; label: string; placeholder?: string; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const hits = options.filter((o) => !value.includes(o.id) && o.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  const add = (o: TokenOption | undefined) => {
    if (!o) return;
    onChange([...value, o.id]);
    setQ("");
    setAt(0);
    input.current?.focus();
  };
  return (
    <div className="nx-tokens">
      <div className={cx("nx-field nx-area nx-tokenbox", disabled && "nx-still")} onClick={() => input.current?.focus()}>
        {value.map((id) => {
          const o = options.find((x) => x.id === id);
          return (
            <span key={id} className="nx-token">
              {o?.lead}
              <span className="nx-cut">{o?.label ?? "Unknown"}</span>
              {!disabled && <button type="button" aria-label={`Remove ${o?.label ?? ""}`} onClick={() => onChange(value.filter((v) => v !== id))}><Icon as={IconX} size={12} /></button>}
            </span>
          );
        })}
        {!disabled && (
          <input
            ref={input}
            value={q}
            placeholder={value.length ? "" : placeholder}
            role="combobox"
            aria-label={label}
            aria-expanded={open && hits.length > 0}
            aria-controls={list}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setAt(0); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !q && value.length) onChange(value.slice(0, -1));
              else if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setAt((i) => Math.min(hits.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter" && open && hits.length) { e.preventDefault(); e.stopPropagation(); add(hits[at]); }
              else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
            }}
          />
        )}
      </div>
      {open && hits.length > 0 && (
        <div id={list} role="listbox" className="nx-tokenlist">
          {hits.map((o, i) => (
            <button key={o.id} type="button" role="option" aria-selected={i === at} tabIndex={-1} onPointerDown={(e) => { e.preventDefault(); add(o); }} onPointerEnter={() => setAt(i)}>
              {o.lead}<span className="nx-cut">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
