import { getResult } from "../../vault/words";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { folderPath } from "../../../modules/vault/data/folder-paths";
import { useVaultProperties, useVaultPropertiesState } from "../../../modules/vault/data/useVaultProperties";
import type { Folder, VaultFile } from "../../../modules/vault/data/types";
import { vaultStore, type VaultServices } from "../../vault/services/store";
import { jobsStore, type Jobs } from "../../vault/services/jobs";
import { codeOf, type Code, type FileState } from "../../vault/state";
import { humanNote, type FileStateName, type TodayFile } from "../model/files";
import type { TodayVault } from "./vault";

const STATE: Record<Code, FileStateName> = {
  current: "current", notHere: "notHere", newer: "behind", loose: "loose", yours: "mine", yoursEdited: "mineEdited", yoursUnsaved: "mineUnsaved",
  fork: "fork", draft: "draft", other: "other", notStored: "notStored", asking: "unknown",
};

/** `Suspension / CAD / Models`, cached per folder list. */
const paths = new WeakMap<Folder[], Map<string, string>>();
function whereOf(id: string | null, folders: Folder[]): string {
  if (!id) return "";
  let m = paths.get(folders);
  if (!m) paths.set(folders, (m = new Map()));
  let p = m.get(id);
  if (p === undefined) m.set(id, (p = folderPath(id, folders).split("/").join(" / ")));
  return p;
}

export function toTodayFile(f: VaultFile, s: FileState | undefined, folders: Folder[], me: string, nameOf: (id: string | null | undefined) => string, known: boolean): TodayFile {
  const v = f.latest ?? null;
  const believed = known && s && s.here !== "noFolder" && s.here !== "reading" && s.here !== "unreachable";
  const lock = s?.lock ?? null;
  return {
    id: f.id, name: f.name, folderId: f.folder_id, where: whereOf(f.folder_id, folders), version: s?.draft ? null : (v?.version_num ?? null), size: v?.size_bytes ?? null,
    note: humanNote(v?.comment), by: v?.author_id ? nameOf(v.author_id) : null, byId: v?.author_id ?? null, at: v?.created_at ?? null, latestSha: v?.sha256 ?? null,
    local: s?.local ? { path: s.local.absolutePath, sha: s.local.sha256, num: s.localNum } : null,
    // With the disk unread, who holds it is still a fact; what is here is not.
    state: believed ? STATE[codeOf(s)] : s?.draft ? "draft" : lock ? (lock.user_id === me ? "held" : "other") : "unknown",
    saved: s?.saved,
    holder: lock ? { id: lock.user_id, name: nameOf(lock.user_id), since: lock.acquired_at, me: lock.user_id === me } : null,
  };
}

interface Derived { files: TodayFile[]; byId: Map<string, TodayFile>; folders: { id: string; name: string; where: string }[] }
const NONE: Derived = { files: [], byId: new Map(), folders: [] };
let memo: { key: readonly unknown[]; value: Derived } | null = null;
/** Once per change of the lists, however many places read it. */
export function derive(v: VaultServices | null): Derived {
  if (!v?.files || !v.folders) return NONE;
  const known = v.localFiles !== null && v.locks !== null;
  const key = [v.files, v.folders, v.states, v.names, known, v.leaveOut?.test];
  if (memo && memo.key.every((k, i) => k === key[i])) return memo.value;
  const folders = v.folders;
  const left = v.leaveOut?.test ?? null;
  const files = v.files.map((f) => {
    const t = toTodayFile(f, v.states.get(f.id), folders, v.me, v.nameOf, known);
    return left?.(f) ? { ...t, leftOut: true } : t;
  });
  const value: Derived = { files, byId: new Map(files.map((f) => [f.id, f])), folders: folders.map((f) => ({ id: f.id, name: f.name, where: whereOf(f.parent_id, folders) })) };
  memo = { key, value };
  return value;
}

/**
 * The last time everything was known, for the same person and vault. Offline the
 * lists and locks go away one by one; what was true a minute ago still says more
 * than an empty page, as long as it says from when. Nothing is armed by it: every
 * verb asks the Vault, and the Vault asks the server.
 */
let good: { vaultId: string | null; me: string; value: Derived; at: Date } | null = null;
const complete = (v: VaultServices) => !!v.files && !!v.folders && v.locks !== null && (v.localFiles !== null || !v.root);
export function recall(v: VaultServices | null): { value: Derived; staleAt: Date | null } {
  if (!v) {
    good = null;
    return { value: NONE, staleAt: null };
  }
  if (good && (good.me !== v.me || (v.vaultId !== null && good.vaultId !== v.vaultId))) good = null;
  const value = derive(v);
  if (complete(v)) {
    if (good?.value !== value) good = { vaultId: v.vaultId, me: v.me, value, at: new Date() };
    else good.at = new Date();
    return { value, staleAt: null };
  }
  // First load shows what there is so far. After that, the last whole picture.
  return good && good.value.files.length ? { value: good.value, staleAt: good.at } : { value, staleAt: null };
}

/** A store read that stands still while nobody is looking. */
function useWhile<T>(active: boolean, subscribe: (cb: () => void) => () => void, get: () => T): T {
  const last = useRef<T | undefined>(undefined);
  const first = useRef(true);
  const snap = useCallback((): T => {
    if (active || first.current) {
      first.current = false;
      last.current = get();
    }
    return last.current as T;
  }, [active, get]);
  return useSyncExternalStore(subscribe, snap, snap);
}
const getVault = () => vaultStore.get();
const getJobs = () => jobsStore.get();

export function useTodayVault(active = true): TodayVault {
  const v = useWhile<VaultServices | null>(active, vaultStore.subscribe, getVault);
  const j = useWhile<Jobs>(active, jobsStore.subscribe, getJobs);
  return useMemo<TodayVault>(() => {
    const { value: d, staleAt } = recall(v);
    const gets = j.runs.filter((r) => r.op === "getLatest" && r.phase !== "done");
    const last = [...j.runs].reverse().find((r) => r.op === "getLatest" && r.phase === "done");
    const said = last?.result && last.result.outcomes.length ? getResult(last.result) : null;
    const asking = new Set([...j.files].filter(([, x]) => x.phase === "asking").map(([id]) => id));
    const files = asking.size ? d.files.map((f) => (asking.has(f.id) ? { ...f, asking: true } : f)) : d.files;
    const status: TodayVault["status"] = staleAt ? "ready" : !v || v.access.status === "loading" ? "loading"
      : v.access.status === "no-role" ? "noRole"
      : v.access.status === "error" ? "error"
      : v.vaultsState === "none" ? "noVault"
      : v.files ? "ready"
      : v.vaultsState === "error" || v.filesError || v.foldersError ? "error" : "loading";
    const noFolder = !!v && v.access.status === "member" && !v.root;
    const getWhy = !v || status !== "ready" ? "Reading the vault" : v.rootMissing ? "The Helios folder is not reachable." : noFolder ? "Choose the Helios folder first." : staleAt || v.offlineSince ? "Needs the server" : null;
    return {
      status, error: v ? (v.access.error ?? v.vaultsError ?? v.filesError ?? v.foldersError ?? null) : null, vaultName: v?.vault?.name ?? null,
      files, byId: asking.size ? new Map(files.map((f) => [f.id, f])) : d.byId,
      staleAt, known: !!staleAt || (!!v && v.locks !== null && (v.localFiles !== null || noFolder)), noFolder, rootMissing: v?.rootMissing ?? false, offlineSince: v?.offlineSince ?? null,
      spotlightId: v?.vault?.spotlight_file_id ?? null, canEdit: v?.perms.canEdit ?? false,
      get: v && !getWhy ? async (ids) => {
        const r = await v.verbs.get(ids);
        if (!r) return null;
        const f = ids.length === 1 && r.done?.length ? vaultStore.get()?.fileById.get(ids[0]!) : undefined;
        return f ? { text: `v${f.latest?.version_num ?? ""} of ${f.name} is here.` } : getResult(r);
      } : null, getWhy,
      getting: gets.length ? { done: gets.reduce((n, r) => n + (r.progress?.done ?? 0), 0), total: gets.reduce((n, r) => n + r.ids.length, 0) } : null,
      getError: said && Date.now() - last!.at < 10 * 60_000 ? said.text : null,
      retry: () => {
        if (!v) return;
        if (v.access.status === "error") v.retryAccess();
        v.refetchVaults();
        v.refresh();
      },
      folders: d.folders,
    };
  }, [v, j]);
}

/** Custom properties by file, read once somebody searched for one. Null until then. */
export function useVaultProps(on: boolean): ReadonlyMap<string, readonly { name: string; value: string }[]> | null {
  const v = useSyncExternalStore(vaultStore.subscribe, getVault, getVault);
  return useVaultProperties(on ? (v?.vaultId ?? undefined) : undefined, on ? (v?.files ?? null) : null);
}
/** The same, and whether reading them failed (the Vault's list filter says so instead of waiting). */
export function useVaultPropsState(on: boolean): { map: ReadonlyMap<string, readonly { name: string; value: string }[]> | null; failed: boolean } {
  const v = useSyncExternalStore(vaultStore.subscribe, getVault, getVault);
  return useVaultPropertiesState(on ? (v?.vaultId ?? undefined) : undefined, on ? (v?.files ?? null) : null);
}
