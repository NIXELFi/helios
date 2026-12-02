/* Copies that leave the app. Every one asks where first; none touches the log. */
import { logs } from "../../lib/logs/logs-store";
import type { LoadedSession } from "../../lib/session";
import { serializeBundle, parseBundle, slugifyForFilename } from "../../lib/workspace-bundle";
import { openBundleFile, saveBundleFile } from "../../lib/workspace-dialog";
import { loadWorkspaces, saveWorkspaces } from "../../lib/workspace-storage";
import { mergeImported } from "../../lib/workspace-bundle";
import { processBundlePaths } from "../../lib/use-file-opener";
import type { TileSpec, Workspace } from "../../workspaces/types";
import { layoutFromWorkspace, skippedText, type Layout } from "./layouts";
import { addLayouts, ui } from "./model";
import { notes } from "./note";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/[^\x20-\x7e]/g, "").slice(0, 160);
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export async function exportCsv(run: LoadedSession, zoomed: boolean): Promise<void> {
  const z = logs.view.get().zoomRange;
  // Never the whole run under the name of a part of it.
  if (zoomed && !z) return notes.error("Nothing is zoomed, so there is no part to save.");
  try {
    const { exportSessionCsv } = await import("../../lib/csv-export");
    const path = await exportSessionCsv(run, zoomed ? z : null);
    if (path) notes.say(`Saved ${base(path)}.`, path);
  } catch (e) {
    notes.error(`Not saved. ${words(e)}`);
  }
}

export async function exportKml(run: LoadedSession): Promise<void> {
  try {
    const { exportSessionKml } = await import("../../lib/kml-export");
    const path = await exportSessionKml(run);
    if (path) notes.say(`Saved ${base(path)}.`, path);
  } catch (e) {
    notes.error(`Not saved. ${words(e)}`);
  }
}

/** A layout as the shipped workspace file, so any Helios opens it. Delta, lanes and traces become their tiles. */
export function workspaceFromLayout(l: Layout): Workspace {
  const n = Math.max(1, l.panes.length);
  const h = 1 / n;
  return {
    id: l.id, label: l.label, color: "#FFC627",
    tiles: l.panes.flatMap((p, i): TileSpec | TileSpec[] => {
      if (p.kind === "row") return p.items.map((x, k) => ({ id: x.id, widgetType: x.type, config: x.config, ...(x.title ? { title: x.title } : {}), x: k / p.items.length, y: i * h, w: 1 / p.items.length, h }));
      const at = { x: 0, y: i * h, w: 1, h };
      if (p.kind === "delta") return { id: p.id, widgetType: "lap_delta" as const, config: {} as never, ...at };
      if (p.kind === "widget") return { id: p.id, widgetType: p.type, config: p.config, ...(p.title ? { title: p.title } : {}), ...at };
      const r = p.kind === "trace" && p.range ? { yMin: p.range[0], yMax: p.range[1] } : {};
      return { id: p.id, widgetType: "strip_chart" as const, config: { channels: p.channels.map((id) => { const own = p.kind === "trace" ? p.ranges?.[id] : undefined; return { id, color: logs.current()?.store.get(id)?.color ?? "#4FC3F7", ...(own ? { yMin: own[0], yMax: own[1] } : {}) }; }), xMode: "distance", ...r } as never, ...at };
    }),
  };
}

export async function exportLayouts(list: readonly Layout[], version: string): Promise<void> {
  try {
    const name = list.length === 1 ? `helios-workspace-${slugifyForFilename(list[0]!.label)}.helios` : "helios-workspaces.helios";
    const path = await saveBundleFile(name, serializeBundle(list.map(workspaceFromLayout), version));
    if (path) notes.say(`Saved ${base(path)}.`, path);
  } catch (e) {
    notes.error(`Not saved. ${words(e)}`);
  }
}

/** Into the shipped workspaces too, so the classic view has them. */
export function takeIn(list: Workspace[]): void {
  if (!list.length) return notes.error("That file has no layouts.");
  try {
    saveWorkspaces(mergeImported(loadWorkspaces(), list));
  } catch { /* the layouts below still come in */ }
  const got = list.map(layoutFromWorkspace);
  const before = ui.getState().layouts;
  addLayouts(got.map((l) => ({ ...l, label: l.label.replace(/^From /, "") })));
  const skipped = got.flatMap((l) => l.skipped ?? []);
  notes.undo(`Opened ${got.length === 1 ? got[0]!.label.replace(/^From /, "") : `${got.length} layouts`}.${skipped.length ? ` ${skippedText(skipped)}` : ""}`, () => {
    const keep = new Set(before.map((l) => l.id));
    ui.setState({ layouts: before, layoutId: keep.has(ui.getState().layoutId) ? ui.getState().layoutId : before[0]!.id });
  });
}

export async function importLayouts(): Promise<void> {
  try {
    const text = await openBundleFile();
    if (text === null) return;
    const r = parseBundle(text);
    if (!r.ok) return notes.error(`Not opened. ${r.reason}`);
    takeIn(r.bundle.workspaces);
  } catch (e) {
    notes.error(`Not opened. ${words(e)}`);
  }
}

/** Layout files the system asked to open. Nothing that arrives is dropped. */
export async function openBundles(paths: readonly string[]): Promise<void> {
  const files = await processBundlePaths([...paths]);
  const good = files.flatMap((f) => (f.kind === "valid" ? f.workspaces : []));
  const bad = files.filter((f) => f.kind === "invalid");
  if (good.length) takeIn(good);
  if (bad.length) notes.error(`${bad.map((f) => f.filename).join(", ")}: ${bad[0]!.kind === "invalid" ? bad[0]!.reason : ""}`);
}
