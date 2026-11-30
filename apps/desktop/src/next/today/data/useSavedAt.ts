import { useEffect, useState } from "react";
import { stat } from "@tauri-apps/plugin-fs";

/** When the copy on this computer was last written. Asked for one file at a time; null until known. */
export function useSavedAt(path: string | null | undefined, sha: string | null | undefined): Date | null {
  const [at, set] = useState<{ key: string; date: Date } | null>(null);
  const key = path ? `${path}|${sha}` : "";
  useEffect(() => {
    if (!path) return;
    let live = true;
    stat(path)
      .then((i) => live && i.mtime && set({ key, date: new Date(i.mtime) }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path, key]);
  return at && at.key === key ? at.date : null;
}
