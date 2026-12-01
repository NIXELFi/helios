import { isOwnDrag, looksLikeOwn, looksOwnText } from "./drag-out";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { mkdir, writeFile, exists, stat } from "@tauri-apps/plugin-fs";
import { useAddLocalFile, sha256Hex } from "./useAddLocalFile";
import {
  folderNamePath,
  folderPath,
  folderResolvable,
  sanitizePathSegment,
} from "./folder-paths";
import { resolveDropFolder } from "./drop-target";
import { onDisk } from "./disk-guard";
import { toast } from "./toast";
import type { Folder, FolderId, VaultId } from "./types";
import type { LocalFile } from "./useLocalFolderScan";
import { ANSYS_SOLVER_OUTPUT_NOTE, isAnsysSolverOutput } from "./ansys-solver-output";

/** Per-item outcome of a drag-drop import batch. */
export interface DropImportResult {
  name: string;
  ok: boolean;
  error?: string;
  /** It made no new file: one was there, or came back out of Deleted. */
  existing?: { versionNum: number | null; same: boolean | null };
  mine?: boolean;
}

interface Options {
  /** Only register the drag-drop listeners while true (Browse mounted +
   *  editor). When false the hook is inert. */
  enabled: boolean;
  /** The element to listen on — the Browse screen's root. Listeners are
   *  scoped here (NOT window) because Shell keeps modules mounted-but-hidden:
   *  window-level listeners kept reacting to drags happening inside OTHER
   *  modules (PM board/sidebar), which is how the vault's drop layer ended up
   *  interfering with PM drag-and-drop (CROSS-MODULE-DRAG). A hidden element
   *  receives no drag events, so this goes inert with the module. */
  containerRef: RefObject<HTMLElement | null>;
  vaultId: VaultId | null;
  folders: Folder[];
  /** Currently-selected folder — the fallback drop target when the pointer is
   *  over no tagged tree row. */
  selectedFolder: FolderId | null;
  /** Local vault working folder (shared-root model: <root>/<vault name>).
   *  When set, dropped files are ALSO written here at their vault-relative
   *  path so the drop genuinely lands a copy at the file location — without
   *  it, only the vault add happens and the local copy arrives (auto mode) on
   *  the next sync pass, or never (manual mode). */
  vaultRoot: string | null;
  /** Fired after a batch finishes (regardless of per-item success) so the
   *  caller can refetch + rescan. */
  onComplete?: () => void;
  /** Does this vault path (on disk) stand in Deleted? Null: not read yet, then nothing is added. Left out: not asked. */
  standsInDeleted?: (rel: string) => boolean | null;
  /** Bring these back out of Deleted for everyone? Only with `standsInDeleted`. */
  askDeleted?: (names: string[]) => Promise<boolean>;
  /** Never write over anything that is there, read-only or not. */
  refuseExisting?: boolean;
}

/** A dropped file plus its path relative to the drop (directory drops keep
 *  their structure under the dropped directory's own name). */
interface DroppedItem {
  file: File;
  relativePath: string;
}

/**
 * Drag-and-drop import of OS files/folders onto the vault folder tree.
 *
 * Uses HTML5 drag events, NOT Tauri's onDragDropEvent: the window config sets
 * `dragDropEnabled: false` (required for internal HTML5 drag-reorder — PM
 * board, workspace tabs — to work on Windows WebView2), and with that flag off
 * the native event NEVER fires. The original implementation listened on it
 * anyway, which is why dropping files onto the vault did nothing (DROP-DEAD).
 * HTML5 events also report pointer coords in CSS pixels, so the old
 * physical-pixel/devicePixelRatio hit-test guesswork is gone.
 *
 * On `dragover` it hit-tests the pointer against the tree's `data-folder-id`
 * rows to expose a hover-highlight target; on `drop` it expands the
 * DataTransfer entries (walking directories via webkitGetAsEntry, preserving
 * structure under the dropped dir's name), writes each file into the local
 * vault folder (when configured), and runs them sequentially through
 * `useAddLocalFile` re-parented beneath the hovered folder.
 *
 * The import loop is abortable: the controller fires on unmount (or a fresh
 * drop superseding an in-flight one) and is polled between items, mirroring
 * BulkActionBar's pattern so we never keep adding files for a teardown'd screen.
 */
export function useVaultDropImport({
  enabled,
  containerRef,
  vaultId,
  folders,
  selectedFolder,
  vaultRoot,
  onComplete,
  standsInDeleted,
  askDeleted,
  refuseExisting = false,
}: Options) {
  const gate = useRef({ standsInDeleted, askDeleted, refuseExisting });
  gate.current = { standsInDeleted, askDeleted, refuseExisting };
  const addLocal = useAddLocalFile();
  const [hoverFolderId, setHoverFolderId] = useState<string | null>(null);
  // True while an OS file drag is over the window — drives the full-pane
  // "Drop to add to …" overlay so the drop affordance is unmissable.
  const [dragActive, setDragActive] = useState(false);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<DropImportResult[]>([]);
  // Files in the running import, so the strip can show "3 of 10" and a real
  // (determinate) bar while `results` fills in.
  const [total, setTotal] = useState(0);

  // Latest-value refs so the long-lived window event handlers (registered once
  // per `enabled` flip) always read current props without re-subscribing on
  // every folder/selection change.
  const foldersRef = useRef(folders);
  const selectedFolderRef = useRef(selectedFolder);
  const vaultIdRef = useRef(vaultId);
  const vaultRootRef = useRef(vaultRoot);
  const onCompleteRef = useRef(onComplete);
  const addRunRef = useRef(addLocal.run);
  useEffect(() => { foldersRef.current = folders; }, [folders]);
  useEffect(() => { selectedFolderRef.current = selectedFolder; }, [selectedFolder]);
  useEffect(() => { vaultIdRef.current = vaultId; }, [vaultId]);
  useEffect(() => { vaultRootRef.current = vaultRoot; }, [vaultRoot]);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { addRunRef.current = addLocal.run; }, [addLocal.run]);

  const abortRef = useRef<AbortController | null>(null);

  const clearResults = useCallback(() => setResults([]), []);

  useEffect(() => {
    if (!enabled) return;
    const container = containerRef.current;
    if (!container) return;

    // An OS file drag carries "Files" in dataTransfer.types; internal HTML5
    // drags (board cards, workspace tabs) don't — ignore those entirely so
    // this hook never interferes with in-app drag-and-drop. Arrow consts (not
    // hoisted function declarations) so TS narrows `container` inside them.
    // Files of the vault that were dragged out of Helios come back as "Files" too:
    // those are ours already, and are never added again.
    const isFileDrag = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files") && !isOwnDrag(e.dataTransfer);

    const clear = () => {
      setHoverFolderId(null);
      setDragActive(false);
    };

    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return clear();
      // preventDefault is what makes this a valid drop target — without it
      // the browser cancels the drop and shows the "not allowed" cursor.
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setDragActive(true);
      setHoverFolderId(resolveDropFolder(e.clientX, e.clientY, selectedFolderRef.current));
    };

    const onDragLeave = (e: DragEvent) => {
      // Clear when the drag leaves the Browse container entirely
      // (relatedTarget is the element being entered; null = left the window).
      const next = e.relatedTarget as Node | null;
      if (next === null || !container.contains(next)) clear();
    };

    const onDrop = (e: DragEvent) => {
      clear();
      if (!isFileDrag(e)) return;
      e.preventDefault();
      // Perhaps our own, come back without the mark: asked for again, never guessed.
      if (looksLikeOwn(e.dataTransfer)) {
        toast(looksOwnText(e.dataTransfer?.files.length ?? 1), "error");
        return;
      }
      const target = resolveDropFolder(e.clientX, e.clientY, selectedFolderRef.current);
      // Snapshot entries SYNCHRONOUSLY — DataTransferItems are neutered once
      // the drop handler returns, so no awaiting before this point.
      const entries: FileSystemEntry[] = [];
      const plainFiles: File[] = [];
      for (const item of Array.from(e.dataTransfer?.items ?? [])) {
        if (item.kind !== "file") continue;
        const entry = item.webkitGetAsEntry?.();
        if (entry) entries.push(entry);
        else {
          const f = item.getAsFile();
          if (f) plainFiles.push(f);
        }
      }
      void runImport(entries, plainFiles, target);
    };

    container.addEventListener("dragover", onDragOver);
    container.addEventListener("dragleave", onDragLeave);
    container.addEventListener("drop", onDrop);
    // A drop elsewhere, or one that somebody stops on its way here, ends the drag as well.
    window.addEventListener("drop", clear, true);
    window.addEventListener("dragend", clear, true);
    return () => {
      window.removeEventListener("drop", clear, true);
      window.removeEventListener("dragend", clear, true);
      clear();
      container.removeEventListener("dragover", onDragOver);
      container.removeEventListener("dragleave", onDragLeave);
      container.removeEventListener("drop", onDrop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  // Not when drops are merely not taken (another page, offline for a moment): what
  // was dropped goes on being added. Another vault, or gone for good, ends it.
  useEffect(() => () => {
    if (!abortRef.current) return;
    abortRef.current.abort();
    abortRef.current = null;
    setImporting(false);
  }, [vaultId]);

  /** Junk-name filter shared with the old native walk: dotfiles and Office/SW
   *  owner-lock temp files never belong in the vault. */
  function isJunkName(name: string): boolean {
    return name.startsWith(".") || name.startsWith("~$");
  }

  /**
   * Expand FileSystemEntries into flat {file, relativePath} items: a file
   * entry becomes one item keyed by its name, a directory is walked
   * recursively with its contents preserved UNDER the dropped directory's own
   * name (so dropping `frame/` yields `frame/...`).
   */
  async function expandEntries(entries: FileSystemEntry[]): Promise<DroppedItem[]> {
    const out: DroppedItem[] = [];
    for (const entry of entries) {
      await walkEntry(entry, "", out);
    }
    return out;
  }

  async function walkEntry(entry: FileSystemEntry, prefix: string, out: DroppedItem[]): Promise<void> {
    if (isJunkName(entry.name)) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) =>
        (entry as FileSystemFileEntry).file(resolve, () => resolve(null)),
      );
      if (file) {
        out.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
      }
      return;
    }
    if (entry.isDirectory) {
      const dirPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries returns results in batches (Chromium caps at 100); keep
      // reading until an empty batch or large directories get silently cut.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve) =>
          reader.readEntries(resolve, () => resolve([])),
        );
        if (batch.length === 0) return;
        for (const child of batch) {
          await walkEntry(child, dirPrefix, out);
        }
      }
    }
  }

  async function runImport(
    entries: FileSystemEntry[],
    plainFiles: File[],
    targetFolderId: string | null,
  ) {
    const vid = vaultIdRef.current;
    if (!vid) return;
    // Snapshot the vault context ONCE. The window drag handlers read these from
    // live refs; without snapshotting, switching the active vault mid-import
    // would route the remaining files' bytes to the NEW vault's local folder
    // while the DB add still targets the original vault (vid) — a silent split.
    // (abortRef only fires on a new DROP, not on a vault switch.)
    const foldersSnap = foldersRef.current;
    const rootSnap = vaultRootRef.current;

    // Supersede any in-flight import and start a fresh abort scope.
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const signal = ctrl.signal;

    const items = await expandEntries(entries);
    for (const f of plainFiles) {
      if (!isJunkName(f.name)) items.push({ file: f, relativePath: f.name });
    }
    if (signal.aborted || items.length === 0) return;

    setImporting(true);
    setResults([]);
    setTotal(items.length);

    // try/finally: the loop below has six early `return`s (abort checks), and
    // every one of them used to skip the single setImporting(false) at the end,
    // pinning the "Importing dropped files…" banner until the whole screen
    // unmounted. Clearing in `finally` covers every exit — but only when THIS
    // run is still the current one: a superseding drop has already set
    // importing=true for itself by the time our abort check resumes, and
    // clearing it there would blank the new import's banner.
    try {
      // The path helpers return "" for BOTH "this is the vault root" and "this
      // folder's ancestor chain can't be resolved from the current snapshot", so
      // an unresolvable target would silently import every dropped file to the
      // vault ROOT — on disk AND in the DB. Verify the chain before trusting the
      // prefix; a stale folder snapshot self-heals on the next refetch, so the
      // right move is to refuse this drop, not to guess a destination.
      if (!folderResolvable(targetFolderId, foldersSnap)) {
        setResults(
          items.map((item) => ({
            name: item.relativePath,
            ok: false,
            error: "Couldn't work out where this folder lives yet — refresh the vault and try again.",
          })),
        );
        return;
      }
      // Raw DB folder names for ensureFolderHierarchy matching; sanitized
      // segments for anything touching disk (path-traversal containment).
      const prefix = folderNamePath(targetFolderId, foldersSnap);
      const sanitizedPrefix = folderPath(targetFolderId, foldersSnap);

      const collected: DropImportResult[] = [];
      // Adding the copy of a deleted file brings the old row back for everyone.
      // Asked once, before a byte is written.
      const diskRel = (p: string) => [sanitizedPrefix, p.split("/").map(sanitizePathSegment).join("/")].filter(Boolean).join("/");
      const g = gate.current;
      const deleted = new Set<string>();
      if (g.standsInDeleted) {
        for (const item of items) {
          const in_ = g.standsInDeleted(diskRel(item.relativePath));
          if (in_ === null) {
            setResults(items.map((x) => ({ name: x.relativePath, ok: false, error: "What is in Deleted has not been read yet. Try again in a moment." })));
            return;
          }
          if (in_) deleted.add(item.relativePath);
        }
      }
      const bringBack = deleted.size > 0 && !!g.askDeleted && (await g.askDeleted([...deleted]));
      if (signal.aborted) return;
      for (const item of items) {
        if (signal.aborted) return;
        const name = item.relativePath;
        if (deleted.has(name) && !bringBack) {
          collected.push({ name, ok: false, error: "It stands in Deleted. It was left there, and nothing was written here." });
          setResults([...collected]);
          continue;
        }
        // Before the read: a dropped solve folder can hold GB-sized results.
        if (isAnsysSolverOutput(prefix ? `${prefix}/${name}` : name)) {
          collected.push({ name, ok: false, error: ANSYS_SOLVER_OUTPUT_NOTE });
          setResults([...collected]);
          continue;
        }
        try {
          const bytes = new Uint8Array(await item.file.arrayBuffer());
          const sha = await sha256Hex(bytes);

          // Copy the bytes into the local vault folder at the vault-relative
          // path FIRST, so the file lands on disk even if the vault add fails
          // (the unmatched/auto-add flow can then pick it up). Segment-wise
          // sanitization matches how the sync ledger + auto-sync key paths.
          let absolutePath = "";
          const root = rootSnap;
          if (root) {
            const relSan = item.relativePath.split("/").map(sanitizePathSegment).join("/");
            const localRel = sanitizedPrefix ? `${sanitizedPrefix}/${relSan}` : relSan;
            absolutePath = `${root}/${localRel}`;
            // Never clobber a writable existing working copy: a writable file on
            // disk is (or may be) a checked-out copy holding unsaved edits, so
            // overwriting it would silently destroy that work. A read-only copy
            // is a clean synced file and is safe to overwrite. `readonly` may be
            // absent on some platforms (stat blocked / type gap) — treat unknown
            // as writable (skip) to err on the side of preserving local work.
            const there = g.refuseExisting ? await onDisk(absolutePath) : await exists(absolutePath);
            if (there && g.refuseExisting) {
              collected.push({ name, ok: false, error: "A file of that name is already there on this computer. It was left as it is." });
              setResults([...collected]);
              continue;
            }
            if (there) {
              const writable = await stat(absolutePath)
                .then((info) => (info as { readonly?: boolean }).readonly !== true)
                .catch(() => true);
              if (writable) {
                collected.push({ name, ok: false, error: "Would overwrite a checked-out copy — skipped" });
                setResults([...collected]);
                continue;
              }
            }
            const dir = absolutePath.slice(0, absolutePath.lastIndexOf("/"));
            await mkdir(dir, { recursive: true }).catch(() => { /* may exist */ });
            // createNew: refused by the disk itself when something came there meanwhile.
            await (g.refuseExisting ? writeFile(absolutePath, bytes, { createNew: true }) : writeFile(absolutePath, bytes));
          }
          if (signal.aborted) return;

          const lf: LocalFile = {
            basename: basename(item.relativePath),
            relativePath: item.relativePath,
            absolutePath,
            sha256: sha,
            sizeBytes: bytes.length,
            bytes,
          };
          const r = await addRunRef.current(vid, lf, prefix || undefined);
          if (signal.aborted) return;
          collected.push(r.ok ? { name, ok: true, ...(r.alreadyExisted ? { existing: r.existing ?? { versionNum: null, same: null }, mine: r.lockAcquired } : {}) } : { name, ok: false, error: r.error });
        } catch (e) {
          if (signal.aborted) return;
          collected.push({ name, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
        // Publish incrementally so the strip fills in as files land.
        setResults([...collected]);
      }

      if (signal.aborted) return;
      onCompleteRef.current?.();
    } finally {
      // Only the run that still owns the abort scope may clear the flag — see
      // the note above the try.
      if (abortRef.current === ctrl) setImporting(false);
    }
  }

  return { hoverFolderId, dragActive, importing, results, total, clearResults };
}

/** basename of a slash- OR backslash-separated path. */
function basename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] ?? p;
}
