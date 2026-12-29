import { useEffect, useState } from "react";
import { useUser } from "@helios/auth";
import { useVersions } from "../data/useVersions";
import { VersionList } from "../components/VersionList";
import { GetVersionButton, RestoreVersionButton } from "../components/RowActions";
import { ReferencesPanel } from "../components/ReferencesPanel";
import { PropertiesPanel } from "../components/PropertiesPanel";
import { BomPanel } from "../components/BomPanel";
import { WatchToggleButton } from "../components/WatchToggleButton";
import { SwFileFacts } from "../components/SwFileFacts";
import { useSetRevision } from "../data/useSetRevision";
import { useVaultBom } from "../data/useVaultBom";
import { toast } from "../data/toast";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { usePeopleNames } from "../data/usePeopleNames";
import type { FileId, FolderId, Folder, VaultFile, VaultId, Version } from "../data/types";

interface Props {
  fileId: FileId | null;
  /** The files in the current scope, used to resolve the selected file's name
   *  for the header and to detect a stale selection (a file that was deleted
   *  by another user since it was selected). Optional for callers that don't
   *  have the list handy — the header then falls back to a generic title. */
  files?: VaultFile[];
  /** Per-vault local working folder + the vault's folder tree. When provided,
   *  each version row gets a "Get this version" action (SW-PDM Get Version).
   *  Omitted by callers without a vault folder context — the panel is then
   *  view-only history (no Get action). */
  vaultRoot?: string | null;
  folders?: Folder[];
  /** Whether the current user may edit (editor/admin/owner). Gates the
   *  "Set Revision" action — viewers don't see it. */
  canEdit?: boolean;
  /** Whether the current user holds this file's checkout. Restore Version is a
   *  check-in server-side and needs the caller's own lock, so when this is
   *  explicitly false the Restore action is disabled with a hint instead of
   *  failing on click. Omitted = unknown, left enabled. */
  heldByMe?: boolean;
  /** Active vault id — required to load the BOM graph for assembly files. */
  vaultId?: VaultId | null;
  /** Watch/unwatch callbacks from useWatchedFiles — when provided the panel
   *  header shows a star toggle button. */
  isWatched?: boolean;
  onToggleWatch?: (fileId: FileId) => void;
  /** The copy on this computer, when the scan found one. */
  localFile?: { absolutePath: string; sha256: string } | null;
  /** True once the local scan has landed, so no `localFile` means no copy.
   *  Left out or false: not known (Restore then says changes here would go). */
  scanReady?: boolean;
}

export function FileDetailPanel({ localFile, scanReady, fileId, files, vaultRoot, folders, canEdit, heldByMe, vaultId, isWatched, onToggleWatch }: Props) {
  if (!fileId) {
    // The placeholder is hidden on narrow windows (it carries no content and
    // the space matters more — SQUEEZE). BrowseScreen's DetailPane does that,
    // since it owns the pane's width.
    return (
      <aside className="flex h-full w-full items-center justify-center border-l border-helios-line bg-helios-base p-4 text-sm text-helios-dim">
        Select a file to see its history.
      </aside>
    );
  }
  // When we have the file list, resolve the selected file. `undefined` means
  // it's no longer present (deleted elsewhere); `null`/missing list means we
  // simply don't know the name.
  const selected = files?.find((f) => f.id === fileId);
  const fileMissing = files !== undefined && selected === undefined;

  if (fileMissing) {
    return (
      <aside className="flex h-full w-full flex-col border-l border-helios-line bg-helios-base">
        <header className="border-b border-helios-line px-3 py-2 text-xs uppercase tracking-wider text-helios-dim">
          History
        </header>
        <div className="flex-1 overflow-auto p-3 text-sm text-helios-dim">
          This file is no longer available — it may have been deleted. Pick another file.
        </div>
      </aside>
    );
  }

  return (
    <FileDetailLoader
      fileId={fileId}
      fileName={selected?.name ?? null}
      folderId={selected?.folder_id ?? null}
      vaultRoot={vaultRoot ?? null}
      folders={folders ?? []}
      canEdit={canEdit ?? false}
      heldByMe={heldByMe}
      vaultId={vaultId ?? null}
      isWatched={isWatched}
      onToggleWatch={onToggleWatch}
      localFile={localFile ?? null}
      scanReady={scanReady === true}
      latestSha={selected?.latest?.sha256 ?? null}
    />
  );
}

/** True when the file name looks like a SolidWorks assembly. */
function isAssembly(name: string | null): boolean {
  return !!name && /\.sldasm$/i.test(name);
}

function FileDetailLoader({
  fileId, fileName, folderId, vaultRoot, folders, canEdit, heldByMe, vaultId, isWatched, onToggleWatch, localFile, scanReady, latestSha,
}: {
  fileId: FileId;
  fileName: string | null;
  folderId: FolderId | null;
  vaultRoot: string | null;
  folders: Folder[];
  canEdit: boolean;
  heldByMe?: boolean;
  vaultId: VaultId | null;
  isWatched?: boolean;
  onToggleWatch?: (fileId: FileId) => void;
  localFile: { absolutePath: string; sha256: string } | null;
  scanReady: boolean;
  latestSha: string | null;
}) {
  const [showBom, setShowBom] = useState(false);
  // Reset the BOM panel whenever the selected file changes so opening the BOM
  // for assembly A then selecting file B doesn't leave the BOM panel showing
  // for B (MED defect).
  useEffect(() => { setShowBom(false); }, [fileId]);
  const { data, loading, error, refetch } = useVersions(fileId);
  // Author names for the version rows (org directory; cached per session).
  const nameById = usePeopleNames();
  const user = useUser();
  const setRevision = useSetRevision();
  // Load BOM graph only when the file is an assembly and the user opened the panel.
  const bomResult = useVaultBom(showBom && vaultId ? vaultId : undefined);
  // Set Revision is permanent on the version, so it asks first (it used to
  // fire on a single click with no preview and no feedback).
  const [confirmRevision, setConfirmRevision] = useState(false);
  async function handleSetRevision() {
    const ok = await setRevision.run(fileId);
    if (ok) {
      toast(`Stamped a new revision on v${data?.[0]?.version_num ?? "latest"}`);
      refetch();
    }
  }
  // Only offer per-version actions when we know the file's name (needed to
  // compute the local destination / save-dialog default). "Restore" (SW-PDM
  // rollback) appears for editors on every NON-latest row — restoring the
  // latest is a no-op; useVersions orders descending, so data[0] is latest.
  const latestId = data?.[0]?.id ?? null;
  // Restore writes the old version over the working copy. Edits in a checked-out
  // copy were never a version, so they would be gone with nothing in history.
  const newestSha = data?.[0]?.sha256 ?? latestSha;
  const editedHere = !!localFile && !!newestSha && localFile.sha256.toLowerCase() !== newestSha.toLowerCase();
  const restoreBlocked =
    heldByMe === false
      ? "Check the file out first: restoring a version checks it in with that version's content"
      : editedHere
        ? "Your copy on this computer has changes that are not checked in, and restoring would replace them. Check it in first, or undo the check-out to discard them."
        : undefined;
  const renderActions = fileName
    ? (v: Version) => (
        <span className="flex items-center gap-1">
          {canEdit && v.id !== latestId && (
            <RestoreVersionButton
              version={v}
              fileId={fileId}
              fileName={fileName}
              folderId={folderId}
              vaultRoot={vaultRoot}
              folders={folders}
              vaultId={vaultId}
              disabledReason={restoreBlocked}
              localSeen={scanReady ? !!localFile : undefined}
              localSha={localFile?.sha256 ?? null}
              onDone={refetch}
            />
          )}
          <GetVersionButton
            version={v}
            fileName={fileName}
            folderId={folderId}
            vaultRoot={vaultRoot}
            folders={folders}
            vaultId={vaultId}
          />
        </span>
      )
    : undefined;
  // When BOM panel is open but the graph failed to load, surface the error
  // with retry/dismiss instead of silently hanging on "Loading BOM…"
  // (useVaultBom sets data=null on error, so the loaded-panel branch below
  // never fires). Mirrors the version-history error path further down.
  if (showBom && bomResult.error) {
    return (
      <aside className="flex h-full w-full flex-col border-l border-helios-line bg-helios-base">
        <header className="flex items-center justify-between border-b border-helios-line px-3 py-2 text-xs uppercase tracking-wider text-helios-dim">
          <span>Bill of Materials</span>
          <button
            type="button"
            onClick={() => setShowBom(false)}
            className="rounded border border-helios-line px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Close
          </button>
        </header>
        <div className="flex-1 overflow-auto p-3">
          <div className="text-sm text-[#EF5350]">Couldn't load the BOM: {bomResult.error.message}</div>
          <button
            type="button"
            onClick={() => bomResult.refetch()}
            disabled={bomResult.loading}
            className="mt-2 rounded border border-helios-line px-2 py-0.5 text-xs text-helios-text hover:bg-helios-line disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            {bomResult.loading ? "Loading BOM…" : "Retry"}
          </button>
        </div>
      </aside>
    );
  }
  // When BOM panel is open and graph is loaded, show BomPanel full-pane.
  if (showBom && bomResult.data && fileName) {
    return (
      <aside className="flex h-full w-full flex-col border-l border-helios-line bg-helios-base">
        <BomPanel
          fileId={fileId}
          fileName={fileName}
          graph={bomResult.data}
          onClose={() => setShowBom(false)}
        />
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-full flex-col border-l border-helios-line bg-helios-base">
      <header className="border-b border-helios-line px-3 py-2 text-xs uppercase tracking-wider text-helios-dim">
        {/* Show the file's name so a stale empty-history selection is
            distinguishable from a real file that simply has no versions. */}
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            {fileName ? (
              <span className="block truncate text-helios-text" title={fileName}>{fileName}</span>
            ) : (
              "History"
            )}
            {fileName && <span className="mt-0.5 block text-[10px] normal-case tracking-normal text-helios-dim">History</span>}
          </div>
          {/* Watch toggle — available whenever we have the file's id. */}
          {onToggleWatch && (
            <WatchToggleButton
              fileId={fileId}
              isWatched={isWatched ?? false}
              onToggle={onToggleWatch}
            />
          )}
        </div>
      </header>
      {fileName && <SwFileFacts key={fileId} name={fileName} path={localFile?.absolutePath ?? null} sha={localFile?.sha256 ?? latestSha} />}
      {/* Set Revision (SW-PDM): stamp the next numeric revision onto the latest
          version. Editor+ only; the RPC enforces perms regardless. */}
      {canEdit && data && data.length > 0 && (
        <div className="flex items-center justify-end border-b border-helios-line px-3 py-1.5">
          <button
            type="button"
            onClick={() => setConfirmRevision(true)}
            disabled={setRevision.loading}
            title={setRevision.error ? `Set revision failed: ${setRevision.error.message}` : "Stamp the next revision number on the latest version"}
            className={
              "rounded border px-2 py-0.5 text-xs disabled:opacity-50 " +
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
              (setRevision.error
                ? "border-[#EF5350] bg-[#EF5350]/10 text-[#EF5350] hover:bg-[#EF5350]/20"
                : "border-helios-line text-helios-text hover:bg-helios-line")
            }
          >
            {setRevision.loading ? "…" : setRevision.error ? "Retry Set Revision" : "Set Revision"}
          </button>
          {confirmRevision && (
            <ConfirmDialog
              title={`Set a revision on v${data[0]?.version_num ?? ""}?`}
              body={`This stamps the next revision number on the latest version of ${fileName ?? "this file"}. Revisions mark a released state, and Helios has no way to remove one.`}
              confirmLabel="Set Revision"
              // "danger" focuses Cancel on open, so a stray Enter can't stamp a
              // permanent revision.
              confirmTone="danger"
              cancelLabel="Cancel"
              onConfirm={() => { void handleSetRevision(); }}
              onClose={() => setConfirmRevision(false)}
            />
          )}
        </div>
      )}
      {/* BOM button — only for .sldasm files with a vaultId available */}
      {isAssembly(fileName) && vaultId && (
        <div className="flex items-center justify-end border-b border-helios-line px-3 py-1.5">
          <button
            type="button"
            onClick={() => setShowBom(true)}
            disabled={showBom && bomResult.loading}
            title="View Bill of Materials for this assembly"
            className={
              "rounded border px-2 py-0.5 text-xs disabled:opacity-50 " +
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold " +
              "border-helios-line text-helios-text hover:bg-helios-line"
            }
          >
            {showBom && bomResult.loading ? "Loading BOM…" : "View BOM"}
          </button>
        </div>
      )}
      {/* One unified scroll for history + data card + references, so a tall
          card (lots of properties) scrolls instead of crushing the version
          list. */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-3 text-sm text-helios-dim">Loading…</div>
        ) : error ? (
          <div className="p-3 text-sm text-[#EF5350]">{error.message}</div>
        ) : !data || data.length === 0 ? (
          <div className="p-3 text-sm text-helios-dim">No versions yet.</div>
        ) : (
          <>
            <VersionList
              versions={data}
              renderActions={renderActions}
              nameById={nameById}
              currentUserId={user?.id ?? null}
            />
            {/* SolidWorks data card + assembly references for the latest version. */}
            <PropertiesPanel
              version={data[0] ?? null}
              fileName={fileName}
              folderId={folderId}
              vaultRoot={vaultRoot}
              folders={folders}
              localSha={localFile?.sha256 ?? null}
            />
            <ReferencesPanel versionId={data[0]?.id ?? null} fileId={fileId} />
          </>
        )}
      </div>
    </aside>
  );
}
