// What is really on disk, asked right before bytes are written over it.
//
// A local scan is a memory. A file it missed may be there (a sharing violation
// or an antivirus drops it), and a file it saw may have been saved since.
// Everything here fails safe: what cannot be read counts as somebody's work.

import { invoke } from "@tauri-apps/api/core";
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

/** What the file holds right now. Hashed by the app itself, so a big file does
 *  not travel through the webview. Throws when it cannot be read. */
export async function sha256Of(path: string): Promise<string> {
  try {
    const hex = await invoke<unknown>("file_sha256", { path });
    if (typeof hex === "string" && /^[0-9a-f]{64}$/.test(hex)) return hex;
  } catch {
    // Not in the app, or not readable: the read below says which.
  }
  let size = 0;
  try { size = (await stat(path)).size; } catch { /* the read says why */ }
  if (size > MAX_COMPARE) throw new Error("too large to read here");
  const digest = await crypto.subtle.digest("SHA-256", (await readFile(path)) as BufferSource);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Do the bytes there still hash to `sha`? Anything unreadable counts as no. */
export async function bytesAre(path: string, sha: string): Promise<boolean> {
  try {
    return (await sha256Of(path)) === sha.toLowerCase();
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
