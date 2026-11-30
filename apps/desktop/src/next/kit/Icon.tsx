import type { TablerIcon } from "@tabler/icons-react";
import { cx } from "./cx";

/** Every icon in the new look: Tabler, 16 px, stroke 1.75, current color. */
export function Icon({ as: As, size = 16, stroke = 1.75, className }: { as: TablerIcon; size?: number; stroke?: number; className?: string }) {
  return <As size={size} stroke={stroke} aria-hidden className={cx("nx-ic", className)} />;
}
