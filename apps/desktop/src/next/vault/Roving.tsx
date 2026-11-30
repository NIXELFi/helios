import { useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "../kit";

export interface RoveRow {
  id: string;
  onPress: () => void;
  tip?: string;
  /** A file's picture, at the start. */
  lead?: ReactNode;
  /** Both lines: the whole row is the target. */
  children: ReactNode;
  /** Controls of their own, under the row. They keep their own Tab stops. */
  extra?: ReactNode;
}

/** A list that is one stop for Tab; the arrows, Home and End walk it. */
export function Roving({ rows, label, className }: { rows: readonly RoveRow[]; label?: string; className?: string }) {
  const [at, setAt] = useState<string | null>(null);
  const here = rows.some((r) => r.id === at) ? at : (rows[0]?.id ?? null);
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const btn = (e.target as Element).closest<HTMLElement>("[data-rove]");
    if (!btn || e.metaKey || e.ctrlKey || e.altKey) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-rove]")];
    const i = all.indexOf(btn);
    const to = e.key === "ArrowDown" ? all[i + 1] : e.key === "ArrowUp" ? all[i - 1] : e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : undefined;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
  };
  return (
    <ul className={cx("nx-vault-plan", className)} aria-label={label} onKeyDown={onKeyDown}>
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" data-rove="" className="nx-vault-planrow" tabIndex={r.id === here ? 0 : -1} onFocus={() => setAt(r.id)} onClick={r.onPress} data-tip={r.tip}>
            {r.lead}
            <span className="nx-vault-plantext">{r.children}</span>
          </button>
          {r.extra}
        </li>
      ))}
    </ul>
  );
}
