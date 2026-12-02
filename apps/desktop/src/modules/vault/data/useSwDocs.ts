import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** A document SolidWorks holds in memory, as the Helios add-in reports it. */
export interface SwDoc {
  path: string;
  /** Has changes that are not on disk. */
  dirty: boolean;
  readOnly: boolean;
  /** False: loaded behind another document, with no window of its own. */
  visible: boolean;
}

const NONE: SwDoc[] = [];
/** In this process: asking costs nothing. */
const POLL_MS = 4_000;
const same = (a: readonly SwDoc[], b: readonly SwDoc[]) => a.length === b.length && a.every((x, i) => x.path === b[i]!.path && x.dirty === b[i]!.dirty && x.readOnly === b[i]!.readOnly && x.visible === b[i]!.visible);

/** Empty off Windows, without the add-in, or with one that does not report yet. */
export function useSwDocs(enabled: boolean): SwDoc[] {
  const [docs, setDocs] = useState<SwDoc[]>(NONE);
  useEffect(() => {
    if (!enabled) return setDocs(NONE);
    let off = false;
    let un: (() => void) | undefined;
    const ask = async () => {
      try {
        const r = await invoke<SwDoc[]>("bridge_sw_docs");
        if (!off) setDocs((was) => (Array.isArray(r) && !same(was, r) ? r : Array.isArray(r) ? was : NONE));
      } catch { /* an older shell, or no shell */ }
    };
    void ask();
    const timer = setInterval(() => void ask(), POLL_MS);
    // Back from SolidWorks: what it just said, not what it said a while ago.
    const back = () => void ask();
    window.addEventListener("focus", back);
    listen("bridge://sw-docs", () => void ask()).then((u) => (off ? u() : (un = u)), () => {});
    return () => { off = true; clearInterval(timer); window.removeEventListener("focus", back); un?.(); };
  }, [enabled]);
  return docs;
}
