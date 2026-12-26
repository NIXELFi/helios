/** What a list shows, in order. Pure. */
import { byName, byType, kindRank } from "../../modules/vault/data/type-order";
import type { FileId, Folder, FolderId, VaultFile } from "../../modules/vault/data/types";
import type { LocalFile } from "../../modules/vault/data/useLocalFolderScan";
import { normalizePathForCompare } from "../../modules/vault/data/local-match";
import { folderPath } from "../../modules/vault/data/folder-paths";
import { deletedByPath } from "../../modules/vault/data/deleted-paths";
import { isHugeFile } from "../../modules/vault/data/huge-file-guard";
import { DIFFERS_ORDER, codeOf, groupOf, noteLine, type FileState, type Group } from "./state";

/** Files on this computer that are not vault files. */
export type LocalWhy = "notStored" | "huge" | "unmatched" | "adding" | "failed" | "deleted";

export type Row =
  | { kind: "folder"; id: string; name: string; folder: Folder; count: number }
  | { kind: "file"; id: string; name: string; file: VaultFile; st: FileState }
  | { kind: "local"; id: string; name: string; local: LocalFile; why: LocalWhy; error?: string; /** `deleted`: the file of the vault it was the copy of. */ goneId?: FileId };

export type FileRow = Extract<Row, { kind: "file" }>;

export type GroupBy = "state" | "folder" | "changed" | "person" | "author" | "kind" | "none";
export const GROUP_BY: readonly { id: GroupBy; label: string }[] = [
  { id: "state", label: "Status" },
  { id: "folder", label: "Folder" },
  { id: "changed", label: "Changed" },
  { id: "person", label: "Who has it" },
  { id: "author", label: "Who checked it in" },
  { id: "kind", label: "Kind" },
  { id: "none", label: "Nothing" },
];

export type SortId = "name" | "type" | "changed" | "with" | "here" | "size";
export interface Sort {
  id: SortId;
  dir: "asc" | "desc";
}
export const DEFAULT_SORT: Sort = { id: "name", dir: "asc" };

export interface RowGroup {
  id: string;
  title?: string;
  items: Row[];
  /** For the heading's command. */
  state?: Group;
}

export { byName, byType, kindRank };
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const changedAt = (r: Row): string => (r.kind === "file" ? (r.file.latest?.created_at ?? r.file.created_at) : "");

const TITLES: Record<Group, string> = {
  yours: "Checked out by you",
  differs: "Needs attention",
  newer: "Updates available",
  with: "Checked out by others",
  current: "Up to date",
  notHere: "Not downloaded",
  rest: "Files",
};
const ORDER: readonly Group[] = ["yours", "differs", "newer", "with", "current", "notHere", "rest"];

const since = (r: Row): string => (r.kind === "file" ? (r.st.lock?.acquired_at ?? "") : "");
const differsRank = (r: Row): number => (r.kind === "file" ? (DIFFERS_ORDER[codeOf(r.st)] ?? 5) : r.kind === "local" ? (r.why === "notStored" || r.why === "huge" ? 5 : 3) : 6);

export function sorter(sort: Sort, nameOf: (id: string) => string): (a: Row, b: Row) => number {
  const dir = sort.dir === "asc" ? 1 : -1;
  const with_ = (r: Row) => (r.kind === "file" && r.st.lock ? nameOf(r.st.lock.user_id) : "");
  switch (sort.id) {
    case "changed":
      return (a, b) => dir * (changedAt(a) < changedAt(b) ? -1 : changedAt(a) > changedAt(b) ? 1 : 0) || byName(a, b);
    case "with":
      return (a, b) => {
        const x = with_(a);
        const y = with_(b);
        if (!x !== !y) return x ? -1 : 1; // nobody last, whichever way
        return dir * collator.compare(x, y) || byName(a, b);
      };
    case "type":
      return (a, b) => dir * byType(a, b);
    case "here":
      return (a, b) => dir * (differsRank(a) - differsRank(b)) || byName(a, b);
    case "size":
      return (a, b) => dir * (sizeOf(a) - sizeOf(b)) || byName(a, b);
    default:
      return (a, b) => dir * byName(a, b);
  }
}

export const sizeOf = (r: Row): number => (r.kind === "file" ? (r.file.latest?.size_bytes ?? 0) : r.kind === "local" ? r.local.sizeBytes : 0);
export const bytesOf = (files: readonly VaultFile[]): number => files.reduce((n, f) => n + (f.latest?.size_bytes ?? 0), 0);

export interface GroupInput {
  rows: readonly Row[];
  by: GroupBy;
  sort: Sort;
  /** The default order within a state group is by what matters, not by name. */
  sorted: boolean;
  nameOf: (id: string) => string;
  folderLabel: (id: FolderId | null) => string;
  dayLabel: (iso: string) => string;
  kindOf: (name: string) => string;
  /** The server has not said who holds what. */
  locksKnown: boolean;
}

/** Folders lead, without a heading. Then groups. Empty groups are not there. */
export function groupRows(i: GroupInput): RowGroup[] {
  // Nobody chose an order: by type.
  const cmp = i.sorted ? sorter(i.sort, i.nameOf) : byType;
  const folders = i.rows.filter((r) => r.kind === "folder").sort(byName);
  const files = i.rows.filter((r) => r.kind !== "folder");
  const out: RowGroup[] = folders.length ? [{ id: "folders", items: folders }] : [];
  if (!files.length) return out;

  if (i.by === "none") return [...out, { id: "all", items: [...files].sort(cmp) }];

  if (i.by === "state") {
    const buckets = new Map<Group, Row[]>();
    for (const r of files) {
      const g: Group = r.kind === "file" ? groupOf(r.st) : "differs";
      const list = buckets.get(g);
      if (list) list.push(r);
      else buckets.set(g, [r]);
    }
    for (const g of ORDER) {
      const items = buckets.get(g);
      if (!items?.length) continue;
      items.sort(
        i.sorted ? cmp
          : g === "differs" ? (a, b) => differsRank(a) - differsRank(b) || byType(a, b)
          : g === "with" ? (a, b) => (since(a) < since(b) ? -1 : since(a) > since(b) ? 1 : byType(a, b))
          : byType,
      );
      const title = g === "rest" && !i.locksKnown ? "Asking the vault" : TITLES[g];
      // One group and it is everything: no heading needed, unless it acts.
      out.push({ id: g, title, items, state: g });
    }
    if (out.length === 1 && out[0]!.state === "rest" && i.locksKnown) out[0] = { ...out[0]!, title: undefined };
    return out;
  }

  const keyed = new Map<string, { title: string; rank: string; items: Row[] }>();
  const put = (id: string, title: string, rank: string, r: Row) => {
    const g = keyed.get(id);
    if (g) g.items.push(r);
    else keyed.set(id, { title, rank, items: [r] });
  };
  for (const r of files) {
    if (i.by === "folder") {
      const id = r.kind === "file" ? r.file.folder_id : null;
      const label = r.kind === "file" ? i.folderLabel(id) : "Only on this computer";
      put(`folder:${r.kind === "file" ? id : "local"}`, label, label.toLowerCase(), r);
    } else if (i.by === "changed") {
      const at = changedAt(r);
      const label = at ? i.dayLabel(at) : "Never checked in";
      put(`day:${label}`, label, at ? at.slice(0, 10) : "", r);
    } else if (i.by === "person") {
      const p = r.kind === "file" ? (r.st.lock?.user_id ?? null) : null;
      put(`person:${p}`, p ? i.nameOf(p) : "Nobody", p ? i.nameOf(p).toLowerCase() : "~", r);
    } else if (i.by === "author") {
      const p = r.kind === "file" ? (r.file.latest?.author_id ?? null) : null;
      put(`author:${p}`, p ? i.nameOf(p) : "Nobody yet", p ? i.nameOf(p).toLowerCase() : "~", r);
    } else {
      const k = i.kindOf(r.name);
      put(`kind:${k}`, k, k.toLowerCase(), r);
    }
  }
  const groups = [...keyed.entries()].map(([id, g]) => ({ id, title: g.title, rank: g.rank, items: g.items.sort(cmp) }));
  groups.sort((a, b) => (i.by === "changed" ? (a.rank > b.rank ? -1 : a.rank < b.rank ? 1 : 0) : collator.compare(a.rank, b.rank)));
  return [...out, ...groups.map(({ id, title, items }) => ({ id, title, items }))];
}

/** SolidWorks properties of the newest version of each file, by file id (Search's, useVaultProperties). */
export type PropsMap = ReadonlyMap<string, readonly { name: string; value: string }[]>;
/** Each file's properties as one lower-case line, `name=value value`, made once per map. */
const propLines = new WeakMap<PropsMap, Map<string, string>>();
function propLine(props: PropsMap, id: string): string {
  let lines = propLines.get(props);
  if (!lines) propLines.set(props, (lines = new Map()));
  let line = lines.get(id);
  if (line === undefined) {
    line = (props.get(id) ?? []).map((p) => `${p.name}=${p.value} ${p.value}`).join(" ").toLowerCase();
    lines.set(id, line);
  }
  return line;
}

/**
 * Type to filter this list: name, the last note, and the SolidWorks properties
 * when they are read (`props`): part number, material, description and the rest.
 * `material=6061` asks one property; Search's `prop:` is taken as well.
 */
export function filterRows(rows: readonly Row[], text: string, props: PropsMap | null = null): Row[] {
  const words = text.toLowerCase().split(/\s+/).map((w) => w.replace(/^prop:/, "")).filter(Boolean);
  if (!words.length) return rows as Row[];
  return rows.filter((r) => {
    const hay = `${r.name} ${r.kind === "file" ? (noteLine(r.file.latest?.comment) ?? "") : ""}`.toLowerCase().replace(/_/g, " ") + " " + r.name.toLowerCase() + (props && r.kind === "file" ? ` ${propLine(props, r.file.id)}` : "");
    return words.every((w) => hay.includes(w));
  });
}

/** What "Add N" in a folder adds: the files only on this computer in it and below, none that stands in Deleted, none while that is unknown. Pure. */
export function addable(unmatched: readonly LocalFile[], folderId: string | null, folders: readonly Folder[], deleted: readonly VaultFile[] | null, deletedFolders: readonly Folder[] | null): LocalFile[] {
  if (deleted === null || deletedFolders === null) return [];
  const dir = folderId === null ? "" : folderPath(folderId, [...folders]);
  if (folderId !== null && !dir) return [];
  const under = dir ? `${normalizePathForCompare(dir)}/` : "";
  const gone = deletedByPath(deleted, [...folders, ...deletedFolders]);
  return unmatched.filter((l) => {
    const key = normalizePathForCompare(l.relativePath);
    return key.startsWith(under) && !gone.has(key) && !isHugeFile(l.sizeBytes);
  });
}
export { deletedByPath };

/**
 * Which folder each file on disk that the vault does not have belongs to: its
 * own, or the nearest one above it that the vault knows.
 */
export function placeLocals(locals: readonly LocalFile[], folders: Folder[]): Map<FolderId | null, LocalFile[]> {
  const byPath = new Map<string, FolderId>();
  for (const f of folders) {
    const p = folderPath(f.id, folders);
    if (p) byPath.set(normalizePathForCompare(p), f.id);
  }
  const out = new Map<FolderId | null, LocalFile[]>();
  for (const l of locals) {
    let dir = normalizePathForCompare(l.relativePath);
    let id: FolderId | null = null;
    for (;;) {
      const cut = dir.lastIndexOf("/");
      if (cut < 0) break;
      dir = dir.slice(0, cut);
      const hit = byPath.get(dir);
      if (hit !== undefined) { id = hit; break; }
    }
    const list = out.get(id);
    if (list) list.push(l);
    else out.set(id, [l]);
  }
  return out;
}

export const localRowId = (l: LocalFile): string => `local:${l.relativePath}`;

/**
 * A folder that holds one folder and nothing else is a step, not a place: the row
 * shows the way through it and opens what is at the end. Pure.
 */
export function throughTo(folder: Folder, kids: ReadonlyMap<FolderId | null, readonly Folder[]>, holds: (id: FolderId) => boolean): Folder[] {
  const out = [folder];
  for (let guard = 0; guard < 32; guard++) {
    const at = out[out.length - 1]!;
    const next = kids.get(at.id);
    if (holds(at.id) || next?.length !== 1) break;
    out.push(next[0]!);
  }
  return out;
}

/** The place above, past the steps that hold only the way here. Pure. */
export function upFrom(id: FolderId, byId: ReadonlyMap<FolderId, Folder>, kids: ReadonlyMap<FolderId | null, readonly Folder[]>, holds: (id: FolderId) => boolean): FolderId | null {
  let at = byId.get(id)?.parent_id ?? null;
  for (let guard = 0; at !== null && guard < 32 && kids.get(at)?.length === 1 && !holds(at); guard++) at = byId.get(at)?.parent_id ?? null;
  return at;
}

/** Numbers a folder row prints: what inside it needs somebody. */
export interface Rollup {
  danger: number;
  newer: number;
  mine: number;
  others: Set<string>;
}

export function rollups(files: readonly VaultFile[], states: ReadonlyMap<FileId, FileState>, folders: readonly Folder[]): Map<FolderId, Rollup> {
  const parent = new Map(folders.map((f) => [f.id, f.parent_id]));
  const out = new Map<FolderId, Rollup>();
  for (const f of files) {
    const s = states.get(f.id);
    if (!s || f.folder_id === null) continue;
    const c = codeOf(s);
    const danger = c === "fork" || c === "loose";
    const newer = s.here === "behind";
    if (!danger && !newer && !s.lock) continue;
    let at: FolderId | null | undefined = f.folder_id;
    for (let guard = 0; at && guard < 64; guard++) {
      let r = out.get(at);
      if (!r) out.set(at, (r = { danger: 0, newer: 0, mine: 0, others: new Set() }));
      if (danger) r.danger++;
      if (newer) r.newer++;
      if (s.who === "me") r.mine++;
      else if (s.lock && s.who === "other") r.others.add(s.lock.user_id);
      at = parent.get(at);
    }
  }
  return out;
}

/** The newest parts of each folder listed, newest first, for its pictures and its last word. */
export interface Shelf {
  newest: VaultFile | null;
  parts: VaultFile[];
}

const PICTURED = /\.(sldprt|sldasm)$/i;

export function shelves(ids: readonly FolderId[], files: readonly VaultFile[], folders: readonly Folder[], hasPicture: (f: VaultFile) => boolean, max: number): Map<FolderId, Shelf> {
  const out = new Map<FolderId, Shelf>(ids.map((id) => [id, { newest: null, parts: [] }]));
  const parent = new Map(folders.map((f) => [f.id, f.parent_id]));
  const top = new Map<FolderId, FolderId | null>();
  const ownerOf = (id: FolderId): FolderId | null => {
    const seen: FolderId[] = [];
    let at: FolderId | null | undefined = id;
    let hit: FolderId | null = null;
    for (let guard = 0; at && guard < 64; guard++) {
      if (out.has(at)) { hit = at; break; }
      const known = top.get(at);
      if (known !== undefined) { hit = known; break; }
      seen.push(at);
      at = parent.get(at);
    }
    for (const s of seen) top.set(s, hit);
    return hit;
  };
  const dated = files.filter((f) => f.latest && f.folder_id).sort((a, b) => (a.latest!.created_at < b.latest!.created_at ? 1 : a.latest!.created_at > b.latest!.created_at ? -1 : 0));
  for (const f of dated) {
    const id = ownerOf(f.folder_id!);
    const s = id ? out.get(id) : undefined;
    if (!s) continue;
    s.newest ??= f;
    if (s.parts.length < max && PICTURED.test(f.name) && hasPicture(f)) s.parts.push(f);
  }
  return out;
}
