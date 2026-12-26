/**
 * Every explanation Help has, and how a menu item, a mark or a place finds
 * its own. Pure: no React, no DOM. Tests read it.
 */
import { KEYS, MARK_TITLE, WORDS, keyText, type MarkName, type MenuItem } from "../../kit";
import { FILE_MANAGER } from "../../../lib/platform";
import type { ActionHelp, HelpModule, HelpTopic, MarkHelp, ThingHelp } from "./model";
import { AGORA_ACTIONS } from "./content/actions/agora";
import { AGORA_BUTTONS, CHOICES, FORM_BUTTONS, PROJECTS_BUTTONS, TODAY_BUTTONS, VAULT_BUTTONS } from "./content/actions/buttons";
import { CFD_ACTIONS } from "./content/actions/cfd";
import { COMMON_ACTIONS, SEARCH_ACTIONS, SHELL_ACTIONS, TODAY_ACTIONS } from "./content/actions/general";
import { LOGS_ACTIONS } from "./content/actions/logs";
import { ADMIN_ACTIONS, GAMES_ACTIONS, MARKET_ACTIONS, NOTES_ACTIONS, SIM_ACTIONS } from "./content/actions/others";
import { PADDOCK_ACTIONS, SETUP_ACTIONS } from "./content/actions/paddock";
import { PROJECTS_ACTIONS } from "./content/actions/projects";
import { VAULT_ACTIONS } from "./content/actions/vault";
import { GLOSSARY } from "./content/glossary";
import { MARKS } from "./content/marks";
import { THINGS } from "./content/things";
import { TOPICS } from "./content/topics";

export { GLOSSARY, MARKS, THINGS, TOPICS };

/** Particular first, the words that mean the same everywhere last. */
export const ACTIONS: readonly ActionHelp[] = [
  ...VAULT_ACTIONS, ...PROJECTS_ACTIONS, ...AGORA_ACTIONS, ...TODAY_ACTIONS, ...LOGS_ACTIONS, ...CFD_ACTIONS, ...PADDOCK_ACTIONS, ...SETUP_ACTIONS,
  ...SIM_ACTIONS, ...ADMIN_ACTIONS, ...MARKET_ACTIONS, ...NOTES_ACTIONS, ...GAMES_ACTIONS, ...SHELL_ACTIONS, ...SEARCH_ACTIONS,
  ...VAULT_BUTTONS, ...PROJECTS_BUTTONS, ...AGORA_BUTTONS, ...TODAY_BUTTONS, ...CHOICES,
  ...COMMON_ACTIONS, ...FORM_BUTTONS,
];

const topicById = new Map(TOPICS.map((t) => [t.id, t]));
export const topicOf = (id: string | null | undefined): HelpTopic | undefined => (id ? topicById.get(id) : undefined);

/* ---------- words in text ---------- */

const WORD_TOKENS: Record<string, string> = { show: WORDS.show, openPart: WORDS.openPart, fileManager: FILE_MANAGER };
export type Piece = { text: string } | { keys: string };
/** `[[Mod+E]]` and `[[search]]` are keys, `{show}` is a word of this system. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  const re = /\[\[([^\]]+)\]\]|\{(\w+)\}/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ keys: chordOf(m[1]) });
    else out.push({ text: WORD_TOKENS[m[2]!] ?? m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out.reduce<Piece[]>((acc, p) => {
    const last = acc[acc.length - 1];
    if (last && "text" in last && "text" in p) last.text += p.text;
    else acc.push({ ...p });
    return acc;
  }, []);
}
/** A name from KEYS, or a chord as written. */
export const chordOf = (k: string): string => {
  const v = (KEYS as Record<string, unknown>)[k];
  return typeof v === "string" ? v : k;
};
/** Plain words, for search and for screen readers. */
export const plainText = (text: string): string => pieces(text).map((p) => ("keys" in p ? keyText(p.keys) : p.text)).join("");

/* ---------- menu items ---------- */

const bare = (s: string): string => s.trim().replace(/\.\.\.$|…$/, "").trim();
const labelsOf = (a: ActionHelp): readonly (string | RegExp)[] => (Array.isArray(a.label) ? a.label : [a.label as string | RegExp]);
const applies = (a: ActionHelp, m: HelpModule): boolean => !a.in || a.in.includes(m);

/**
 * What an item does, here. Exact words first, in this place, then anywhere;
 * then the patterns, in the same order. Null: Help has nothing to say about it.
 */
export function explainAction(module: HelpModule, label: string): ActionHelp | null {
  const want = bare(label);
  const passes: ((a: ActionHelp) => boolean)[] = [
    (a) => !!a.in && applies(a, module) && labelsOf(a).some((l) => typeof l === "string" && (l === label || bare(l) === want)),
    (a) => !a.in && labelsOf(a).some((l) => typeof l === "string" && (l === label || bare(l) === want)),
    (a) => !!a.in && applies(a, module) && labelsOf(a).some((l) => typeof l !== "string" && l.test(label)),
    (a) => !a.in && labelsOf(a).some((l) => typeof l !== "string" && l.test(label)),
  ];
  for (const pass of passes) {
    const hit = ACTIONS.find(pass);
    if (hit) return hit;
  }
  return null;
}

export const isAction = (i: MenuItem): i is Extract<MenuItem, { label: string }> => !!i && i !== "-" && !("head" in i);

/** A row of a "What's this?": an item, what it does, and why it is dimmed. */
export interface ItemRow {
  /** The explanation it uses, when it has one. */
  id?: string;
  label: string;
  text: string | null;
  why: string | null;
  topic?: string;
  /** It opens a list of choices. */
  sub: boolean;
  checked?: boolean;
}

export interface MenuExplained {
  module: HelpModule;
  thing: ThingHelp | null;
  rows: ItemRow[];
  /** Items with nothing of their own to say: names, values, choices. */
  choices: string[];
  marks: { help: MarkHelp; title: string }[];
  topic: HelpTopic | undefined;
}

/**
 * By what the menu holds, else by `data-help` around where it opened. The
 * items come first: a list marks every row, and its empty space opens another menu.
 */
export function thingFor(module: HelpModule, items: readonly MenuItem[], helpId?: string | null): ThingHelp | null {
  const labels = items.filter(isAction).map((i) => i.label);
  const guess = THINGS.find((t) => t.in === module && (t.menuHas ?? []).some((m) => labels.some((l) => (typeof m === "string" ? l === m : m.test(l)))));
  return guess ?? (helpId ? THINGS.find((x) => x.id === helpId) ?? null : null);
}

const markByName = new Map(MARKS.map((m) => [m.name, m]));
export const markHelp = (n: string): MarkHelp | undefined => markByName.get(n as MarkName);
/** Marks are Vault's words; elsewhere a mark only says what its own title says. */
const SAYS_VAULT: ReadonlySet<HelpModule> = new Set<HelpModule>(["vault", "today", "search"]);

export function explainMenu(module: HelpModule, items: readonly MenuItem[], o: { helpId?: string | null; marks?: readonly { name: string; title: string }[] } = {}): MenuExplained {
  const rows: ItemRow[] = [];
  const choices: string[] = [];
  for (const i of items) {
    if (!isAction(i) || i.label === "What's this?") continue;
    const a = explainAction(module, i.label);
    // Choices that say the same (every status, every sort) are one row: "Ordered, Shipped, Delivered".
    const same = a && !i.why && !i.items ? rows.find((r) => r.id === a.id && !r.why && !r.sub) : undefined;
    if (same) {
      same.label += `, ${i.label}`;
      if (i.checked) same.checked = true;
    } else if (a) rows.push({ id: a.id, label: i.label, text: a.text, why: i.why ?? null, topic: a.topic, sub: !!i.items, checked: i.checked });
    else if (i.why) rows.push({ label: i.label, text: null, why: i.why, sub: !!i.items, checked: i.checked });
    else choices.push(i.label);
  }
  const thing = thingFor(module, items, o.helpId);
  const seen = new Set<string>();
  const marks = (o.marks ?? []).flatMap((m) => {
    const h = markHelp(m.name);
    if (!h || seen.has(m.name)) return [];
    seen.add(m.name);
    const own = !m.title || m.title === MARK_TITLE[h.name];
    if (!SAYS_VAULT.has(module) && !own) return [{ help: { ...h, text: m.title, topic: undefined }, title: m.title }];
    return [{ help: h, title: m.title || h.title }];
  });
  return { module, thing, rows, choices, marks, topic: topicOf(thing?.topic) ?? topicForModule(module) };
}

/** Something worth a "What's this?": a thing, or one item Help can explain. */
export const hasSomething = (e: MenuExplained): boolean => !!e.thing || e.rows.some((r) => r.text !== null);

/* ---------- context ---------- */

const PLACE_TOPIC: Partial<Record<HelpModule, string>> = { today: "today", pm: "pm", agora: "agora", vault: "vault", logs: "logs", cfd: "cfd", paddock: "paddock", setup: "setup", sim: "sim", amethyst: "amethyst", games: "games", marketplace: "marketplace", org: "org", search: "search" };
export const topicForModule = (m: HelpModule): HelpTopic | undefined => topicOf(PLACE_TOPIC[m]);

const VAULT_KIND: Record<string, string> = { deleted: "vault-deleted", everyone: "vault-locked", newer: "vault-get", differs: "vault-two", settings: "vault-left-out", yours: "vault-checkin", recent: "vault-versions" };
const PM_VIEW: Record<string, string> = { gantt: "pm-timeline", timeline: "pm-timeline", graph: "pm-waiting", calendar: "pm-milestones" };
const AGORA_AT: Record<string, string> = {
  votes: "agora-vote", order: "agora-order", orders: "agora-order", budgets: "agora-budgets", paid: "agora-paid-back", reimburse: "agora-paid-back",
  season: "agora-books", ledger: "agora-books", loose: "agora-books", balances: "agora-books", whatif: "agora-books", files: "agora-books",
  requests: "agora-request", team: "agora-request", all: "agora-request", guide: "agora",
};
const has = (p: unknown, k: string): boolean => !!p && typeof p === "object" && !!(p as Record<string, unknown>)[k];
const field = (p: unknown, k: string): string | null => {
  const v = p && typeof p === "object" ? (p as Record<string, unknown>)[k] : undefined;
  return typeof v === "string" ? v : null;
};

/** The page Help opens on, for where the person is. */
export function topicForPlace(module: HelpModule | null | undefined, place?: unknown): HelpTopic {
  const start = topicOf("start")!;
  if (!module) return start;
  let id: string | undefined;
  if (module === "vault") id = VAULT_KIND[field(place, "kind") ?? ""];
  else if (module === "pm") id = has(place, "create") ? "pm-new-task" : PM_VIEW[field(place, "view") ?? ""];
  else if (module === "agora") id = has(place, "new") ? "agora-request" : AGORA_AT[field(place, "at") ?? field(place, "place") ?? ""];
  return topicOf(id) ?? topicForModule(module) ?? start;
}

/** Topics of one place, the page about the place first. */
export function topicsOf(module: HelpModule | "general"): HelpTopic[] {
  return TOPICS.filter((t) => t.module === module).sort((a, b) => (a.kind === "place" ? -1 : b.kind === "place" ? 1 : 0));
}

/** Every page this one points at, and the ones that point at it. */
export function relatedOf(t: HelpTopic): HelpTopic[] {
  const ids = new Set(t.related ?? []);
  for (const x of TOPICS) if (x.id !== t.id && x.related?.includes(t.id)) ids.add(x.id);
  return [...ids].map((id) => topicOf(id)).filter((x): x is HelpTopic => !!x).slice(0, 6);
}
