import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { appLocalDataDir } from "@tauri-apps/api/path";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { getBreadcrumbs, getLastError } from "./breadcrumbs";
import { IS_MAC, IS_WINDOWS } from "./platform";
import type { UpdaterApi } from "./use-updater";

/** What the settings do on this computer. Shared by both interfaces. */

export const CFD_DIR_KEY = "helios.cfd.teamDataDir";
export const PM_SNAPSHOT_PREFIX = "helios:pm:workspaceSnapshot:";
export const RELEASES_URL = "https://github.com/NIXELFi/helios/releases";
export const PLATFORM = IS_WINDOWS ? "Windows" : IS_MAC ? "macOS" : "Linux";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Starts with the computer. Lives in the OS; `null` is unknown or not possible here. */
export function useAutostart() {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void invoke<boolean>("get_autostart")
      .then((v) => live && setOn(v))
      .catch(() => live && setOn(null));
    return () => {
      live = false;
    };
  }, []);
  const set = useCallback(async (enabled: boolean) => {
    setError(null);
    try {
      await invoke("set_autostart", { enabled });
      setOn(enabled);
    } catch (e) {
      setError(words(e));
    }
  }, []);
  return { on, set, error };
}

export async function pushCloseToTray(enabled: boolean): Promise<void> {
  await invoke("set_close_to_tray", { enabled });
}

/** The folder the CFD Performance place reads team data from. */
export function useCfdDir() {
  const [dir, setDir] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CFD_DIR_KEY);
    } catch {
      return null;
    }
  });
  const pick = useCallback(async (): Promise<string | null> => {
    try {
      const r = await openDirDialog({ directory: true, multiple: false });
      if (typeof r === "string") {
        localStorage.setItem(CFD_DIR_KEY, r);
        setDir(r);
      }
      return null;
    } catch (e) {
      return words(e);
    }
  }, []);
  const clear = useCallback(() => {
    try {
      localStorage.removeItem(CFD_DIR_KEY);
    } catch {
      /* ignore */
    }
    setDir(null);
  }, []);
  return { dir, pick, clear };
}

function snapshotKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PM_SNAPSHOT_PREFIX)) keys.push(k);
  }
  return keys;
}

/** Copies of the Projects workspace kept for an instant open. Never the only copy. */
export function usePmSnapshots() {
  const [count, setCount] = useState(() => {
    try {
      return snapshotKeys().length;
    } catch {
      return 0;
    }
  });
  /** How many went, or null when it could not be done. */
  const clear = useCallback((): number | null => {
    try {
      const keys = snapshotKeys();
      keys.forEach((k) => localStorage.removeItem(k));
      setCount(0);
      return keys.length;
    } catch {
      return null;
    }
  }, []);
  return { count, clear };
}

export async function revealAppData(): Promise<void> {
  await invoke("reveal_in_explorer", { path: await appLocalDataDir() });
}

export const openReleaseNotes = (): Promise<unknown> => invoke("open_external_url", { url: RELEASES_URL });

/** Everything a maintainer asks for first, as text. */
export function diagnosticsText(p: { appVersion: string; updaterLine: string; account: { email: string | null; id: string | null; role: string | null } | null }): string {
  const { appVersion, account } = p;
  return [
    `Helios v${appVersion} · ${PLATFORM}`,
    `UA: ${navigator.userAgent}`,
    `User: ${account?.email ?? "(signed out)"} ${account?.id ?? ""} ${account?.role ? `· ${account.role}` : ""}`,
    `Updater: ${p.updaterLine}`,
    `Time: ${new Date().toISOString()}`,
    "",
    "Last error:",
    JSON.stringify(getLastError(), null, 1),
    "",
    "Recent breadcrumbs:",
    ...getBreadcrumbs().slice(-20).map((b) => `  ${b.category}: ${b.message}`),
  ].join("\n");
}

export type UpdaterKind = UpdaterApi["state"]["kind"];
