// Thin wrappers over the Helios plugin SDK that degrade gracefully when the
// plugin runs standalone (`vite dev` in a normal browser tab): file picking
// falls back to an <input type=file>, saving to a download link, storage to
// an in-memory map. Inside Helios every call goes through the host broker.

import { copyToClipboard, getContext, notify as sdkNotify, openFile, openFiles, ready, save, storage } from "@helios/plugin-sdk";

let inHelios = false;

export async function connect(): Promise<boolean> {
  if (window.parent === window) return false;
  try {
    await Promise.race([ready(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 1500))]);
    inHelios = getContext() !== null;
  } catch {
    inHelios = false;
  }
  return inHelios;
}

export function isInHelios(): boolean {
  return inHelios;
}

/** Put a PNG on the clipboard. Inside Helios the host writes it (the sandboxed
 *  frame can't); standalone, the browser clipboard. False if it couldn't. */
export async function copyPng(blob: Blob): Promise<boolean> {
  try {
    if (inHelios) await copyToClipboard(new Uint8Array(await blob.arrayBuffer()), "image/png");
    else await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function pickFile(accept: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (inHelios) return openFile({ accept });
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      resolve({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    };
    input.click();
  });
}

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
  /** Relative path for directory picks ("Round8/Hoosier/run12.dat"). */
  path?: string;
}

/** Several files, or (with `directory`) a whole folder; [] when cancelled. */
export async function pickFiles(accept: string, opts: { directory?: boolean } = {}): Promise<PickedFile[]> {
  const directory = !!opts.directory;
  if (inHelios) return openFiles({ accept, directory });
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    if (directory) (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    else input.accept = accept;
    input.onchange = async () => {
      const out: PickedFile[] = [];
      for (const f of Array.from(input.files ?? [])) {
        out.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), path: f.webkitRelativePath || undefined });
      }
      resolve(out);
    };
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

export async function writeFile(content: Uint8Array | string, name: string): Promise<boolean> {
  if (inHelios) return save(content, name);
  const blob = new Blob([typeof content === "string" ? content : new Uint8Array(content)], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}

const memory = new Map<string, unknown>();

export async function loadPref<T>(key: string): Promise<T | null> {
  if (!inHelios) return (memory.get(key) as T) ?? null;
  try {
    return await storage.get<T>(key);
  } catch {
    return null;
  }
}

/** False if it couldn't be kept (over the 1 MB quota, or the host is gone). */
export async function storePref(key: string, value: unknown): Promise<boolean> {
  if (!inHelios) {
    memory.set(key, value);
    return true;
  }
  try {
    await storage.set(key, value);
    return true;
  } catch {
    return false;
  }
}

export function toast(message: string, level: "info" | "warn" | "error" = "info"): void {
  if (inHelios) sdkNotify(message, level);
  else console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](message);
}
