/**
 * Help's own search: every page, word, menu item and key, found as you type.
 * Forgiving: words in any order, the start of a word, one letter wrong.
 */
import { keyText } from "../../kit";
import type { HelpModule } from "./model";
import { MODULE_WORD } from "./model";
import { ACTIONS, GLOSSARY, MARKS, TOPICS, plainText } from "./registry";
import { KEY_GROUPS } from "../settings/keyRows";

export type HitKind = "topic" | "word" | "action" | "key" | "mark";

export interface HelpDoc {
  kind: HitKind;
  /** Topic id, glossary id, action id, mark name, or key group and row. */
  id: string;
  title: string;
  /** A line under the title. */
  line: string;
  /** Where clicking it goes: a topic. */
  topic?: string;
  module?: HelpModule | "general";
  /** Weighted: the title counts most. */
  fields: { text: string; weight: number }[];
}

export interface HelpHit extends HelpDoc {
  score: number;
}

/** Words that carry no meaning in a question. */
const STOP = new Set(["how", "do", "does", "i", "what", "whats", "is", "are", "the", "a", "an", "why", "this", "my", "to", "of", "mean", "means", "can", "it", "in", "on", "for", "with", "and", "or", "me", "you", "there", "when", "where", "which", "who", "be"]);

export const words = (s: string): string[] =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+]+/g, " ").split(" ").filter(Boolean);

/** Edits from one to the other, two letters swapped counting as one, stopping early above `most`. */
export function distance(a: string, b: string, most = 2): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      if (v < low) low = v;
    }
    if (low > most) return most + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well one typed word matches one word of the text, 0 to 1. */
function wordScore(q: string, w: string): number {
  if (w === q) return 1;
  if (w.startsWith(q)) return q.length >= 3 || w.length <= 3 ? 0.85 : 0.6;
  if (q.length >= 4 && w.includes(q)) return 0.55;
  if (q.length >= 4 && w.length >= 3) {
    // A typo in the word, or in the part typed so far.
    const d = Math.min(distance(q, w, 2), distance(q, w.slice(0, q.length), 1));
    if (d === 1) return 0.5;
    if (d === 2 && q.length >= 7) return 0.3;
  }
  return 0;
}

const prepared = new WeakMap<HelpDoc, { words: string[]; weight: number; text: string }[]>();
function prep(d: HelpDoc) {
  let p = prepared.get(d);
  if (!p) {
    p = d.fields.map((f) => ({ words: words(f.text), weight: f.weight, text: f.text.toLowerCase() }));
    prepared.set(d, p);
  }
  return p;
}

/** 0 when a meaningful word of the query is found nowhere. */
export function scoreDoc(d: HelpDoc, query: string): number {
  const all = words(query);
  const qs = all.filter((w) => !STOP.has(w));
  const want = qs.length ? qs : all;
  if (!want.length) return 0;
  const fields = prep(d);
  let total = 0;
  for (const q of want) {
    let best = 0;
    for (const f of fields) for (const w of f.words) best = Math.max(best, wordScore(q, w) * f.weight);
    if (best === 0) return 0;
    total += best;
  }
  // The whole question, as written, in the title.
  const phrase = query.trim().toLowerCase();
  if (phrase.length > 3 && fields[0]?.text.includes(phrase)) total += 2;
  return total / want.length + (d.kind === "topic" ? 0.4 : d.kind === "word" ? 0.25 : 0);
}

let index: HelpDoc[] | null = null;
/** Built once, the first time Help searches. */
export function helpIndex(): HelpDoc[] {
  if (index) return index;
  const out: HelpDoc[] = [];
  for (const t of TOPICS) {
    const body = t.body.map((b) => ("p" in b ? b.p : "h" in b ? b.h : "note" in b ? b.note : "steps" in b ? b.steps.join(" ") : "list" in b ? b.list.join(" ") : "")).join(" ");
    out.push({ kind: "topic", id: t.id, title: t.title, line: plainText(t.summary), topic: t.id, module: t.module, fields: [{ text: t.title, weight: 3 }, { text: `${t.also ?? ""} ${plainText(t.summary)}`, weight: 2 }, { text: plainText(body), weight: 1 }] });
  }
  for (const g of GLOSSARY) out.push({ kind: "word", id: g.id, title: g.term, line: plainText(g.text), topic: g.topic, fields: [{ text: g.term, weight: 3 }, { text: g.also ?? "", weight: 2 }, { text: plainText(g.text), weight: 1 }] });
  for (const m of MARKS) out.push({ kind: "mark", id: m.name, title: m.title, line: m.text, topic: m.topic, module: "vault", fields: [{ text: m.title, weight: 3 }, { text: "mark badge icon", weight: 1.5 }, { text: m.text, weight: 1 }] });
  for (const a of ACTIONS) {
    const first = (Array.isArray(a.label) ? a.label : [a.label]).find((l): l is string => typeof l === "string");
    if (!first) continue;
    const where = a.in?.[0];
    out.push({ kind: "action", id: a.id, title: first, line: plainText(a.text), topic: a.topic, module: where, fields: [{ text: first, weight: 2.5 }, { text: where ? MODULE_WORD[where] : "", weight: 1.2 }, { text: plainText(a.text), weight: 0.8 }] });
  }
  for (const g of KEY_GROUPS) for (const r of g.rows) {
    out.push({ kind: "key", id: `${g.title}:${r.act}`, title: r.act, line: `${g.title}: ${r.chords.map((c) => keyText(c)).join(", ")}`, topic: "keys", fields: [{ text: r.act, weight: 2.5 }, { text: `${g.title} key shortcut keyboard`, weight: 1 }] });
  }
  index = out;
  return out;
}

/** The best first. Topics and words before menu items when they score alike. */
export function searchHelp(query: string, limit = 40, docs: readonly HelpDoc[] = helpIndex()): HelpHit[] {
  if (!query.trim()) return [];
  const hits: HelpHit[] = [];
  for (const d of docs) {
    const score = scoreDoc(d, query);
    if (score > 0) hits.push({ ...d, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}
