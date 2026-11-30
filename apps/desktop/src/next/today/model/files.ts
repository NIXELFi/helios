import type { MarkName } from "../../kit";
import { ageText, dateText, dayDiff, firstName, sizeText, splitName, WORDS } from "../../kit";

/** A vault file as Today needs it. The adapter in data/vault.ts is the only place that knows where it came from. */
export interface TodayFile {
  id: string;
  name: string;
  /** Folder words, `Suspension / CAD`. */
  where: string;
  folderId: string | null;
  version: number | null;
  size: number | null;
  note: string | null;
  by: string | null;
  byId: string | null;
  at: string | null;
  latestSha: string | null;
  /** The copy on this computer. */
  local: { path: string; sha: string; num: number | null } | null;
  state: FileStateName;
  /** What another program may still hold. `unknown` counts as unsaved, and is not called open. */
  saved?: "saved" | "unsaved" | "unknown";
  /** Asking the server: nothing else about the lock is known to be current. */
  asking?: boolean;
  /** Left out of downloads: newer in the vault is no news here. */
  leftOut?: boolean;
  holder: { id: string; name: string; since: string; me: boolean } | null;
}

/** SPEC 5. `unknown`: the lock list or the disk was not read yet. */
export type FileStateName =
  | "current" | "notHere" | "behind" | "loose" | "mine" | "mineEdited" | "mineUnsaved" | "fork" | "draft" | "other" | "notStored" | "unknown"
  /** Mine, and the disk was not read: whether it changed is not known. */
  | "held";

/** Notes a machine wrote. They are not notes. */
export function humanNote(comment: string | null | undefined): string | null {
  const c = (comment ?? "").trim().replace(/\s*[\u2013\u2014]\s*/g, ", ");
  if (!c) return null;
  if (/^(bulk check-in|checked in from checkouts|folder check-in.*|added from local folder|\(no comment\))$/i.test(c)) return null;
  const r = /^Restored from v(\d+)/i.exec(c);
  if (r) return `v${r[1]} put back`;
  return c;
}

/**
 * A name a person would say, for captions: no drawing number, no extension on a
 * part. Assemblies and drawings keep theirs, because that difference is real.
 */
export function shortName(name: string): string {
  const [stem, ext] = splitName(name);
  const said = stem.replace(/^\d{2}e?-[A-Z]{2,3}-[A-Z]?\d{2,4}[A-Z]?[\s_-]+/i, "").trim() || stem;
  return /^\.(slddrw|step|stp|xlsx|pdf|wbpz)$/i.test(ext) ? said + ext : said;
}

const tight = (f: TodayFile) => (f.version ? `v${f.version}` : null);

/** Second line under a picture in the film. */
export function filmWords(f: TodayFile): string {
  switch (f.state) {
    case "mineUnsaved": return f.saved === "unknown" ? "May be unsaved" : "Unsaved in SolidWorks";
    case "mineEdited": return "Edited";
    case "mine": return "No change";
    case "held": return "Yours";
    case "draft": return "Only here";
    case "loose": return "Not checked out";
    case "fork": return "Two versions";
    case "other": return f.holder ? `${firstName(f.holder.name)} has it` : "Checked out";
    case "behind": return f.local?.num && f.version ? `${f.local.num} / ${f.version}` : "Newer in the vault";
    case "notHere": return [tight(f), "not here"].filter(Boolean).join(", ");
    case "current": return [tight(f), "current"].filter(Boolean).join(", ");
    default: return tight(f) ?? "";
  }
}

/** The line under the title on the stage. Facts only, each from the data. */
export function stageWords(f: TodayFile, opts: { savedAt?: Date | null; unsavedKnown?: boolean; now: Date }): string {
  const v = tight(f);
  const saved = opts.savedAt ? ` Saved ${dateText(opts.savedAt, { time: true, now: opts.now })}.` : "";
  const start = (s: string) => (v ? `${v}, ${s}` : s.charAt(0).toUpperCase() + s.slice(1));
  switch (f.state) {
    case "mineUnsaved": return start(f.saved === "unknown" ? "edited. SolidWorks may hold newer changes." : "unsaved in SolidWorks.") + saved;
    case "mineEdited": return start("edited.") + saved;
    case "mine": return start(f.holder ? `yours since ${dateText(f.holder.since, { time: true, now: opts.now })}. No change.` : "yours. No change.");
    case "held": return start(f.holder ? `yours since ${dateText(f.holder.since, { time: true, now: opts.now })}.` : "yours.");
    case "draft": return "Only on this computer. Never checked in." + saved;
    case "loose": return start("edited here without checking it out.") + saved;
    case "fork": return start("and an edited copy here that started from an older one.") + saved;
    case "other": return start(f.holder ? `${f.holder.name} has had it ${ageText(f.holder.since, opts.now)}.` : "checked out.");
    case "behind": return start(f.local?.num ? `this computer has v${f.local.num}.` : "this computer has an older one.");
    case "notHere": return start(`not on this computer${f.size ? `, ${sizeText(f.size)}` : ""}.`);
    case "current": return start("current.") + (f.note ? ` ${dot(f.note)}` : "");
    default: return v ? `${v}.` : "";
  }
}
const dot = (s: string) => (/[.!?]$/.test(s) ? s : s + ".");

export function cornerMarks(f: TodayFile): { here: MarkName | null; gold: boolean; face: string | null } {
  const here: MarkName | null =
    f.state === "mineUnsaved" ? "unsaved" : f.state === "mineEdited" ? "pencil" : f.state === "loose" ? "loose" : f.state === "fork" ? "fork" : f.state === "behind" ? "newer" : f.state === "notHere" ? "cloud" : null;
  return { here, gold: !!f.holder?.me && f.state !== "draft", face: f.holder && !f.holder.me ? f.holder.name : null };
}

/** Most recently touched first: what I hold, newest hold first, unsaved before the rest. Drafts last. */
export function yours(files: readonly TodayFile[]): TodayFile[] {
  const order: Partial<Record<FileStateName, number>> = { mineUnsaved: 0, mineEdited: 1, mine: 2, draft: 3 };
  const rank = (f: TodayFile) => (f.state === "mineUnsaved" && f.saved === "unknown" ? 1 : (order[f.state] ?? 2));
  return files
    .filter((f) => f.state === "draft" || f.holder?.me)
    .sort((a, b) => rank(a) - rank(b) || (b.holder?.since ?? b.at ?? "").localeCompare(a.holder?.since ?? a.at ?? "") || a.name.localeCompare(b.name));
}
export const danger = (files: readonly TodayFile[]): TodayFile[] =>
  files.filter((f) => f.state === "fork" || f.state === "loose").sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === "fork" ? -1 : 1));
export const newer = (files: readonly TodayFile[]): TodayFile[] =>
  // Parts first: they are what a picture and a name say something about.
  files.filter((f) => f.state === "behind" && !f.leftOut).sort((a, b) => Number(CAD.test(b.name)) - Number(CAD.test(a.name)) || (b.at ?? "").localeCompare(a.at ?? ""));
const CAD = /\.(sldprt|sldasm|slddrw)$/i;

export function newerLine(files: readonly TodayFile[], totalSize?: boolean): { title: string; fact: string } {
  const names = files.slice(0, 2).map((f) => shortName(f.name)).join(", ");
  const rest = files.length - 2;
  const size = files.reduce((n, f) => n + (f.size ?? 0), 0);
  return {
    title: `${files.length} newer in the vault`,
    fact: names + (rest > 0 ? ` and ${rest} more` : "") + (totalSize && size ? `, ${sizeText(size)}` : ""),
  };
}

/**
 * Files other people hold that one of my tasks or assemblies needs is not in the
 * data. What is known: someone has had a file I checked in last for a week or more.
 */
export function heldFromMe(files: readonly TodayFile[], uid: string, now: Date, max = 2): TodayFile[] {
  return files
    .filter((f) => f.state === "other" && f.byId === uid && f.holder && -dayDiff(f.holder.since, now) >= 7)
    .sort((a, b) => a.holder!.since.localeCompare(b.holder!.since))
    .slice(0, max);
}

/* ---------- since you were here ---------- */

export interface SinceRange { from: Date; title: string }

/** The last calendar day Helios was open here before today, within a week. First time: two days back. */
export function sinceRange(prevDay: string | null, now: Date): SinceRange {
  const n = prevDay ? -dayDiff(prevDay, now) : 2;
  const back = !Number.isFinite(n) || n < 1 ? 2 : Math.min(n, 7);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  const wd = from.toLocaleDateString("en-US", { weekday: "long" });
  return { from, title: back === 1 ? "Since yesterday" : back >= 7 ? "This week" : `Since ${wd}` };
}

export interface SincePick { files: TodayFile[]; count: number; own: number }

/**
 * Newest first, with a person's words before the silent ones. One repeated note
 * by one person is one picture. My own check-ins are not news to me.
 */
export function since(files: readonly TodayFile[], range: SinceRange, opts: { uid: string; authors: ReadonlySet<string> | null; max: number }): SincePick {
  const t0 = range.from.getTime();
  const all = files.filter((f) => f.at && f.state !== "draft" && new Date(f.at).getTime() >= t0 && (!opts.authors || (f.byId !== null && opts.authors.has(f.byId))));
  const others = all.filter((f) => f.byId !== opts.uid).sort((a, b) => b.at!.localeCompare(a.at!));
  const seen = new Set<string>();
  const told: TodayFile[] = [];
  const quiet: TodayFile[] = [];
  for (const f of others) {
    if (!f.note) {
      quiet.push(f);
      continue;
    }
    const k = `${f.byId}|${f.note.toLowerCase()}`;
    if (seen.has(k)) quiet.push(f);
    else {
      seen.add(k);
      told.push(f);
    }
  }
  return { files: [...told, ...quiet].slice(0, opts.max), count: others.length, own: all.length - others.length };
}

export const openWords = (state: FileStateName): string => (state === "notHere" ? "Show in Vault" : WORDS.show);
