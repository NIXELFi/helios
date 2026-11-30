/** Where every line of a list sits. Built once per data change; found by binary search while scrolling. */
export interface Offsets {
  tops: Float64Array;
  total: number;
}

export function buildOffsets(heights: readonly number[], pad = 0, tail = 8): Offsets {
  const tops = new Float64Array(heights.length + 1);
  let y = pad;
  for (let i = 0; i < heights.length; i++) {
    tops[i] = y;
    y += heights[i]!;
  }
  tops[heights.length] = y;
  return { tops, total: y + tail };
}

/** Last line whose top is at or above `y`. */
export function lineAt(o: Offsets, y: number): number {
  let lo = 0;
  let hi = o.tops.length - 2;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (o.tops[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function visibleRange(o: Offsets, scrollTop: number, height: number, overscan = 240): [from: number, to: number] {
  const n = o.tops.length - 1;
  if (n <= 0) return [0, 0];
  const a = Math.max(0, lineAt(o, scrollTop - overscan));
  const b = Math.min(n, lineAt(o, scrollTop + height + overscan) + 1);
  return [a, b];
}

/** Scroll position that shows a line, or null when it is already whole. `sticky` is what covers the top. */
export function scrollTo(o: Offsets, line: number, scrollTop: number, height: number, sticky = 0, where: "nearest" | "center" | "top" = "nearest"): number | null {
  const top = o.tops[line];
  const bottom = o.tops[line + 1];
  if (top === undefined || bottom === undefined) return null;
  if (where === "center") return Math.max(0, top - Math.max(0, (height - (bottom - top)) / 2));
  if (where === "top") return Math.max(0, top - sticky);
  if (top - sticky < scrollTop) return Math.max(0, top - sticky);
  if (bottom > scrollTop + height) return bottom - height + 4;
  return null;
}
