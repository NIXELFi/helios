/**
 * The five arcade games as the new look draws them: on the app's own paper, light
 * or dark, with the app's own colors. Pictures only. Every position and size comes
 * from the game, so what can be hit is exactly what it was.
 */
import { publishHud, setSkin } from "../../modules/games/lib/skin";
import { GRID, type SnakeState } from "../../modules/games/games/snake/logic";
import { BALL_R, BRICK_H, BRICK_TOP, BRICK_W, COLS as BCOLS, H as BH, PADDLE_H, PADDLE_W, PADDLE_Y, ROWS as BROWS, W as BW, type BreakoutState } from "../../modules/games/games/breakout/logic";
import { BIRD_R, BIRD_X, GAP_H, PIPE_W, WORLD, type FlappyState } from "../../modules/games/games/flappy/logic";
import { COLS, KINDS, ROWS, cellsOf, dropY, type Kind, type TetrisState } from "../../modules/games/games/tetris/logic";
import { reducedMotion, tokens } from "../kit";

type Ctx = CanvasRenderingContext2D;

/* ---------- the app's colors, read once per theme ---------- */

const NAMES = ["content", "stage-flat", "well", "well2", "line", "line2", "ink", "ink2", "glyph", "accent", "gold", "t-SUS", "t-CHA", "t-ENG", "t-DRI", "t-AEM", "t-DAQ"] as const;
/** `lead`: the garnet of the thing you steer, bright enough to see on the dark paper. */
type Palette = Record<(typeof NAMES)[number], string> & { dark: boolean; lead: string };
let pal: { theme: string; p: Palette } | null = null;
function palette(ctx: Ctx): Palette {
  const theme = document.documentElement.getAttribute("data-theme") ?? "";
  if (pal?.theme !== theme) {
    const dark = theme === "dark";
    const t = tokens(ctx.canvas, NAMES);
    pal = { theme, p: { ...t, dark, lead: dark ? "#D2597C" : t.accent } };
  }
  return pal.p;
}

const rgb = (c: string): [number, number, number] => {
  const h = c.replace("#", "");
  const n = parseInt(h.length === 3 ? [...h].map((x) => x + x).join("") : h.slice(0, 6), 16);
  return Number.isNaN(n) ? [128, 128, 128] : [n >> 16, (n >> 8) & 255, n & 255];
};
const mixed = new Map<string, string>();
function mix(a: string, b: string, t: number): string {
  const k = `${a}|${b}|${Math.round(t * 64)}`;
  let v = mixed.get(k);
  if (!v) {
    const [x, y] = [rgb(a), rgb(b)];
    v = `rgb(${x.map((n, i) => Math.round(n + (y[i]! - n) * t)).join(",")})`;
    if (mixed.size > 2000) mixed.clear();
    mixed.set(k, v);
  }
  return v;
}

function round(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}
function dot(ctx: Ctx, x: number, y: number, r: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
  ctx.fill();
}
const now = () => performance.now() / 1000;

/** Small things that fade: only for the eye, and not at all under reduced motion. */
interface Fade { at: number; draw: (ctx: Ctx, t: number) => void; life: number }
const fades = new WeakMap<HTMLCanvasElement, { list: Fade[]; memo: unknown }>();
function scene(ctx: Ctx): { list: Fade[]; memo: unknown } {
  let s = fades.get(ctx.canvas);
  if (!s) fades.set(ctx.canvas, (s = { list: [], memo: null }));
  return s;
}
function runFades(ctx: Ctx, s: { list: Fade[] }) {
  const t = now();
  s.list = s.list.filter((f) => t - f.at < f.life);
  for (const f of s.list) {
    ctx.save();
    f.draw(ctx, (t - f.at) / f.life);
    ctx.restore();
  }
}
function add(s: { list: Fade[] }, life: number, draw: Fade["draw"]) {
  if (!reducedMotion()) s.list.push({ at: now(), life, draw });
}

/* ---------- snake ---------- */

const CELL = 20;
const mid = (v: number) => v * CELL + CELL / 2;

function snake(ctx: Ctx, s: SnakeState) {
  const p = palette(ctx);
  const size = GRID * CELL;
  publishHud([{ label: "Score", value: s.score }, { label: "Length", value: s.snake.length }]);
  ctx.fillStyle = p.content;
  ctx.fillRect(0, 0, size, size);
  // A dot where the lanes cross: enough to aim by.
  ctx.fillStyle = p.line2;
  for (let y = 1; y < GRID; y++) for (let x = 1; x < GRID; x++) ctx.fillRect(x * CELL - 0.75, y * CELL - 0.75, 1.5, 1.5);

  const sc = scene(ctx);
  const was = sc.memo as { score: number; x: number; y: number } | null;
  if (was && s.score > was.score) {
    const { x, y } = was;
    add(sc, 0.35, (c, t) => {
      c.globalAlpha = 1 - t;
      c.strokeStyle = p.gold;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(mid(x), mid(y), 6 + t * 14, 0, Math.PI * 2);
      c.stroke();
    });
  }
  sc.memo = { score: s.score, x: s.food.x, y: s.food.y };

  const breathe = reducedMotion() ? 0.5 : (Math.sin(now() * 3) + 1) / 2;
  ctx.globalAlpha = 0.22;
  dot(ctx, mid(s.food.x), mid(s.food.y), 8 + breathe * 1.5, p.gold);
  ctx.globalAlpha = 1;
  dot(ctx, mid(s.food.x), mid(s.food.y), 6, p.gold);

  // One ribbon, from the tail up: every piece lies over the one behind it.
  const n = s.snake.length;
  ctx.lineCap = "round";
  ctx.lineWidth = 14;
  for (let i = n - 1; i >= 0; i--) {
    const a = s.snake[i]!;
    const b = s.snake[Math.max(0, i - 1)]!;
    ctx.strokeStyle = mix(p.lead, p.content, n > 1 ? (i / (n - 1)) * 0.4 : 0);
    ctx.beginPath();
    ctx.moveTo(mid(a.x), mid(a.y));
    ctx.lineTo(mid(b.x) + (i === 0 ? 0.01 : 0), mid(b.y));
    ctx.stroke();
  }
  const h = s.snake[0];
  if (h) {
    dot(ctx, mid(h.x), mid(h.y), 8.5, p.lead);
    const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[s.dir] as [number, number];
    for (const k of [-1, 1]) dot(ctx, mid(h.x) + dx * 3 - dy * 3.4 * k, mid(h.y) + dy * 3 + dx * 3.4 * k, 1.7, "#fff");
  }
  runFades(ctx, sc);
}

/* ---------- breakout ---------- */

function brickColor(p: Palette, row: number): string {
  const t = BROWS > 1 ? row / (BROWS - 1) : 0;
  return t < 0.5 ? mix(p.accent, p["t-ENG"], t * 2) : mix(p["t-ENG"], p.gold, t * 2 - 1);
}

function breakout(ctx: Ctx, s: BreakoutState, paddleX: number, trail: { x: number; y: number }[]) {
  const p = palette(ctx);
  publishHud([{ label: "Score", value: s.score }, { label: "Level", value: s.level }]);
  ctx.fillStyle = p.content;
  ctx.fillRect(0, 0, BW, BH);
  const sc = scene(ctx);
  const was = sc.memo as { bricks: boolean[]; level: number } | null;
  const box = (i: number) => ({ x: (i % BCOLS) * BRICK_W + 2, y: BRICK_TOP + Math.floor(i / BCOLS) * BRICK_H + 2, w: BRICK_W - 4, h: BRICK_H - 4 });
  if (was && was.level === s.level && was.bricks !== s.bricks) {
    was.bricks.forEach((on, i) => {
      if (!on || s.bricks[i]) return;
      const b = box(i);
      const color = brickColor(p, Math.floor(i / BCOLS));
      add(sc, 0.22, (c, t) => {
        c.globalAlpha = 1 - t;
        c.fillStyle = color;
        round(c, b.x + t * 5, b.y + t * 3 + t * 6, b.w - t * 10, b.h - t * 6, 4);
        c.fill();
      });
    });
  }
  sc.memo = { bricks: s.bricks, level: s.level };
  s.bricks.forEach((on, i) => {
    if (!on) return;
    const b = box(i);
    ctx.fillStyle = brickColor(p, Math.floor(i / BCOLS));
    round(ctx, b.x, b.y, b.w, b.h, 4);
    ctx.fill();
  });
  runFades(ctx, sc);
  if (!reducedMotion()) trail.forEach((q, i) => {
    ctx.globalAlpha = 0.06 + (0.2 * i) / Math.max(1, trail.length);
    dot(ctx, q.x, q.y, BALL_R * (0.5 + (0.4 * i) / Math.max(1, trail.length)), p.lead);
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.ink;
  round(ctx, paddleX, PADDLE_Y, PADDLE_W, PADDLE_H, PADDLE_H / 2);
  ctx.fill();
  dot(ctx, s.x, s.y, BALL_R, p.lead);
}

/* ---------- flappy ---------- */

const mod = (a: number, m: number) => ((a % m) + m) % m;

function ridge(ctx: Ctx, off: number, base: number, high: number, wide: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(0, WORLD.h);
  for (let x = 0; x <= WORLD.w + 8; x += 8) {
    const u = (x + off) / wide;
    ctx.lineTo(x, base - (Math.sin(u) * 0.6 + Math.sin(u * 2.3 + 1.7) * 0.3 + Math.sin(u * 0.43) * 0.5) * high);
  }
  ctx.lineTo(WORLD.w, WORLD.h);
  ctx.closePath();
  ctx.fill();
}

function flappy(ctx: Ctx, s: FlappyState, sc: { t: number; scroll: number; trail: number[] }) {
  const p = palette(ctx);
  publishHud([{ label: "Score", value: s.score }]);
  const sky = ctx.createLinearGradient(0, 0, 0, WORLD.h);
  sky.addColorStop(0, p.content);
  sky.addColorStop(1, p.dark ? mix(p.content, p.accent, 0.16) : mix(p.content, p.gold, 0.2));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  dot(ctx, 292, 148, 38, mix(p.content, p.gold, p.dark ? 0.16 : 0.34));
  const ground = p.dark ? p.well2 : p.line2;
  ridge(ctx, sc.scroll * 0.12, 448, 46, 96, mix(p.content, ground, 0.35));
  ridge(ctx, sc.scroll * 0.28 + 300, 512, 34, 70, mix(p.content, ground, 0.6));

  const stone = p.dark ? mix(p.well2, p.ink, 0.12) : mix(p.line2, p.ink, 0.16);
  for (const q of s.pipes) {
    const top = q.gapY - GAP_H / 2;
    const low = q.gapY + GAP_H / 2;
    for (const [y, h] of [[-16, top + 16], [low, WORLD.h - low + 16]] as const) {
      ctx.fillStyle = stone;
      round(ctx, q.x, y, PIPE_W, h, 8);
      ctx.fill();
      ctx.save();
      round(ctx, q.x, y, PIPE_W, h, 8);
      ctx.clip();
      ctx.fillStyle = p.dark ? "rgba(255,255,255,.07)" : "rgba(255,255,255,.28)";
      ctx.fillRect(q.x, y, 16, h);
      ctx.fillStyle = "rgba(0,0,0,.07)";
      ctx.fillRect(q.x + PIPE_W - 14, y, 14, h);
      ctx.restore();
    }
    ctx.fillStyle = p.accent;
    round(ctx, q.x + 8, top - 9, PIPE_W - 16, 3, 1.5);
    ctx.fill();
    round(ctx, q.x + 8, low + 6, PIPE_W - 16, 3, 1.5);
    ctx.fill();
  }

  if (!reducedMotion()) sc.trail.forEach((y, i) => {
    ctx.globalAlpha = 0.04 + (i / sc.trail.length) * 0.1;
    dot(ctx, BIRD_X - (sc.trail.length - i) * 5, y, BIRD_R * 0.75, p.gold);
  });
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.translate(BIRD_X, s.y);
  ctx.rotate(Math.max(-0.4, Math.min(0.6, s.vy / 900)));
  const deep = mix(p.gold, "#5A3A00", 0.35);
  ctx.fillStyle = deep;
  ctx.beginPath();
  ctx.moveTo(-BIRD_R + 2, -3);
  ctx.lineTo(-BIRD_R - 6, -7);
  ctx.lineTo(-BIRD_R - 4, 2);
  ctx.closePath();
  ctx.fill();
  dot(ctx, 0, 0, BIRD_R, p.gold);
  const flap = reducedMotion() ? 0 : Math.sin(sc.t * 14) * 4 + (s.vy < 0 ? -2 : 1);
  ctx.fillStyle = deep;
  ctx.beginPath();
  ctx.ellipse(-3, 1 + flap * 0.4, 6.5, 4, -0.25 + flap * 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.accent;
  ctx.beginPath();
  ctx.moveTo(BIRD_R - 2, -1.5);
  ctx.lineTo(BIRD_R + 5, 1);
  ctx.lineTo(BIRD_R - 2, 3.5);
  ctx.closePath();
  ctx.fill();
  dot(ctx, 4.5, -4, 1.9, "#2A1E05");
  ctx.restore();

  ctx.fillStyle = mix(p.content, p.ink, p.dark ? 0.22 : 0.3);
  ctx.fillRect(0, WORLD.h - 4, WORLD.w, 4);
  ctx.fillStyle = p.content;
  for (let x = -mod(sc.scroll, 24); x < WORLD.w; x += 24) ctx.fillRect(x, WORLD.h - 4, 2, 4);
  if (!s.started) {
    ctx.fillStyle = p.ink2;
    ctx.font = '600 15px -apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Press Space to start", WORLD.w / 2 + 20, WORLD.h / 2);
    ctx.textAlign = "left";
  }
}

/* ---------- tetris ---------- */

const TC = 24;
const SIDE = 120;
const GAP = 12;
const HUES: Record<Kind, (typeof NAMES)[number]> = { I: "accent", O: "t-DAQ", T: "gold", S: "t-DRI", Z: "t-AEM", J: "t-ENG", L: "t-SUS" };

function block(ctx: Ctx, x: number, y: number, size: number, color: string, dark: boolean) {
  ctx.fillStyle = color;
  round(ctx, x + 1, y + 1, size - 2, size - 2, size * 0.2);
  ctx.fill();
  ctx.fillStyle = dark ? "rgba(255,255,255,.13)" : "rgba(255,255,255,.22)";
  round(ctx, x + 3.5, y + 3, size - 7, 2.5, 1.25);
  ctx.fill();
}

function well(ctx: Ctx, p: Palette, name: string, kind: Kind | null, x: number, y: number, dim: boolean) {
  ctx.fillStyle = p.ink2;
  ctx.font = '500 12px -apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(name, x, y + 11);
  ctx.fillStyle = p.well;
  round(ctx, x, y + 20, SIDE, 78, 8);
  ctx.fill();
  if (!kind) return;
  const cells = cellsOf({ kind, rot: 0, x: 0, y: 0 });
  const size = 19;
  const xs = cells.map((c) => c[0]);
  const ys = cells.map((c) => c[1]);
  const ox = x + (SIDE - (Math.max(...xs) - Math.min(...xs) + 1) * size) / 2 - Math.min(...xs) * size;
  const oy = y + 20 + (78 - (Math.max(...ys) - Math.min(...ys) + 1) * size) / 2 - Math.min(...ys) * size;
  ctx.globalAlpha = dim ? 0.35 : 1;
  for (const [cx, cy] of cells) block(ctx, ox + cx * size, oy + cy * size, size, p[HUES[kind]], p.dark);
  ctx.globalAlpha = 1;
}

function tetris(ctx: Ctx, s: TetrisState) {
  const p = palette(ctx);
  const ww = COLS * TC;
  const wh = ROWS * TC;
  publishHud([{ label: "Score", value: s.score }, { label: "Lines", value: s.lines }, { label: "Level", value: s.level }]);
  ctx.fillStyle = p.content;
  ctx.fillRect(0, 0, ww + GAP + SIDE, wh);
  // Every other column a shade apart: where a piece will fall is seen without a grid.
  ctx.fillStyle = p.well;
  round(ctx, 0, 0, ww, wh, 8);
  ctx.fill();
  ctx.save();
  round(ctx, 0, 0, ww, wh, 8);
  ctx.clip();
  ctx.fillStyle = p.dark ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.55)";
  for (let x = 0; x < COLS; x += 2) ctx.fillRect(x * TC, 0, TC, wh);
  ctx.restore();

  const sc = scene(ctx);
  const was = sc.memo as { lines: number; board: TetrisState["board"] } | null;
  if (was && s.lines > was.lines) add(sc, 0.25, (c, t) => {
    c.globalAlpha = (1 - t) * 0.5;
    c.fillStyle = p.gold;
    round(c, 0, 0, ww, wh, 8);
    c.lineWidth = 3;
    c.strokeStyle = p.gold;
    c.stroke();
  });
  sc.memo = { lines: s.lines, board: s.board };

  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const v = s.board[y]![x]!;
    if (v) block(ctx, x * TC, y * TC, TC, p[HUES[KINDS[v - 1]!]], p.dark);
  }
  if (!s.gameOver) {
    const color = p[HUES[s.piece.kind]];
    for (const [x, y] of cellsOf({ ...s.piece, y: dropY(s) })) {
      if (y < 0) continue;
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = color;
      round(ctx, x * TC + 1.5, y * TC + 1.5, TC - 3, TC - 3, 4.5);
      ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const [x, y] of cellsOf(s.piece)) if (y >= 0) block(ctx, x * TC, y * TC, TC, color, p.dark);
  }
  well(ctx, p, "Next", s.queue[0] ?? null, ww + GAP, 0, false);
  well(ctx, p, "Hold", s.hold, ww + GAP, 118, !s.canHold);
  runFades(ctx, sc);
}

export function registerSkins(): void {
  setSkin("snake", snake as never);
  setSkin("breakout", breakout as never);
  setSkin("flappy", flappy as never);
  setSkin("tetris", tetris as never);
}
