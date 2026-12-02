import { useEffect, useRef, useState } from "react";
import { open as openFileDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { useSupabaseClient } from "@helios/auth";
import { hasUnsavedLocalCopy, useCheckOutFile, UNREADABLE_HERE, type CheckOutCopyMode } from "../data/useCheckOutFile";
import { checkInCandidate, readForCheckIn, useCheckInFile, type CheckInSource } from "../data/useCheckInFile";
import { useUndoCheckOut } from "../data/useUndoCheckOut";
import { useGetFile, useRestoreVersionFlow } from "../data/useGetFile";
import { localTarget, relForCtx, type LocalCtx } from "../data/local-target";
import { bytesAre, holdStill, onDisk } from "../data/disk-guard";
import { movesUp, useSwYears } from "../data/useSwYears";
import { toast } from "../data/toast";
import { ANSYS_SOLVER_OUTPUT_NOTE, isAnsysSolverOutput } from "../data/ansys-solver-output";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { fetchWhereUsed } from "../data/useReferences";
import { whereUsedWarning } from "../data/whereUsedWarning";
import type { FileId, FolderId, Folder, Version } from "../data/types";
import type { LocalFile } from "../data/useLocalFolderScan";

interface ActionProps extends LocalCtx {
  fileId: FileId;
  onDone?: () => void;
  localFile?: LocalFile;
  /** False: a vault folder is set and its scan has not landed. No local file
   *  then proves nothing, so nothing that writes bytes here may run. */
  scanReady?: boolean;
}

/** The batch path refuses the same case with the same words. */
const STILL_SCANNING = "Still scanning your local vault folder. Try again in a moment.";

/** Is something at `path` that the scan gave no file for and that is not the
 *  latest version either? The scan is paused while auto sync runs, so what it
 *  just downloaded is there, not listed, and nobody's work. */
async function unknownAt(path: string, latestSha: string | null | undefined): Promise<boolean> {
  return (await onDisk(path)) && !(latestSha && (await bytesAre(path, latestSha)));
}

interface CheckInButtonProps extends LocalCtx {
  fileId: FileId;
  localFile?: LocalFile;
  /** The newest version, to say when this check-in moves it to a newer SolidWorks. */
  latest?: { sha256: string; version_num: number } | null;
  onDone?: () => void;
}

export function CheckOutButton({
  fileId, onDone, vaultRoot, folderId, fileName, folders, vaultId, latestSha, localFile, scanReady,
}: ActionProps) {
  const client = useSupabaseClient();
  const checkOut = useCheckOutFile();
  const [rollbackErr, setRollbackErr] = useState<string | null>(null);
  // The local copy is writable and differs from the vault (possible unsaved
  // work): ask keep / replace before touching it. Opens BEFORE the lock is taken.
  const [copyChoice, setCopyChoice] = useState(false);
  // The user's keep/replace pick, carried across the where-used dialog.
  const copyModeRef = useRef<CheckOutCopyMode>("replace");
  // In-flight guard: fetchWhereUsed is async but checkOut.loading is still
  // false during the fetch, so the button is not yet disabled. Without this a
  // rapid double-click re-enters handleClick and can fire doCheckOut() twice or
  // thrash the where-used dialog. `checkingRef` enforces the single-entry
  // contract synchronously (no await between the guard check and set), and
  // `checking` mirrors it as state so the button's disabled prop re-renders
  // immediately, giving the user visual feedback during the fetch.
  const checkingRef = useRef(false);
  const [checking, setChecking] = useState(false);

  // The disk is asked as well: a copy the scan could not read is still somebody's work.
  const target = {
    fileId, vaultRoot, folderId, fileName, folders, vaultId, latestSha, localFile, scanReady, holdStill,
    onDisk: (path: string) => unknownAt(path, latestSha),
  };

  async function doCheckOut(mode: CheckOutCopyMode = "replace") {
    setRollbackErr(null);
    // Taken before the lock is asked for: a save that lands meanwhile stays.
    const dest = mode === "keep" ? null : localTarget(target);
    const hold = dest ? await holdStill(dest) : null;
    const r = await checkOut.run({ ...target, stillOk: hold ?? undefined }, mode);
    if (!r.ok) {
      if (r.stage === "lock") {
        // The red "Retry" tint + hover title is easy to miss — say it out loud.
        toast(`Couldn't check out ${fileName ?? "file"}`, "error");
      } else if (r.stage === "disk") {
        toast(`Couldn't check out ${fileName ?? "file"}. ${r.error}`, "error");
        setRollbackErr(r.error);
      } else {
        toast(`Check-out of ${fileName ?? "file"} failed — couldn't download the latest version`, "error");
        setRollbackErr(r.error);
      }
      return;
    }
    toast(
      mode === "keep"
        ? `Checked out ${fileName ?? "file"} (kept your local copy)`
        : `Checked out ${fileName ?? "file"}`,
    );
    onDone?.();
  }

  /** Clear the in-flight guard so the button re-enables. Called when the
   *  where-used confirm dialog finally resolves (both confirm and close), or
   *  in `handleClick`'s finally when no dialog opened. */
  function clearChecking() {
    checkingRef.current = false;
    setChecking(false);
  }

  async function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    // Before the first scan a writable edited copy looks like no copy at all,
    // and the check-out would download over it without asking.
    if (vaultRoot && scanReady === false) {
      toast(STILL_SCANNING, "info");
      return;
    }
    // Guard against rapid double-clicks: the button is only disabled while
    // checkOut.loading (still false during the fetchWhereUsed await), so
    // without this a second click would re-enter and double-fire doCheckOut().
    if (checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    // Unsaved local work in the way: let the user choose before anything else.
    // The guard stays held while the modal is open (cleared by its handlers).
    if (hasUnsavedLocalCopy(target)) {
      setCopyChoice(true);
      return;
    }
    copyModeRef.current = "replace";
    await startCheckOut();
  }

  /** The where-used check, then the checkout. The in-flight guard is already
   *  held by the caller. */
  async function startCheckOut() {
    try {
      // Where-Used impact check: if other assemblies currently reference this
      // file, warn the user before they check it out so they know downstream
      // assemblies may be affected. Mirrors SW PDM's impact warning on checkout.
      // Best-effort: if the query fails, proceed silently (don't block checkout).
      const parents = await fetchWhereUsed(client, fileId);
      const warning = whereUsedWarning(parents);
      // Said, not asked: now that references are read from today's files, nearly
      // every part is used somewhere, and a check-out changes nothing yet.
      if (warning) toast(warning.message, "info");
    } catch {
      // ignore — network hiccup shouldn't block a checkout
    } finally {
      clearChecking();
    }
    void doCheckOut(copyModeRef.current);
  }

  // Surface the hook's error like GetLatestButton — hover tells the user what
  // went wrong (e.g. "already checked out") and the button tints red instead
  // of silently doing nothing.
  const err = checkOut.lockError?.message ?? rollbackErr;
  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={checking || checkOut.loading}
        title={err ? `Check-out failed: ${err}` : "Check out this file (lock it for editing)"}
        className={
          "whitespace-nowrap rounded px-2 py-0.5 text-xs disabled:opacity-50 " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
          (err
            ? "border border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
            : "bg-asu-gold text-white hover:bg-asu-gold/90")
        }
      >
        {checking || checkOut.loading ? "…" : err ? "Retry" : "Check Out"}
      </button>
      {copyChoice && (
        <LocalCopyChoiceModal
          fileName={fileName ?? "this file"}
          onChoose={(mode) => {
            setCopyChoice(false);
            copyModeRef.current = mode;
            void startCheckOut();
          }}
          onCancel={() => { setCopyChoice(false); clearChecking(); }}
        />
      )}
    </>
  );
}

/**
 * Shown before a single-file check-out when the local copy is writable and
 * differs from the latest vault version (it may hold unsaved work). Keep my
 * copy takes the lock without downloading; Replace with latest is the normal
 * checkout (download over it); Cancel aborts with nothing changed. Escape
 * cancels; focus starts on the safe option and is trapped in the dialog.
 */
function LocalCopyChoiceModal({
  fileName,
  onChoose,
  onCancel,
}: {
  fileName: string;
  onChoose: (mode: CheckOutCopyMode) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  // The parent passes an inline arrow. Reading it through a ref keeps the
  // effect below mount-only, so a parent re-render can't re-focus "Keep my
  // copy" or re-capture the element focus is restored to on close.
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const restoreTo = document.activeElement as HTMLElement | null;
    keepRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (e.key === "Tab") {
        const focusables = dialogRef.current?.querySelectorAll<HTMLElement>("button");
        if (!focusables || focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      restoreTo?.focus?.();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onCancel}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Local copy differs"
        onClick={(e) => e.stopPropagation()}
        className="w-96 space-y-3 rounded-lg border border-helios-line bg-helios-panel p-4 shadow-lg"
      >
        <h3 className="text-sm font-semibold text-helios-text">Your local copy differs</h3>
        <p className="text-xs text-helios-text">
          {fileName} on your machine is writable and is not the latest vault version, so it may hold
          unsaved work. Keep it and check out without downloading, or replace it with the latest
          version (your local changes are discarded).
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded px-3 py-1 text-xs text-helios-dim hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onChoose("replace")}
            className="rounded border border-[#EF5350] px-3 py-1 text-xs text-[#EF5350] hover:bg-[#EF5350]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Replace with latest
          </button>
          <button
            ref={keepRef}
            type="button"
            onClick={() => onChoose("keep")}
            className="rounded bg-asu-gold px-3 py-1 text-xs text-white hover:bg-asu-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Keep my copy
          </button>
        </div>
      </div>
    </div>
  );
}

export function CheckInButton({
  fileId, localFile, onDone, vaultRoot, folderId, fileName, folders, vaultId, latest,
}: CheckInButtonProps) {
  const checkIn = useCheckInFile();
  const { yearOf } = useSwYears();
  const up = latest ? movesUp(yearOf(localFile?.sha256), yearOf(latest.sha256), latest.version_num) : null;
  // The bytes to upload are read up-front (file dialog / disk) on click, then
  // held here while the comment modal is open. `null` = modal closed.
  const [pending, setPending] = useState<CheckInSource | null>(null);
  // The server refused the check-in because a newer version landed after this
  // copy was made. Held so "Check in anyway" can resend the same bytes.
  const [staleRetry, setStaleRetry] = useState<{ src: CheckInSource; comment: string | null; message: string } | null>(null);
  const target = { fileId, localFile, vaultRoot, folderId, fileName, folders, vaultId };

  async function readSource(): Promise<CheckInSource | null> {
    // Prefer the working copy; we must NOT make the user hunt for a file that's
    // already on disk. Only prompt with a manual picker if it can't be read.
    const candidate = checkInCandidate(target);
    if (candidate) {
      try {
        return await readForCheckIn(candidate, true);
      } catch {
        // Canonical copy missing / unreadable — fall through to the picker.
      }
    }
    const path = await openFileDialog({ multiple: false });
    if (!path || Array.isArray(path)) return null;
    return await readForCheckIn(path, false);
  }

  async function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    // Read the bytes first, then open the in-app comment modal. Tauri's webview
    // doesn't render window.prompt() — it returns null — so the comment was
    // always lost (audit C1). The modal collects the comment in-app instead.
    // Solver output is refused before the read: a result file can be a GB.
    const rel = relForCtx({ folderId, fileName, folders }) ?? localFile?.relativePath ?? fileName ?? "";
    if (isAnsysSolverOutput(rel)) {
      toast(`${ANSYS_SOLVER_OUTPUT_NOTE} To release the checkout, use Undo check-out (it puts the vault copy back, so zip your results first if you want to keep them).`, "error");
      return;
    }
    const src = await readSource();
    if (!src) return;
    setPending(src);
  }

  async function submit(comment: string | null) {
    if (!pending) return;
    const src = pending;
    setPending(null);
    await send(src, comment, false);
  }

  /** `force` skips the base-version check (the user chose "Check in anyway"). */
  async function send(src: CheckInSource, comment: string | null, force: boolean) {
    const r = await checkIn.send(target, src, comment, force);
    const shown = fileName ?? localFile?.basename ?? "file";
    if (r.kind === "done") {
      if (r.savedAgain) {
        toast(
          `${fileName ?? localFile?.basename ?? "File"} was saved again during check-in. Your newer edit was left writable; check it out and in again to keep it.`,
          "info",
        );
      }
      toast(`Checked in ${shown} — v${r.version.version_num}`);
      onDone?.();
    } else if (r.kind === "stale") {
      // Nothing was written and the checkout is still held. Let the user decide.
      setStaleRetry({ src, comment, message: r.message });
    } else {
      toast(`Check-in of ${shown} failed${r.message ? `: ${r.message}` : ""}`, "error");
    }
  }

  // Surface the hook's error like GetLatestButton — hover shows the failure
  // and the button tints red instead of silently doing nothing.
  const err = checkIn.error?.message ?? null;
  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={checkIn.loading}
        title={err ? `Check-in failed: ${err}` : "Check in your changes (uploads + releases the lock)"}
        className={
          "whitespace-nowrap rounded px-2 py-0.5 text-xs disabled:opacity-50 " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
          (err
            ? "border border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
            : "bg-green-700 text-white hover:bg-green-600")
        }
      >
        {checkIn.loading ? "Uploading…" : err ? "Retry" : "Check In…"}
      </button>
      {pending && (
        <CheckInCommentModal
          loading={checkIn.loading}
          warning={up}
          onSubmit={(comment) => { void submit(comment); }}
          onCancel={() => setPending(null)}
        />
      )}
      {staleRetry && (
        <ConfirmDialog
          title="A newer version is in the vault"
          body={
            <span className="whitespace-pre-line">
              {`${staleRetry.message}\n\nCheck in anyway only if your copy already includes those changes. Your file becomes the latest version; the newer one stays in History.`}
            </span>
          }
          confirmLabel="Check in anyway"
          confirmTone="danger"
          cancelLabel="Keep it checked out"
          onConfirm={() => { const r = staleRetry; setStaleRetry(null); void send(r.src, r.comment, true); }}
          onClose={() => setStaleRetry(null)}
        />
      )}
    </>
  );
}

/**
 * In-app comment prompt for check-in. Mirrors the prompt modal in
 * BrowseScreen — Tauri's webview can't render window.prompt(). Submit runs
 * check-in with the typed comment; Skip runs it with a null comment; Cancel
 * aborts entirely. Escape closes (treated as cancel); focus is trapped and
 * restored per the modal a11y convention.
 */
function CheckInCommentModal({
  loading,
  warning,
  onSubmit,
  onCancel,
}: {
  loading: boolean;
  warning?: string | null;
  onSubmit: (comment: string | null) => void;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState("");
  const dialogRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const restoreTo = document.activeElement as HTMLElement | null;
    textareaRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      if (e.key === "Tab") {
        // Focus-trap: cycle Tab/Shift+Tab within the dialog.
        const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
          'textarea, button, [href], input, select, [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables || focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      restoreTo?.focus?.();
    };
  }, [onCancel]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = comment.trim();
    onSubmit(trimmed.length > 0 ? trimmed : null);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onCancel}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Check-in comment"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-80 space-y-3 rounded-lg border border-helios-line bg-helios-panel p-4 shadow-lg"
      >
        <h3 className="text-sm font-semibold text-helios-text">Check-in comment</h3>
        {warning && <p role="status" className="text-xs text-helios-danger">{warning}</p>}
        <textarea
          ref={textareaRef}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={3}
          placeholder="Describe what changed (optional)"
          className="w-full resize-none rounded border border-helios-line bg-helios-base px-2 py-1 text-sm text-helios-text placeholder-helios-dim focus:outline-none focus:ring-1 focus:ring-asu-gold"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="rounded px-3 py-1 text-xs text-helios-dim hover:bg-helios-line disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSubmit(null)}
            disabled={loading}
            className="rounded border border-helios-line px-3 py-1 text-xs text-helios-text hover:bg-helios-line disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Skip
          </button>
          <button
            type="submit"
            disabled={loading}
            className="rounded bg-green-700 px-3 py-1 text-xs text-white hover:bg-green-600 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Submit
          </button>
        </div>
      </form>
    </div>
  );
}

interface GetLatestButtonProps {
  fileId: FileId;
  fileName: string;
  folderId: FolderId | null;
  latestSha: string | null;
  vaultRoot: string | null;
  folders: Folder[];
  /** Active vault id — records a successful into-vault download in the ledger. */
  vaultId?: string | null;
  onDone?: () => void;
  /** The local copy differs from the vault (unsaved edits). Get Latest then
   *  asks before overwriting — it used to clobber local work silently, unlike
   *  Get Version / bulk download which already guard this. */
  localModified?: boolean;
  /** False: a vault folder is set and its scan has not landed (see ActionProps). */
  scanReady?: boolean;
  /** Whether the scan gave a copy for this row. False with something at the
   *  path means it could not be read, so what it holds is not known. */
  localSeen?: boolean;
  /**
   * Visual + behavioral variant.
   *
   *  - "auto"   (default) — classic "Get Latest". Requires `vaultRoot`; writes
   *    straight to the local vault path. Hidden if there's no vault folder
   *    configured (auto-sync would have handled it anyway).
   *  - "manual" — explicit user-driven download. If `vaultRoot` is set we
   *    still write to the canonical path. If not, we prompt the user with a
   *    system save dialog so they can choose where the bytes land. Button
   *    label switches to "Download" to match the manual-mode mental model.
   */
  variant?: "auto" | "manual";
}

export function GetLatestButton({
  fileId: _fileId,
  fileName,
  folderId,
  latestSha,
  vaultRoot,
  folders,
  vaultId,
  onDone,
  variant = "auto",
  localModified = false,
  scanReady,
  localSeen,
}: GetLatestButtonProps) {
  const get = useGetFile();
  const [confirming, setConfirming] = useState(false);
  // Without a version sha we can't download anything — keep the row clean.
  if (!latestSha) return null;
  // Auto-mode keeps its original "needs a vault folder" gate. Manual mode
  // works with or without a vault folder (it falls back to save dialog).
  if (variant === "auto" && !vaultRoot) return null;

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    // Not scanned yet: `localModified` cannot be known, so nothing is overwritten.
    if (vaultRoot && scanReady === false) {
      toast(STILL_SCANNING, "info");
      return;
    }
    if (vaultRoot && localModified) {
      setConfirming(true);
      return;
    }
    void doGet();
  }

  async function doGet() {
    setConfirming(false);
    let r;
    if (vaultRoot) {
      const ctx = { vaultRoot, folderId, fileName, folders, vaultId };
      const dest = localTarget(ctx);
      // Taken now and asked again right before the bytes land: a save in between stays.
      const hold = dest ? await holdStill(dest) : undefined;
      if (dest && (hold === null || (localSeen === false && (await unknownAt(dest, latestSha))))) {
        toast(`Couldn't download ${fileName}. ${UNREADABLE_HERE}`, "error");
        return;
      }
      r = await get.toVault(ctx, latestSha!, hold ?? undefined);
      if (r.kind === "no-path") {
        // Folder snapshot doesn't resolve this file's folder yet — writing to
        // the collapsed root path would strand (or overwrite) a root file.
        toast("Folder list is still refreshing — try again in a moment.");
        return;
      }
    } else {
      // No vault folder configured + manual mode → ask the user where to put
      // it. Default the suggested filename so the dialog is one click for the
      // common case.
      const picked = await saveFileDialog({ defaultPath: fileName });
      if (!picked || typeof picked !== "string") return;
      r = await get.toPath(latestSha!, picked);
    }
    if (r.kind === "done") {
      toast(`Downloaded ${fileName}`);
      onDone?.();
    } else {
      toast(`Couldn't download ${fileName}`, "error");
    }
  }

  // Failures used to be silent — click, "…" flash, nothing. Surface the
  // error message via title so a hover tells the user what went wrong;
  // also tint the button red so it's obvious the action didn't take.
  const err = get.error?.message ?? null;
  const isManual = variant === "manual";
  const idleLabel = isManual ? "Download" : "Get Latest";
  const title = err
    ? `Download failed: ${err}`
    : isManual
      ? (vaultRoot
          ? "Download latest version to local vault folder"
          : "Choose where to save the latest version")
      : "Download latest version to local vault folder";
  return (
    <>
    <button
      type="button"
      onClick={handleClick}
      disabled={get.loading}
      className={
        "whitespace-nowrap rounded border px-2 py-0.5 text-xs disabled:opacity-50 " +
        (err
          ? "border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
          : "border-helios-line text-helios-text hover:bg-helios-line")
      }
      title={title}
    >
      {get.loading ? "…" : err ? "Retry" : idleLabel}
    </button>
    {confirming && (
      // The dialog renders inside the file row; stop its clicks (backdrop,
      // Cancel) bubbling into the row's select handler.
      <span onClick={(e) => e.stopPropagation()}>
      <ConfirmDialog
        title={`Overwrite your changes to ${fileName}?`}
        body={`Your local copy of ${fileName} has changes that aren't checked in. Getting the latest version replaces it and those changes are lost. To keep them, check the file in instead.`}
        confirmLabel="Discard my changes"
        confirmTone="danger"
        cancelLabel="Keep my copy"
        onConfirm={() => { void doGet(); }}
        onClose={() => setConfirming(false)}
      />
      </span>
    )}
    </>
  );
}

interface GetVersionButtonProps {
  version: Version;
  fileName: string;
  folderId: FolderId | null;
  vaultRoot: string | null;
  folders: Folder[];
  onDone?: () => void;
  /** With it the ledger knows which version the copy is, so it is never taken for an edit. */
  vaultId?: string | null;
}

/**
 * SW-PDM "Get Version": download a SPECIFIC (usually older) version of a file
 * to the local working copy. Non-destructive to vault history — it does NOT
 * check the file out, acquire a lock, or create a new version; it only
 * retrieves the chosen version's bytes (every version carries its own sha256).
 *
 *  - With a vault folder configured we write to the canonical local path. That
 *    OVERWRITES the local working copy (and would discard local edits if the
 *    file is checked out), so we confirm first, then leave the copy read-only —
 *    it's a non-checked-out copy in the real-vault model.
 *  - Without a vault folder we prompt a save dialog so the user chooses where
 *    the bytes land, and never touch the read-only bit on a path of their own.
 */
export function GetVersionButton({
  version, fileName, folderId, vaultRoot, folders, vaultId, onDone,
}: GetVersionButtonProps) {
  const get = useGetFile();
  const [confirming, setConfirming] = useState(false);
  // No content to fetch without a sha — keep the row clean.
  if (!version.sha256) return null;

  async function doGet() {
    if (vaultRoot) {
      // A version pulled into the vault folder is a non-checked-out copy →
      // read-only, and it IS what this computer now holds there (ledger).
      const r = await get.toVault({ vaultRoot, folderId, fileName, folders, vaultId }, version.sha256);
      if (r.kind === "no-path") toast("Folder list is still refreshing — try again in a moment.");
      else if (r.kind === "done") onDone?.();
      return;
    }
    // A user-chosen save path outside the vault is left untouched.
    const picked = await saveFileDialog({ defaultPath: fileName });
    if (!picked || typeof picked !== "string") return;
    const r = await get.toPath(version.sha256, picked);
    if (r.kind === "done") onDone?.();
  }

  async function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    // Into-vault overwrites the local working copy → confirm before discarding.
    // A save-dialog path is a fresh location the user picks, so go straight there.
    if (vaultRoot) setConfirming(true);
    else await doGet();
  }

  const err = get.error?.message ?? null;
  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={get.loading}
        title={
          err
            ? `Get version failed: ${err}`
            : `Download version ${version.version_num} to your local copy (read-only — does not check out or create a new version)`
        }
        className={
          "whitespace-nowrap rounded border px-2 py-0.5 text-xs disabled:opacity-50 " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
          (err
            ? "border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
            : "border-helios-line text-helios-text hover:bg-helios-line")
        }
      >
        {get.loading ? "…" : err ? "Retry" : "Get"}
      </button>
      {confirming && (
        <ConfirmDialog
          title={`Get version ${version.version_num}?`}
          body={`This replaces your local copy of ${fileName} with version ${version.version_num} and leaves it read-only. Any local changes will be discarded. It does not check the file out or create a new version.`}
          confirmLabel="Get this version"
          confirmTone="danger"
          cancelLabel="Cancel"
          onConfirm={() => { void doGet(); }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

interface RestoreVersionButtonProps {
  version: Version;
  fileId: FileId;
  fileName: string;
  folderId: FolderId | null;
  vaultRoot: string | null;
  folders: Folder[];
  vaultId?: string | null;
  onDone?: () => void;
  /** When set, the button is disabled and this is its tooltip. The restore RPC
   *  requires the caller's own active lock, so a caller that knows the user
   *  doesn't hold it passes the reason here instead of letting the click fail. */
  disabledReason?: string;
  /** What the scan read here. The disk must still hold that: the scan is paused
   *  while auto sync runs, so a save may be newer than it. */
  localSha?: string | null;
  /** Whether the scan gave a copy for this file. The restored bytes replace the
   *  working copy, so: false with something at the path means it could not be
   *  read and nothing is restored; left out means not known yet, and the
   *  question says that changes here would go. */
  localSeen?: boolean;
}

/**
 * SW-PDM "Rollback": make an old version the file's NEW LATEST. Server-side
 * it's a check-in of that version's content (requires the caller's active
 * lock, releases it on success, carries the data card + refs forward) — no
 * upload happens because the bucket already holds the bytes for that sha.
 * History is never destroyed: the previous latest stays as an older version.
 */
export function RestoreVersionButton({
  version, fileId, fileName, folderId, vaultRoot, folders, vaultId, onDone, disabledReason, localSeen, localSha,
}: RestoreVersionButtonProps) {
  const restore = useRestoreVersionFlow();
  const [confirming, setConfirming] = useState(false);
  if (!version.sha256) return null;

  async function doRestore() {
    const ctx = { fileId, vaultRoot, folderId, fileName, folders, vaultId };
    const dest = localTarget(ctx);
    // Taken before the server is asked: a save after this is seen right before
    // the restored bytes land, and the copy is then left as it is.
    const hold = dest ? await holdStill(dest) : undefined;
    if (dest && (hold === null || (localSeen === false && (await onDisk(dest))))) {
      toast(`Couldn't restore ${fileName}. ${UNREADABLE_HERE}`, "error");
      return;
    }
    if (dest && localSeen && localSha && !(await bytesAre(dest, localSha))) {
      toast(`Couldn't restore ${fileName}. Your copy on this computer changed since it was read, or it is open in another program. Try again in a moment.`, "error");
      return;
    }
    const restored = await restore.run(ctx, version.id, hold ?? undefined);
    if (!restored) return;
    onDone?.();
  }

  const err = restore.error?.message ?? null;
  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setConfirming(true); }}
        disabled={restore.loading || !!disabledReason}
        title={
          disabledReason
            ? disabledReason
            : err
            ? `Restore failed: ${err}`
            : `Make version ${version.version_num} the new latest (requires the file to be checked out by you; checks it back in with this version's content)`
        }
        className={
          "whitespace-nowrap rounded border px-2 py-0.5 text-xs disabled:opacity-50 " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
          (err
            ? "border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
            : "border-asu-gold/50 text-asu-gold hover:bg-asu-gold/10")
        }
      >
        {restore.loading ? "…" : err ? "Retry" : "Restore"}
      </button>
      {confirming && (
        <ConfirmDialog
          title={`Restore version ${version.version_num}?`}
          body={`This checks ${fileName} back in with version ${version.version_num}'s content, making it the new latest version. Nothing is deleted: the current latest stays in history. Requires the file to be checked out by you; your checkout is released when it completes.${vaultRoot && localSeen === undefined ? " The copy on this computer has not been read yet: if it has changes that are not checked in, they are replaced." : ""}`}
          confirmLabel="Restore as latest"
          confirmTone="danger"
          cancelLabel="Cancel"
          onConfirm={() => { void doRestore(); }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function CancelButton({
  fileId, onDone, vaultRoot, folderId, fileName, folders, vaultId, latestSha, latestVersionId, localFile,
}: ActionProps & {
  /** The file row's latest_version_id. When provided it (not latestSha) decides
   *  "never-checked-in draft": the embedded latest row can be briefly null on a
   *  published file, and the draft path soft-deletes the file. */
  latestVersionId?: string | null;
}) {
  const undo = useUndoCheckOut();
  const [confirming, setConfirming] = useState(false);
  // The lock release and the restore are two steps; if the restore fails the
  // lock is ALREADY released — "Retry" must only re-run the restore, never
  // call releaseLock again (it would error and mask the real state).
  const [released, setReleased] = useState(false);
  // Never-checked-in draft: there is no vaulted version to restore. Undo
  // check-out then means "discard the draft" (SW PDM: an added-but-never-
  // checked-in file doesn't exist for anyone else) — soft-delete the row
  // (which releases the lock server-side); the deleted-file reaper removes
  // the local copy.
  const isDraft = latestVersionId !== undefined ? latestVersionId === null : !latestSha;

  const target = { fileId, vaultRoot, folderId, fileName, folders, vaultId, latestSha, localFile };

  async function doDiscardDraft() {
    if (!(await undo.discardDraft(target))) return;
    toast(`Discarded draft ${fileName ?? ""}`.trimEnd(), "info");
    onDone?.();
  }

  async function doRelease() {
    const r = await undo.run(target, { released, onReleased: () => setReleased(true) });
    // Not released, or released and not restored: `undo.error` says which, and
    // Retry re-runs only what is left. Never signal success.
    if (r.kind === "not-released" || r.kind === "not-restored") return;
    if (r.kind === "released-only") {
      toast(`Released ${fileName ?? "file"}. Its latest version isn't loaded yet, so the local copy was left as is.`, "info");
    } else {
      toast(`Undid check-out of ${fileName ?? "file"}`, "info");
    }
    onDone?.();
  }

  // Surface the release error like GetLatestButton — a silent no-op left the
  // user wondering whether the lock was actually released. A failed RESTORE
  // (lock already released) and a failed draft-discard surface the same way.
  const err = undo.error;
  return (
    <>
      <button
        type="button"
        // Undo check-out is destructive in the real-vault model: releasing the
        // lock lets auto-sync restore the latest version, discarding any local
        // edits. Confirm before doing it (in-app dialog — window.confirm is a
        // no-op in the Tauri webview).
        onClick={(e) => { e.stopPropagation(); setConfirming(true); }}
        disabled={undo.loading}
        title={
          err
            ? `Cancel check-out failed: ${err}`
            : isDraft
              ? "Discard draft: remove this never-checked-in file from the vault (and your local copy)"
              : "Undo check-out: discard local changes and restore the latest version"
        }
        className={
          "ml-1 rounded px-2 py-0.5 text-xs disabled:opacity-50 " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
          (err
            ? "border border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
            : "bg-helios-line text-white hover:brightness-110")
        }
      >
        {undo.loading ? "…" : err ? "Retry" : "Cancel"}
      </button>
      {confirming && (
        <ConfirmDialog
          title={isDraft ? "Discard draft?" : "Undo check-out?"}
          body={
            isDraft
              ? "This file has never been checked in. Discarding removes it from the vault and deletes your local copy — there is no version to restore."
              : "This releases your lock and restores the latest vaulted version. Any local changes you made to this file will be discarded."
          }
          confirmLabel={isDraft ? "Discard draft" : "Discard & undo"}
          confirmTone="danger"
          cancelLabel="Keep editing"
          onConfirm={() => { void (isDraft ? doDiscardDraft() : doRelease()); }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
