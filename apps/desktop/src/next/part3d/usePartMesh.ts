import { rootFor } from "../../modules/vault/data/usePartPreview";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVaultFolder } from "../../modules/vault/data/useVaultFolder";
import { hasShape, parseReply, type PartModel } from "./mesh";

/**
 * The display mesh inside a local part or assembly, decoded by the native side
 * (src-tauri/src/commands/part_mesh.rs). Same rules as `usePartPreview`: reads
 * only what is on this machine, never downloads, and never shows content under
 * a sha it does not have.
 */

export type Detail = "fast" | "fine";

/**
 * - `loading`     being read. A large assembly takes seconds the first time
 * - `ready`       `model` is set and has triangles
 * - `empty`       read, and there is nothing solid in it
 * - `nostream`    read, and it was saved without a display mesh
 * - `unreadable`  read, and not a file this understands
 * - `toolarge`    over the limits
 * - `missing`     not on this machine and never seen here
 * - `unsupported` not a part or assembly
 * - `failed`      on this machine but could not be read (locked, being saved)
 *
 * Everything but `ready` keeps the poster.
 */
export type PartMeshStatus = "loading" | "ready" | "empty" | "nostream" | "unreadable" | "toolarge" | "missing" | "unsupported" | "failed";

export interface PartMeshState {
  status: PartMeshStatus;
  model: PartModel | null;
}

export const hasPartMesh = (nameOrPath: string | null | undefined): boolean => !!nameOrPath && /\.(sldprt|sldasm)$/i.test(nameOrPath);

// ---- cache -----------------------------------------------------------------

/** Decoded buffers by `sha|detail`, newest last. Content addressed, so never stale. */
const settled = new Map<string, PartMeshState>();
export const MAX_HELD_BYTES = 96 * 1024 * 1024;
const MAX_HELD = 24;
const weight = (s: PartMeshState) => s.model?.bytes ?? 0;

function remember(key: string, s: PartMeshState) {
  settled.delete(key);
  settled.set(key, s);
  let total = 0;
  for (const v of settled.values()) total += weight(v);
  for (const [k, v] of settled) {
    if (settled.size <= 1 || (total <= MAX_HELD_BYTES && settled.size <= MAX_HELD)) break;
    total -= weight(v);
    settled.delete(k);
  }
}

// ---- queue -----------------------------------------------------------------

/**
 * Two at a time, newest first. Holding an arrow key down a list of assemblies
 * asks for many and wants one: what nobody waits for any more never starts.
 */
interface Job {
  id: string;
  run: () => Promise<PartMeshState>;
  waiters: Set<(s: PartMeshState) => void>;
}
const jobs = new Map<string, Job>();
let stack: Job[] = [];
let running = 0;
const PARALLEL = 2;

function pump() {
  while (running < PARALLEL) {
    const job = stack.pop();
    if (!job) return;
    if (!job.waiters.size) {
      jobs.delete(job.id);
      continue;
    }
    running++;
    void job
      .run()
      .catch((): PartMeshState => ({ status: "failed", model: null }))
      .then((s) => {
        running--;
        jobs.delete(job.id);
        for (const w of job.waiters) w(s);
        pump();
      });
  }
}

function enqueue(id: string, run: Job["run"], done: (s: PartMeshState) => void): () => void {
  let job = jobs.get(id);
  if (!job) {
    job = { id, run, waiters: new Set() };
    jobs.set(id, job);
    stack.push(job);
  }
  job.waiters.add(done);
  const j = job;
  queueMicrotask(pump);
  return () => void j.waiters.delete(done);
}

// ---- fetch -----------------------------------------------------------------

function settle(model: PartModel): PartMeshState {
  if (hasShape(model)) return { status: "ready", model };
  const status: PartMeshStatus = model.status === "nostream" ? "nostream" : model.status === "toolarge" ? "toolarge" : model.status === "notsolidworks" ? "unreadable" : "empty";
  return { status, model };
}

async function fetchMesh(root: string | null, path: string | null, sha: string | null, detail: Detail): Promise<PartMeshState> {
  let failed = false;
  const key = sha ? `${sha}|${detail}` : null;
  if (root && path) {
    try {
      const r = parseReply(await invoke<ArrayBuffer>("part_mesh", { root: rootFor(root, path), path, sha256: sha, detail }));
      if (r) {
        // Changed since the scan that gave `sha`. The next scan asks again.
        if (sha && r.sha256 && r.sha256 !== sha) return { status: "failed", model: null };
        const s = settle(r.model);
        if (key) remember(key, s);
        return s;
      }
    } catch {
      failed = true;
    }
  }
  if (sha && key) {
    try {
      const r = parseReply(await invoke<ArrayBuffer>("cached_part_mesh", { sha256: sha, detail }));
      if (r) {
        const s = settle(r.model);
        remember(key, s);
        return s;
      }
    } catch {
      /* not under Tauri, or the cache is unreadable: same as never seen */
    }
  }
  return { status: failed ? "failed" : "missing", model: null };
}

/** A read that failed (locked, mid save) is tried again this much later. */
const RETRY_MS = 4000;
const MAX_RETRIES = 2;
/** Selection that moves on sooner than this never asks. */
const SETTLE_MS = 120;

/** Same arguments as `usePartPreview`: the local path with the LOCAL sha, or null and a version's sha. */
export function usePartMesh(
  localPath: string | null | undefined,
  sha: string | null | undefined,
  opts: { detail?: Detail; name?: string | null; enabled?: boolean } = {},
): PartMeshState {
  const { detail = "fast", name = null, enabled = true } = opts;
  const { root } = useVaultFolder(null);
  const path = localPath || null;
  const want = sha ? sha.toLowerCase() : null;
  const supported = hasPartMesh(path ?? name);
  const askable = supported && (!!want || (!!path && !!root));
  const key = want ? `${want}|${detail}` : null;
  const id = `${root ?? ""}|${path ?? ""}|${want ?? ""}|${detail}`;
  const idle = useMemo<PartMeshState>(() => ({ status: !supported ? "unsupported" : askable ? "loading" : "missing", model: null }), [supported, askable]);
  const [got, setGot] = useState<{ id: string; state: PartMeshState } | null>(null);

  useEffect(() => {
    if (!askable || !enabled) return;
    let stop = () => {};
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      stop = enqueue(id, () => fetchMesh(root, path, want, detail), (state) => {
        setGot({ id, state });
        if (state.status === "failed" && tries < MAX_RETRIES) {
          tries++;
          timer = setTimeout(go, RETRY_MS);
        }
      });
    };
    const hit = key ? settled.get(key) : undefined;
    if (hit && key) {
      remember(key, hit);
      setGot({ id, state: hit });
    } else timer = setTimeout(go, SETTLE_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [id, key, askable, enabled, root, path, want, detail]);

  if (got && got.id === id) return got.state;
  return (askable && key ? settled.get(key) : undefined) ?? idle;
}

/** Tests only. */
export function __resetPartMeshes() {
  settled.clear();
  jobs.clear();
  stack = [];
  running = 0;
}
