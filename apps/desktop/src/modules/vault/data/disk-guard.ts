// What is really on disk, asked right before bytes are written over it.
//
// A local scan is a memory. A file it missed may be there (a sharing violation
// or an antivirus drops it), and a file it saw may have been saved since.
// Everything here fails safe: what cannot be read counts as somebody's work.

import { exists, readFile, stat } from "@tauri-apps/plugin-fs";

/** Reading more than this into the webview to compare it is not reasonable. */
const MAX_COMPARE = 512 * 1024 * 1024;

/** Is something at this path? A probe that fails counts as yes. */
export async function onDisk(path: string): Promise<boolean> {
  try {
    return await exists(path);
  } catch {
    return true;
  }
}

/** Size and time of what is there. `null`: it is not there, or could not be asked. */
export async function stampOf(path: string): Promise<string | null> {
  try {
    const i = await stat(path);
    const t = i.mtime;
    const ms = t instanceof Date ? t.getTime() : t == null ? null : new Date(t as unknown as string).getTime();
    return ms === null ? null : `${i.size}:${ms}`;
  } catch {
    return null;
  }
}

/** Do the bytes there still hash to `sha`? Anything unreadable counts as no. */
export async function bytesAre(path: string, sha: string): Promise<boolean> {
  try {
    const i = await stat(path);
    if (i.size > MAX_COMPARE) return false;
    const bytes = await readFile(path);
    const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    return hex === sha.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * A check that the path is still what it is now: still missing, or not saved
 * again. Null when what is there now cannot be told (then nothing may replace it).
 */
export async function holdStill(path: string): Promise<(() => Promise<boolean>) | null> {
  if (!(await onDisk(path))) return async () => !(await onDisk(path));
  const at = await stampOf(path);
  if (at === null) return null;
  return async () => (await stampOf(path)) === at;
}
