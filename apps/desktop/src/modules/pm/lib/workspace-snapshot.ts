import type { Workspace } from "./data";
import { dbDelete, dbGet, dbKeys, dbPut } from "./snapshot-db";

/**
 * Persist the last-loaded PM workspace so a cold launch can paint instantly from
 * cache and revalidate in the background (stale-while-revalidate), instead of
 * blocking on loadWorkspace's ~15 reads before showing anything.
 *
 * Pure serialize/deserialize + thin wrappers over IndexedDB. NOT localStorage:
 * its size there kept settings from reaching the disk (see snapshot-db.ts).
 * Namespaced by user id so a different account never reads another's cache.
 */

// Bump whenever the cached ProjectData/Workspace shape gains or drops a field, so
// stale snapshots from an older app version are rejected and refetched instead of
// hydrating a record that's missing a field. v2: added `links` (task hyperlinks,
// 4.4.3) — a v1 snapshot has no `links`, which crashed hydration before loadFlat
// was made null-safe. v3: added `hiddenSubteams` (per-project sidebar display
// hides, 4.5.x) — a v2 snapshot has no `hiddenSubteams` (loadFlat is null-safe,
// but bumping forces a refetch so the field arrives authoritatively). v4: User
// gained `subteam_ids` (owner pickers rank by subteam, 5.6.x) — a v3 snapshot
// paints every picker ungrouped until the network hydrate lands, and never if
// it doesn't.
const SNAPSHOT_VERSION = 4;
// An oversize workspace simply isn't cached (revalidate still works).
const MAX_BYTES = 3_000_000;

interface PersistedSnapshot {
  version: number;
  savedAt: string;
  userId: string;
  workspace: Workspace;
}

const PREFIX = "helios:pm:workspaceSnapshot:";

export function snapshotKey(userId: string): string {
  return PREFIX + userId;
}

/** Copies Helios 6.8.2 and older kept in localStorage. */
function oldKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
  } catch {
    return [];
  }
}

function dropOld(): void {
  try {
    for (const k of oldKeys()) localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

/** Serialize a snapshot, or null if it can't be stringified or exceeds the cap. */
export function serializeSnapshot(ws: Workspace, userId: string, savedAt: string): string | null {
  const payload: PersistedSnapshot = { version: SNAPSHOT_VERSION, savedAt, userId, workspace: ws };
  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch {
    return null;
  }
  if (json.length > MAX_BYTES) return null;
  return json;
}

/** Parse a snapshot, or null on corruption / version or user mismatch / missing
 *  required fields. Never throws. */
export function deserializeSnapshot(raw: string | null, userId: string): Workspace | null {
  return parseSnapshot(raw, userId)?.workspace ?? null;
}

function parseSnapshot(raw: string | null, userId: string): { workspace: Workspace; savedAt: string | null } | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Partial<PersistedSnapshot>;
  if (p.version !== SNAPSHOT_VERSION) return null;
  if (p.userId !== userId) return null;
  const ws = p.workspace;
  if (!ws || !Array.isArray(ws.projects) || typeof ws.projectData !== "object" || ws.projectData === null) {
    return null;
  }
  const at = p.savedAt;
  return { workspace: ws as Workspace, savedAt: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null };
}

/** The snapshot and when it was saved, so a screen painted from it can say how old it is. */
export async function loadSnapshotWithMeta(userId: string): Promise<{ workspace: Workspace; savedAt: string | null } | null> {
  const now = parseSnapshot(await dbGet(snapshotKey(userId)), userId);
  if (now) return now;
  try {
    return parseSnapshot(localStorage.getItem(snapshotKey(userId)), userId);
  } catch {
    return null;
  }
}

export async function saveSnapshot(ws: Workspace, userId: string, savedAt: string): Promise<void> {
  const json = serializeSnapshot(ws, userId, savedAt);
  if (json) await dbPut(snapshotKey(userId), json);
  dropOld();
}

export async function countSnapshots(): Promise<number> {
  const keys = ((await dbKeys()) ?? []).filter((k) => k.startsWith(PREFIX));
  return new Set([...keys, ...oldKeys()]).size;
}

/** How many went, or null when it could not be done. */
export async function clearAllSnapshots(): Promise<number | null> {
  const keys = (await dbKeys())?.filter((k) => k.startsWith(PREFIX));
  if (!keys) return null;
  const n = new Set([...keys, ...oldKeys()]).size;
  const gone = await Promise.all(keys.map(dbDelete));
  dropOld();
  return gone.every(Boolean) ? n : null;
}
