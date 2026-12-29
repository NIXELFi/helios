import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Icon as TablerIcon } from "@tabler/icons-react";
import { cx, Icon } from "../nx/kit";

export type MenuItem = { label: string; icon?: TablerIcon; onClick: () => void; disabled?: boolean; hint?: string; indent?: number } | { head: string } | "sep";

/** The entries of a menu; `onPick` runs just before an entry's own handler (to close the menu). */
export function MenuList({ items, onPick }: { items: MenuItem[]; onPick: () => void }) {
  return (
    <>
      {items.map((it, i) =>
        it === "sep" ? (
          <hr key={i} />
        ) : "head" in it ? (
          <div key={i} className="tl-mh">
            {it.head}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            aria-disabled={it.disabled || undefined}
            style={it.indent ? { paddingLeft: 10 + it.indent * 14 } : undefined}
            onClick={() => {
              if (it.disabled) return;
              onPick();
              it.onClick();
            }}
          >
            {it.icon && <Icon as={it.icon} />}
            <span className="nx-cut">{it.label}</span>
            {it.hint && <span className="tl-mhint">{it.hint}</span>}
          </button>
        ),
      )}
    </>
  );
}

/** A button that opens a small menu (closes on pick, outside click or Escape). */
export function MenuButton({ trigger, items, right, className, label }: { trigger: ReactNode; items: MenuItem[]; right?: boolean; className?: string; label: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <span className="tl-menuwrap" ref={wrap}>
      <button
        type="button"
        className={className ?? "nx-tb"}
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open && (
        <div className={cx("tl-menu", right && "tl-right")} role="menu">
          <MenuList items={items} onPick={() => setOpen(false)} />
        </div>
      )}
    </span>
  );
}
