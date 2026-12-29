// Multi-file and folder import / export.
//
// Import: any mix of files (.tir → models; csv/dat/txt/tsv/mat → data sets;
// .zip → a folder), or a picked directory / a zip, whose structure is mirrored
// as tree folders. A zip written by `exportFolder` / `exportSection` carries a
// `tirelab-folder.json` manifest and is restored exactly (new ids, references
// remapped). Everything an import creates lands in ONE `mutate`, so it is one
// changelog entry.
//
// Export: a folder (or a whole section) becomes `<name>.zip`: sub-folders are
// zip directories, models are .tir, data sets are .csv, and the manifest holds
// every item (collections, fits and plots live only there).

import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { ACCEPT, assumedUnits, assumedUnitsText, autoMap, guessConvention, importFile, readDelimited, writeCsv, writeTir, type RawTable } from "@helios/tire-core";
import { pickFiles, writeFile } from "../host";
import { folderItemIds, folderTreeIds, nextColor, sectionLabel } from "./actions";
import { addItem, base, fillData, findItem, getProject, itemsOf, logOnly, mutate, refOf, select, setNote, uid, uniqueName } from "./store";
import type { BlockKind, CollectionItem, CompareItem, DatasetItem, FitItem, ModelItem, PlotItem, ProjectTree, TireProject, TreeFolder, VaryLook } from "./types";
import { KIND_LABEL, treeOf } from "./types";

/** Where an import lands: a folder (items of that folder's kind go inside it) or null for the section roots. */
export type ImportTarget = { folder: string | null } | null;

export interface InFile {
  name: string;
  bytes: Uint8Array;
  /** Relative path for directory picks ("Round8/Hoosier/run12.dat"). */
  path?: string;
}

export const MANIFEST_NAME = "tirelab-folder.json";
export const IMPORT_ACCEPT = `${ACCEPT},.zip`;

const PREFIX: Record<BlockKind, string> = { dataset: "dat", collection: "col", model: "mdl", fit: "fit", plot: "plt", compare: "cmp" };
const KINDS = Object.keys(PREFIX) as BlockKind[];
const DATA_EXT = new Set(["csv", "dat", "txt", "tsv", "mat"]);

const extOf = (n: string): string => /\.([^.\\/]+)$/.exec(n)?.[1]?.toLowerCase() ?? "";
const stemOf = (n: string): string => n.replace(/\.[^.]+$/, "");
/** Path segments, with empty, "." and ".." parts dropped. */
const segmentsOf = (path: string): string[] => path.split(/[\\/]+/).filter((s) => s && s !== "." && s !== "..");
/** Per-tire look overrides, moved to the imported models' ids. */
function remapLook(l: VaryLook, ref: (id: string) => string | null): VaryLook {
  const mv = <T,>(r?: Record<string, T>) => (r ? Object.fromEntries(Object.entries(r).flatMap(([k, v]) => (ref(k) ? [[ref(k)!, v] as const] : []))) : undefined);
  return { ...l, colors: mv(l.colors), levels: mv(l.levels), dashes: mv(l.dashes) };
}
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function countText(counts: Partial<Record<BlockKind, number>>): string {
  return KINDS.filter((k) => counts[k]).map((k) => plural(counts[k]!, KIND_LABEL[k].toLowerCase())).join(", ");
}

// ── manifest ───────────────────────────────────────────────────────────────

interface ManifestItem {
  kind: BlockKind;
  /** The item as saved (data sets without raw.columns, which live in the CSV). */
  item: Record<string, unknown>;
  /** Folder path inside the bundle ("" = the root folder). */
  path: string;
  /** Id of the manifest folder holding it. */
  folder: string;
  /** Zip entry name (models: .tir, data sets: .csv). */
  file?: string;
}

interface Manifest {
  format: "tirelab-folder";
  version: 1;
  kind: BlockKind;
  /** The subtree: parents remapped so the root folder's parent is null. */
  folders: TreeFolder[];
  items: ManifestItem[];
}

// ── import: staging ────────────────────────────────────────────────────────

interface Staged {
  kind: "dataset" | "model";
  /** Folder path (picked directory / zip name first). */
  dir: string[];
  item: DatasetItem | ModelItem;
}

interface ParsedBundle {
  /** Where the bundle's root folder goes: the folders to ensure first (a nested zip's own directory). */
  under: string[];
  manifest: Manifest;
  items: { kind: BlockKind; item: Record<string, unknown>; folder: string | null }[];
}

interface Collected {
  staged: Staged[];
  bundles: ParsedBundle[];
  skipped: string[];
  failed: string[];
  warnings: string[];
  /** Source files looked at (zips count once). */
  sources: number;
}

function stageFile(c: Collected, name: string, bytes: Uint8Array, dir: string[]): void {
  const ext = extOf(name);
  try {
    if (ext === "zip") return stageZip(c, name, bytes, dir);
    if (ext !== "tir" && !DATA_EXT.has(ext)) {
      c.skipped.push(name);
      return;
    }
    c.sources++;
    const res = importFile(name, bytes);
    if (res.kind === "tir") {
      const m = res.result.model;
      c.staged.push({ kind: "model", dir, item: { ...base(uid("mdl"), m.name), model: m, origin: name, color: "" } });
      if (res.result.warnings.length) c.warnings.push(`${name}: ${res.result.warnings.slice(0, 2).join(" · ")}`);
      return;
    }
    const raw = res.table;
    const mapping = autoMap(raw);
    const item: DatasetItem = { ...base(uid("dat"), stemOf(name)), file: name, raw, mapping, convention: guessConvention(raw, mapping), rev: 0 };
    c.staged.push({ kind: "dataset", dir, item });
    if (!mapping.FZ || !mapping.SA) c.warnings.push(`${name}: couldn't find load (FZ) and slip angle (SA) columns. Map them under Channels.`);
    const assumed = assumedUnits(raw, mapping);
    if (assumed.length) c.warnings.push(`${name}: ${assumedUnitsText(assumed)}`);
  } catch (err) {
    c.failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function stageZip(c: Collected, name: string, bytes: Uint8Array, dir: string[]): void {
  c.sources++;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, { filter: (f) => !f.name.endsWith("/") && !f.name.startsWith("__MACOSX/") });
  } catch {
    c.failed.push(`${name}: not a readable zip file`);
    return;
  }
  const zipName = stemOf(name);
  if (MANIFEST_NAME in entries) {
    try {
      c.bundles.push(parseBundle(entries, dir, c.warnings));
    } catch (err) {
      c.failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return;
  }
  // No manifest: the zip is a directory, named after the zip.
  for (const path of Object.keys(entries).sort()) {
    const segs = segmentsOf(path);
    const file = segs.pop();
    if (!file) continue;
    stageFile(c, file, entries[path], [...dir, zipName, ...segs]);
  }
}

/** Read a manifest zip back into items (data sets rebuilt from their CSV). */
function parseBundle(entries: Record<string, Uint8Array>, under: string[], warnings: string[]): ParsedBundle {
  let m: Partial<Manifest>;
  try {
    m = JSON.parse(strFromU8(entries[MANIFEST_NAME])) as Partial<Manifest>;
  } catch {
    throw new Error(`${MANIFEST_NAME} isn't valid JSON`);
  }
  if (m.format !== "tirelab-folder" || !Array.isArray(m.items) || !Array.isArray(m.folders)) throw new Error(`${MANIFEST_NAME} isn't a Tire Lab folder manifest`);
  if (m.version !== 1) throw new Error(`This folder was exported by a newer Tire Lab (format ${String(m.version)}).`);
  const items: ParsedBundle["items"] = [];
  for (const mi of m.items) {
    if (!mi || !KINDS.includes(mi.kind) || !mi.item || typeof mi.item !== "object") continue;
    const item = { ...mi.item } as Record<string, unknown>;
    const name = String(item.name ?? "item");
    if (mi.kind === "dataset") {
      const csv = mi.file ? entries[mi.file] : undefined;
      if (!csv) {
        warnings.push(`${name}: its data file is missing from the zip`);
        continue;
      }
      try {
        const meta = (item.raw ?? {}) as { source?: string; description?: string; warnings?: string[]; units?: { name: string; unit: string }[] };
        const table = readDelimited(strFromU8(csv), mi.file, { exact: true });
        // The stored names and units win over what the CSV header parses to.
        const cols = table.columns.map((col, i) => (meta.units?.length === table.columns.length ? { ...col, name: meta.units[i].name, unit: meta.units[i].unit } : col));
        const raw: RawTable = { source: meta.source ?? name, description: meta.description ?? "", warnings: meta.warnings ?? [], columns: cols };
        item.raw = raw;
      } catch (err) {
        warnings.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
    }
    items.push({ kind: mi.kind, item, folder: typeof mi.folder === "string" ? mi.folder : null });
  }
  return { under, manifest: m as Manifest, items };
}

// ── import: commit ─────────────────────────────────────────────────────────

export interface ImportResult {
  imported: Partial<Record<BlockKind, number>>;
  skipped: string[];
  failed: string[];
  warnings: string[];
  summary: string;
}

/** A test file imported again while the project has that data set without its data (too big to keep between
 *  sessions) fills it in, so everything built on it works again. Takes those out of `c`; returns their names. */
function refill(c: Collected): string[] {
  const names: string[] = [];
  const raws = new Map<string, RawTable["columns"]>();
  const same = (d: DatasetItem, it: DatasetItem) =>
    d.file === it.file && d.raw.description === it.raw.description && Object.values(d.mapping).every((m) => !m || it.raw.columns.some((col) => col.name === m.column));
  const empty = getProject().datasets.filter((d) => !d.raw.columns.length);
  const fresh = c.staged.filter((s) => s.kind === "dataset").map((s) => s.item as DatasetItem);
  c.staged = c.staged.filter((s) => {
    if (s.kind !== "dataset") return true;
    const it = s.item as DatasetItem;
    const hits = empty.filter((d) => same(d, it));
    // Two runs that can't be told apart are imported as new ones.
    if (hits.length !== 1 || fresh.filter((o) => same(hits[0], o)).length !== 1) return true;
    raws.set(hits[0].id, it.raw.columns);
    names.push(hits[0].name);
    // Its channels are already set up in the project, so what the import had to guess doesn't matter.
    c.warnings = c.warnings.filter((w) => !w.startsWith(`${it.file}: `));
    return false;
  });
  if (raws.size) fillData(raws);
  return names;
}

/** Import files (any mix of .tir, data files and .zip). Files carrying a `path` rebuild that directory structure. */
export function importMany(files: InFile[], target: ImportTarget = null): ImportResult {
  const c: Collected = { staged: [], bundles: [], skipped: [], failed: [], warnings: [], sources: 0 };
  for (const f of files) stageFile(c, f.name, f.bytes, f.path ? segmentsOf(f.path).slice(0, -1) : []);
  const refilled = refill(c);

  const imported: Partial<Record<BlockKind, number>> = {};
  for (const s of c.staged) imported[s.kind] = (imported[s.kind] ?? 0) + 1;
  for (const b of c.bundles) for (const i of b.items) imported[i.kind] = (imported[i.kind] ?? 0) + 1;
  const total = Object.values(imported).reduce((a, n) => a + (n ?? 0), 0);

  // Top-level folder names, to word the summary.
  const tops = new Set<string>();
  let flat = false;
  for (const s of c.staged) (s.dir.length ? tops.add(s.dir[0]) : (flat = true));
  for (const b of c.bundles) {
    const root = b.manifest.folders.find((f) => !f.parent) ?? b.manifest.folders[0];
    if (b.under.length) tops.add(b.under[0]);
    else if (root) tops.add(root.name);
    else flat = true;
  }
  const oneFolder = tops.size === 1 && !flat ? [...tops][0] : null;
  const what = c.bundles.length ? "items" : "files";
  const counts = countText(imported);
  const single = total === 1 && c.staged.length === 1 && !oneFolder && !c.bundles.length ? c.staged[0] : null;

  let summary: string;
  if (single) {
    summary =
      single.kind === "model"
        ? `Imported model “${single.item.name}” (${(single.item as ModelItem).origin})`
        : `Imported ${(single.item as DatasetItem).file} (${(single.item as DatasetItem).raw.columns[0]?.data.length.toLocaleString() ?? 0} samples, ${(single.item as DatasetItem).raw.columns.length} channels)`;
  } else if (oneFolder) summary = `Imported folder “${oneFolder}” (${plural(total, what.slice(0, -1))})`;
  else summary = `Imported ${plural(total, what.slice(0, -1))}`;

  if (total) {
    mutate({ kind: "import", item: single ? refOf(single.kind, single.item) : null, summary }, (p) => place(p, c, target));
    if (single) select({ kind: single.kind, id: single.item.id });
  }

  // The on-screen note: counts, then what was left out or needs a look.
  const list = (xs: string[]) => xs.slice(0, 3).join(", ") + (xs.length > 3 ? ` and ${xs.length - 3} more` : "");
  let text: string;
  if (!total && refilled.length) text = "";
  else if (!total) text = c.failed.length || c.skipped.length ? "Nothing imported" : "No files were chosen";
  else if (single) text = summary;
  else text = `${oneFolder ? `Imported folder “${oneFolder}”` : `Imported ${plural(total, what.slice(0, -1))}`}: ${counts}`;
  if (refilled.length) text = `${text ? `${text}. ` : ""}Loaded the test data for ${list(refilled)} again; your edits are kept`;
  const tail: string[] = [];
  if (c.skipped.length) tail.push(`${c.skipped.length} skipped (${list(c.skipped)})`);
  if (c.failed.length) tail.push(`${c.failed.length} failed (${list(c.failed)})`);
  if (tail.length) text += (total || refilled.length ? " · " : ": ") + tail.join(" · ");
  if (c.warnings.length) text += ` — ${c.warnings.slice(0, 2).join(" · ")}${c.warnings.length > 2 ? ` (+${c.warnings.length - 2} more)` : ""}`;
  const tone = !total && !refilled.length ? (c.failed.length ? "error" : "warn") : c.failed.length || c.skipped.length || c.warnings.length ? "warn" : "info";
  setNote(text, tone);
  return { imported, skipped: c.skipped, failed: c.failed, warnings: c.warnings, summary };
}

/** Add everything staged to the project and build the folders it needs, in one pass. */
function place(p: TireProject, c: Collected, target: ImportTarget): TireProject {
  const t0 = treeOf(p);
  const folders = [...t0.folders];
  const placed = { ...t0.place };
  const targetFolder = target?.folder ? folders.find((f) => f.id === target.folder) : undefined;
  const baseOf = (kind: BlockKind): string | null => (targetFolder && targetFolder.kind === kind ? targetFolder.id : null);
  /** The folder for a directory path under `parent`, reusing same-name folders at each level. */
  const ensure = (kind: BlockKind, parent: string | null, segs: string[]): string | null =>
    segs.reduce<string | null>((par, name) => {
      let f = folders.find((x) => x.kind === kind && x.parent === par && x.name === name);
      if (!f) folders.push((f = { id: uid("fld"), kind, name, parent: par }));
      return f.id;
    }, parent);

  let next = p;
  for (const s of c.staged) {
    const name = uniqueName(itemsOf(next, s.kind), s.item.name);
    const item = s.kind === "model" ? { ...(s.item as ModelItem), name, model: { ...(s.item as ModelItem).model, name }, color: nextColor(next) } : { ...s.item, name };
    next = addItem(next, s.kind, item as never);
    const folder = ensure(s.kind, baseOf(s.kind), s.dir);
    if (folder) placed[item.id] = folder;
  }
  for (const b of c.bundles) next = restoreBundle(next, folders, placed, b, (kind) => ensure(kind, baseOf(kind), b.under));
  const collapsed = targetFolder ? t0.collapsed.filter((x) => x !== targetFolder.id) : t0.collapsed;
  return { ...next, tree: { ...t0, folders, place: placed, collapsed } };
}

/** Recreate an exported folder: new ids everywhere, references inside the bundle remapped, outside ones kept only if they still exist. */
function restoreBundle(p: TireProject, folders: TreeFolder[], placed: Record<string, string>, b: ParsedBundle, rootParentOf: (kind: BlockKind) => string | null): TireProject {
  const now = Date.now();
  // Folders: parents before children, whatever order the manifest lists them.
  const folderMap = new Map<string, string>();
  const rootParent = rootParentOf(b.manifest.kind);
  const pending = [...b.manifest.folders];
  let progressed = true;
  while (pending.length && progressed) {
    progressed = false;
    for (let i = 0; i < pending.length; i++) {
      const f = pending[i];
      const known = f.parent !== null && folderMap.has(f.parent);
      const isRoot = f.parent === null || !b.manifest.folders.some((x) => x.id === f.parent);
      if (!known && !isRoot) continue;
      const parent = isRoot ? rootParent : folderMap.get(f.parent!)!;
      const name = uniqueName(folders.filter((x) => x.kind === f.kind && x.parent === parent), String(f.name || "Folder"));
      const id = uid("fld");
      folders.push({ id, kind: f.kind, name, parent });
      folderMap.set(f.id, id);
      pending.splice(i--, 1);
      progressed = true;
    }
  }
  const rootNew = folderMap.get((b.manifest.folders.find((f) => !f.parent || !b.manifest.folders.some((x) => x.id === f.parent)) ?? { id: "" }).id) ?? rootParent;

  const idMap = new Map<string, string>();
  for (const it of b.items) idMap.set(String(it.item.id), uid(PREFIX[it.kind]));
  // A reference: remapped inside the bundle, kept if it exists in the project, else cleared.
  let next = p;
  const ref = (kind: BlockKind, id: string | null | undefined): string | null => {
    if (!id) return null;
    const inside = idMap.get(id);
    if (inside) return inside;
    return findItem(next, kind, id) ? id : null;
  };

  for (const it of b.items) {
    const id = idMap.get(String(it.item.id))!;
    const name = uniqueName(itemsOf(next, it.kind), String(it.item.name ?? KIND_LABEL[it.kind]));
    let item = { ...structuredClone(it.item), id, name, created: now, modified: now } as Record<string, unknown>;
    if (it.kind === "dataset") item.rev = 0;
    if (it.kind === "collection") {
      const c = item as unknown as CollectionItem;
      item = { ...c, sources: (c.sources ?? []).map((s) => ref("dataset", s) ?? ref("collection", s)).filter((s): s is string => !!s), rev: 0 };
    }
    if (it.kind === "model") {
      const m = item as unknown as ModelItem;
      item = { ...m, model: { ...m.model, name }, color: m.color || nextColor(next) };
    }
    if (it.kind === "fit") {
      const f = item as unknown as FitItem;
      item = { ...f, startModelId: ref("model", f.startModelId), outputModelId: ref("model", f.outputModelId), steps: (f.steps ?? []).map((s) => ({ ...s, collectionId: ref("collection", s.collectionId) })) };
    }
    if (it.kind === "plot") {
      const pl = item as unknown as PlotItem;
      item = {
        ...pl,
        modelIds: (pl.modelIds ?? []).map((m) => ref("model", m)).filter((m): m is string => !!m),
        collectionIds: (pl.collectionIds ?? []).map((x) => ref("collection", x)).filter((x): x is string => !!x),
        datasetIds: (pl.datasetIds ?? []).map((x) => ref("dataset", x)).filter((x): x is string => !!x),
        ...(pl.looks?.model ? { looks: { ...pl.looks, model: remapLook(pl.looks.model, (m) => ref("model", m)) } } : {}),
      };
    }
    if (it.kind === "compare") {
      const c = item as unknown as CompareItem;
      item = { ...c, plotIds: (c.plotIds ?? []).map((x) => ref("plot", x)).filter((x): x is string => !!x) };
    }
    next = addItem(next, it.kind, item as never);
    const folder = (it.folder && folderMap.get(it.folder)) || rootNew;
    if (folder) placed[id] = folder;
  }
  return next;
}

// ── import: dialogs ────────────────────────────────────────────────────────

async function run(pick: Promise<InFile[]>, target: ImportTarget): Promise<void> {
  try {
    const files = await pick;
    if (!files.length) return;
    importMany(files, target);
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  }
}

/** Pick several files (data, .tir, .zip) and import them. */
export async function importFilesDialog(accept = IMPORT_ACCEPT, target: ImportTarget = null): Promise<void> {
  await run(pickFiles(accept), target);
}

/** Pick a directory and mirror it as folders. */
export async function importFolderDialog(target: ImportTarget = null): Promise<void> {
  await run(pickFiles(IMPORT_ACCEPT, { directory: true }), target);
}

/** Pick one or more .zip files and import each as a folder. */
export async function importZipDialog(target: ImportTarget = null): Promise<void> {
  await run(pickFiles(".zip"), target);
}

// ── export ─────────────────────────────────────────────────────────────────

/** A file or directory name Windows, macOS and Linux all accept. */
export function safeName(s: string): string {
  // eslint-disable-next-line no-control-regex
  const n = s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim().replace(/[. ]+$/, "");
  return n || "untitled";
}

/** `stem + ext`, or `stem (2) + ext`, … unused in `used` (compared case-insensitively); records the pick. */
function uniqueFile(used: Set<string>, stem: string, ext: string): string {
  let out = `${stem}${ext}`;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${stem} (${i})${ext}`;
  used.add(out.toLowerCase());
  return out;
}

export interface BundleResult {
  /** The root folder's (or section's) name; the zip is `<name>.zip`. */
  name: string;
  bytes: Uint8Array;
  counts: Partial<Record<BlockKind, number>>;
  /** Data sets left out because their columns aren't loaded. */
  unloaded: string[];
  /** Number of folders written (the root included). */
  folders: number;
}

/** Build the zip for a folder (with its subfolders) or a whole section. */
export function buildBundle(p: TireProject, root: { folder: string } | { section: BlockKind }): BundleResult | null {
  const tree: ProjectTree = treeOf(p);
  let kind: BlockKind;
  let rootId: string;
  let rootName: string;
  let scope: TreeFolder[];
  let itemIds: Set<string>;
  let manifestFolders: TreeFolder[];
  if ("folder" in root) {
    const rf = tree.folders.find((f) => f.id === root.folder);
    if (!rf) return null;
    kind = rf.kind;
    rootId = rf.id;
    rootName = rf.name;
    const ids = new Set(folderTreeIds(tree, rf.id));
    scope = tree.folders.filter((f) => ids.has(f.id));
    itemIds = new Set(folderItemIds(p, rf.id).filter((i) => findItem(p, kind, i)));
    manifestFolders = scope.map((f) => ({ ...f, parent: f.id === rf.id ? null : f.parent }));
  } else {
    kind = root.section;
    rootId = "root";
    rootName = sectionLabel(p, kind);
    scope = tree.folders.filter((f) => f.kind === kind);
    itemIds = new Set(itemsOf(p, kind).map((i) => (i as { id: string }).id));
    manifestFolders = [{ id: rootId, kind, name: rootName, parent: null }, ...scope.map((f) => ({ ...f, parent: f.parent ?? rootId }))];
  }

  // Directory of every folder: safe, de-duplicated names, root = the zip's top level.
  const dirOf = new Map<string, string[]>([[rootId, []]]);
  const walk = (id: string, segs: string[]) => {
    const used = new Set<string>();
    for (const f of scope) {
      if (f.id === rootId || (f.parent ?? rootId) !== id) continue;
      const here = [...segs, uniqueFile(used, safeName(f.name), "")];
      dirOf.set(f.id, here);
      walk(f.id, here);
    }
  };
  walk(rootId, []);

  const files: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, Set<string>>();
  const counts: Partial<Record<BlockKind, number>> = {};
  const unloaded: string[] = [];
  const out: ManifestItem[] = [];
  for (const it of itemsOf(p, kind) as { id: string; name: string; notes: string }[]) {
    if (!itemIds.has(it.id)) continue;
    const placedIn = tree.place[it.id];
    const folder = placedIn && dirOf.has(placedIn) ? placedIn : rootId;
    const dir = dirOf.get(folder)!;
    const dirKey = dir.join("/");
    const used = usedNames.get(dirKey) ?? usedNames.set(dirKey, new Set()).get(dirKey)!;
    const entry = (fileName: string) => (dir.length ? `${dirKey}/${fileName}` : fileName);
    let file: string | undefined;
    let json: Record<string, unknown> = it as unknown as Record<string, unknown>;
    if (kind === "model") {
      const m = it as unknown as ModelItem;
      file = entry(uniqueFile(used, safeName(m.name), ".tir"));
      files[file] = strToU8(writeTir(m.model, { note: m.notes || undefined }));
    } else if (kind === "dataset") {
      const d = it as unknown as DatasetItem;
      if (!d.raw.columns.length) {
        unloaded.push(d.name);
        continue;
      }
      file = entry(uniqueFile(used, safeName(d.name), ".csv"));
      files[file] = strToU8(writeCsv(d.raw));
      json = {
        ...d,
        raw: { source: d.raw.source, description: d.raw.description, warnings: d.raw.warnings, units: d.raw.columns.map((col) => ({ name: col.name, unit: col.unit })) },
      };
    }
    counts[kind] = (counts[kind] ?? 0) + 1;
    out.push({ kind, item: json, path: dirKey, folder, ...(file ? { file } : {}) });
  }

  const manifest: Manifest = { format: "tirelab-folder", version: 1, kind, folders: manifestFolders, items: out };
  files[MANIFEST_NAME] = strToU8(JSON.stringify(manifest));
  return { name: rootName, bytes: zipSync(files, { level: 6 }), counts, unloaded, folders: manifestFolders.length };
}

async function exportBundle(r: BundleResult | null): Promise<void> {
  if (!r) return;
  try {
    if (!(await writeFile(r.bytes, `${safeName(r.name)}.zip`))) return;
    const counts = countText(r.counts);
    let text = `Exported “${r.name}”: ${counts || "no items"}`;
    if (r.unloaded.length) text += ` · ${plural(r.unloaded.length, "data set")} not exported (data not loaded: ${r.unloaded.slice(0, 3).join(", ")}${r.unloaded.length > 3 ? ", …" : ""})`;
    setNote(text, r.unloaded.length ? "warn" : "info");
    logOnly({ kind: "export", item: null, summary: text });
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  }
}

/** Write a folder (with subfolders and contents) as `<folder name>.zip`. */
export function exportFolder(folderId: string): Promise<void> {
  return exportBundle(buildBundle(getProject(), { folder: folderId }));
}

/** Write a whole section as `<section label>.zip`. */
export function exportSection(kind: BlockKind): Promise<void> {
  return exportBundle(buildBundle(getProject(), { section: kind }));
}
