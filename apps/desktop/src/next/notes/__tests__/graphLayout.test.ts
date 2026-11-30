import { describe, expect, it } from "vitest";
import { buildGraph } from "../../../modules/amethyst/data/graph";
import { OTHER, layIslands, placer } from "../graphLayout";

const note = (id: string, links: string[] = []) => ({ id, title: id, links, frontmatter: {} }) as never;
const many = () => [
  ...Array.from({ length: 30 }, (_, i) => note(`a${i}`, i ? ["a0"] : [])),
  ...Array.from({ length: 12 }, (_, i) => note(`b${i}`, i ? ["b0", "a0"] : [])),
  ...Array.from({ length: 5 }, (_, i) => note(`c${i}`)), note("d0"), note("e0"),
];
const lay = () => { const m = buildGraph(many()); return { m, l: layIslands(m, (i) => m.nodes[i]!.id[0]!) }; };

describe("layIslands", () => {
  it("never lets two islands touch, keeps every note inside its own, and the most linked in the middle", () => {
    const { m, l } = lay();
    for (const a of l.list) for (const b of l.list) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
    l.list.forEach((g) => g.ids.forEach((i) => expect(Math.hypot(m.nodes[i]!.x - g.x, m.nodes[i]!.y - g.y)).toBeLessThan(g.r)));
    expect(m.nodes[l.list[0]!.ids[0]!]!.id).toBe("a0");
  });
  it("puts islands of one or two notes together, and counts links between islands", () => {
    const { l } = lay();
    expect(l.list.map((g) => [g.label, g.ids.length])).toEqual([["a", 30], ["b", 12], ["c", 5], [OTHER, 2]]);
    expect(l.between).toEqual([{ a: 0, b: 1, n: 11 }]);
  });
  it("lays the same notes the same way every time", () => {
    expect(lay().m.nodes.map((n) => [n.x, n.y])).toEqual(lay().m.nodes.map((n) => [n.x, n.y]));
  });
  it("keeps names off each other", () => {
    const p = placer();
    expect(p.take({ x0: 0, y0: 0, x1: 10, y1: 10 })).toBe(true);
    expect(p.take({ x0: 5, y0: 5, x1: 15, y1: 15 })).toBe(false);
    expect(p.take({ x0: 10, y0: 0, x1: 20, y1: 10 })).toBe(true);
  });
});
