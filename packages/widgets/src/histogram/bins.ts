export interface HistogramRange { bins: number; min?: number; max?: number; splitAt?: number; splitSymmetric?: boolean }
export interface HistogramData { data: ArrayLike<number>; iStart: number; iEnd: number }
export interface HistogramBins {
  lo: number; hi: number; bins: number; span: number;
  splitOn: boolean; nNeg: number; nPos: number; negSpan: number; posSpan: number;
  counts: Uint32Array[];
  sideStats: { negN: number; posN: number; negSum: number; posSum: number }[];
  maxCount: number;
}

/** Bins every dataset on one axis. Pure: what is drawn of it is the caller's. */
export function histogramBins(datasets: readonly HistogramData[], config: HistogramRange): HistogramBins {
  // Bin range: explicit config wins, otherwise the union of all visible
  // sessions' values (within zoom) so bins stay aligned across overlays.
  let lo = config.min, hi = config.max;
  if (lo === undefined || hi === undefined) {
    let mn = Infinity, mx = -Infinity;
    for (const d of datasets) {
      for (let i = d.iStart; i < d.iEnd; i++) {
        const v = d.data[i]!;
        if (v < mn) mn = v; if (v > mx) mx = v;
      }
    }
    lo = lo ?? mn; hi = hi ?? mx;
  }
  const bins = Math.max(1, Math.min(200, config.bins));

  // Optional split: realign bin edges so one falls exactly on splitAt.
  // Bins are partitioned into a negative segment [lo, splitAt] and a
  // positive segment [splitAt, hi], each with their own uniform grid.
  const splitAt = config.splitAt;
  const splitOn = splitAt !== undefined && splitAt > lo && splitAt < hi;

  // Symmetric mode: mirror the range around splitAt so each side has equal
  // width and gets the same number of bins. The shorter side renders empty
  // space at the outer edge, which itself signals data asymmetry.
  if (splitOn && config.splitSymmetric) {
    const half = Math.max(splitAt! - lo, hi - splitAt!);
    lo = splitAt! - half;
    hi = splitAt! + half;
  }
  const span = Math.max(1e-9, hi - lo);
  let nNeg = 0, nPos = bins;
  let negSpan = 0, posSpan = span;
  if (splitOn) {
    nNeg = Math.max(1, Math.min(bins - 1, Math.round(bins * (splitAt! - lo) / span)));
    nPos = bins - nNeg;
    negSpan = Math.max(1e-9, splitAt! - lo);
    posSpan = Math.max(1e-9, hi - splitAt!);
  }

  // Bin every dataset; track the global max so all sessions share a Y axis.
  // Also accumulate per-side stats from raw values (not bins) when split is on.
  const counts: Uint32Array[] = datasets.map(() => new Uint32Array(bins));
  const sideStats = datasets.map(() => ({ negN: 0, posN: 0, negSum: 0, posSum: 0 }));
  let maxCount = 0;
  for (let di = 0; di < datasets.length; di++) {
    const ds = datasets[di]!;
    const d = ds.data;
    const c = counts[di]!;
    const s = sideStats[di]!;
    for (let i = ds.iStart; i < ds.iEnd; i++) {
      const v = d[i]!;
      let idx: number;
      if (splitOn) {
        if (v < splitAt!) {
          idx = Math.max(0, Math.min(nNeg - 1, Math.floor(((v - lo) / negSpan) * nNeg)));
          s.negN++; s.negSum += v;
        } else {
          idx = Math.max(nNeg, Math.min(bins - 1, nNeg + Math.floor(((v - splitAt!) / posSpan) * nPos)));
          s.posN++; s.posSum += v;
        }
      } else {
        idx = Math.max(0, Math.min(bins - 1, Math.floor(((v - lo) / span) * bins)));
      }
      c[idx]!++;
    }
    for (let i = 0; i < bins; i++) if (c[i]! > maxCount) maxCount = c[i]!;
  }
  return { lo, hi, bins, span, splitOn, nNeg, nPos, negSpan, posSpan, counts, sideStats, maxCount };
}

/** First index `i` in a non-decreasing BigInt64 time array (microseconds)
 *  such that time[i] >= targetUs. Returns time.length if every entry is
 *  smaller. Used to clamp the histogram's bin loop to a zoomed time window. */
export function lowerBoundUs(time: BigInt64Array, targetUs: number): number {
  let lo = 0, hi = time.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (Number(time[mid]!) < targetUs) lo = mid + 1; else hi = mid;
  }
  return lo;
}
