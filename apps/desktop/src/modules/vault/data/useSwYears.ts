// Which SolidWorks the copies on this computer were saved in, kept by content: a
// version's answer never changes, and it is still known after the copy was edited.

import { useEffect, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LocalFile } from "./useLocalFolderScan";

const KEY = "helios.vault.swYears";
const MAX = 12_000;
const BATCH = 300;
const CAD = /\.(sldprt|sldasm|slddrw)$/i;
/** SolidWorks files, and what may be one that lost its type. */
export const maySay = (name: string): boolean => CAD.test(name) || !name.replace(/^\.+/, "").includes(".");

type Copy = Pick<LocalFile, "basename" | "absolutePath" | "sha256">;
let years: Map<string, number> | null = null;
/** Asked, and it is nothing this can read. Not kept: the file may only have been busy. */
const silent = new Set<string>();
const subs = new Set<() => void>();
let stamp = 0;
const keyOf = (sha: string) => sha.toLowerCase().slice(0, 20);

function load(): Map<string, number> {
  if (years) return years;
  years = new Map();
  try {
    for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>)) if (typeof v === "number") years.set(k, v);
  } catch {
    /* nothing kept */
  }
  return years;
}
function keep() {
  const m = load();
  while (m.size > MAX) m.delete(m.keys().next().value!);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    /* full: asked again next time */
  }
  stamp++;
  for (const f of subs) f();
}

/** The year, or null when it is not known. */
export function swYear(sha: string | null | undefined): number | null {
  return sha ? (load().get(keyOf(sha)) ?? null) : null;
}

let reading = false;
let waiting: readonly Copy[] | null = null;
/** Reads what is not known yet, a few hundred files at a time. */
export async function readSwYears(files: readonly Copy[]): Promise<void> {
  if (reading) {
    waiting = files;
    return;
  }
  reading = true;
  try {
    const m = load();
    const todo = new Map<string, Copy>();
    for (const f of files) {
      const k = keyOf(f.sha256);
      if (maySay(f.basename) && !m.has(k) && !silent.has(k)) todo.set(k, f);
    }
    const all = [...todo];
    for (let i = 0; i < all.length; i += BATCH) {
      const part = all.slice(i, i + BATCH);
      const got = await invoke<unknown>("sw_saved_in", { paths: part.map(([, f]) => f.absolutePath) });
      if (!Array.isArray(got) || got.length !== part.length) return;
      part.forEach(([k], j) => {
        const y: unknown = got[j];
        if (typeof y === "number") m.set(k, y);
        else silent.add(k);
      });
      keep();
    }
  } catch {
    /* not in the app: nothing is known */
  } finally {
    reading = false;
    const next = waiting;
    waiting = null;
    if (next) void readSwYears(next);
  }
}

let here: Promise<readonly number[]> | null = null;
/** The SolidWorks years on this computer. Empty: none, or it cannot be told. */
export function swYearsHere(): Promise<readonly number[]> {
  here ??= invoke<unknown>("sw_years_here").then((x) => (Array.isArray(x) ? x.filter((n): n is number => typeof n === "number") : []), () => []);
  return here;
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export function useSwYears(): { yearOf: (sha: string | null | undefined) => number | null; newestHere: number | null } {
  useSyncExternalStore(subscribe, () => stamp);
  const [newest, setNewest] = useState<number | null>(null);
  useEffect(() => {
    let on = true;
    void swYearsHere().then((y) => { if (on && y.length) setNewest(Math.max(...y)); });
    return () => { on = false; };
  }, []);
  return { yearOf: swYear, newestHere: newest };
}

/** Keeps the answers up with what the folder scan finds. */
export function useReadSwYears(files: readonly LocalFile[] | null): void {
  useEffect(() => { if (files?.length) void readSwYears(files); }, [files]);
}

/** Saved in something newer than this computer has. Null: fine, or not known. */
export function tooNew(year: number | null, newestHere: number | null): string | null {
  return year !== null && newestHere !== null && year > newestHere
    ? `Saved in SolidWorks ${year}. This computer has ${newestHere}, which may not open it.` : null;
}

/** A check-in that moves a file to a newer SolidWorks than the version in the vault. */
export function movesUp(now: number | null, was: number | null, wasNum: number): string | null {
  return now !== null && was !== null && now > was
    ? `This is saved in SolidWorks ${now}, and v${wasNum} was ${was}. People who still have ${was} may not be able to open it any more.` : null;
}

/** SolidWorks opens files by their type. */
export function noType(name: string, year: number | null): string | null {
  return year !== null && !CAD.test(name) && maySay(name)
    ? "This is a SolidWorks file whose name has no type, so SolidWorks does not open it. Add it again with .SLDPRT, .SLDASM or .SLDDRW at the end of its name." : null;
}

/** Tests only. */
export function __resetSwYears(): void {
  years = null;
  silent.clear();
  reading = false;
  waiting = null;
  here = null;
  subs.clear();
}
