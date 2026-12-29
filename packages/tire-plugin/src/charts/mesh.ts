// 3D mesh renderer: a surface z(x, y) with optional test points, drawn on a 2D
// canvas with an orthographic camera and the painter's algorithm. Pure drawing,
// no DOM beyond the context.

import { lerpMap, mapOf } from "./colormap";
import type { ChartSpec, MeshCamera, MeshSpec } from "./plotSpec";
import type { ChartInk } from "./theme";
import { niceTicks, tickLabel } from "./useSize";

const RAD = Math.PI / 180;
const MAX_QX = 45;
const MAX_QY = 35;
const MAX_POINTS = 6000;
/** Half height of the unit box (x, y span ±1), so surfaces don't look tall. */
const ZH = 0.75;
const PAD = { l: 46, r: 28, t: 14, b: 34 };

export const meshValid = (m: MeshSpec | undefined): m is MeshSpec => !!m && m.xs.length > 1 && m.ys.length > 1 && m.z.length > 1;

function extent(a: ArrayLike<number>, into: [number, number] = [Infinity, -Infinity]): [number, number] {
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (Number.isFinite(v)) {
      if (v < into[0]) into[0] = v;
      if (v > into[1]) into[1] = v;
    }
  }
  return into;
}

const widen = (r: [number, number]): [number, number] => {
  if (!Number.isFinite(r[0]) || !Number.isFinite(r[1])) return [0, 1];
  return r[1] > r[0] ? r : [r[0] - 1, r[1] + 1];
};

/** [lo, hi] of z: the mesh plus the points; symmetric about 0 for the diverging colormap. */
export function meshZRange(m: MeshSpec): [number, number] {
  const r: [number, number] = [Infinity, -Infinity];
  for (const row of m.z) extent(row, r);
  for (const p of m.points ?? []) extent(p.z, r);
  if (!Number.isFinite(r[0])) return [0, 1];
  if (m.colormap === "diverging") {
    const a = Math.max(Math.abs(r[0]), Math.abs(r[1])) || 1;
    return [-a, a];
  }
  if (r[1] === r[0]) r[1] = r[0] + 1;
  return r;
}

/** n indices spanning 0…n−1 using at most `max` intervals. */
function pick(n: number, max: number): number[] {
  const q = Math.min(n - 1, max);
  const out: number[] = [];
  for (let i = 0; i <= q; i++) out.push(Math.round((i * (n - 1)) / q));
  return out;
}

const family = (ink: ChartInk) => ink.font.split(" ").slice(1).join(" ");

export function drawMesh(ctx: CanvasRenderingContext2D, rect: { l: number; t: number; w: number; h: number }, spec: ChartSpec, cam: MeshCamera, ink: ChartInk, color: (c: string) => string): void {
  const m = spec.mesh;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.l, rect.t, rect.w, rect.h);
  ctx.clip();
  if (!meshValid(m)) {
    ctx.font = ink.font;
    ctx.fillStyle = ink.ink2;
    ctx.textAlign = "center";
    ctx.fillText("No data", rect.l + rect.w / 2, rect.t + rect.h / 2);
    ctx.restore();
    return;
  }

  // ranges → unit box
  const [x0, x1] = widen(extent(m.xs));
  const [y0, y1] = widen(extent(m.ys));
  const [z0, z1] = meshZRange(m);
  const nx = (x: number) => ((x - x0) / (x1 - x0)) * 2 - 1;
  const ny = (y: number) => ((y - y0) / (y1 - y0)) * 2 - 1;
  const nz = (z: number) => ((z - z0) / (z1 - z0) - 0.5) * 2 * ZH;

  // camera
  const az = cam.az * RAD;
  const el = Math.min(89.5, Math.max(0, cam.el)) * RAD;
  const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
  const zoom = Math.min(8, Math.max(0.1, cam.zoom ?? 1));
  const iw = Math.max(20, rect.w - PAD.l - PAD.r);
  const ih = Math.max(20, rect.h - PAD.t - PAD.b);
  // Fit the box tightly at this azimuth (half-widths of the rotated unit box).
  const span = Math.abs(ca) + Math.abs(sa);
  const S = Math.min(iw / (2 * span), ih / (2 * (span * se + ZH * ce))) * zoom;
  const cx = rect.l + PAD.l + iw / 2;
  const cy = rect.t + PAD.t + ih / 2;
  const o = { x: 0, y: 0, d: 0 };
  /** Unit-box point → screen x, y and depth (larger = farther), into `o`. */
  const proj = (X: number, Y: number, Z: number) => {
    const xr = X * ca - Y * sa;
    const yr = X * sa + Y * ca;
    o.x = cx + xr * S;
    o.y = cy - (Z * ce + yr * se) * S;
    o.d = yr * ce - Z * se;
  };
  const scr = (X: number, Y: number, Z: number): [number, number] => {
    proj(X, Y, Z);
    return [o.x, o.y];
  };

  const xt = niceTicks(x0, x1, 5);
  const yt = niceTicks(y0, y1, 5);
  const zt = niceTicks(z0, z1, 5);
  // The walls behind the surface: sign of the x = ±1 / y = ±1 plane that is farther away.
  const Xw = sa >= 0 ? 1 : -1;
  const Yw = ca >= 0 ? 1 : -1;

  // ── back walls: grid, then box edges
  ctx.lineWidth = 1;
  ctx.strokeStyle = ink.line;
  ctx.beginPath();
  const seg = (a: [number, number, number], b: [number, number, number]) => {
    const p = scr(a[0], a[1], a[2]);
    const q = scr(b[0], b[1], b[2]);
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
  };
  for (const t of yt) { const Y = ny(t); seg([Xw, Y, -ZH], [Xw, Y, ZH]); seg([-1, Y, -ZH], [1, Y, -ZH]); }
  for (const t of zt) { const Z = nz(t); seg([Xw, -1, Z], [Xw, 1, Z]); seg([-1, Yw, Z], [1, Yw, Z]); }
  for (const t of xt) { const X = nx(t); seg([X, Yw, -ZH], [X, Yw, ZH]); seg([X, -1, -ZH], [X, 1, -ZH]); }
  ctx.stroke();
  ctx.strokeStyle = ink.line2;
  ctx.beginPath();
  seg([-1, -1, -ZH], [1, -1, -ZH]); seg([1, -1, -ZH], [1, 1, -ZH]); seg([1, 1, -ZH], [-1, 1, -ZH]); seg([-1, 1, -ZH], [-1, -1, -ZH]);
  seg([Xw, -1, -ZH], [Xw, -1, ZH]); seg([Xw, 1, -ZH], [Xw, 1, ZH]); seg([Xw, -1, ZH], [Xw, 1, ZH]);
  seg([-1, Yw, ZH], [1, Yw, ZH]); seg([-1, Yw, -ZH], [-1, Yw, ZH]); seg([1, Yw, -ZH], [1, Yw, ZH]);
  ctx.stroke();

  // ── surface nodes
  const cols = pick(m.xs.length, MAX_QX);
  const rows = pick(m.ys.length, MAX_QY);
  const nc = cols.length;
  const nr = rows.length;
  const NX = new Float64Array(nc * nr);
  const NY = new Float64Array(nc * nr);
  const ND = new Float64Array(nc * nr);
  const NZ = new Float64Array(nc * nr);
  for (let j = 0; j < nr; j++)
    for (let i = 0; i < nc; i++) {
      const z = m.z[rows[j]]?.[cols[i]];
      const k = j * nc + i;
      NZ[k] = z;
      if (!Number.isFinite(z)) {
        ND[k] = NaN;
        continue;
      }
      proj(nx(m.xs[cols[i]]), ny(m.ys[rows[j]]), nz(z));
      NX[k] = o.x;
      NY[k] = o.y;
      ND[k] = o.d;
    }
  const qw = nc - 1;
  const qn = qw * (nr - 1);

  // ── points
  const sets = m.points ?? [];
  let total = 0;
  for (const s of sets) total += Math.min(s.x.length, s.y.length, s.z.length);
  const stride = Math.max(1, Math.ceil(total / MAX_POINTS));
  const PXs: number[] = [];
  const PYs: number[] = [];
  const PDs: number[] = [];
  const PSet: number[] = [];
  const eps = 1e-6;
  sets.forEach((s, si) => {
    const n = Math.min(s.x.length, s.y.length, s.z.length);
    for (let i = 0; i < n; i += stride) {
      const x = s.x[i], y = s.y[i], z = s.z[i];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const X = nx(x), Y = ny(y);
      if (X < -1 - eps || X > 1 + eps || Y < -1 - eps || Y > 1 + eps) continue;
      proj(X, Y, nz(z));
      PXs.push(o.x);
      PYs.push(o.y);
      PDs.push(o.d);
      PSet.push(si);
    }
  });
  const np = PXs.length;

  // ── depth sort (far first)
  const depth = new Float64Array(qn + np);
  const order: number[] = [];
  for (let j = 0; j < nr - 1; j++)
    for (let i = 0; i < qw; i++) {
      const a = j * nc + i, b = a + 1, c = a + nc + 1, d = a + nc;
      const q = j * qw + i;
      const dd = ND[a] + ND[b] + ND[c] + ND[d];
      if (!Number.isFinite(dd)) continue;
      depth[q] = dd / 4;
      order.push(q);
    }
  for (let k = 0; k < np; k++) {
    // Points on the surface sit slightly in front of the patch they touch, so they aren't painted over.
    depth[qn + k] = PDs[k] - 0.06;
    order.push(qn + k);
  }
  order.sort((a, b) => depth[b] - depth[a]);

  const map = mapOf(m.colormap);
  const rgb = (z: number) => {
    const [r, g, b] = lerpMap(map, (z - z0) / (z1 - z0));
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  };
  const surface = m.style === "surface";
  ctx.lineJoin = "round";
  let lastSet = -1;
  const setColors = sets.map((st) => color(st.color));
  for (const id of order) {
    if (id < qn) {
      const j = Math.floor(id / qw);
      const i = id - j * qw;
      const a = j * nc + i, b = a + 1, c = a + nc + 1, d = a + nc;
      const zc = rgb((NZ[a] + NZ[b] + NZ[c] + NZ[d]) / 4);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(NX[a], NY[a]);
      ctx.lineTo(NX[b], NY[b]);
      ctx.lineTo(NX[c], NY[c]);
      ctx.lineTo(NX[d], NY[d]);
      ctx.closePath();
      if (surface) {
        ctx.fillStyle = zc;
        ctx.fill();
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = ink.bg;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = ink.bg;
        ctx.fill();
        ctx.strokeStyle = zc;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else {
      const k = id - qn;
      // Quads change fillStyle between points, so set it every time (colours are cached).
      if (PSet[k] !== lastSet) lastSet = PSet[k];
      ctx.fillStyle = setColors[lastSet];
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(PXs[k], PYs[k], 2.2, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // ── front axes: ticks, labels, titles
  const centre = scr(0, 0, 0);
  ctx.font = ink.font;
  ctx.fillStyle = ink.ink2;
  ctx.strokeStyle = ink.ink2;
  ctx.lineWidth = 1;
  const fam = family(ink);
  const flat = (axis: "x" | "y") => {
    // edge on the floor, on the near side
    const ticks = axis === "x" ? xt : yt;
    const norm = axis === "x" ? nx : ny;
    const at = (n: number): [number, number, number] => (axis === "x" ? [n, -Yw, -ZH] : [-Xw, n, -ZH]);
    const p0 = scr(...at(-1));
    const p1 = scr(...at(1));
    const mid = scr(...at(0));
    let dx = mid[0] - centre[0];
    let dy = mid[1] - centre[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
    ctx.stroke();
    let maxW = 0;
    ctx.textBaseline = "middle";
    for (const t of ticks) {
      const n = norm(t);
      if (n < -1 - eps || n > 1 + eps) continue;
      const p = scr(...at(n));
      const s = tickLabel(t);
      const w = ctx.measureText(s).width;
      maxW = Math.max(maxW, w);
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[0] + dx * 4, p[1] + dy * 4);
      ctx.stroke();
      // centre of the label sits `w/2` (sideways) or 6 (vertical) beyond the tick
      const off = 6 + Math.abs(dx) * (w / 2) + Math.abs(dy) * 4;
      ctx.textAlign = "center";
      ctx.fillText(s, p[0] + dx * (4 + off), p[1] + dy * (4 + off));
    }
    const label = axis === "x" ? spec.xLabel : spec.yLabel;
    if (label) {
      let ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      if (ang > Math.PI / 2) ang -= Math.PI;
      if (ang < -Math.PI / 2) ang += Math.PI;
      const off = 14 + Math.abs(dx) * maxW + Math.abs(dy) * 8;
      ctx.save();
      ctx.translate(mid[0] + dx * off, mid[1] + dy * off);
      ctx.rotate(ang);
      ctx.font = `11px ${fam}`;
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
      ctx.font = ink.font;
    }
  };
  flat("x");
  flat("y");

  // z: the vertical edge furthest to the left on screen
  let zx = 1, zy = 1, best = Infinity;
  for (const X of [-1, 1])
    for (const Y of [-1, 1]) {
      const u = X * ca - Y * sa;
      if (u < best) { best = u; zx = X; zy = Y; }
    }
  {
    const b0 = scr(zx, zy, -ZH);
    const b1 = scr(zx, zy, ZH);
    ctx.beginPath();
    ctx.moveTo(b0[0], b0[1]);
    ctx.lineTo(b1[0], b1[1]);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    let maxW = 0;
    for (const t of zt) {
      const v = (t - z0) / (z1 - z0);
      if (v < -eps || v > 1 + eps) continue;
      const p = scr(zx, zy, nz(t));
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[0] - 4, p[1]);
      ctx.stroke();
      const s = tickLabel(t);
      maxW = Math.max(maxW, ctx.measureText(s).width);
      ctx.fillText(s, p[0] - 8, p[1]);
    }
    if (m.zLabel) {
      const mid = scr(zx, zy, 0);
      ctx.save();
      ctx.translate(Math.max(rect.l + 8, mid[0] - 14 - maxW), mid[1]);
      ctx.rotate(-Math.PI / 2);
      ctx.font = `11px ${fam}`;
      ctx.textAlign = "center";
      ctx.fillText(m.zLabel, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
}
