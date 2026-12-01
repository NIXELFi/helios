/**
 * Dragging files of the vault out of Helios, into SolidWorks or wherever else files are
 * taken. A page cannot hand a real file over, so Windows's own drag is begun in its place
 * (`vault_drag_out`), and only for places under the Helios folder.
 *
 * Dropped back on Helios those files look like any from Explorer, which the Vault would
 * add. They carry the mark of our own drags, and this remembers what it dragged: an own
 * drag is a move for who may move files, nothing for others, never an import.
 *
 * Nothing is got or checked out by dragging. What is in the way is said before it begins.
 */
import { invoke } from "@tauri-apps/api/core";
import { IS_WINDOWS } from "../../../lib/platform";
import { swYear, swYearsHere } from "./useSwYears";

/** What a file of the vault is dragged as inside Helios. Rust marks its drags with the same. */
export const DRAG_TYPE = "application/x-helios-vault-files";

export interface DragFile {
  /** Of the vault. Null: only on this computer. */
  id: string | null;
  name: string;
  path: string | null;
  sha: string | null;
  /** Null: not known yet. */
  here: boolean | null;
  /** The copy here is an older version. */
  older: { have: number | null; newest: number | null } | null;
}

export interface DragAsk {
  /** Why it cannot be dragged, or null. */
  why: string | null;
  /** It can, and this is said first. */
  warn: string | null;
  /** The files that getting would help with. */
  get: string[];
}

export interface DragSays {
  text: string;
  error: boolean;
  action?: { label: string; run: () => void };
}

export interface Years {
  /** The SolidWorks that runs, when its add-in says so. */
  running: number | null;
  /** The newest one on this computer. */
  newest: number | null;
  of: (sha: string | null) => number | null;
}

/** The place under the Helios folder, or null when it is not in it. */
export function relOf(path: string, root: string | null): string | null {
  if (!root) return null;
  const p = path.replace(/\\/g, "/");
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return null;
  const rel = p.slice(r.length + 1);
  return rel !== "" && rel.split("/").every((s) => s !== "" && s !== "." && s !== "..") ? rel : null;
}

const no = (why: string, get: string[] = []): DragAsk => ({ why, warn: null, get });
const ids = (files: readonly DragFile[]) => files.flatMap((f) => (f.id === null ? [] : [f.id]));

export function askDrag(files: readonly DragFile[], root: string | null, y: Years): DragAsk {
  if (files.length === 0) return no("There is no file to drag.");
  const away = files.filter((f) => f.here === false);
  if (away.length > 0) return no(away.length === 1 ? `${away[0]!.name} is not on this computer.` : `${away.length} of these ${files.length} files are not on this computer.`, ids(away));
  const odd = files.find((f) => f.here === null || f.path === null);
  if (odd) return no(`It is not known yet whether ${odd.name} is on this computer.`);
  const outside = files.find((f) => relOf(f.path!, root) === null);
  if (outside) return no(`${outside.name} is outside the Helios folder.`);
  const here = y.running ?? y.newest;
  for (const f of files) {
    const year = y.of(f.sha);
    if (year !== null && here !== null && year > here) {
      return no(`${f.name} was saved in SolidWorks ${year}. ${y.running !== null ? `SolidWorks ${here} is running and cannot open it.` : `This computer has ${here}, which cannot open it.`}`);
    }
  }
  const older = files.filter((f) => f.older !== null);
  if (older.length === 0) return { why: null, warn: null, get: [] };
  const one = older[0]!;
  return {
    why: null,
    warn: older.length > 1 ? `${older.length} of these are older here than in the vault.`
      : one.older!.have !== null && one.older!.newest !== null ? `${one.name} is older here: v${one.older!.have}, and the vault has v${one.older!.newest}.`
      : `${one.name} is older here than in the vault.`,
    get: ids(older),
  };
}

let running: number | null = null;
let newest: number | null = null;
/** Which SolidWorks runs and which are here. Asked before anybody drags: a drag cannot wait. */
export async function noteRunningYear(): Promise<void> {
  try {
    const y = await invoke<unknown>("bridge_sw_year");
    running = typeof y === "number" ? y : null;
  } catch {
    running = null;
  }
  const all = await swYearsHere();
  newest = all.length > 0 ? Math.max(...all) : null;
}

/* ---------- what is dragged now, or was a moment ago ---------- */

/** A drop is told to the page after Windows's drag has ended, and later on a busy one. */
const AFTER_MS = 15_000;
let own: { ids: string[]; names: ReadonlySet<string>; until: number | null } | null = null;

/** The files of the vault in it when it is a drag of ours (none: only local ones, or it
 *  still hovers and a page may not look). Null: not ours. */
export function ownDragIds(dt: DataTransfer | null): string[] | null {
  if (!dt) return null;
  const types = Array.from(dt.types ?? []);
  if (types.includes(DRAG_TYPE)) {
    try {
      const v: unknown = JSON.parse(dt.getData(DRAG_TYPE));
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v as string[];
    } catch { /* not to be read while it hovers */ }
    return own && own.until === null ? own.ids : [];
  }
  if (!types.includes("Files") || !own) return null;
  // One drag at a time: while ours is under way there is no other.
  if (own.until === null) return own.ids;
  if (Date.now() > own.until) return null;
  const names = Array.from(dt.files ?? []).map((f) => f.name.toLowerCase());
  const mine = own.names;
  return names.length > 0 && names.every((n) => mine.has(n)) ? own.ids : null;
}

export const isOwnDrag = (dt: DataTransfer | null): boolean => ownDragIds(dt) !== null;

/* ---------- beginning one ---------- */

export interface DragOpts {
  files: readonly DragFile[];
  root: string | null;
  /** May move files in the vault: what cannot leave Helios can still go to another folder in it. */
  mayMove: boolean;
  say: (s: DragSays) => void;
  get: (ids: string[]) => void;
  /** Tests only. */
  windows?: boolean;
  years?: Pick<Years, "newest" | "of">;
}

/** From `dragstart`. True: let go of over something that took the files. */
export async function beginDrag(e: { preventDefault: () => void; dataTransfer: DataTransfer }, o: DragOpts): Promise<boolean> {
  const moved = ids(o.files);
  // A drag of the page, which goes nowhere but to folders here.
  const within = () => {
    if (!o.mayMove || moved.length === 0) return e.preventDefault();
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(moved));
    e.dataTransfer.effectAllowed = "move";
  };
  if (!(o.windows ?? IS_WINDOWS)) {
    within();
    return false;
  }
  const a = askDrag(o.files, o.root, { running, newest: o.years?.newest ?? newest, of: o.years?.of ?? swYear });
  if (a.why !== null) {
    within();
    o.say({ text: a.why, error: true, ...(a.get.length > 0 ? { action: { label: a.get.length === 1 ? "Get it" : `Get ${a.get.length}`, run: () => o.get(a.get) } } : {}) });
    return false;
  }
  e.preventDefault();
  if (a.warn !== null) o.say({ text: a.warn, error: false, action: { label: "Get newest", run: () => o.get(a.get) } });
  const mine = { ids: moved, names: new Set(o.files.map((f) => f.name.toLowerCase())), until: null as number | null };
  own = mine;
  try {
    const r = await invoke<{ dropped?: unknown }>("vault_drag_out", { files: o.files.map((f) => relOf(f.path!, o.root)!), mark: JSON.stringify(moved) });
    return r?.dropped === true;
  } catch (x) {
    o.say({ text: `It could not be dragged: ${x instanceof Error ? x.message : String(x)}.`, error: true });
    return false;
  } finally {
    mine.until = Date.now() + AFTER_MS;
  }
}

/** Tests only. */
export function __resetDrag(): void {
  own = null;
  running = null;
  newest = null;
}
