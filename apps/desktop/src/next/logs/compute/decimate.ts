/* A line with no more points than the screen has, that loses no spike. */

/**
 * Visits x, y of a polyline of samples [a, b). At most four points per pixel
 * column (first, lowest, highest, last), so an extreme survives any zoom. `gap`
 * starts a new line where the samples stop for longer than `maxGap` of x time.
 */
export function decimate(
  xs: ArrayLike<number>, t: ArrayLike<number>, v: ArrayLike<number>, off: number,
  a: number, b: number, x0: number, pxPer: number, gapUs: number, step: boolean,
  move: (x: number, y: number) => void, line: (x: number, y: number) => void,
): void {
  let pen = false;
  let col = NaN;
  let first = 0, lo = 0, hi = 0, last = 0, loAt = 0, hiAt = 0, firstX = 0, lastX = 0;
  let lastY = 0;
  const put = (x: number, y: number) => {
    if (!pen) { move(x, y); pen = true; }
    else {
      if (step) line(x, lastY);
      line(x, y);
    }
    lastY = y;
  };
  const flush = () => {
    if (!Number.isFinite(col)) return;
    put(firstX, first);
    if (loAt < hiAt) {
      if (lo < first && lo < last || lo < Math.min(first, last)) put(col, lo);
      if (hi > Math.max(first, last)) put(col, hi);
    } else {
      if (hi > Math.max(first, last)) put(col, hi);
      if (lo < Math.min(first, last)) put(col, lo);
    }
    if (lastX !== firstX || last !== first) put(lastX, last);
    col = NaN;
  };
  for (let j = a; j < b; j++) {
    const y = v[off + j]!;
    if (!Number.isFinite(y)) { flush(); pen = false; continue; }
    if (j > a && t[off + j]! - t[off + j - 1]! > gapUs) { flush(); pen = false; }
    const x = (xs[j]! - x0) * pxPer;
    const c = Math.floor(x);
    if (c !== col) {
      flush();
      col = c;
      first = lo = hi = last = y;
      firstX = lastX = x;
      loAt = hiAt = j;
    } else {
      if (y < lo) { lo = y; loAt = j; }
      if (y > hi) { hi = y; hiAt = j; }
      last = y;
      lastX = x;
    }
  }
  flush();
}

/** First index of xs >= x. */
export function lowerX(xs: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (xs[m]! < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}
