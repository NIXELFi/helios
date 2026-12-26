// Save / open / new, and the best-effort autosave into plugin storage
// (≈1 MB): the whole project when it fits, else everything but data columns.

import { slug } from "../lib/format";
import { loadPref, pickFile, storePref, writeFile } from "../host";
import { decodeProject, encodeProject, missingData } from "./file";
import { emptyProject, getUi, loadProject, logOnly, markSaved, setNote } from "./store";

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

export async function saveProject(): Promise<void> {
  const { project, fileName } = getUi();
  const name = fileName ?? `${slug(project.meta.name)}.tirlab`;
  logOnly({ kind: "save", item: null, summary: `Saved the project as ${name}` });
  const bytes = encodeProject(getUi().project);
  if (await writeFile(bytes, name)) {
    markSaved(name);
    setNote(`Saved ${name} (${(bytes.length / 1e6).toFixed(2)} MB)`);
  }
}

export async function openProject(): Promise<void> {
  const f = await pickFile(".tirlab");
  if (!f) return;
  try {
    loadProject(decodeProject(f.bytes), f.name, false, `Opened ${f.name}`);
    setNote(`Opened ${f.name}`);
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  }
}

export function newProject(): void {
  loadProject(emptyProject(), null, false, "Started a new project");
}

export async function restoreAutosave(): Promise<boolean> {
  const saved = await loadPref<{ b64: string; fileName: string | null; dirty: boolean }>(AUTOSAVE);
  if (!saved?.b64) return false;
  try {
    const p = decodeProject(fromB64(saved.b64));
    loadProject(p, saved.fileName, saved.dirty);
    if (missingData(p)) setNote("This project's test data was too big to keep between sessions. Open the project file again to bring it back.", "warn");
    return true;
  } catch {
    return false;
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Debounced autosave; call on every change. */
export function scheduleAutosave(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const { project, fileName, dirty } = getUi();
    let b64 = toB64(encodeProject(project, true));
    if (b64.length > LIMIT) b64 = toB64(encodeProject(project, false));
    void storePref(AUTOSAVE, { b64, fileName, dirty });
  }, 1500);
}
