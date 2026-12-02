/**
 * Start-up and restore animations, in preview. Nick picks one; the rest go.
 *
 * Pure data, no DOM: the Vite plugin (vite-plugins/bootSplash.ts) reads the ids
 * and the default from here when it inlines the boot script into index.html,
 * so the first painted frame is already the chosen variant.
 */

export type BootVariantId = "mark" | "sunrise" | "trace" | "cascade" | "settle";

export interface BootVariant {
  id: BootVariantId;
  label: string;
  /** One line for the preview picker. */
  about: string;
  /** The intro plays at least this long (ms from first paint) before the
   *  hand-off starts, so a fast boot never cuts it off mid-stroke. */
  minIntro: number;
  /** How long the hand-off to the app runs (ms). */
  exitMs: number;
  /** How long the restore-from-minimized entrance runs (ms). */
  backMs: number;
}

export const BOOT_VARIANTS: readonly BootVariant[] = [
  {
    id: "mark",
    label: "Mark",
    about: "The app icon draws its outline, fills in, then flies into the title bar logo.",
    minIntro: 500,
    exitMs: 440,
    backMs: 360,
  },
  {
    id: "sunrise",
    label: "Sunrise",
    about: "A gold sun rises over a hairline horizon and floods out into the app.",
    minIntro: 540,
    exitMs: 400,
    backMs: 420,
  },
  {
    id: "trace",
    label: "Trace",
    about: "A speed trace sweeps across, then folds into the toolbar's bottom edge.",
    minIntro: 540,
    exitMs: 420,
    backMs: 420,
  },
  {
    id: "cascade",
    label: "Cascade",
    about: "No splash: title bar, sidebar and content arrive in quick steps.",
    minIntro: 0,
    exitMs: 360,
    backMs: 240,
  },
  {
    id: "settle",
    label: "Settle",
    about: "The icon fades up, then the app settles from soft focus to sharp.",
    minIntro: 320,
    exitMs: 360,
    backMs: 240,
  },
];

export const DEFAULT_BOOT_VARIANT: BootVariantId = "mark";

/** localStorage key holding the chosen variant id. */
export const BOOT_ANIM_KEY = "helios:bootAnim";

export function bootVariant(id: string | null | undefined): BootVariant {
  return (
    BOOT_VARIANTS.find((v) => v.id === id) ??
    BOOT_VARIANTS.find((v) => v.id === DEFAULT_BOOT_VARIANT)!
  );
}
