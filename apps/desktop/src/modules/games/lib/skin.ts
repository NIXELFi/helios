// How a canvas game writes its words. Classic keeps its scoreboard type. Inside
// the new look (a `.nx-gm-root` around the canvas) the same numbers are set in
// the window's own type, as words, and the key list is left to the pane beside
// the game, which already shows it.

export const isPlain = (canvas: HTMLCanvasElement | null | undefined): boolean => !!canvas?.closest?.(".nx-gm-root");

const SYSTEM = '-apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

/** The font of a number or a label on a canvas. */
export function hudFont(canvas: HTMLCanvasElement | null | undefined, weight: number, px: number): string {
  return isPlain(canvas) ? `${weight >= 700 ? 600 : weight} ${Math.max(11, px)}px ${SYSTEM}` : `${weight} ${px}px Orbitron, sans-serif`;
}
/** `SCORE` in classic, `Score` in the new look. */
export function hudWord(canvas: HTMLCanvasElement | null | undefined, word: string): string {
  return isPlain(canvas) ? word.charAt(0) + word.slice(1).toLowerCase() : word;
}

/**
 * The context, in the game's own units. Classic: as it always was. In the new
 * look the picture is drawn larger, so the canvas gets as many pixels as it
 * covers on the screen, or its words would be a blurred enlargement.
 */
export function gameContext(canvas: HTMLCanvasElement | null | undefined, w: number, h: number): CanvasRenderingContext2D | null {
  const ctx = canvas?.getContext("2d") ?? null;
  if (!ctx || !canvas || !isPlain(canvas)) return ctx;
  const wide = canvas.getBoundingClientRect().width || w;
  const r = Math.max(1, Math.min(4, Math.round((wide / w) * (window.devicePixelRatio || 1) * 4) / 4));
  if (canvas.width !== Math.round(w * r)) {
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
  }
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  return ctx;
}

/**
 * A game's picture in the new look. Registered by next/games; classic never sees
 * one. A skin draws what it is handed and decides nothing: rules, speeds, keys and
 * scores stay in the game.
 */
export type Skin = (ctx: CanvasRenderingContext2D, ...data: never[]) => void;
const skins = new Map<string, Skin>();
export const setSkin = (id: string, skin: Skin): void => void skins.set(id, skin);
export function skinOf(canvas: HTMLCanvasElement | null | undefined, id: string): ((ctx: CanvasRenderingContext2D, ...data: unknown[]) => void) | null {
  const s = skins.get(id);
  return s && isPlain(canvas) ? (s as unknown as (ctx: CanvasRenderingContext2D, ...data: unknown[]) => void) : null;
}

/** What stands over the board in the new look: `Score 120`, `Level 2`. */
export interface HudItem { label: string; value: number }
let hud: readonly HudItem[] = [];
const hudSubs = new Set<() => void>();
export function publishHud(items: readonly HudItem[]): void {
  if (items.length === hud.length && items.every((x, i) => x.label === hud[i]!.label && x.value === hud[i]!.value)) return;
  hud = items;
  for (const f of hudSubs) f();
}
export const hudStore = {
  get: (): readonly HudItem[] => hud,
  sub: (f: () => void): (() => void) => {
    hudSubs.add(f);
    return () => void hudSubs.delete(f);
  },
};
