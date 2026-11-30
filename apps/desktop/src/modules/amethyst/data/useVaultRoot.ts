import { useCallback, useSyncExternalStore } from "react";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";

const ROOT_KEY = "helios:kb:root";

function read(): string | null {
  try {
    return localStorage.getItem(ROOT_KEY);
  } catch {
    return null;
  }
}

// One answer for the window: Settings and the reader must not disagree.
let current: string | null | undefined;
const subs = new Set<() => void>();
const get = (): string | null => (current === undefined ? (current = read()) : current);
function set(root: string | null): void {
  current = root;
  try {
    if (root === null) localStorage.removeItem(ROOT_KEY);
    else localStorage.setItem(ROOT_KEY, root);
  } catch {
    /* ignore */
  }
  for (const s of subs) s();
}
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

/** Tests only. */
export function __resetVaultRoot(): void {
  current = undefined;
}

/**
 * Persisted path to the external Obsidian-style vault folder. The data stays
 * on disk (nothing copied into Helios) — we only remember which folder to read.
 */
export function useVaultRoot() {
  const root = useSyncExternalStore(subscribe, get, get);

  const pick = useCallback(async (): Promise<string | null> => {
    const chosen = await openDirDialog({
      directory: true,
      multiple: false,
      title: "Select your knowledge-base folder",
    });
    if (typeof chosen === "string") {
      set(chosen);
      return chosen;
    }
    return null;
  }, []);

  const clear = useCallback(() => set(null), []);

  return { root, pick, clear };
}
