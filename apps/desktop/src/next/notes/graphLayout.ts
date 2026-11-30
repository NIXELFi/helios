import type { GraphModel } from "../../modules/amethyst/data/graph";

/** Notes that belong together, drawn as one island with one name. */
export interface Island {
  key: string;
  label: string;
  x: number;
  y: number;
  r: number;
  /** Node indices, the most linked first. */
  ids: number[];
}
export interface Islands {
  list: Island[];
  /** Island of each node. */
  of: number[];
  /** How many links run between two islands, most first. */
  between: { a: number; b: number; n: number }[];
}

/** Space between neighbouring dots of one island. */
export const STEP = 17;
const GAP = 46;
export const OTHER = "Other notes";
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/**
 * Places every note once and for all. Inside an island the most linked note
 * stands in the middle and the rest wind out from it; the islands are laid
 * around the largest without touching. The same notes always land in the same
 * place, so people learn where things are.
 */
export function layIslands(m: GraphModel, groupOf: (i: number) => string, wide = 1.2): Islands {
  const by = new Map<string, number[]>();
  m.nodes.forEach((_, i) => {
    const g = groupOf(i);
    (by.get(g) ?? by.set(g, []).get(g)!).push(i);
  });
  // One or two notes are no island: they stand together.
  const small = [...by].filter(([, ids]) => ids.length < 3);
  if (small.length > 1) {
    const rest = by.get(OTHER) ?? [];
    for (const [k, ids] of small) if (k !== OTHER) { by.delete(k); rest.push(...ids); }
    by.set(OTHER, rest);
  }
  const list: Island[] = [...by].map(([label, ids]) => ({
    key: label, label, x: 0, y: 0,
    r: STEP * Math.sqrt(ids.length) * 0.62 + 20,
    ids: ids.sort((a, b) => m.nodes[b]!.deg - m.nodes[a]!.deg || (m.nodes[a]!.title < m.nodes[b]!.title ? -1 : 1)),
  }));
  list.sort((a, b) => b.ids.length - a.ids.length || (a.label < b.label ? -1 : 1));
  const free = (g: Island, x: number, y: number, n: number) => {
    for (let j = 0; j < n; j++) {
      const o = list[j]!;
      if (Math.hypot(o.x - x, o.y - y) < o.r + g.r + GAP) return false;
    }
    return true;
  };
  list.forEach((g, n) => {
    if (n === 0) return;
    for (let t = 0; ; t++) {
      const d = 6 * Math.sqrt(t);
      const a = t * GOLDEN;
      const x = Math.cos(a) * d * wide;
      const y = Math.sin(a) * d;
      if (free(g, x, y, n)) {
        g.x = x;
        g.y = y;
        return;
      }
    }
  });
  const of = new Array<number>(m.nodes.length).fill(0);
  list.forEach((g, gi) => g.ids.forEach((i, k) => {
    const d = STEP * 0.62 * Math.sqrt(k + (k ? 0.35 : 0));
    of[i] = gi;
    const nd = m.nodes[i]!;
    nd.x = g.x + Math.cos(k * GOLDEN) * d;
    nd.y = g.y + Math.sin(k * GOLDEN) * d;
    nd.vx = nd.vy = 0;
  }));
  const pair = new Map<string, number>();
  for (const e of m.edges) {
    const a = Math.min(of[e.a]!, of[e.b]!);
    const b = Math.max(of[e.a]!, of[e.b]!);
    if (a !== b) pair.set(`${a}|${b}`, (pair.get(`${a}|${b}`) ?? 0) + 1);
  }
  const between = [...pair].map(([k, n]) => { const [a, b] = k.split("|").map(Number); return { a: a!, b: b!, n }; }).sort((x, y) => y.n - x.n || x.a - y.a || x.b - y.b);
  return { list, of, between };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
/** Names that do not run over each other: each is kept only if its box is still free. */
export function placer(): { take: (b: Box) => boolean; block: (b: Box) => void } {
  const taken: Box[] = [];
  const hits = (b: Box) => taken.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  return {
    take: (b) => {
      if (hits(b)) return false;
      taken.push(b);
      return true;
    },
    block: (b) => void taken.push(b),
  };
}
