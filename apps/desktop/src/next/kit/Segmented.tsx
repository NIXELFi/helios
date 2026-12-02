import type { TablerIcon } from "@tabler/icons-react";
import { useRef } from "react";
import { Icon } from "./Icon";
import { cx } from "./cx";

export interface SegmentItem<T extends string> {
  id: T;
  label: string;
  icon?: TablerIcon;
  keys?: string;
  why?: string | null;
}

/** Views of one set, nothing else. Labels become icons below 1280 when every item has one. */
export function Segmented<T extends string>({ items, value, onChange, label, iconsOnly }: { items: readonly SegmentItem<T>[]; value: T; onChange: (id: T) => void; label: string; iconsOnly?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const folds = items.every((i) => i.icon);
  return (
    <div
      ref={ref}
      className={cx("nx-seg", folds && "nx-folds", iconsOnly && folds && "nx-iconsonly")}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        const live = items.filter((i) => !i.why);
        const at = live.findIndex((i) => i.id === value);
        const next = live[at + d];
        e.preventDefault();
        e.stopPropagation();
        if (!next) return;
        onChange(next.id);
        ref.current?.querySelector<HTMLElement>(`[data-seg="${next.id}"]`)?.focus();
      }}
    >
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          role="radio"
          data-seg={i.id}
          aria-checked={i.id === value}
          aria-label={i.label}
          aria-disabled={i.why ? true : undefined}
          tabIndex={i.id === value ? 0 : -1}
          data-tip={i.why ?? i.label}
          data-chord={i.keys}
          onClick={() => !i.why && i.id !== value && onChange(i.id)}
        >
          {i.icon && <Icon as={i.icon} />}
          <span className="nx-seglabel">{i.label}</span>
        </button>
      ))}
    </div>
  );
}
