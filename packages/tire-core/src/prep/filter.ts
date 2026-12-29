// Data reduction helpers for fitting: zero-phase smoothing and stratified
// decimation (equal share per condition bin, evenly spaced along the run, so
// every load/camber/pressure level is represented and long sweeps don't
// dominate the least-squares objective).

/** Centred moving average (zero phase). `w` is the full window, odd-rounded. */
export function movingAverage(x: Float64Array, w: number): Float64Array {
  const half = Math.max(0, Math.floor(w / 2));
  if (half === 0) return x.slice();
  const out = new Float64Array(x.length);
  let s = 0;
  let c = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(x.length - 1, i + half);
    while (hi < b) {
      hi++;
      if (Number.isFinite(x[hi])) {
        s += x[hi];
        c++;
      }
    }
    while (lo < a) {
      if (Number.isFinite(x[lo])) {
        s -= x[lo];
        c--;
      }
      lo++;
    }
    out[i] = c > 0 ? s / c : NaN;
  }
  return out;
}

/** Pick at most `maxTotal` indices from `candidates`, sharing the budget
 *  equally across groups (`groupOf(i)` → key) and spacing picks evenly inside
 *  each group. Returns ascending indices. */
export function stratifiedSample(candidates: ArrayLike<number>, groupOf: (i: number) => string, maxTotal: number): Int32Array {
  const groups = new Map<string, number[]>();
  for (let j = 0; j < candidates.length; j++) {
    const i = candidates[j];
    const g = groupOf(i);
    const arr = groups.get(g);
    if (arr) arr.push(i);
    else groups.set(g, [i]);
  }
  if (candidates.length <= maxTotal) return Int32Array.from(candidates).sort();
  // Water-filling: small groups keep everything, the rest share the remainder.
  const sizes = [...groups.values()].map((g) => g.length).sort((a, b) => a - b);
  let remaining = maxTotal;
  let left = sizes.length;
  let cap = 0;
  for (const s of sizes) {
    const share = remaining / left;
    if (s <= share) {
      remaining -= s;
      left--;
    } else {
      cap = share;
      break;
    }
  }
  if (left === 0) cap = Infinity;
  const out: number[] = [];
  for (const g of groups.values()) {
    if (g.length <= cap) {
      out.push(...g);
      continue;
    }
    const k = Math.max(1, Math.floor(cap));
    const step = g.length / k;
    for (let t = 0; t < k; t++) out.push(g[Math.floor(t * step + step / 2)]);
  }
  return Int32Array.from(out).sort();
}
