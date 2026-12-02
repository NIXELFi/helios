import { shortNames } from "../../today/model/plan";

/*
 * Names on the season: above the chart or below its line, after their line or
 * before it, by the same short names as Today. Every one that can be named is.
 */
export interface Spot { id: string; name: string; date: string; x: number; past: boolean }
export interface Name { id: string; label: string; date: string | null; row: "up" | "down"; left: number; x: number }
type Seg = [number, number];
interface Way { label: string; row: "up" | "down"; end: boolean; seg: Seg }

export function placeNames(spots: readonly Spot[], width: number, measure: (t: string) => number, today: Seg): Name[] {
  const rows: Record<"up" | "down", Seg[]> = { up: [], down: [today] };
  const free = (row: "up" | "down", s: Seg, but?: Seg) => s[0] >= 0 && s[1] <= width && rows[row].every((r) => r === but || s[1] + 10 <= r[0] || s[0] >= r[1] + 10);
  const segOf = (x: number, w: number, end: boolean): Seg => (end ? [x - w + 4, x + 4] : [Math.max(0, x - 4), Math.max(0, x - 4) + w]);
  let ahead = 0;
  const ways = spots.map((s) => {
    const first = s.past || ahead % 2 === 0 ? "up" : "down";
    if (!s.past) ahead++;
    return shortNames(s.name).flatMap((label, k) => (["up", "down"] as const).flatMap((row) => [false, true].map((end) => ({ way: { label, row, end, seg: segOf(s.x, measure(label), end) } as Way, cost: k * 10 + (end ? 3 : 0) + (row === first ? 0 : 1) })))).sort((a, b) => a.cost - b.cost);
  });
  const order = spots.map((_, i) => i).sort((a, b) => Number(spots[a]!.past) - Number(spots[b]!.past) || a - b);
  let best: { cost: number; pick: Map<number, Way> } | null = null;
  let tries = 0;
  const pick = new Map<number, Way>();
  const walk = (n: number, cost: number): void => {
    if (tries++ > 30_000 || (best && cost >= best.cost)) return;
    if (n === order.length) { best = { cost, pick: new Map(pick) }; return; }
    const i = order[n]!;
    for (const { way, cost: c } of ways[i]!) {
      if (!free(way.row, way.seg)) continue;
      rows[way.row].push(way.seg);
      pick.set(i, way);
      walk(n + 1, cost + c);
      pick.delete(i);
      rows[way.row].pop();
    }
    walk(n + 1, cost + (spots[i]!.past ? 150 : 200));
  };
  walk(0, 0);
  const won = (best as { pick: Map<number, Way> } | null)?.pick ?? new Map<number, Way>();
  for (const w of won.values()) rows[w.row].push(w.seg);
  // Dates for every name, or for none: some with and some without reads as missing.
  const wide = new Map<number, Seg>();
  const dated = [...won].every(([i, w]) => {
    const s = spots[i]!;
    const seg = segOf(s.x, w.seg[1] - w.seg[0] + measure(` ${s.date}`), w.end);
    if (!free(w.row, seg, w.seg)) return false;
    rows[w.row][rows[w.row].indexOf(w.seg)] = seg;
    wide.set(i, seg);
    return true;
  });
  return spots.flatMap((s, i) => {
    const w = won.get(i);
    return w ? [{ id: s.id, label: w.label, date: dated ? s.date : null, row: w.row, left: (dated ? wide.get(i)! : w.seg)[0], x: s.x }] : [];
  });
}
