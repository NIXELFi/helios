import { errorText, plainError } from "../kit/errors";
import { CAPABILITIES, type PermissionKey } from "@helios/plugin-sdk";
import type { AvailablePlugin } from "../../modules/marketplace/data/useMarketplace";
import { hasUpdate } from "../../modules/marketplace/lib/version";
import type { BundledPlugin } from "../../modules/marketplace/bundled";
import type { ReviewStatus } from "../../modules/marketplace/manage/useMyPlugins";

/** Text written for the shipped look, in ours: no long dashes, no curly quotes, no arrows, our names for places. */
export function plain(text: string): string {
  return text
    .replace(/\bAdd to Marketplace\b/g, "Send a plugin")
    .replace(/\bMarketplace\b/g, "Market")
    .replace(/\bYanked by the author\b/g, "Pulled by the author")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, "...")
    .replace(/\s*\u2192\s*/g, " to ")
    .replace(/\s*\u00b7\s*/g, ", ");
}

export function say(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "";
  if (/failed to fetch|load failed|networkerror|network request failed|service unavailable|timed? ?out/i.test(m)) return "The server cannot be reached.";
  const known = plainError(m);
  if (known) return known;
  const t = plain(m.trim());
  // A program's own words (Cannot read properties of null) are never printed.
  if (t && errorText(t) === null) return "Something in it did not work.";
  if (!t) return "It did not say why.";
  const s = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** One row of the catalogue: from the team's server, or shipped with Helios. */
export interface Item {
  id: string;
  name: string;
  /** Subteam name as words, and its code for the glyph. */
  team: string | null;
  teamId: string | null;
  code: string | null;
  about: string;
  permissions: string[];
  /** The newest approved version. Null for a bundled one until its manifest is read. */
  version: string | null;
  installed: string | null;
  bundled: BundledPlugin | null;
  preview: boolean;
  /** The review state of the installed version. */
  installedStatus: string | null;
  hasApproved: boolean;
  suggested: boolean;
  publishedAt: string | null;
  update: boolean;
  icon: string | null;
  plugin: AvailablePlugin | null;
}

export interface TeamRef {
  id: string;
  name: string;
  code: string;
}

/** Only a picture carried inside the manifest: nothing is fetched to draw a tile. */
export const iconOf = (v: unknown): string | null => (typeof v === "string" && /^data:image\/(png|webp|jpeg|svg\+xml)[;,]/.test(v) && v.length < 60_000 ? v : null);

export function fromPlugin(p: AvailablePlugin, teams: ReadonlyMap<string, TeamRef>): Item {
  const t = p.subteam ? teams.get(p.subteam) : undefined;
  return {
    id: p.id, name: p.name, team: t?.name ?? (p.subteam ? "A subteam that is gone" : null), teamId: t?.id ?? null, code: t?.code ?? null,
    about: plain(p.manifest?.description ?? ""), permissions: p.permissions, version: p.version, installed: p.installedVersion, bundled: null,
    preview: p.isPreview === true, installedStatus: p.installedStatus ?? null, hasApproved: p.hasApprovedVersion !== false, suggested: p.isRecommended, publishedAt: p.publishedAt,
    update: !p.isPreview && hasUpdate(p), icon: iconOf(p.manifest?.icon), plugin: p,
  };
}

/** The shipped text promises imports the plugin does not have (it runs on a built in curve and saves a CSV). */
const ABOUT: Record<string, string> = {
  "vehicle-dynamics.lap-sim": "Point mass laps over the 2026 autocross and endurance tracks, two runs compared, saved as CSV. The engine is a placeholder curve: it cannot take a dyno file or a CFD sweep yet.",
};

export function fromBundled(b: BundledPlugin, manifest: { version?: string; permissions?: string[]; description?: string } | null): Item {
  return {
    id: b.id, name: b.name, team: "Comes with Helios", teamId: null, code: "PER", about: ABOUT[b.id] ?? plain(manifest?.description ?? b.description), permissions: manifest?.permissions ?? [], version: manifest?.version ?? null,
    installed: manifest?.version ?? null, bundled: b, preview: false, installedStatus: null, hasApproved: true, suggested: false, publishedAt: null, update: false, icon: null, plugin: null,
  };
}

export const isHere = (i: Item): boolean => !!i.bundled || i.installed !== null;

/** The catalogue plus what is installed but no longer offered. The bundled one wins over a store row with its id. */
export function catalogue(available: readonly AvailablePlugin[], installed: readonly AvailablePlugin[], bundled: readonly Item[], teams: ReadonlyMap<string, TeamRef>): Item[] {
  const out = new Map<string, Item>();
  for (const b of bundled) out.set(b.id, b);
  const inst = new Map(installed.map((p) => [p.id, p]));
  for (const p of [...installed, ...available.filter((a) => !inst.has(a.id))]) if (!out.has(p.id)) out.set(p.id, fromPlugin(p, teams));
  return [...out.values()];
}

export function matchItem(i: Item, q: string): boolean {
  const s = q.trim().toLowerCase();
  return !s || `${i.name} ${i.about} ${i.team ?? ""} ${i.id}`.toLowerCase().includes(s);
}

export function browseGroups(items: readonly Item[], list: string, q: string, myTeams: ReadonlySet<string>): { here: Item[]; rest: Item[] } {
  const ok = items.filter((i) => matchItem(i, q) && (list === "here" ? isHere(i) : list === "newer" ? i.update : list === "all" ? true : i.teamId === list));
  const name = (a: Item, b: Item) => a.name.localeCompare(b.name);
  return {
    here: ok.filter(isHere).sort((a, b) => Number(b.update) - Number(a.update) || name(a, b)),
    // Suggested by my own subteam first, then suggested, then the rest.
    rest: ok.filter((i) => !isHere(i)).sort((a, b) => rank(b, myTeams) - rank(a, myTeams) || name(a, b)),
  };
}
const rank = (i: Item, mine: ReadonlySet<string>): number => (i.suggested ? 2 + (i.teamId && mine.has(i.teamId) ? 1 : 0) : i.teamId && mine.has(i.teamId) ? 1 : 0);

export function factLine(i: Item): string {
  if (i.preview) return `Preview ${i.installed}, not approved`;
  if (i.update) return `${i.version} is out, you have ${i.installed}`;
  if (i.installedStatus === "yanked") return "Pulled, your copy works";
  return [i.team, i.suggested && !isHere(i) ? "suggested" : ""].filter(Boolean).join(", ");
}

/* ---------- permissions in words ---------- */

const WORDS: Record<PermissionKey, { short: string; long: string }> = {
  "file.read": { short: "Read files or a folder you pick", long: "Only what you choose in the dialog, nothing else on this computer." },
  "file.write": { short: "Save a file where you choose", long: "The save dialog opens every time." },
  "clipboard.write": { short: "Copy to your clipboard", long: "Only when you click a copy button. It cannot read the clipboard." },
  storage: { short: "Keep its own settings", long: "On this computer, for you. Other plugins cannot read them." },
  "engine:matlab": { short: "Run MATLAB on this computer", long: "Outside the sandbox, with everything you can do here." },
};

export interface PermWord {
  key: string;
  short: string;
  long: string;
  high: boolean;
}

/** A permission this build does not know is shown by its key, never hidden. */
export function permWords(keys: readonly string[]): PermWord[] {
  return keys.map((k) => {
    const w = WORDS[k as PermissionKey];
    const info = CAPABILITIES[k as PermissionKey];
    return { key: k, short: w?.short ?? k, long: w?.long ?? (info ? plain(info.description) : "This build of Helios does not know it."), high: info?.tier === 2 };
  });
}

/** For the strip of a running plugin. */
export function permLine(keys: readonly string[]): string {
  const w = permWords(keys);
  if (!w.length) return "Draws and computes only";
  if (w.length === 1) return w[0]!.short;
  return `${w[0]!.short}, ${w.length - 1} more`;
}

export const STATE: Record<ReviewStatus, string> = { pending: "In review", approved: "Live", rejected: "Sent back", withdrawn: "Withdrawn", yanked: "Pulled" };
