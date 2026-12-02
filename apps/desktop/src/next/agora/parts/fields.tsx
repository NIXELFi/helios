import { useEffect, useState, type ReactNode } from "react";
import { Popup, SubteamGlyph, TextField, cx, moneyText, type Option } from "../../kit";
import { subteamsOfCar, type Subteam } from "../../../modules/purchasing/lib/api";
import { centsToInput, typedCents } from "../../../modules/purchasing/lib/money";
import { lineFor, remaining } from "../../../modules/purchasing/lib/queue";
import type { PurchasingData } from "../../../modules/purchasing/lib/usePurchasing";
import { leftWords } from "../model/words";

export function Field({ label, optional, error, children, className }: { label: string; optional?: boolean; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx("nx-ag-f", className)}>
      <span className="nx-ag-fl">{label}{optional && <span className="nx-q"> optional</span>}</span>
      {children}
      {error && <span className="nx-danger nx-s12" role="alert">{error}</span>}
    </div>
  );
}

/** Dollars as typed. `error` says when it cannot be read; nothing is rounded under the hand. */
export function MoneyText({ value, onChange, label, placeholder = "0.00", small, autoFocus, onBlur, onKeyDown }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; small?: boolean; autoFocus?: boolean; onBlur?: () => void; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void }) {
  const bad = value.trim() !== "" && typedCents(value) === null;
  return <TextField className="nx-ag-money" small={small} autoFocus={autoFocus} value={value} onChange={onChange} label={label} placeholder={placeholder} inputMode="decimal" error={bad ? "Not an amount" : null} onBlur={onBlur} onKeyDown={onKeyDown} />;
}

/** Commits cents on Enter or blur, only when they changed. */
export function CentsField({ cents, onCommit, label, small, allowEmpty = true, disabled, min0 = true }: { cents: number | null; onCommit: (c: number | null) => void; label: string; small?: boolean; allowEmpty?: boolean; disabled?: boolean; min0?: boolean }) {
  const shown = centsToInput(cents);
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [cents]);
  const bad = draft !== null && draft.trim() !== "" && typedCents(draft) === null;
  const commit = () => {
    if (draft === null || bad) return;
    if (draft === shown) { setDraft(null); return; }
    const c = draft.trim() ? typedCents(draft) : null;
    if (c === null && !allowEmpty) { setDraft(null); return; }
    const v = c === null ? null : min0 ? Math.abs(c) : c;
    if (v !== cents) onCommit(v);
    else setDraft(null);
  };
  return (
    <TextField
      className="nx-ag-money" small={small} value={draft ?? shown} label={label} placeholder="0.00" inputMode="decimal" disabled={disabled}
      error={bad ? "Not an amount" : null} onChange={setDraft} onBlur={commit} onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); setDraft(null); }
      }}
    />
  );
}

export const teamOptions = (subteams: readonly Subteam[]): Option<string>[] => subteams.map((s) => ({ id: s.id, label: s.name, lead: <SubteamGlyph code={s.code} /> }));

/** Car, then one of its subteams, with what that budget line has left. */
export function BudgetPick({ pur, car, team, teams, onCar, onTeam, withTeamWide }: {
  pur: PurchasingData; car: string | null; team: string | null;
  /** The subteams offered on this car. Every one the car has when left out. */
  teams?: readonly Subteam[];
  onCar: (id: string | null) => void; onTeam: (id: string) => void;
  /** Offers `Whole team` as a car. */
  withTeamWide?: boolean;
}) {
  const list = teams ?? subteamsOfCar(pur.subteams, pur.carSubteams, pur.items, car);
  const cars: Option<string>[] = [...(withTeamWide ? [{ id: "", label: "Whole team" }] : []), ...pur.projects.map((p) => ({ id: p.id, label: p.car_code }))];
  return (
    <div className="nx-ag-pick">
      {(cars.length > 1 || withTeamWide) && <Popup label="Car" value={car ?? (withTeamWide ? "" : null)} placeholder="Car" options={cars} onChange={(v) => onCar(v || null)} />}
      <Popup
        label="Subteam" value={team} placeholder="Subteam" width="100%"
        options={list.map((s) => {
          const l = car ? lineFor(pur.budgets, car, s.id) : undefined;
          return { id: s.id, label: l ? `${s.name}, ${leftWords(remaining(l))}` : s.name, lead: <SubteamGlyph code={s.code} /> };
        })}
        onChange={onTeam}
      />
    </div>
  );
}
export { moneyText };
