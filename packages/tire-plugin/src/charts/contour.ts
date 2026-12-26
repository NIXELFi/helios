// Marching squares on a regular z[iy][ix] grid, for heat-map contour lines.

import { niceTicks } from "./useSize";

export type Seg = [number, number, number, number];

// Corners: 0 (ix,iy), 1 (ix+1,iy), 2 (ix+1,iy+1), 3 (ix,iy+1).
// Edges:   0 = 0-1, 1 = 1-2, 2 = 2-3, 3 = 3-0. Bit i set = corner i >= level.
const CASES: number[][][] = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [], [[0, 2]], [[3, 2]],
  [[2, 3]], [[0, 2]], [], [[1, 2]], [[1, 3]], [[0, 1]], [[3, 0]], [],
];

/** Contour segments (data coordinates) of z at each level. */
export function contourLines(z: number[][], xs: number[], ys: number[], levels: number[]): { level: number; segs: Seg[] }[] {
  const ny = Math.min(z.length, ys.length);
  const nx = xs.length;
  const out: { level: number; segs: Seg[] }[] = [];
  for (const L of levels) {
    const segs: Seg[] = [];
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const z0 = z[iy][ix], z1 = z[iy][ix + 1], z2 = z[iy + 1][ix + 1], z3 = z[iy + 1][ix];
        if (!(Number.isFinite(z0) && Number.isFinite(z1) && Number.isFinite(z2) && Number.isFinite(z3))) continue;
        const zs = [z0, z1, z2, z3];
        const px = [xs[ix], xs[ix + 1], xs[ix + 1], xs[ix]];
        const py = [ys[iy], ys[iy], ys[iy + 1], ys[iy + 1]];
        let idx = 0;
        for (let k = 0; k < 4; k++) if (zs[k] >= L) idx |= 1 << k;
        if (idx === 0 || idx === 15) continue;
        let pairs = CASES[idx];
        if (idx === 5 || idx === 10) {
          // Saddle: the centre average decides which corners are joined.
          const hi = (z0 + z1 + z2 + z3) / 4 >= L;
          if (idx === 5) pairs = hi ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
          else pairs = hi ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
        }
        const pt = (e: number): [number, number] => {
          const a = e;
          const b = (e + 1) % 4;
          const d = zs[b] - zs[a];
          const t = d === 0 ? 0.5 : (L - zs[a]) / d;
          return [px[a] + (px[b] - px[a]) * t, py[a] + (py[b] - py[a]) * t];
        };
        for (const [ea, eb] of pairs) {
          const a = pt(ea);
          const b = pt(eb);
          segs.push([a[0], a[1], b[0], b[1]]);
        }
      }
    }
    out.push({ level: L, segs });
  }
  return out;
}

/** About n nice contour levels strictly inside (lo, hi). */
export function contourLevels(lo: number, hi: number, n: number): number[] {
  if (!(hi > lo) || n < 1) return [];
  const inside = (t: number[]) => t.map((v) => Number(v.toPrecision(12))).filter((v) => v > lo && v < hi);
  let t = inside(niceTicks(lo, hi, n));
  if (t.length < n * 0.6) {
    const t2 = inside(niceTicks(lo, hi, n * 2));
    if (t2.length <= n * 1.5 && Math.abs(t2.length - n) < Math.abs(t.length - n)) t = t2;
  }
  if (t.length > n * 1.5) {
    const k = Math.ceil(t.length / n);
    t = t.filter((_, i) => i % k === 0);
  }
  return t;
}
