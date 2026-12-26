// What undo and redo need besides the snapshots themselves (kept in store.ts):
// which parts of a project are only display state, so stepping back through
// edits doesn't also fold folders or turn a mesh plot.

import type { ItemRef } from "./store";
import type { TireProject } from "./types";

export const HISTORY_LIMIT = 100;

/** One step: the project as it was on the other side of the change. */
export interface HistoryEntry {
  project: TireProject;
  /** The change, as the changelog words it: "Deleted plot “Fy vs slip angle”". */
  label: string;
  /** The item it changed, shown after stepping over it. */
  item: ItemRef | null;
  /** Set when the step replaced the whole project (New, Open): that project's file state. */
  file?: { fileName: string | null; dirty: boolean };
}

/** `target` with the display state (log views, tool mode, 3D camera, folded folders) of `current`. */
export function keepDisplay(target: TireProject, current: TireProject): TireProject {
  const merge = <T extends { id: string }>(list: T[], cur: T[], fn: (x: T, c: T) => T): T[] => {
    const by = new Map(cur.map((c) => [c.id, c]));
    return list.map((x) => {
      const c = by.get(x.id);
      return c && c !== x ? fn(x, c) : x;
    });
  };
  const ct = current.tree;
  const tt = target.tree;
  return {
    ...target,
    datasets: merge(target.datasets, current.datasets, (x, c) => (x.view === c.view ? x : { ...x, view: c.view })),
    collections: merge(target.collections, current.collections, (x, c) => (x.view === c.view && x.mode === c.mode ? x : { ...x, view: c.view, mode: c.mode })),
    plots: merge(target.plots, current.plots, (x, c) => (x.style?.camera === c.style?.camera ? x : { ...x, style: { ...x.style, camera: c.style?.camera } })),
    ...(tt && ct ? { tree: { ...tt, collapsed: ct.collapsed } } : {}),
  };
}
