import type { KbNote } from "../types";

/** The notes as a picture: what links to what, and where each one settles. */
export interface GNode {
  id: string;
  title: string;
  subteam: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  deg: number;
}
export interface GEdge {
  a: number;
  b: number;
}
export interface GraphModel {
  nodes: GNode[];
  edges: GEdge[];
  index: Map<string, number>;
  adjacency: Map<number, Set<number>>;
}

/** Notes with no subteam of their own. */
export const NO_SUBTEAM = "—";

export function buildGraph(notes: readonly KbNote[]): GraphModel {
  const index = new Map<string, number>();
  const nodes: GNode[] = notes.map((n, i) => {
    index.set(n.id, i);
    const st = typeof n.frontmatter.subteam === "string" ? n.frontmatter.subteam : NO_SUBTEAM;
    return { id: n.id, title: n.title, subteam: st, x: 0, y: 0, vx: 0, vy: 0, deg: 0 };
  });
  const seen = new Set<string>();
  const edges: GEdge[] = [];
  for (const n of notes) {
    const a = index.get(n.id);
    if (a === undefined) continue;
    for (const target of n.links) {
      const b = index.get(target);
      if (b === undefined || b === a) continue;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a, b });
      nodes[a]!.deg++;
      nodes[b]!.deg++;
    }
  }
  const adjacency = new Map<number, Set<number>>();
  for (const e of edges) {
    (adjacency.get(e.a) ?? adjacency.set(e.a, new Set()).get(e.a)!).add(e.b);
    (adjacency.get(e.b) ?? adjacency.set(e.b, new Set()).get(e.b)!).add(e.a);
  }
  const R = Math.max(220, Math.sqrt(nodes.length) * 70);
  nodes.forEach((nd, i) => {
    const ang = i * 2.399963;
    const rad = R * Math.sqrt((i + 0.5) / Math.max(1, nodes.length));
    nd.x = Math.cos(ang) * rad;
    nd.y = Math.sin(ang) * rad;
  });
  return { nodes, edges, index, adjacency };
}

export const graphSpacing = (n: number): number => Math.max(74, 1150 / Math.sqrt(Math.max(1, n)));
export const nodeRadius = (nd: GNode): number => 2.4 + Math.min(6.5, Math.sqrt(nd.deg) * 1.5);

/** One tick: notes push apart, links pull together, everything drifts to the middle. */
export function stepGraph({ nodes, edges }: GraphModel, k: number, alpha: number): void {
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      let d2 = dx * dx + dy * dy;
      if (d2 > (8 * k) * (8 * k)) continue;
      d2 += 50;
      const d = Math.sqrt(d2);
      let f = (k * k) / d2;
      if (f > 55) f = 55;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
  }
  for (const e of edges) {
    const a = nodes[e.a]!;
    const b = nodes[e.b]!;
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
    const f = (d * d) / k / 110;
    a.vx -= (dx / d) * f; a.vy -= (dy / d) * f;
    b.vx += (dx / d) * f; b.vy += (dy / d) * f;
  }
  for (const nd of nodes) {
    nd.vx -= nd.x * 0.012; nd.vy -= nd.y * 0.012;
    const vmag = Math.hypot(nd.vx, nd.vy);
    if (vmag > 26) { nd.vx = (nd.vx / vmag) * 26; nd.vy = (nd.vy / vmag) * 26; }
    nd.x += nd.vx * alpha; nd.y += nd.vy * alpha;
    nd.vx *= 0.8; nd.vy *= 0.8;
  }
}
