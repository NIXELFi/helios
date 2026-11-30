import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVaultFolder } from "./useVaultFolder";

/**
 * The picture SolidWorks saved inside a local file, trimmed and cached by the
 * native side (src-tauri/src/commands/part_preview.rs). Reads only what is
 * already on this machine: it never downloads, and never uploads.
 */

export type PreviewSize = "thumb" | "full";

export interface PartPreview {
  /** `data:image/png;base64,...` */
  url: string;
  /** Natural size. Do not draw it much larger than this. */
  width: number;
  height: number;
  /** cutout: transparent background. sheet: a drawing, opaque. plain: untouched. */
  kind: "cutout" | "sheet" | "plain";
  /** 0 (black) to 255. See `needsLightBacking`. */
  luma: number;
}

/**
 * - `loading`     being read
 * - `ready`       `preview` is set
 * - `none`        read, and the file holds no picture (mirrored and imported parts)
 * - `missing`     not on this machine and never seen here
 * - `unsupported` not a SolidWorks part, assembly or drawing
 * - `failed`      on this machine but could not be read (locked, being saved)
 *
 * Everything but `ready` draws the kind tile.
 */
export type PartPreviewStatus = "loading" | "ready" | "none" | "missing" | "unsupported" | "failed";

export interface PartPreviewState {
  status: PartPreviewStatus;
  preview: PartPreview | null;
}

interface Reply {
  status: "ready" | "none";
  preview: PartPreview | null;
  sha256: string | null;
}

const SW_FILE = /\.(sldprt|sldasm|slddrw)$/i;
export const hasPartPreview = (nameOrPath: string | null | undefined): boolean =>
  !!nameOrPath && SW_FILE.test(nameOrPath);

/** Nearly black parts vanish on the dark stage. */
export const needsLightBacking = (p: PartPreview): boolean => p.kind !== "sheet" && p.luma < 60;

// ---- cache -----------------------------------------------------------------

/** Settled answers by `sha|size`. Content addressed, so never stale. */
const settled = new Map<string, PartPreviewState>();
const MAX_SETTLED: Record<PreviewSize, number> = { thumb: 600, full: 40 };

function remember(key: string, size: PreviewSize, state: PartPreviewState) {
  settled.delete(key);
  settled.set(key, state);
  let count = 0;
  for (const k of settled.keys()) if (k.endsWith(`|${size}`)) count++;
  if (count <= MAX_SETTLED[size]) return;
  for (const k of settled.keys()) {
    if (k.endsWith(`|${size}`)) {
      settled.delete(k);
      return;
    }
  }
}

function recall(key: string | null): PartPreviewState | undefined {
  if (!key) return undefined;
  const hit = settled.get(key);
  if (hit) {
    settled.delete(key);
    settled.set(key, hit);
  }
  return hit;
}

// ---- queue -----------------------------------------------------------------

/**
 * Newest batch first (one batch is one React commit, in row order), at most
 * this many at once. A fast scroll through 13,000 rows asks for hundreds of
 * thumbnails and abandons most: the rows on screen now go first, and a job
 * nobody is waiting for any more is never started.
 */
const PARALLEL = 4;

interface Job {
  id: string;
  run: () => Promise<PartPreviewState>;
  waiters: Set<(s: PartPreviewState) => void>;
}

const batches: Job[][] = [];
let batchOpen = false;
const jobs = new Map<string, Job>();
let running = 0;

function pump() {
  while (running < PARALLEL) {
    const batch = batches[batches.length - 1];
    if (!batch) return;
    const job = batch.shift();
    if (!job) {
      batches.pop();
      continue;
    }
    if (job.waiters.size === 0) {
      jobs.delete(job.id);
      continue;
    }
    running++;
    void job
      .run()
      .catch((): PartPreviewState => ({ status: "failed", preview: null }))
      .then((state) => {
        running--;
        jobs.delete(job.id);
        for (const w of job.waiters) w(state);
        pump();
      });
  }
}

function enqueue(
  id: string,
  run: () => Promise<PartPreviewState>,
  done: (s: PartPreviewState) => void,
): () => void {
  let job = jobs.get(id);
  if (!job) {
    job = { id, run, waiters: new Set() };
    jobs.set(id, job);
    if (batchOpen) batches[batches.length - 1]!.push(job);
    else {
      batchOpen = true;
      batches.push([job]);
      // Let a whole commit's worth of rows queue up before the first starts.
      queueMicrotask(() => {
        batchOpen = false;
        pump();
      });
    }
  }
  job.waiters.add(done);
  const j = job;
  // Nobody left waiting: `pump` skips it when its turn comes.
  return () => void j.waiters.delete(done);
}

// ---- fetch -----------------------------------------------------------------

async function fetchPreview(
  root: string | null,
  path: string | null,
  sha: string | null,
  size: PreviewSize,
): Promise<PartPreviewState> {
  let failed = false;
  if (path && root) {
    try {
      const r = await invoke<Reply | null>("part_preview", { root: rootFor(root, path), path, sha256: sha, size });
      if (r) {
        // The file changed after the scan that gave us `sha`. This picture is
        // of other content; showing it under `sha` would be a lie. The next
        // scan brings the new sha and asks again.
        if (sha && r.sha256 && r.sha256.toLowerCase() !== sha) {
          return { status: "failed", preview: null };
        }
        const state: PartPreviewState =
          r.status === "ready" && r.preview
            ? { status: "ready", preview: r.preview }
            : { status: "none", preview: null };
        if (sha) remember(`${sha}|${size}`, size, state);
        return state;
      }
    } catch {
      failed = true;
    }
  }
  if (sha) {
    // Not on disk (or unreadable just now), but this machine may have seen this
    // exact content before: an older version, a file no longer kept here.
    try {
      const r = await invoke<Reply | null>("cached_part_preview", { sha256: sha, size });
      if (r?.status === "ready" && r.preview) {
        const state: PartPreviewState = { status: "ready", preview: r.preview };
        remember(`${sha}|${size}`, size, state);
        return state;
      }
      if (r?.status === "none") return { status: "none", preview: null };
    } catch {
      /* not under Tauri, or the cache is unreadable: same as never seen */
    }
  }
  return { status: failed ? "failed" : "missing", preview: null };
}

// ---- from the server --------------------------------------------------------

/**
 * Asks the server for the picture inside a stored version (edge function
 * vault-preview). Null: it does not know. Set while someone is signed in; with
 * none, or a server without the function, a version never seen here has no
 * picture, as before.
 */
export type RemotePreview = (sha: string) => Promise<{ png: string | null; drawing: boolean } | null>;
let remote: RemotePreview | null = null;
const remoteSubs = new Set<() => void>();
export function setRemotePreview(fn: RemotePreview | null): void {
  remote = fn;
  for (const f of remoteSubs) f();
}

const REMOTE_PARALLEL = 2;
let remoteRunning = 0;
const remoteWaiting: (() => void)[] = [];
/** Asked and not known, this session: not asked again. */
const remoteMissed = new Set<string>();
const remoteAsked = new Map<string, Promise<{ png: string | null; drawing: boolean } | null>>();

async function askRemote(sha: string, wanted: () => boolean): Promise<{ png: string | null; drawing: boolean } | null> {
  const running = remoteAsked.get(sha);
  if (running) return running;
  if (remoteRunning >= REMOTE_PARALLEL) await new Promise<void>((ok) => remoteWaiting.push(ok));
  // Scrolled past while it waited.
  if (!wanted() || !remote) {
    remoteWaiting.shift()?.();
    return null;
  }
  remoteRunning++;
  const p = remote(sha).catch(() => null);
  remoteAsked.set(sha, p);
  const r = await p;
  remoteRunning--;
  remoteAsked.delete(sha);
  if (!r) remoteMissed.add(sha);
  remoteWaiting.shift()?.();
  return r;
}

async function fetchRemote(sha: string, size: PreviewSize, wanted: () => boolean): Promise<PartPreviewState | null> {
  if (!remote || remoteMissed.has(sha)) return null;
  const r = await askRemote(sha, wanted);
  if (!r) return null;
  try {
    const kept = await invoke<Reply>("keep_part_preview", { sha256: sha, png: r.png, drawing: r.drawing, size });
    const state: PartPreviewState = kept.status === "ready" && kept.preview ? { status: "ready", preview: kept.preview } : { status: "none", preview: null };
    remember(`${sha}|${size}`, size, state);
    return state;
  } catch {
    return null;
  }
}

/** A read that failed (locked, mid save) is tried again this much later. */
const RETRY_MS = 4000;
const MAX_RETRIES = 2;

/**
 * Preview for the file at `localPath` whose content is `sha`.
 *
 * - The local copy: pass its path and the sha from the folder scan.
 * - A version that is not on disk: pass `null` and that version's sha. It
 *   resolves only if this machine has seen that content.
 * - `null, null` resolves to `missing` without asking anything.
 *
 * `name` is only needed when there is no path, to tell a part from a spreadsheet.
 */
/** The native side refuses a bare drive as the root, since everything is inside it.
 *  With the Helios folder at `D:/`, the vault's own folder on it is meant. */
export function rootFor(root: string | null, path: string | null): string | null {
  if (!root || !path || !/^[A-Za-z]:[\\/]*$/.test(root)) return root;
  const m = /^([A-Za-z]:)[\\/]+([^\\/]+)[\\/]/.exec(path);
  return m && m[1]!.toLowerCase() === root.slice(0, 2).toLowerCase() ? `${m[1]}/${m[2]}` : root;
}

export function usePartPreview(
  localPath: string | null | undefined,
  sha: string | null | undefined,
  opts: { size?: PreviewSize; name?: string | null; enabled?: boolean; /** May ask the server for a version that was never here. For the one file being looked at, not for long lists. */ remote?: boolean } = {},
): PartPreviewState {
  const { size = "full", name = null, enabled = true, remote: ask = false } = opts;
  const { root } = useVaultFolder(null);
  const path = localPath || null;
  const want = sha ? sha.toLowerCase() : null;
  const supported = hasPartPreview(path ?? name) || (!path && !name && !!want);
  const askable = supported && (!!want || (!!path && !!root));
  const key = want ? `${want}|${size}` : null;
  const id = `${root ?? ""}|${path ?? ""}|${want ?? ""}|${size}`;

  const idle = useMemo<PartPreviewState>(
    () => ({ status: !supported ? "unsupported" : askable ? "loading" : "missing", preview: null }),
    [supported, askable],
  );

  const [got, setGot] = useState<{ id: string; path: string | null; state: PartPreviewState } | null>(null);

  useEffect(() => {
    if (!askable || !enabled) return;
    let stop = () => {};
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const go = () => {
      const hit = recall(key);
      if (hit) {
        setGot({ id, path, state: hit });
        return;
      }
      stop = enqueue(
        id,
        () => fetchPreview(root, path, want, size),
        (state) => {
          setGot({ id, path, state });
          if (ask && state.status === "missing" && want) void fetchRemote(want, size, () => live).then((s) => { if (s && live) setGot({ id, path, state: s }); });
          if (state.status === "failed" && tries < MAX_RETRIES) {
            tries++;
            timer = setTimeout(go, RETRY_MS);
          }
        },
      );
    };
    go();
    // Signing in, or a server that can answer now.
    if (ask) remoteSubs.add(go);
    return () => {
      live = false;
      remoteSubs.delete(go);
      stop();
      clearTimeout(timer);
    };
  }, [id, key, askable, enabled, root, path, want, size, ask]);

  if (got && got.id === id) return got.state;
  // First render of a known file paints its picture at once, with no flash of
  // the kind tile.
  const known = askable ? (key ? settled.get(key) : undefined) : undefined;
  return known ?? idle;
}

/** Tests only. */
export function __resetPartPreviews() {
  settled.clear();
  batches.length = 0;
  batchOpen = false;
  jobs.clear();
  running = 0;
  remote = null;
  remoteRunning = 0;
  remoteWaiting.length = 0;
  remoteMissed.clear();
  remoteAsked.clear();
  remoteSubs.clear();
}
