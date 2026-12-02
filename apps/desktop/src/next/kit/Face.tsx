import { memo, useSyncExternalStore } from "react";
import { cx } from "./cx";
import { faceFill, facesVersion, initials, subscribeFaces } from "./people";

/** 24, 20 and 18 carry initials; 16 never does and always stands next to a name. */
export const Face = memo(function Face({ name, size = 18, alone = false, className }: { name: string; size?: number; alone?: boolean; className?: string }) {
  useSyncExternalStore(subscribeFaces, facesVersion, facesVersion);
  const text = size >= 18 ? initials(name) : null;
  // Two of the widest letters are wider than a small face.
  const wide = size <= 20 && !!text && /^[MW]{2}$/.test(text);
  return (
    <span
      className={cx("nx-face", className)}
      style={{ width: size, height: size, background: faceFill(name), fontSize: size >= 36 ? 15 : wide ? 9 : 10, letterSpacing: wide ? "-0.04em" : undefined }}
      {...(alone ? { role: "img", "aria-label": name, "data-tip": name } : { "aria-hidden": true })}
    >
      {text}
    </span>
  );
});

export function FaceStack({ names, size = 20, max = 3 }: { names: readonly string[]; size?: number; max?: number }) {
  return (
    <span className="nx-stack" aria-hidden>
      {names.slice(0, max).map((n) => (
        <Face key={n} name={n} size={size} />
      ))}
    </span>
  );
}

export function PersonChip({ name, label, onClick }: { name: string; label?: string; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const inner = (
    <>
      <Face name={name} size={18} />
      <span className="nx-cut">{label ?? name}</span>
    </>
  );
  if (!onClick) return <span className="nx-chip nx-still">{inner}</span>;
  return (
    <button type="button" className="nx-chip" aria-haspopup="true" onClick={onClick}>
      {inner}
    </button>
  );
}
