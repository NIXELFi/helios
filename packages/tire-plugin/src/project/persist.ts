// Save / open / new, and the best-effort autosave into plugin storage
// (≈1 MB): the whole project when it fits, else everything but data columns.

import { slug } from "../lib/format";
import { loadPref, pickFile, storePref, writeFile } from "../host";
import { decodeProject, encodeProject, missingData } from "./file";
import { emptyProject, fillData, getUi, loadProject, logOnly, markSaved, setNote, withEntry, type Change } from "./store";
import type { DatasetItem, TireProject } from "./types";

const AUTOSAVE = "tirelab.autosave.v2";
const LIMIT = 900_000;

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Save to a file. Refused while test data isn't loaded: the dialog suggests the project's own file, and
 *  replacing that with a copy without data would lose the data for good. */
export async function saveProject(): Promise<void> {
  const { project, fileName } = getUi();
  if (missingData(project)) return setNote("Some test data isn't loaded, so this project can't be saved over its file. Load the data first.", "warn");
  const name = fileName ?? `${slug(project.meta.name)}.tirlab`;
  try {
    // The file holds its own "saved" entry; the open project gets it only once the file is written.
    const change: Change = { kind: "save", item: null, summary: `Saved the project as ${name}` };
    const bytes = encodeProject(withEntry(project, change));
    if (!(await writeFile(bytes, name))) return;
    // A fit can finish while the dialog is open: what it changed isn't in the file.
    if (getUi().project === project) markSaved(name);
    logOnly(change);
    setNote(`Saved ${name} (${(bytes.length / 1e6).toFixed(2)} MB)`);
  } catch (err) {
    setNote(`The project wasn't saved: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Save what is loaded under another name. The project keeps its own file and stays unsaved. */
export async function saveCopyWithoutData(): Promise<void> {
  const { project, fileName, dirty } = getUi();
  const name = `${(fileName ?? slug(project.meta.name)).replace(/\.tirlab$/i, "")}-without-data.tirlab`;
  try {
    if (await writeFile(encodeProject(project), name)) setNote(`Saved a copy without the missing test data as ${name}.${dirty ? " Your project still has unsaved changes." : ""}`, "warn");
  } catch (err) {
    setNote(`The copy wasn't saved: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Put missing test data back from `from`, keeping every edit. False when that file has none of it. */
function takeData(from: TireProject, file: string): boolean {
  const lost = getUi().project.datasets.filter((d) => !d.raw.columns.length);
  const have = new Map(from.datasets.filter((d) => d.raw.columns.length).map((d) => [d.id, d.raw.columns]));
  const found = lost.filter((d) => have.has(d.id));
  if (!found.length) return false;
  fillData(have);
  const left = lost.filter((d) => !have.has(d.id)).map((d) => d.name);
  if (left.length) setNote(`Loaded test data from ${file}, but it doesn't have ${left.slice(0, 3).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""}. Import ${left.length === 1 ? "that file" : "those files"} again, then delete the empty ${left.length === 1 ? "data set" : "data sets"}.`, "warn");
  else setNote(`Loaded the test data from ${file}. Your edits are kept.`);
  return true;
}

async function pickProject(): Promise<{ name: string; project: TireProject } | null> {
  const f = await pickFile(".tirlab");
  return f ? { name: f.name, project: decodeProject(f.bytes) } : null;
}

/** Pick the project's file and take only the missing test data from it. */
export async function loadMissingData(): Promise<void> {
  try {
    const f = await pickProject();
    if (f && !takeData(f.project, f.name)) setNote(`${f.name} has none of the missing test data. Pick the file this project was last saved to.`, "warn");
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  }
}

export async function openProject(): Promise<void> {
  try {
    const f = await pickProject();
    if (!f) return;
    // Reopening this project's own file to get its data back must not drop edits made since.
    const { project, dirty } = getUi();
    if (dirty && f.project.id === project.id && missingData(project) && takeData(f.project, f.name)) return;
    loadProject(f.project, f.name, false, `Opened ${f.name}`);
    const notes = [
      ...(missingData(f.project) ? ["Some of its test data isn't in this file."] : []),
      ...(dirty ? ["The project before it had unsaved changes: Undo brings it back."] : []),
    ];
    setNote(notes.length ? `Opened ${f.name}. ${notes.join(" ")}` : `Opened ${f.name}`, notes.length ? "warn" : "info");
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  }
}

export function newProject(): void {
  const { dirty } = getUi();
  loadProject(emptyProject(), null, false, "Started a new project");
  setNote(dirty ? "Started a new project. The one before it had unsaved changes: Undo brings it back." : null, "warn");
}

export async function restoreAutosave(): Promise<boolean> {
  const saved = await loadPref<{ b64: string; fileName: string | null; dirty: boolean }>(AUTOSAVE);
  if (!saved?.b64) return false;
  try {
    const p = decodeProject(fromB64(saved.b64));
    loadProject(p, saved.fileName, saved.dirty);
    if (missingData(p)) setNote("This project's test data is too big to keep between sessions. Choose Load missing data in the project menu to bring it back; your edits are kept.", "warn");
    return true;
  } catch {
    return false;
  }
}

/** Test data past this can't gzip into LIMIT (measured columns shrink 1.5 to 3 times), and trying takes
 *  seconds on the main thread. */
const TOO_BIG = 4_000_000;
/** The data columns that last turned out too big: no point packing them again on every edit. */
let tooBig: DatasetItem["raw"][] | null = null;

function packForAutosave(project: TireProject): string {
  const raws = project.datasets.map((d) => d.raw);
  const bytes = raws.reduce((n, r) => n + r.columns.reduce((m, c) => m + 4 * c.data.length, 0), 0);
  const known = !!tooBig && tooBig.length <= raws.length && tooBig.every((r) => raws.includes(r));
  if (bytes <= TOO_BIG && !known) {
    const b64 = toB64(encodeProject(project, true));
    if (b64.length <= LIMIT) return b64;
    tooBig = raws;
  }
  return toB64(encodeProject(project, false));
}

let timer: ReturnType<typeof setTimeout> | null = null;
let warned = false;

/** Debounced autosave; call on every change to the project or its file state. */
export function scheduleAutosave(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const { project, fileName, dirty } = getUi();
    void storePref(AUTOSAVE, { b64: packForAutosave(project), fileName, dirty }).then((ok) => {
      if (!ok && !warned) setNote("This project is too big to keep between sessions. Save it to a file before you close Helios.", "warn");
      warned = !ok;
    });
  }, 1500);
}
