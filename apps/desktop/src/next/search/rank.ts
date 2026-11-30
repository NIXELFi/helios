import { matchScore } from "../shell";

/** The text a file, task or person is found by, prepared once. */
export interface Hay<T> {
  item: T;
  title: string;
  /** Lower case, separators as spaces. */
  key: string;
  rest: string;
  boost: number;
  /** What people call it, without its drawing number. Counts as a name too. */
  said?: string;
}
export const fold = (s: string): string => s.toLowerCase().replace(/[_\-./\\]+/g, " ");
export const hay = <T,>(item: T, title: string, rest: readonly (string | null | undefined)[], boost = 0, said?: string): Hay<T> => ({ item, title, key: fold(title), rest: fold(rest.filter(Boolean).join(" ")), boost, said: said === title ? undefined : said });

/**
 * Title matches first, then title plus the words around it. One pass over
 * 13,000 rows: a cheap `includes` per word throws nearly all of them out.
 */
export function rank<T>(all: readonly Hay<T>[], query: string, max: number): { item: T; score: number }[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: { item: T; score: number }[] = [];
  for (const h of all) {
    let inTitle = true;
    let hit = true;
    for (const w of words) {
      if (h.key.includes(w)) continue;
      inTitle = false;
      if (!h.rest.includes(w)) {
        hit = false;
        break;
      }
    }
    if (!hit) continue;
    const s = inTitle ? Math.max(matchScore(query, h.title), h.said ? matchScore(query, h.said) - 2 : 0) : 0.45 * matchScore(query, `${h.title} ${h.rest}`);
    if (s > 0) out.push({ item: h.item, score: s + h.boost });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, max);
}

/** Where the words of the query are, for weight 600. Case is ignored, separators count as they are typed. */
export function marks(text: string, query: string): { t: string; on: boolean }[] {
  const words = [...new Set(fold(query).split(/\s+/).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length);
  if (!words.length) return [{ t: text, on: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
  return text.split(re).map((t, i) => ({ t, on: i % 2 === 1 })).filter((p) => p.t !== "");
}

/** Hits with the same name say which folder each is in: the shortest end of the path that tells them apart. */
export function apart<T extends { id: string; title: string; fact?: string }>(hits: readonly T[], whereOf: (id: string) => string): T[] {
  const same = new Map<string, T[]>();
  for (const h of hits) {
    const k = h.title.toLowerCase();
    same.set(k, [...(same.get(k) ?? []), h]);
  }
  return hits.map((h) => {
    const set = same.get(h.title.toLowerCase())!;
    if (set.length < 2) return h;
    const paths = set.map((x) => whereOf(x.id).split(" / ").filter(Boolean));
    let n = 1;
    const end = (p: string[]) => p.slice(-n).join(" / ");
    while (n < 4 && new Set(paths.map(end)).size < paths.length) n++;
    const at = end(whereOf(h.id).split(" / ").filter(Boolean));
    return at ? { ...h, fact: [at, h.fact].filter(Boolean).join(", ") } : h;
  });
}
