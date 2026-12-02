/**
 * What is being asked of the vault right now, per file and per run. Lives above
 * every view: selecting something else, or going to another module, changes
 * nothing here. Nothing in a list moves until the server answered; a file only
 * says `Asking`.
 */
import type { BatchOp, BatchProgress, BatchResult } from "../../../modules/vault/data/useVaultBatchOps";
import type { FileId } from "../../../modules/vault/data/types";
import { useMemo } from "react";
import { makeStore, useStore, useStoreSlice, type VaultServices } from "./store";

export type Verb =
  | "checkout" | "checkin" | "giveback" | "throwaway" | "get" | "delete" | "restore" | "release" | "revision" | "move" | "putback" | "takeback" | "add" | "folder";

export interface FileJob {
  verb: Verb;
  /** `asking`: waiting for the server. `running`: bytes are moving. */
  phase: "asking" | "running" | "failed";
  text?: string;
  /** What the server or the system said, for Copy details. */
  raw?: string;
}

export interface Run {
  id: number;
  op: BatchOp | "add" | "restore" | "move";
  ids: readonly FileId[];
  phase: "queued" | "running" | "done";
  progress: BatchProgress | null;
  stopping: boolean;
  result: BatchResult | null;
  at: number;
}

export interface Jobs {
  files: ReadonlyMap<FileId, FileJob>;
  runs: readonly Run[];
}

const EMPTY: Jobs = { files: new Map(), runs: [] };
export const jobsStore = makeStore<Jobs>(EMPTY);
const stops = new Map<number, () => void>();
let seq = 1;

export const jobs = {
  file(id: FileId, job: FileJob | null) {
    const cur = jobsStore.get();
    const files = new Map(cur.files);
    if (job) files.set(id, job);
    else if (!files.delete(id)) return;
    jobsStore.set({ ...cur, files });
  },
  many(ids: readonly FileId[], job: FileJob | null) {
    const cur = jobsStore.get();
    const files = new Map(cur.files);
    for (const id of ids) if (job) files.set(id, job); else files.delete(id);
    jobsStore.set({ ...cur, files });
  },
  begin(op: Run["op"], ids: readonly FileId[], stop?: () => void): number {
    const id = seq++;
    if (stop) stops.set(id, stop);
    const cur = jobsStore.get();
    // Finished runs older than the last three say nothing new.
    const runs = [...cur.runs.filter((r) => r.phase !== "done").concat(cur.runs.filter((r) => r.phase === "done").slice(-3)), { id, op, ids, phase: "queued" as const, progress: null, stopping: false, result: null, at: Date.now() }];
    jobsStore.set({ ...cur, runs });
    return id;
  },
  update(id: number, patch: Partial<Run>) {
    const cur = jobsStore.get();
    jobsStore.set({ ...cur, runs: cur.runs.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    if (patch.phase === "done") stops.delete(id);
  },
  stop(id: number) {
    jobs.update(id, { stopping: true });
    stops.get(id)?.();
  },
  reset() {
    stops.clear();
    jobsStore.set(EMPTY);
  },
};

export const anyBusy = (j: Jobs = jobsStore.get()): boolean =>
  j.runs.some((r) => r.phase !== "done") || [...j.files.values()].some((f) => f.phase !== "failed");

export const useJobs = (): Jobs => useStore(jobsStore);
/** Jobs as the rows show them: a check out the list has not settled still says Asking. */
export function useRowJobs(v: Pick<VaultServices, "asked" | "states">): ReadonlyMap<FileId, FileJob> {
  const { files } = useJobs();
  const { asked, states } = v;
  return useMemo(() => {
    if (!asked.size) return files;
    const m = new Map(files);
    for (const id of asked) if (!m.has(id) && states.get(id)?.who !== "me") m.set(id, { verb: "checkout", phase: "asking" });
    return m;
  }, [files, asked, states]);
}
export const useFileJob = (id: FileId | null): FileJob | null => useStoreSlice(jobsStore, (j) => (id ? (j.files.get(id) ?? null) : null));
export const useRuns = (): readonly Run[] => useStoreSlice(jobsStore, (j) => j.runs);
export const useBusyNow = (): boolean => useStoreSlice(jobsStore, (j) => anyBusy(j));

const DOING: Partial<Record<Verb, string>> = {
  checkin: "It is being checked in", checkout: "It is being checked out", giveback: "It is being given back", throwaway: "Its changes are being thrown away", get: "It is on its way here",
  delete: "It is being deleted", putback: "A version is being put back", takeback: "It is being taken back", move: "It is being moved", restore: "It is being put back",
};
/** Something is being done to this file right now: in words, or null. */
export function jobWhy(id: FileId): string | null {
  const j = jobsStore.get().files.get(id);
  return j && j.phase !== "failed" ? (DOING[j.verb] ?? "Something is being done to it") : null;
}

/**
 * Rows this person's own acts changed in the last minutes. The list holds still
 * for other people's work; for these it does not.
 */
export const ownStore = makeStore<ReadonlyMap<string, number>>(new Map());
const OWN_MS = 120_000;
export function markOwn(ids: Iterable<string>): void {
  const now = Date.now();
  const n = new Map([...ownStore.get()].filter(([, at]) => now - at < OWN_MS));
  for (const id of ids) n.set(id, now);
  ownStore.set(n);
}
export function useOwn(): ReadonlySet<string> {
  const m = useStore(ownStore);
  return useMemo(() => new Set(m.keys()), [m]);
}
