import { useCallback, useMemo } from "react";
import { filesUnder, fileCountByFolder } from "../../modules/vault/data/folder-scope";
import { folderNamePath } from "../../modules/vault/data/folder-paths";
import { normalizePathForCompare } from "../../modules/vault/data/local-match";
import type { Folder, FolderId, VaultFile } from "../../modules/vault/data/types";
import { dateText, fileKind } from "../kit";
import { codeOf, groupOf, isDanger, type FileState } from "./state";
import { isHugeFile } from "../../modules/vault/data/huge-file-guard";
import { deletedByPath, filterRows, groupRows, localRowId, placeLocals, rollups, throughTo, upFrom, type GroupBy, type LocalWhy, type PropsMap, type Row, type RowGroup, type Rollup, type Sort } from "./rows";
import type { VaultPlace } from "./place";
import type { VaultServices } from "./services/store";

export const RECENT_DAYS = 14;

export interface Rows {
  /** Before the filter. */
  all: Row[];
  shown: Row[];
  groups: RowGroup[];
  fileCount: number;
  byId: Map<string, Row>;
  rolls: ReadonlyMap<FolderId, Rollup>;
  /** The place above a folder, past the steps that hold nothing else. */
  up: (id: FolderId) => FolderId | null;
  /** Files below this folder that match the filter and are not listed. */
  below: number;
  counts: ReadonlyMap<FolderId, number>;
}

/** Files a place stands for. Null until the catalog is there. */
export function filesAt(v: VaultServices, p: VaultPlace, deep: boolean): VaultFile[] | null {
  const { files, folders, states } = v;
  if (!files || !folders) return null;
  const st = (f: VaultFile): FileState | undefined => states.get(f.id);
  switch (p.kind) {
    case "folder":
      return deep ? filesUnder(p.folderId, files, folders) : files.filter((f) => f.folder_id === p.folderId);
    case "yours":
      return files.filter((f) => { const s = st(f); return s?.who === "me"; });
    case "newer":
      return files.filter((f) => st(f)?.here === "behind");
    case "differs":
      return files.filter((f) => { const s = st(f); return s && (isDanger(s) || s.draft); });
    case "recent": {
      const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
      return files.filter((f) => (f.latest?.created_at ?? "") > since && !st(f)?.draft);
    }
    default:
      return [];
  }
}

export function useRows(v: VaultServices, place: VaultPlace, o: { filter: string; by: GroupBy; sort: Sort; sorted: boolean; deep: boolean; props?: PropsMap | null }): Rows | null {
  const { files, folders, states, unmatched, blockedSolverOutput, autoAdd, nameOf, lockByFile } = v;

  const counts = useMemo(() => fileCountByFolder(files ?? [], folders ?? []), [files, folders]);
  const rolls = useMemo(() => rollups(files ?? [], states, folders ?? []), [files, states, folders]);
  const strays = useMemo(() => {
    const list = folders ?? [];
    return { un: placeLocals(unmatched, list), solver: placeLocals(blockedSolverOutput, list) };
  }, [unmatched, blockedSolverOutput, folders]);

  const gone = useMemo(() => deletedByPath(v.deletedFiles ?? [], [...(folders ?? []), ...(v.deletedFolders ?? [])]), [v.deletedFiles, v.deletedFolders, folders]);

  const tree = useMemo(() => {
    const kids = new Map<FolderId | null, Folder[]>();
    for (const f of folders ?? []) {
      const l = kids.get(f.parent_id);
      if (l) l.push(f);
      else kids.set(f.parent_id, [f]);
    }
    const direct = new Set<FolderId>();
    for (const f of files ?? []) if (f.folder_id) direct.add(f.folder_id);
    return { kids, holds: (id: FolderId) => direct.has(id) || strays.un.has(id) || strays.solver.has(id) };
  }, [files, folders, strays]);

  const placeKey = JSON.stringify(place.kind === "folder" ? [place.kind, place.folderId] : [place.kind]);
  const all = useMemo<Row[] | null>(() => {
    const at = filesAt(v, place, o.deep);
    if (!at) return null;
    const out: Row[] = [];
    if (place.kind === "folder") {
      for (const f of tree.kids.get(place.folderId) ?? []) {
        const way = throughTo(f, tree.kids, tree.holds);
        const end = way[way.length - 1]!;
        out.push({ kind: "folder", id: `folder:${end.id}`, name: way.map((x) => x.name).join(" / "), folder: end, count: counts.get(f.id) ?? 0 });
      }
    }
    for (const f of at) {
      const st = states.get(f.id);
      if (st) out.push({ kind: "file", id: f.id, name: f.name, file: f, st });
    }
    if (place.kind === "folder" || place.kind === "differs") {
      const failed = new Map(autoAdd.failures.map((x) => [x.name, x.error]));
      const put = (map: ReturnType<typeof placeLocals>, why: LocalWhy) => {
        for (const [fid, list] of map) {
          if (place.kind === "folder" && fid !== place.folderId) continue;
          for (const l of list) {
            const error = why === "unmatched" ? failed.get(l.basename) : undefined;
            const was = why === "unmatched" || why === "failed" || why === "huge" ? gone.get(normalizePathForCompare(l.relativePath)) : undefined;
            if (was && autoAdd.adding !== l.basename) {
              out.push({ kind: "local", id: localRowId(l), name: l.basename, local: l, why: "deleted", goneId: was.id });
              continue;
            }
            out.push({ kind: "local", id: localRowId(l), name: l.basename, local: l, why: autoAdd.adding === l.basename ? "adding" : why === "unmatched" && isHugeFile(l.sizeBytes) ? "huge" : error ? "failed" : why, error });
          }
        }
      };
      if (v.perms.canEdit) {
        put(strays.un, "unmatched");
        put(strays.solver, "notStored");
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, folders, states, placeKey, o.deep, counts, strays, gone, tree, autoAdd, v.perms.canEdit]);

  const props = o.props ?? null;
  const shown = useMemo(() => (all ? filterRows(all, o.filter, props) : null), [all, o.filter, props]);
  const folderById = v.folderById;
  // What the filter would find one level further, so an empty answer is never the whole answer.
  const below = useMemo(() => {
    if (!o.filter.trim() || place.kind !== "folder" || o.deep || !files || !folders) return 0;
    const rows: Row[] = filesUnder(place.folderId, files, folders).flatMap((f) => { const st = f.folder_id === place.folderId ? undefined : states.get(f.id); return st ? [{ kind: "file" as const, id: f.id, name: f.name, file: f, st }] : []; });
    return filterRows(rows, o.filter, props).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.filter, o.deep, placeKey, files, folders, states, props]);
  const up = useCallback((id: FolderId) => upFrom(id, folderById, tree.kids, tree.holds), [folderById, tree]);
  const vaultName = v.vault?.name ?? "Vault";
  const groups = useMemo(
    () => (shown
      ? groupRows({
          rows: shown, by: o.by, sort: o.sort, sorted: o.sorted, nameOf, locksKnown: lockByFile !== null,
          folderLabel: (id) => (id ? folderNamePath(id, folders ?? []) || folderById.get(id)?.name || vaultName : vaultName),
          dayLabel: (iso) => dateText(iso.slice(0, 10)),
          kindOf: (n) => fileKind(n).word,
        })
      : null),
    [shown, o.by, o.sort, o.sorted, nameOf, lockByFile, folders, folderById, vaultName],
  );
  return useMemo(() => {
    if (!all || !shown || !groups) return null;
    return { all, shown, groups, counts, rolls, up, below, byId: new Map(all.map((r) => [r.id, r])), fileCount: all.reduce((n, r) => n + (r.kind === "folder" ? 0 : 1), 0) };
  }, [all, shown, groups, counts, rolls, up, below]);
}

/** Counts for the sidebar: each is the number of rows its place lists. One pass over the states. */
export function usePlaceCounts(v: VaultServices | null): { yours: number; newer: number; differs: number; danger: number; deleted: number } {
  return useMemo(() => {
    let yours = 0;
    let newer = 0;
    let danger = 0;
    let differs = 0;
    for (const s of v?.states.values() ?? []) {
      if (s.who === "me") yours++;
      if (s.here === "behind") newer++;
      if (isDanger(s)) danger++;
      if (isDanger(s) || s.draft) differs++;
    }
    if (v?.perms.canEdit) differs += v.unmatched.length + v.blockedSolverOutput.length;
    return { yours, newer, danger, differs, deleted: (v?.deletedFiles?.length ?? 0) + (v?.deletedFolders?.length ?? 0) };
  }, [v?.states, v?.deletedFiles, v?.deletedFolders, v?.unmatched, v?.blockedSolverOutput, v?.perms.canEdit]);
}

export const groupCounts = (rows: readonly Row[]) => {
  const n = new Map<string, number>();
  for (const r of rows) if (r.kind === "file") n.set(groupOf(r.st), (n.get(groupOf(r.st)) ?? 0) + 1);
  return n;
};
export const isCode = (s: FileState, c: ReturnType<typeof codeOf>): boolean => codeOf(s) === c;
export type { Folder };
