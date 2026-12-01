/**
 * Dragging files of the vault out of Helios, into SolidWorks or wherever else files are
 * taken. A page cannot hand a real file over, so Windows's own drag is begun in its place
 * (`vault_drag_out`), and only for places under the Helios folder.
 *
 * Dropped back on Helios those files look like any from Explorer, which the Vault would
 * add. They carry the mark of our own drags: with it, and only with it, a drop is a move for
 * who may move files. Nothing for others, never an import.
 *
 * Nothing is got or checked out by dragging. What is in the way is said before it begins.
 */
import { invoke } from "@tauri-apps/api/core";
import { IS_WINDOWS } from "../../../lib/platform";
import { registerBusy } from "../../../shell/busy";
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

/** As Rust has them (commands::drag_out). Windows gives no item for a longer path. */
const MAX_FILES = 500;
const MAX_PATH = 259;

/** `folders`: picked along with them. */
export function askDrag(files: readonly DragFile[], root: string | null, y: Years, folders = 0): DragAsk {
  if (files.length === 0) return no(folders > 0 ? "Only files are dragged out, not folders." : "There is no file to drag.");
  if (folders > 0) return no(folders === 1 ? "A folder is picked as well. Only files are dragged out: pick them without it." : `${folders} folders are picked as well. Only files are dragged out: pick them without those.`);
  if (files.length > MAX_FILES) return no(`These are ${files.length} files. ${MAX_FILES} can be dragged at a time.`);
  if (root !== null && /^([a-z]:)?[\\/]*$/i.test(root)) return no("The Helios folder is a whole drive, so nothing is dragged out of it. Choose a folder on it in the Vault's settings.");
  const away = files.filter((f) => f.here === false);
  if (away.length > 0) return no(away.length === 1 ? `${away[0]!.name} is not on this computer.` : `${away.length} of these ${files.length} files are not on this computer.`, ids(away));
  const odd = files.find((f) => f.here === null || f.path === null);
  if (odd) return no(`It is not known yet whether ${odd.name} is on this computer.`);
  const outside = files.find((f) => relOf(f.path!, root) === null);
  if (outside) return no(`${outside.name} is outside the Helios folder.`);
  const long = files.find((f) => f.path!.length > MAX_PATH);
  if (long) return no(`The path of ${long.name} has ${long.path!.length} characters. Windows drags no path longer than ${MAX_PATH}.`);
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

/** A drop is told to the page after Windows's drag has ended. */
const AFTER_MS = 2_000;
let own: { names: ReadonlySet<string>; until: number | null } | null = null;

const typesOf = (dt: DataTransfer | null): string[] => Array.from(dt?.types ?? []);

/** The files of the vault in it when it carries our mark (none: only local ones, the pane's, or
 *  it still hovers and a page may not look). Null: not ours. Nothing else is ever a move. */
export function ownDragIds(dt: DataTransfer | null): string[] | null {
  if (!typesOf(dt).includes(DRAG_TYPE)) return null;
  try {
    const v: unknown = JSON.parse(dt!.getData(DRAG_TYPE));
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v as string[];
  } catch { /* not to be read while it hovers */ }
  return [];
}

export const isOwnDrag = (dt: DataTransfer | null): boolean => typesOf(dt).includes(DRAG_TYPE);

/** Dropped without our mark, and by their names the files that are being dragged out, or were
 *  two seconds ago. It may as well be a drop from Explorer, so it is only ever a reason to refuse. */
export function looksLikeOwn(dt: DataTransfer | null): boolean {
  if (!dt || !own || !typesOf(dt).includes("Files") || isOwnDrag(dt)) return false;
  if (own.until !== null && Date.now() > own.until) return false;
  const mine = own.names;
  const names = Array.from(dt.files ?? []).map((f) => f.name.toLowerCase());
  return names.length > 0 && names.every((n) => mine.has(n));
}

export const looksOwnText = (n: number) =>
  n === 1 ? "It looks like the file that was just dragged out of Helios, so it was neither added nor moved. To add it all the same, drop it again in two seconds."
    : "They look like the files that were just dragged out of Helios, so they were neither added nor moved. To add them all the same, drop them again in two seconds.";

/* ---------- what pressed ---------- */

// A finger or a pen does not hold the mouse button, which is all Windows's drag goes by.
let pressed = "mouse";
/** What is said when the page's own drag that is under way goes nowhere. */
let nowhere: (() => void) | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => { pressed = e.pointerType || "mouse"; }, true);
  // The row of one that moved is gone, and its end may never be heard of.
  window.addEventListener("dragstart", () => { nowhere = null; }, true);
  window.addEventListener("dragend", (e) => {
    const tell = nowhere;
    nowhere = null;
    if (!e.dataTransfer || e.dataTransfer.dropEffect === "none") tell?.();
  }, true);
}

/* ---------- beginning one ---------- */

export interface DragOpts {
  files: readonly DragFile[];
  root: string | null;
  /** May move files in the vault: what cannot leave Helios can still go to another folder in it. */
  mayMove: boolean;
  /** Folders picked along with the files. */
  folders?: number;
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
  const within = (): boolean => {
    if (!o.mayMove || moved.length === 0) {
      e.preventDefault();
      return false;
    }
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(moved));
    e.dataTransfer.effectAllowed = "move";
    return true;
  };
  if (!(o.windows ?? IS_WINDOWS) || pressed !== "mouse") {
    within();
    return false;
  }
  const a = askDrag(o.files, o.root, { running, newest: o.years?.newest ?? newest, of: o.years?.of ?? swYear }, o.folders ?? 0);
  if (a.why !== null) {
    const tell = () => o.say({ text: a.why!, error: true, ...(a.get.length > 0 ? { action: { label: a.get.length === 1 ? "Get it" : `Get ${a.get.length}`, run: () => o.get(a.get) } } : {}) });
    // Who moves it to another folder did what they meant to. Only when it went nowhere is there
    // something to say.
    if (within()) nowhere = tell;
    else tell();
    return false;
  }
  e.preventDefault();
  if (a.warn !== null) o.say({ text: a.warn, error: false, action: { label: "Get newest", run: () => o.get(a.get) } });
  const mine = { names: new Set(o.files.map((f) => f.name.toLowerCase())), until: null as number | null };
  own = mine;
  // The window stands still while the program it was dropped on works at it: no update then.
  const done = registerBusy("vault:drag", "Files are being dragged out of Helios");
  let dropped = false;
  try {
    const r = await invoke<{ dropped?: unknown }>("vault_drag_out", { files: o.files.map((f) => relOf(f.path!, o.root)!), mark: JSON.stringify(moved) });
    dropped = r?.dropped === true;
  } catch (x) {
    o.say({ text: `It could not be dragged: ${(x instanceof Error ? x.message : String(x)).replace(/\.+$/, "")}.`, error: true });
  } finally {
    done();
    mine.until = Date.now() + AFTER_MS;
    if (!dropped && own === mine) own = null;
  }
  return dropped;
}

/** Tests only. */
export function __resetDrag(): void {
  own = null;
  nowhere = null;
  pressed = "mouse";
  running = null;
  newest = null;
}
