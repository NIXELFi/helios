import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSupabaseClient } from "@helios/auth";
import type { SwProperty, Version } from "./types";

/**
 * Stable primitive key that captures both the count AND values of a properties
 * array. Used as a `useEffect` dependency so value-only updates (same length,
 * different values) are detected — `properties.length` alone misses those.
 */
export function propertiesDepKey(props: SwProperty[] | null | undefined): string {
  if (!props || props.length === 0) return "";
  return props.map((p) => `${p.name}=${p.value}`).join("|");
}

const SW_EXTS = [".sldprt", ".sldasm", ".slddrw"];
const isSwFile = (n: string) => SW_EXTS.some((e) => n.toLowerCase().endsWith(e));

/** Parse properties from a file on disk. Returns null if the file can't be read
 *  (not present), or the property list (possibly empty) if it was read. The
 *  null-vs-[] distinction lets the caller tell "not downloaded" from
 *  "downloaded but has no custom properties". */
async function parseLocal(path: string): Promise<SwProperty[] | null> {
  try {
    return (await invoke<SwProperty[]>("parse_sw_properties", { path })) ?? [];
  } catch {
    return null; // read failed → file isn't on disk
  }
}

/** Is the file on disk exactly the one that was checked in? Unsure is no. */
async function isVersion(path: string, version: Version): Promise<boolean> {
  try {
    const hex = await invoke<unknown>("file_sha256", { path });
    return typeof hex === "string" && !!version.sha256 && hex.toLowerCase() === version.sha256.toLowerCase();
  } catch {
    return false;
  }
}

export interface ResolvedProperties {
  props: SwProperty[] | null;
  loading: boolean;
  /** True when the file isn't downloaded locally and no properties are cached
   *  server-side — so we can't read them WITHOUT downloading (which we won't
   *  force). The UI shows a "download to read" hint. */
  notDownloaded: boolean;
}

/**
 * Resolve a version's SolidWorks custom properties for display WITHOUT ever
 * downloading the file:
 *   1. use the version's stored `properties` if cached server-side (the
 *      Supabase path — populated at check-in or by anyone who had it local);
 *   2. else parse the LOCAL working copy if it's on disk;
 *   3. else report `notDownloaded` (the card shows a hint instead of forcing a
 *      multi-MB download).
 * A successful local parse is cached back to the backend (best-effort) so other
 * users / future views get it from Supabase without needing the file locally —
 * but only from a copy that IS that version. One with edits not checked in, or an
 * older one, would give everybody the wrong card for it.
 */
export function useFileProperties(
  version: Version | null,
  localPath: string | null,
  fileName: string | null,
  /** Hash of the copy the scan found at `localPath`; null when it found none. A new one means: read it again. */
  localSha?: string | null,
): ResolvedProperties {
  const client = useSupabaseClient();
  const [state, setState] = useState<ResolvedProperties>({
    props: version?.properties ?? null,
    loading: false,
    notDownloaded: false,
  });

  // Stable primitive — changes when count OR any value changes.
  const propertiesKey = useMemo(() => propertiesDepKey(version?.properties), [version?.properties]);

  useEffect(() => {
    let alive = true;
    if (!version || !fileName || !isSwFile(fileName)) {
      setState({ props: version?.properties ?? null, loading: false, notDownloaded: false });
      return;
    }
    if (version.properties && version.properties.length > 0) {
      setState({ props: version.properties, loading: false, notDownloaded: false });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    (async () => {
      const local = localPath ? await parseLocal(localPath) : null;
      if (!alive) return;
      if (local === null) {
        // Not on disk (and nothing cached) → don't download; tell the user.
        setState({ props: null, loading: false, notDownloaded: true });
        return;
      }
      setState({ props: local, loading: false, notDownloaded: false });
      if (local.length > 0 && localPath && (await isVersion(localPath, version))) {
        // Cache to the backend so future views (and other users) get these from
        // Supabase without needing the file locally. Best-effort: a missing RPC
        // / lacking permission must never affect display.
        client.rpc("pdm_set_version_properties", { p_version_id: version.id, p_properties: local })
          .then(() => {}, () => {});
      }
    })();
    return () => { alive = false; };
    // Re-resolve when the selected version changes OR when its cached properties
    // populate in place (another user's check-in / backfill updates
    // version.properties on the same version.id via realtime — keying on id
    // alone left the panel stuck on "download to read" until re-selection).
    // propertiesKey captures content (name=value pairs), not just count, so
    // value-only updates (same length, different values) also trigger a re-run.
    // And when the copy arrives or is replaced: what was read before is not true then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version?.id, propertiesKey, localPath, localSha]);

  return state;
}
