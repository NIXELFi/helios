/**
 * The folder of a vault on this computer. A root that is not there means one of
 * two things: nothing was ever put there (then it is made), or a drive is gone
 * (then nothing is made and nothing on bytes is armed). Only a folder that never
 * held anything here is made without being asked for.
 */
import { useEffect, useRef, useState } from "react";
import { mkdir } from "@tauri-apps/plugin-fs";
import type { ScanEnd } from "../../../modules/vault/data/useLocalFolderScan";

const KEY = "helios.next.vault.roots";
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").normalize("NFC");

function readSeen(): Set<string> {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
export const rootSeen = (path: string): boolean => readSeen().has(norm(path));
export function markRootSeen(path: string): void {
  const s = readSeen();
  const k = norm(path);
  if (s.has(k)) return;
  s.add(k);
  try {
    localStorage.setItem(KEY, JSON.stringify([...s].slice(-200)));
  } catch { /* private mode: the ledger still says it */ }
}

/** Roots a person chose in this window: their vault folders are made, once each, and never again after a scan found them. */
const chosen = new Set<string>();
const made = new Set<string>();
export const rootChosen = (root: string): void => void chosen.add(norm(root));

/** `wait`: not known yet. `gone`: it held files, or it cannot be made. Pure. */
export function rootCase(i: { missing: boolean; chosen: boolean; seen: boolean; ledger: Readonly<Record<string, { deletedAt?: string }>> | null }): "fine" | "wait" | "make" | "gone" {
  if (!i.missing) return "fine";
  if (i.chosen) return "make";
  if (i.seen) return "gone";
  if (i.ledger === null) return "wait";
  return Object.values(i.ledger).some((e) => !e.deletedAt) ? "gone" : "make";
}

export function useVaultRoot(i: {
  path: string | null;
  root: string | null;
  missing: boolean;
  files: number | null;
  ledger: Readonly<Record<string, { deletedAt?: string }>> | null;
  lastScan: ScanEnd | null;
  rescan: () => number;
}): "fine" | "wait" | "gone" {
  const { path, root, missing, files, ledger, lastScan, rescan } = i;
  // Chosen in this window, wherever the dialog was.
  const first = useRef(root);
  if (root && root !== first.current) {
    first.current = root;
    rootChosen(root);
  }
  useEffect(() => {
    if (!path || missing || files === null) return;
    made.add(norm(path));
    if (files) markRootSeen(path);
  }, [path, missing, files]);

  const what = path ? rootCase({ missing, chosen: !!root && chosen.has(norm(root)) && !made.has(norm(path)), seen: rootSeen(path), ledger }) : "fine";
  const tries = useRef(new Map<string, { state: "busy" | "ok" | "no"; scan: number; n: number }>());
  const [, again] = useState(0);
  const ask = useRef(rescan);
  ask.current = rescan;
  const t = path ? tries.current.get(path) : undefined;
  // A scan that began after the folder was made, and still does not find it.
  const stillNot = !!t && t.state === "ok" && !!lastScan && lastScan.id >= t.scan && lastScan.outcome !== "dropped";
  const go = what === "make" && (!t || (stillNot && t.n < 3));
  useEffect(() => {
    if (!go || !path) return;
    const n = (tries.current.get(path)?.n ?? 0) + 1;
    tries.current.set(path, { state: "busy", scan: 0, n });
    made.add(norm(path));
    const done = (state: "ok" | "no") => {
      tries.current.set(path, { state, scan: state === "ok" ? ask.current() : 0, n });
      again((x) => x + 1);
    };
    void mkdir(path, { recursive: true }).then(() => done("ok"), () => done("no"));
  }, [go, path]);

  if (what === "fine" || what === "wait") return what;
  if (go || t?.state === "busy") return "wait";
  return t?.state === "ok" && !stillNot ? "wait" : "gone";
}
