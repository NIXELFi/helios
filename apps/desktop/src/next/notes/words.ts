import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { plural } from "../kit";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
export const carOf = (n: KbNote): string | null => str(n.frontmatter.car);
export const teamOf = (n: KbNote): string | null => str(n.frontmatter.subteam);
export const typeOf = (n: KbNote): string | null => str(n.frontmatter.type);
export const authorOf = (n: KbNote): string | null => str(n.frontmatter.author) ?? str(n.frontmatter.by);

/** `SDM27, Suspension`, or the folder it is in. */
export const factOf = (n: KbNote): string => [carOf(n), teamOf(n)].filter(Boolean).join(", ") || n.dir;
/** `SDM27 / Engine` */
export const pathOf = (dir: string): string => dir.split("/").join(" / ");

/** A path in the home folder, short. */
export function shortRoot(root: string): string {
  return root.replace(/\\/g, "/").replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^([A-Za-z]:)\/Users\/[^/]+(?=\/|$)/, "~");
}

/** `412 notes and 558 figures, four cars.` Only what is there. */
export function folderFact(v: KbVault): string {
  const cars = new Set(v.notes.map(carOf).filter(Boolean)).size;
  const figures = v.attachments.size;
  return `${plural(v.notes.length, "note")}${figures ? ` and ${plural(figures, "figure")}` : ""}${cars > 1 ? `, ${plural(cars, "car")}` : ""}.`;
}

export interface Matrix {
  cars: string[];
  rows: { team: string; counts: number[]; total: number }[];
  max: number;
}
/** Design notes by subteam and car. Null when the notes do not say. */
export function matrixOf(v: KbVault): Matrix | null {
  const cars = new Set<string>();
  const by = new Map<string, Map<string, number>>();
  for (const n of v.notes) {
    const t = teamOf(n);
    const c = carOf(n);
    if (!t || !c) continue;
    cars.add(c);
    const row = by.get(t) ?? by.set(t, new Map()).get(t)!;
    row.set(c, (row.get(c) ?? 0) + 1);
  }
  if (by.size === 0) return null;
  const order = [...cars].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const rows = [...by.entries()]
    .map(([team, m]) => ({ team, counts: order.map((c) => m.get(c) ?? 0), total: [...m.values()].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => a.team.localeCompare(b.team));
  return { cars: order, rows, max: Math.max(...rows.flatMap((r) => r.counts)) };
}

/** How many of each type, most first. */
export function typesOf(v: KbVault): { type: string; n: number }[] {
  const m = new Map<string, number>();
  for (const n of v.notes) {
    const t = typeOf(n);
    if (t) m.set(t, (m.get(t) ?? 0) + 1);
  }
  return [...m.entries()].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n);
}

/** The same note for other cars: one file name, another car. */
export function onEveryCar(v: KbVault, note: KbNote): KbNote[] {
  if (!carOf(note)) return [];
  const same = v.notes.filter((n) => carOf(n) && n.basename.toLowerCase() === note.basename.toLowerCase() && teamOf(n) === teamOf(note));
  const cars = new Set(same.map(carOf));
  return cars.size > 1 ? same.sort((a, b) => (carOf(a) ?? "").localeCompare(carOf(b) ?? "", undefined, { numeric: true })) : [];
}

/** A note's words without its Markdown, for a line of context. */
export const plainBody = (body: string): string =>
  body
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_a, t: string, alias?: string) => alias ?? t.split("/").pop() ?? t)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*>\s*\[!\w+\][+-]?\s*/gm, "")
    .replace(/^[\s>]*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, " ")
    .replace(/[#>*`|]+/g, " ")
    .replace(/\s+/g, " ");
