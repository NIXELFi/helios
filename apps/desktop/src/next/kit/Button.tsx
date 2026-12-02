import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import type { TablerIcon } from "@tabler/icons-react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import { Mark } from "./Marks";

type Native = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "children">;

interface Common extends Native {
  /** Dimmed, focusable, and this is the reason in the tooltip. */
  why?: string | null | false;
  tip?: string;
  /** Chord such as "Mod+E", shown in the tooltip. */
  keys?: string;
  busy?: boolean;
  testId?: string;
}

function common({ why, tip, keys, busy, testId, onClick, ...rest }: Common) {
  const off = !!why || !!busy;
  return {
    type: "button" as const,
    ...rest,
    "aria-disabled": off || undefined,
    "aria-busy": busy || undefined,
    "data-tip": why || tip || undefined,
    "data-chord": why ? undefined : keys,
    "data-t": testId,
    onClick: off ? (e: MouseEvent) => e.preventDefault() : onClick,
  };
}

/**
 * `kind="filled"`: one per window, and it only ever touches nobody or your own
 * things. Never put it on anything that reaches people, spends or destroys.
 * A verb that reaches others ends in three dots and opens a ReachLine.
 * The one exception: a filled button may reach others when all it does is open
 * that ReachLine, which says who is told before anything is sent (Agora's
 * Send for approval... on a new request).
 */
export const Button = forwardRef<HTMLButtonElement, Common & { children: ReactNode; kind?: "plain" | "filled"; small?: boolean; icon?: TablerIcon }>(
  function Button({ children, kind = "plain", small, icon, className, ...p }, ref) {
    return (
      <button ref={ref} {...common(p)} className={cx("nx-btn", kind === "filled" && "nx-filled", small && "nx-sm", className)}>
        {p.busy ? <Mark name="ask" title="Working" className="nx-btnarc" /> : icon ? <Icon as={icon} /> : null}
        {children}
      </button>
    );
  },
);

/** Ink words that act, in group headings and notes. */
export const Command = forwardRef<HTMLButtonElement, Common & { children: ReactNode }>(function Command({ children, className, ...p }, ref) {
  return (
    <button ref={ref} {...common(p)} className={cx("nx-cmd", className)}>
      {p.busy && <Mark name="ask" title="Working" className="nx-btnarc" />}
      {children}
    </button>
  );
});

/** 24 high, at most one per row. Give every one in a list the same `width`. */
export const RowButton = forwardRef<HTMLButtonElement, Common & { children: ReactNode; width?: number }>(function RowButton({ children, width, className, style, ...p }, ref) {
  return (
    <button ref={ref} {...common(p)} className={cx("nx-rowbtn", className)} style={{ minWidth: width ?? 72, ...style }}>
      {children}
    </button>
  );
});

/** 28 by 28. Always give it a label: it is the tooltip and the accessible name. */
export const ToolButton = forwardRef<HTMLButtonElement, Common & { icon: TablerIcon; label: string; on?: boolean; size?: number; menu?: boolean; children?: ReactNode }>(
  function ToolButton({ icon, label, on, size = 16, menu, className, children, tip, ...p }, ref) {
    return (
      <button
        ref={ref}
        {...common({ ...p, tip: tip ?? label })}
        aria-label={label}
        aria-pressed={on}
        aria-haspopup={menu ? "menu" : undefined}
        className={cx("nx-tb", className)}
      >
        {p.busy ? <Mark name="ask" title="Working" /> : <Icon as={icon} size={size} />}
        {children}
      </button>
    );
  },
);
