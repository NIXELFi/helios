/* Records are edited where they are read: a label, and the value in a field that saves when you leave it. */
import type { ReactNode } from "react";
import { DateField, DraftField, NumberField, Popup, TextArea, type Option } from "../kit";
import { useState } from "react";

export function Line({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return <div className="nx-bn-line"><span className="nx-q">{label}</span><div>{children}{note && <p className="nx-q nx-s12">{note}</p>}</div></div>;
}
export const TextLine = ({ label, value, onCommit, placeholder, validate }: { label: string; value: string; onCommit: (v: string) => void; placeholder?: string; validate?: (v: string) => string | null }) => (
  <Line label={label}><DraftField small label={label} value={value} onCommit={(v) => onCommit(v.trim())} placeholder={placeholder} validate={validate} /></Line>
);
export const NumLine = ({ label, value, onCommit, unit, min = 0, max, step, note, digits = 2 }: { label: string; value: number | null; onCommit: (v: number | null) => void; unit?: string; min?: number; max?: number; step?: number; note?: ReactNode; digits?: number }) => (
  <Line label={label} note={note}><NumberField small allowEmpty label={label} value={value} unit={unit} min={min} max={max} step={step} format={(v) => String(+v.toFixed(digits))} onCommit={onCommit} /></Line>
);
export const DateLine = ({ label, value, onCommit, allowEmpty }: { label: string; value: string; onCommit: (v: string) => void; allowEmpty?: boolean }) => (
  <Line label={label}><DateField small label={label} value={value || null} allowEmpty={allowEmpty ?? false} onCommit={(v) => onCommit(v ?? "")} /></Line>
);
export function PickLine<T extends string>({ label, value, options, onChange, placeholder }: { label: string; value: T | null; options: readonly (Option<T> | "-")[]; onChange: (v: T) => void; placeholder?: string }) {
  return <Line label={label}><Popup<T> small width="100%" label={label} value={value} options={options} onChange={onChange} placeholder={placeholder} /></Line>;
}
/** Longer words. Saves when you leave it, unless `validate` says what is wrong. Escape drops what was typed. */
export function Words({ label, value, onCommit, placeholder, validate }: { label: string; value: string; onCommit: (v: string) => void; placeholder?: string; validate?: (v: string) => string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const type = (v: string | null) => { setDraft(v); setError(null); };
  const leave = () => {
    const bad = draft !== null && draft !== value ? validate?.(draft) ?? null : null;
    if (bad) return setError(bad);
    if (draft !== null && draft !== value) onCommit(draft);
    type(null);
  };
  return <>
    <TextArea label={label} placeholder={placeholder} value={draft ?? value} onChange={type} onBlur={leave} aria-invalid={error ? true : undefined} maxRows={8}
      onKeyDown={(e) => { if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); type(null); } }} />
    {error && <p className="nx-fielderr" role="alert">{error}</p>}
  </>;
}
