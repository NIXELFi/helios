import { useEffect, useState } from "react";
import { mtimeOf } from "../../modules/vault/data/local-target";

/** Disk time of one file. One stat for the selected file, never per row. Null when unknown. */
export function useSavedAt(path: string | null, stamp: unknown): Date | null {
  const [at, set] = useState<{ path: string; at: Date } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    void mtimeOf(path).then((ms) => live && ms !== null && set({ path, at: new Date(ms) }));
    return () => {
      live = false;
    };
  }, [path, stamp]);
  return at && at.path === path ? at.at : null;
}
