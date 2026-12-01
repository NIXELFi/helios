/**
 * What Helios does not download by itself: whole folders and file formats, for
 * everyone on a vault (pdm.vaults.leave_out, set by its admins) and for one
 * computer (localStorage). A left out file stays in the vault and in every
 * list, and an explicit Get still fetches it. Uploads are not touched.
 *
 * Auto-sync also never reads the absence of a left out file as a deletion:
 * clearing local copies to free space is what leaving out is for.
 */
import { DEVICE_NOUN } from "../../../lib/platform";
import type { Folder, FolderId, VaultFile } from "./types";

export interface LeaveOut {
  folders: FolderId[];
  /** Lower case, without the dot. */
  exts: string[];
}
export type RuleKind = "folder" | "ext";
export interface LeftOut {
  by: "team" | "mine";
  kind: RuleKind;
  /** The folder's id, or the format. */
  value: string;
}
export type LeftOutNames = (folder: FolderId) => string | undefined;
export type LeaveOutTest = (file: Pick<VaultFile, "name" | "folder_id">) => LeftOut | null;

export const NO_LEAVE_OUT: LeaveOut = { folders: [], exts: [] };
const MAX_RULES = 200;

/** `*.CSV`, `.csv` and `csv` are one format. Null when it is not one. */
export function normalizeExt(text: string): string | null {
  const s = text.trim().toLowerCase().replace(/^\*?\./, "");
  return /^[a-z0-9_+-]{1,16}$/.test(s) ? s : null;
}

export function extOf(name: string): string | null {
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : null;
}

/** Tolerant: what is not a rule is dropped, and a server without the column has none. */
export function parseLeaveOut(x: unknown): LeaveOut {
  if (!x || typeof x !== "object" || Array.isArray(x)) return NO_LEAVE_OUT;
  const o = x as { folders?: unknown; exts?: unknown };
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s !== "") : []);
  const folders = [...new Set(list(o.folders))].slice(0, MAX_RULES);
  const exts = [...new Set(list(o.exts).map(normalizeExt).filter((s): s is string => s !== null))].slice(0, MAX_RULES);
  return folders.length || exts.length ? { folders, exts } : NO_LEAVE_OUT;
}

export function applyRule(rules: LeaveOut, kind: RuleKind, value: string, on: boolean): LeaveOut {
  const key = kind === "folder" ? "folders" : "exts";
  const rest = rules[key].filter((v) => v !== value);
  return { ...rules, [key]: on ? [...rest, value] : rest };
}

/** The test for one file, or null when there is no rule at all. */
export function leaveOutTest(team: LeaveOut, mine: LeaveOut, folders: Folder[]): LeaveOutTest | null {
  const sets = ([["team", team], ["mine", mine]] as const)
    .filter(([, r]) => r.folders.length || r.exts.length)
    .map(([by, r]) => ({ by, folders: new Set(r.folders), exts: new Set(r.exts) }));
  if (!sets.length) return null;
  const parent = new Map(folders.map((f) => [f.id, f.parent_id]));
  return (file) => {
    const ext = extOf(file.name);
    for (const s of sets) {
      if (s.folders.size) {
        const seen = new Set<FolderId>();
        for (let id = file.folder_id; id && !seen.has(id); id = parent.get(id) ?? null) {
          if (s.folders.has(id)) return { by: s.by, kind: "folder", value: id };
          seen.add(id);
        }
      }
      if (ext && s.exts.has(ext)) return { by: s.by, kind: "ext", value: ext };
    }
    return null;
  };
}

/** The rule that covers a folder: its own, or one above it. Formats leave out files, never a folder. */
export function folderLeftOut(test: LeaveOutTest | null | undefined, folder: FolderId | null | undefined): LeftOut | null {
  return test && folder ? test({ name: "", folder_id: folder }) : null;
}

/** Who left it out, in one sentence. `self`: the folder it is said about. */
export function leftOutWhy(l: LeftOut, nameOf: LeftOutNames, self?: FolderId | null): string {
  const what = l.kind === "ext" ? `.${l.value} files` : l.value === self ? null : nameOf(l.value) ?? "a folder above it";
  if (l.by === "mine") return `You left ${what ?? "it"} out of downloads on this ${DEVICE_NOUN}.`;
  if (what === null) return "Left out of downloads for everyone.";
  return `${what.replace(/^a folder above it$/, "A folder above it")} ${l.kind === "ext" ? "are" : "is"} left out of downloads for everyone.`;
}
