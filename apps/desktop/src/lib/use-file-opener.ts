import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { parseBundle } from "./workspace-bundle";
import type { PerFileResult } from "./file-open-summary";

const EVENT_NAME = "helios://open-files";

export interface UseFileOpenerProps {
  onPending: (perFile: PerFileResult[]) => void;
}

/** Read and parse a list of .helios bundle paths, returning a PerFileResult
 *  for each. Exported so drag-drop flows can share the same parsing logic as
 *  OS-launched file opens without duplicating the readTextFile + parseBundle
 *  logic. */
export async function processBundlePaths(paths: string[]): Promise<PerFileResult[]> {
  if (paths.length === 0) return [];
  return Promise.all(
    paths.map(async (path): Promise<PerFileResult> => {
      const filename = basename(path);
      let text: string;
      try {
        text = await readTextFile(path);
      } catch {
        return { kind: "invalid", filename, reason: "Could not read file." };
      }
      const r = parseBundle(text);
      if (!r.ok) return { kind: "invalid", filename, reason: r.reason };
      return { kind: "valid", filename, workspaces: r.bundle.workspaces };
    }),
  );
}

/** Files the system asks Helios to open. Rust keeps them until they are taken
 *  here, and its event only says that there are some, so one that comes before
 *  anybody listens is not lost and none is opened twice. Returns the way out. */
export function listenOpenFiles(onPaths: (paths: string[]) => void): () => void {
  let off = false;
  let un: (() => void) | undefined;
  const take = () => {
    invoke<string[] | null>("get_pending_open_files").then((paths) => { if (paths?.length) onPaths(paths); }, () => {});
  };
  listen(EVENT_NAME, take).then((u) => {
    // Torn down before the handle came back: detach now, and leave the files
    // to whoever listens next.
    if (off) { u(); return; }
    un = u;
    take();
  }).catch(() => {});
  return () => { off = true; un?.(); };
}

/** Subscribes to OS-launched file opens (.helios files via the Tauri single-
 *  instance handler), reads + parses each, and surfaces the aggregated
 *  per-file result to the consumer. The consumer decides what to do (open a
 *  ConfirmDialog, run mergeImported on confirm, etc.). */
export function useFileOpener({ onPending }: UseFileOpenerProps) {
  useEffect(() => {
    let cancelled = false;

    const stop = listenOpenFiles(async (paths) => {
      const perFile = await processBundlePaths(paths);
      if (!cancelled) onPending(perFile);
    });

    return () => {
      cancelled = true;
      stop();
    };
  }, [onPending]);
}

function basename(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? path;
}
