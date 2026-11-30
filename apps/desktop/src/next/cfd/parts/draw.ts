/* The gas path as a lit section on a bench. Lengths share one scale; bores are drawn wider so they can be read. */
import { PLENUM_BORE, boreAt, type GasPath, type Seg, type SegId } from "../model/gaspath";

export interface Layout { k: number; xc: number; cw: number; ky: number; y: number; W: number; H: number }
export interface Box { id: SegId; seg: Seg; x0: number; x1: number; out: boolean }

const lenOf = (s: readonly Seg[]) => s.reduce((n, a) => n + a.len, 0);

/** One layout for every path drawn together, so they line up on the cylinder. */
export function layout(paths: readonly GasPath[], W: number, H: number, o: { padL?: number; padR?: number; cw?: number; room?: number; ky?: number; y?: number } = {}): Layout {
  const padL = o.padL ?? 56;
  const padR = o.padR ?? 40;
  const cw = o.cw ?? 46;
  const mi = Math.max(1, ...paths.map((p) => lenOf(p.intake)));
  const me = Math.max(1, ...paths.map((p) => lenOf(p.exhaust)));
  const k = Math.max(0.02, (W - padL - padR - cw) / (mi + me));
  return { k, xc: padL + mi * k, cw, ky: o.ky ?? Math.max(0.2, Math.min(1.04, (H - (o.room ?? 112)) / 150)), y: o.y ?? H * 0.5, W, H };
}

export function boxes(p: GasPath, L: Layout): Box[] {
  const out: Box[] = [];
  let x = L.xc;
  for (let i = p.intake.length - 1; i >= 0; i--) {
    const s = p.intake[i]!;
    out.unshift({ id: s.id, seg: s, x0: x - s.len * L.k, x1: x, out: false });
    x -= s.len * L.k;
  }
  x = L.xc + L.cw;
  for (const s of p.exhaust) {
    out.push({ id: s.id, seg: s, x0: x, x1: x + s.len * L.k, out: true });
    x += s.len * L.k;
  }
  return out;
}

/** Outside half height in px at x. Big plenums are pressed to fit. */
function halfAt(b: Box, x: number, L: Layout): number {
  const t = b.x1 > b.x0 ? (x - b.x0) / (b.x1 - b.x0) : 0;
  const d = boreAt(b.seg, t * b.seg.len);
  const r = (d / 2) * L.ky;
  const cap = (PLENUM_BORE / 2) * L.ky * 1.06;
  return r > cap ? cap + (r - cap) * 0.15 : r;
}
const INNER: Partial<Record<SegId, number>> = { plenum: 0.6, throat: 0.62, bell: 0.62, diff: 0.62 };
const innerAt = (b: Box, x: number, L: Layout) => halfAt(b, x, L) * (INNER[b.id] ?? 0.5);

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + q, y);
  g.arcTo(x + w, y, x + w, y + h, q);
  g.arcTo(x + w, y + h, x, y + h, q);
  g.arcTo(x, y + h, x, y, q);
  g.arcTo(x, y, x + w, y, q);
  g.closePath();
}
function outline(g: CanvasRenderingContext2D, b: Box, L: Layout, grow = 0) {
  const n = b.seg.bore.length > 2 ? 24 : 1;
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    const x = b.x0 + ((b.x1 - b.x0) * i) / n;
    g[i ? "lineTo" : "moveTo"](x, L.y - halfAt(b, x, L) - grow);
  }
  for (let i = n; i >= 0; i--) {
    const x = b.x0 + ((b.x1 - b.x0) * i) / n;
    g.lineTo(x, L.y + halfAt(b, x, L) + grow);
  }
  g.closePath();
}

const METAL = {
  light: { carbon: ["#7d7873", "#4d4844", "#2c2826", "#1c1a18", "#453f3b"], steel: ["#f1e9e1", "#bfb2a6", "#86796e", "#554a42", "#978a7f"], alu: ["#fbfaf8", "#cfcac6", "#9a948e", "#625c57", "#a8a29c"] },
  dark: { carbon: ["#8a8480", "#58524e", "#2b2725", "#181615", "#3a3532"], steel: ["#d8cfc6", "#a0968d", "#6a625c", "#3f3a37", "#6f6761"], alu: ["#f4f1ee", "#bdb7b2", "#827c77", "#4c4744", "#7f7974"] },
} as const;

export interface PathOptions {
  dark: boolean;
  ink: string;
  ring: string;
  glyph: string;
  ref?: GasPath | null;
  hot?: SegId | null;
  /** Color of the gas at x, or null where nothing was recorded. */
  field?: ((x: number, boxes: Box[]) => string | null) | null;
  cylinder?: { deg: number; color: string | null; intakeLift: number; exhaustLift: number };
  mini?: boolean;
  /** y of the dimension lines. */
  dims?: number | null;
}

export function drawPath(g: CanvasRenderingContext2D, p: GasPath, L: Layout, o: PathOptions): Box[] {
  const B = boxes(p, L);
  const y = L.y;
  const d = o.dark;
  const x0 = B[0]!.x0;
  const x1 = B[B.length - 1]!.x1;
  const get = (id: SegId) => B.find((b) => b.id === id);
  const metal = (r: number, kind: Seg["kind"]) => {
    const l = g.createLinearGradient(0, y - r, 0, y + r);
    const s = METAL[d ? "dark" : "light"][kind];
    l.addColorStop(0, s[1]);
    l.addColorStop(0.14, s[0]);
    l.addColorStop(0.42, s[1]);
    l.addColorStop(0.7, s[2]);
    l.addColorStop(0.9, s[3]);
    l.addColorStop(1, s[4]);
    return l;
  };

  // Shadow on the bench.
  g.save();
  const sy = y + (PLENUM_BORE / 2) * L.ky + 26 * L.ky;
  g.translate((x0 + x1) / 2, sy);
  g.scale(1, 0.035);
  const R = (x1 - x0) * 0.52;
  const sg = g.createRadialGradient(0, 0, 0, 0, 0, R);
  sg.addColorStop(0, d ? "rgba(0,0,0,.55)" : "rgba(60,46,34,.26)");
  sg.addColorStop(0.6, d ? "rgba(0,0,0,.3)" : "rgba(60,46,34,.12)");
  sg.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sg;
  g.beginPath();
  g.arc(0, 0, R, 0, 7);
  g.fill();
  g.restore();

  // The other cylinders' pipes where they join.
  const stub = (x: number, r: number, up: number, n = 1) => {
    g.save();
    for (let q = 0; q < n; q++) {
      const dy = up * (1 + q * 0.55);
      g.beginPath();
      g.moveTo(x + 4, y);
      g.quadraticCurveTo(x - 34, y + dy * 4, x - 74 - q * 14, y + dy * (30 + q * 10) * L.ky);
      g.strokeStyle = d ? "#37322f" : "#8f857c";
      g.lineWidth = r * 2;
      g.stroke();
      g.strokeStyle = d ? "#5b544f" : "#b9afa6";
      g.lineWidth = r * 1.5;
      g.stroke();
      g.strokeStyle = d ? "#7d746d" : "#ddd5cd";
      g.lineWidth = r * 0.55;
      g.stroke();
    }
    g.restore();
  };
  if (!o.mini) {
    const prim = get("primary")!;
    const coll = get("collector")!;
    const rp = halfAt(prim, prim.x1, L);
    if (p.two) {
      const sec = get("secondary")!;
      stub(sec.x0, rp, 1);
      stub(coll.x0, halfAt(sec, sec.x1, L), -1);
    } else {
      stub(coll.x0, rp, 1, 2);
      stub(coll.x0, rp, -1);
    }
  }

  const cx = L.xc;
  const cw = L.cw;
  const hr = 22 * L.ky;
  const st = Math.max(40, Math.min(96, p.stroke * 1.46)) * L.ky;
  const top = y - hr;
  const cb = y + hr + st;

  for (const b of B) {
    if (b.id === "throat") continue;
    const r = Math.max(halfAt(b, b.x0, L), halfAt(b, b.x1, L), halfAt(b, (b.x0 + b.x1) / 2, L));
    g.fillStyle = metal(r, b.seg.kind);
    if (b.id === "plenum" && b.seg.bore.length === 2) {
      rr(g, b.x0, y - r, b.x1 - b.x0, r * 2, Math.min(16 * L.ky, (b.x1 - b.x0) * 0.25));
      g.fill();
    } else if (b.id === "bell") {
      const t = get("throat")!;
      const ra = halfAt(b, b.x0, L);
      const rb = halfAt(b, b.x1, L);
      const xe = t.x1;
      const m = (b.x0 + xe) / 2;
      g.beginPath();
      g.moveTo(b.x0, y - ra);
      g.bezierCurveTo(b.x0 + (m - b.x0) * 0.5, y - rb - (ra - rb) * 0.12, m, y - rb, xe, y - rb);
      g.lineTo(xe, y + rb);
      g.bezierCurveTo(m, y + rb, b.x0 + (m - b.x0) * 0.5, y + rb + (ra - rb) * 0.12, b.x0, y + ra);
      g.closePath();
      g.fill();
    } else {
      outline(g, b, L);
      g.fill();
      if (b.id === "runner" && !o.mini) {
        const r0 = halfAt(b, b.x0, L);
        g.beginPath();
        g.moveTo(b.x0 - 9, y - r0 * 1.3);
        g.quadraticCurveTo(b.x0 - 8, y - r0, b.x0 + 2, y - r0);
        g.lineTo(b.x0 + 2, y + r0);
        g.quadraticCurveTo(b.x0 - 8, y + r0, b.x0 - 9, y + r0 * 1.3);
        g.closePath();
        g.fill();
      }
    }
  }
  if (!o.mini) {
    const flange = (x: number, r: number, w: number) => {
      g.fillStyle = metal(r, "alu");
      rr(g, x - w / 2, y - r, w, r * 2, 1.5);
      g.fill();
    };
    const diff = get("diff")!;
    const run = get("runner")!;
    const prim = get("primary")!;
    const coll = get("collector")!;
    flange(diff.x1 - 1, 34 * L.ky, 5);
    flange(run.x1, halfAt(run, run.x1, L) * 1.34, 6);
    flange(prim.x0, halfAt(prim, prim.x0, L) * 1.4, 6);
    flange(coll.x1, halfAt(coll, coll.x1, L) * 1.16, 4);
  }

  // Head and cylinder.
  const bg = g.createLinearGradient(cx, 0, cx + cw, 0);
  const cc = d ? ["#6d6762", "#aaa39d", "#4c4744"] : ["#a9a29c", "#e6e1dc", "#8d8680"];
  bg.addColorStop(0, cc[0]!);
  bg.addColorStop(0.3, cc[1]!);
  bg.addColorStop(1, cc[2]!);
  g.fillStyle = bg;
  rr(g, cx - 5, top - 10 * L.ky, cw + 10, hr * 2 + 10 * L.ky, 4);
  g.fill();
  rr(g, cx - 3, y + hr - 2, cw + 6, st + 6, 3);
  g.fill();
  if (!o.mini) {
    g.fillStyle = d ? "rgba(0,0,0,.28)" : "rgba(60,50,42,.22)";
    for (let i = 0; i < 5; i++) {
      g.fillRect(cx - 5, y + hr + 8 + (i * st) / 5.4, 5, 2);
      g.fillRect(cx + cw, y + hr + 8 + (i * st) / 5.4, 5, 2);
    }
  }

  // The cut: what the gas sees.
  const inner = (x: number): number => {
    for (const b of B) if (x >= b.x0 && x <= b.x1) return innerAt(b, x, L);
    return 0;
  };
  const left: number[] = [];
  for (let x = x0; x <= cx + 4; x += 1) left.push(x);
  const right: number[] = [];
  for (let x = cx + cw; x <= x1; x += 1) right.push(x);
  const lh = (x: number) => (x > cx ? hr * 0.55 : inner(x));
  g.save();
  g.beginPath();
  left.forEach((x, i) => g[i ? "lineTo" : "moveTo"](x, y - lh(x)));
  for (let i = left.length - 1; i >= 0; i--) g.lineTo(left[i]!, y + lh(left[i]!));
  g.closePath();
  g.moveTo(cx + cw - 4, y - hr * 0.55);
  for (const x of right) g.lineTo(x, y - inner(x));
  for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i]!, y + inner(right[i]!));
  g.lineTo(cx + cw - 4, y + hr * 0.55);
  g.closePath();
  g.moveTo(cx + 3, y - hr * 0.7);
  g.lineTo(cx + cw - 3, y - hr * 0.7);
  g.lineTo(cx + cw - 3, cb);
  g.lineTo(cx + 3, cb);
  g.closePath();
  g.clip();
  const ig = g.createLinearGradient(0, y - 40 * L.ky, 0, y + 40 * L.ky);
  if (d) {
    ig.addColorStop(0, "#0e0c0c");
    ig.addColorStop(1, "#3a3431");
  } else {
    ig.addColorStop(0, "#4b433d");
    ig.addColorStop(0.35, "#6d635b");
    ig.addColorStop(1, "#b9aea4");
  }
  g.fillStyle = ig;
  g.fillRect(x0, 0, x1 - x0, L.H);
  if (o.field) {
    const h = PLENUM_BORE * L.ky * 1.3;
    for (let x = Math.floor(x0); x < x1; x++) {
      if (x > cx && x < cx + cw) continue;
      const c = o.field(x + 0.5, B);
      if (!c) continue;
      g.fillStyle = c;
      g.fillRect(x, y - h / 2, 2, h);
    }
    if (o.cylinder?.color) {
      g.fillStyle = o.cylinder.color;
      g.fillRect(cx, y - hr * 0.7, cw, cb - y + hr);
    }
  }
  g.restore();

  g.lineWidth = 1;
  const trace = (dir: 1 | -1) => {
    g.beginPath();
    left.forEach((x, i) => x <= cx && g[i ? "lineTo" : "moveTo"](x, y + dir * inner(x)));
    right.forEach((x, i) => g[i ? "lineTo" : "moveTo"](x, y + dir * inner(x)));
    g.stroke();
  };
  g.strokeStyle = d ? "rgba(0,0,0,.6)" : "rgba(40,30,24,.5)";
  trace(-1);
  g.strokeStyle = d ? "rgba(255,255,255,.24)" : "rgba(255,255,255,.85)";
  trace(1);

  // Piston, rod, valves.
  const a = ((o.cylinder?.deg ?? 470) * Math.PI) / 180;
  const trav = (1 - Math.cos(a)) / 2;
  const py = y + hr * 0.78 + trav * (st - 20 * L.ky);
  const pg = g.createLinearGradient(cx, 0, cx + cw, 0);
  pg.addColorStop(0, d ? "#57514d" : "#8b847e");
  pg.addColorStop(0.35, d ? "#c4bdb7" : "#fbf9f7");
  pg.addColorStop(1, d ? "#4a4541" : "#7e7771");
  g.fillStyle = pg;
  rr(g, cx + 4, py, cw - 8, 17 * L.ky, 2);
  g.fill();
  g.fillStyle = "rgba(0,0,0,.4)";
  g.fillRect(cx + 4, py + 4 * L.ky, cw - 8, 1);
  g.fillRect(cx + 4, py + 8 * L.ky, cw - 8, 1);
  g.save();
  g.beginPath();
  g.rect(cx + 2, py + 16 * L.ky, cw - 4, Math.max(0, cb - py - 8 * L.ky));
  g.clip();
  g.strokeStyle = d ? "#8b847e" : "#6f6862";
  g.lineWidth = 6 * Math.min(1, cw / 46);
  g.beginPath();
  g.moveTo(cx + cw / 2, py + 14 * L.ky);
  g.lineTo(cx + cw / 2 + Math.sin(a) * cw * 0.3, cb + 18);
  g.stroke();
  g.restore();
  const valve = (x: number, dir: 1 | -1, open: number) => {
    const ly = y - hr * 0.1 + open * 9 * L.ky;
    g.strokeStyle = d ? "#d9d2cc" : "#f7f4f1";
    g.lineWidth = Math.max(1, 2 * Math.min(1, cw / 46));
    g.beginPath();
    g.moveTo(x - dir * 5, top - 14 * L.ky + open * 9 * L.ky);
    g.lineTo(x, ly);
    g.stroke();
    g.fillStyle = g.strokeStyle;
    g.beginPath();
    g.ellipse(x, ly + 2, cw * 0.19, 2.6, 0, 0, 7);
    g.fill();
    g.strokeStyle = "rgba(0,0,0,.35)";
    g.lineWidth = 0.7;
    g.stroke();
  };
  valve(cx + cw * 0.28, 1, o.cylinder?.intakeLift ?? 0.4);
  valve(cx + cw * 0.72, -1, o.cylinder?.exhaustLift ?? 0);

  // What it was, dashed.
  if (o.ref) {
    const was = boxes(o.ref, L);
    g.setLineDash([4, 3]);
    g.lineWidth = 1.2;
    g.strokeStyle = o.ink;
    for (const id of ["plenum", "runner", "primary", "secondary", "collector"] as const) {
      const s = was.find((b) => b.id === id);
      const t = get(id);
      if (!s) continue;
      const moved = !t || Math.abs(s.x0 - t.x0) > 0.4 || Math.abs(s.x1 - t.x1) > 0.4 || Math.abs(halfAt(s, s.x0, L) - halfAt(t, t.x0, L)) > 0.3 || Math.abs(halfAt(s, s.x1, L) - halfAt(t, t.x1, L)) > 0.3;
      if (!moved) continue;
      outline(g, s, L, 2);
      g.stroke();
    }
    g.setLineDash([]);
  }
  if (o.hot) {
    const s = get(o.hot);
    if (s) {
      g.strokeStyle = o.ring;
      g.lineWidth = 1.5;
      outline(g, s, L, 4);
      g.stroke();
    }
  }
  if (o.dims) {
    const dy = o.dims;
    g.strokeStyle = o.glyph;
    g.lineWidth = 1;
    for (const b of B) {
      if (!["plenum", "runner", "primary", "secondary", "collector"].includes(b.id)) continue;
      const l = b.x0 + 1.5;
      const r = b.x1 - 1.5;
      g.beginPath();
      g.moveTo(l, dy);
      g.lineTo(r, dy);
      g.moveTo(l, dy - 4);
      g.lineTo(l, dy + 4);
      g.moveTo(r, dy - 4);
      g.lineTo(r, dy + 4);
      g.stroke();
      g.globalAlpha = 0.45;
      g.beginPath();
      g.moveTo(l, dy + 6);
      g.lineTo(l, y - halfAt(b, b.x0, L) - 4);
      g.moveTo(r, dy + 6);
      g.lineTo(r, y - halfAt(b, b.x1, L) - 4);
      g.stroke();
      g.globalAlpha = 1;
    }
    const t = get("throat")!;
    g.beginPath();
    g.moveTo((t.x0 + t.x1) / 2, dy - 2);
    g.lineTo((t.x0 + t.x1) / 2, y - halfAt(t, t.x0, L) - 4);
    g.stroke();
  }
  return B;
}

/* ---------- color ramps ---------- */

export type Lut = Uint8ClampedArray;
const ramp = (stops: readonly (readonly [number, number, number])[]): Lut => {
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const j = Math.min(stops.length - 2, Math.floor(t));
    const f = t - j;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = stops[j]![k]! * (1 - f) + stops[j + 1]![k]! * f;
  }
  return out;
};
const cache = new Map<string, Lut>();
const named = (key: string, make: () => Lut) => {
  let v = cache.get(key);
  if (!v) cache.set(key, (v = make()));
  return v;
};
/** Below and above the middle: blue and orange, never red and green. */
export const diverging = (dark: boolean): Lut => named(`d${dark}`, () => ramp(dark ? [[104, 178, 255], [58, 118, 190], [38, 62, 96], [44, 41, 40], [110, 64, 28], [201, 118, 42], [255, 190, 104]] : [[14, 72, 152], [66, 132, 208], [168, 203, 238], [247, 244, 240], [246, 200, 146], [219, 128, 40], [146, 66, 4]]));
export const heat = (dark: boolean): Lut => named(`h${dark}`, () => ramp(dark ? [[36, 33, 32], [82, 36, 48], [158, 62, 56], [228, 130, 66], [255, 222, 150]] : [[252, 250, 246], [249, 232, 198], [240, 182, 112], [206, 98, 54], [122, 24, 46]]));
export const css = (l: Lut, t: number): string => {
  const i = Math.max(0, Math.min(255, Math.round(t * 255))) * 3;
  return `rgb(${l[i]},${l[i + 1]},${l[i + 2]})`;
};
/** Readable words on a heat cell. */
export const inkOn = (l: Lut, t: number): string => {
  const i = Math.max(0, Math.min(255, Math.round(t * 255))) * 3;
  return 0.299 * l[i]! + 0.587 * l[i + 1]! + 0.114 * l[i + 2]! > 140 ? "#211D1A" : "#F1EDEA";
};

/** Contour segments of a grid, in grid units. */
export function iso(grid: readonly (readonly number[])[], level: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const at = (a: number, b: number) => (level - a) / (b - a);
  for (let j = 0; j < grid.length - 1; j++)
    for (let i = 0; i < grid[j]!.length - 1; i++) {
      const a = grid[j]![i]!;
      const b = grid[j]![i + 1]!;
      const c = grid[j + 1]![i + 1]!;
      const d = grid[j + 1]![i]!;
      if (![a, b, c, d].every(Number.isFinite)) continue;
      const p: [number, number][] = [];
      if (a < level !== b < level) p.push([i + at(a, b), j]);
      if (b < level !== c < level) p.push([i + 1, j + at(b, c)]);
      if (d < level !== c < level) p.push([i + at(d, c), j + 1]);
      if (a < level !== d < level) p.push([i, j + at(a, d)]);
      for (let k = 0; k + 1 < p.length; k += 2) out.push([p[k]![0], p[k]![1], p[k + 1]![0], p[k + 1]![1]]);
    }
  return out;
}
export function niceTicks(lo: number, hi: number, want: number): number[] {
  if (!(hi > lo)) return [lo];
  const sp = (hi - lo) / Math.max(1, want);
  const m = 10 ** Math.floor(Math.log10(sp));
  const s = ([1, 2, 2.5, 5, 10].find((q) => q * m >= sp - 1e-12) ?? 10) * m;
  const out: number[] = [];
  for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-9; v += s) out.push(Number(v.toPrecision(10)));
  return out;
}
