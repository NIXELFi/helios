/**
 * "Look at the disk now": true only when a scan that began after the call has
 * been published. A scan is known by its number, so it does not matter whether
 * one was running already, was replaced by a newer one, or was thrown away.
 */
import { useCallback, useEffect, useRef } from "react";
import type { ScanEnd } from "../../../modules/vault/data/useLocalFolderScan";

export const SCAN_PATIENCE_MS = 10_000;

interface Wait {
  id: number;
  again: boolean;
  done: (ok: boolean) => void;
}

export function useFreshScan(last: ScanEnd | null, rescan: () => number, root: string | null): () => Promise<boolean> {
  const waits = useRef<Wait[]>([]);
  const ask = useRef(rescan);
  ask.current = rescan;

  useEffect(() => {
    if (!last) return;
    const due = waits.current.filter((w) => w.id <= last.id);
    if (!due.length) return;
    // Thrown away (auto sync began meanwhile): one more try, and that one is not thrown away again.
    const retry = last.outcome === "dropped" ? due.filter((w) => !w.again) : [];
    if (retry.length) {
      const id = ask.current();
      for (const w of retry) {
        w.id = id;
        w.again = true;
      }
    }
    for (const w of due) if (!retry.includes(w)) w.done(last.outcome === "committed");
  }, [last]);

  // Another folder is another question.
  const rootNow = useRef(root);
  useEffect(() => {
    if (rootNow.current === root) return;
    rootNow.current = root;
    for (const w of [...waits.current]) w.done(false);
  }, [root]);
  useEffect(() => () => {
    for (const w of [...waits.current]) w.done(false);
  }, []);

  return useCallback((): Promise<boolean> => new Promise((resolve) => {
    const w: Wait = {
      id: 0,
      again: false,
      done: (ok) => {
        if (!waits.current.includes(w)) return;
        waits.current = waits.current.filter((x) => x !== w);
        clearTimeout(t);
        // What reads the states sees them in the same commit; leave the effect first.
        setTimeout(() => resolve(ok), 0);
      },
    };
    const t = setTimeout(() => w.done(false), SCAN_PATIENCE_MS);
    waits.current.push(w);
    w.id = ask.current();
  }), []);
}
