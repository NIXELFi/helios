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
