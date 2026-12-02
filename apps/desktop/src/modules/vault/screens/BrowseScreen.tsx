import { folderLeftOut } from "../data/leave-out";
import { LeftOutBar, LeftOutIcon } from "../components/LeftOutMark";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { useSupabaseClient } from "@helios/auth";
import { FILE_MANAGER } from "../../../lib/platform";
import { useCreateFolder } from "../data/useCreateFolder";
import { useDeleteFolder } from "../data/useDeleteFolder";
import { useDeleteFile } from "../data/useDeleteFile";
import { useVaultDropImport } from "../data/useVaultDropImport";
import { folderPath, isDescendantOf, nearestLiveAncestor, selectionAfterPartialDelete } from "../data/folder-paths";
import * as diskGuard from "../data/disk-guard";
import { beginDrag, noteRunningYear, type DragFile } from "../data/drag-out";
import { IS_WINDOWS } from "../../../lib/platform";
import { matchLocal } from "../data/local-match";
import { moveAsk, moveInTurn, movedText } from "../data/move-files";
import { revealInExplorer } from "../data/reveal";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { useCreateFile } from "../data/useCreateFile";
import { useFolderHistory } from "../data/useFolderHistory";
import { ManualDownloadAll } from "../components/ManualDownloadAll";
import { useBulkDownload } from "../data/useBulkDownload";
import { BulkDownloadModal } from "../components/BulkDownloadModal";
import { TreeContextMenu, type MenuAction } from "../components/TreeContextMenu";
import type { TreeContextTarget, TreeSelection } from "../components/FolderTree";
import { emptyTreeSelection } from "../components/FolderTree";
import { useFolderFiles } from "../data/vault-files-context";
import { useVaultSession } from "../data/useVaultSession";
import { descendantFolderIds, fileCountByFolder, filesUnder } from "../data/folder-scope";
import { duplicateProblem, fileTypeProblem, nameProblem } from "../data/name-rules";
import { useAutoSync } from "../data/useAutoSync";
import { useModuleLive } from "../../../shell/module-activity";
import { ANSYS_SOLVER_OUTPUT_NOTE } from "../data/ansys-solver-output";
import { friendlyPgError, type PgErrorContext } from "../data/pg-errors";
import { FolderTree } from "../components/FolderTree";
import { FileTable } from "../components/FileTable";
import { BulkActionBar } from "../components/BulkActionBar";
import { FolderBatchDialog, type FolderBatchOp } from "../components/FolderBatchDialog";
import { UnmatchedFilesBanner } from "../components/UnmatchedFilesBanner";
import { AutoAddBanner } from "../components/AutoAddBanner";
import { VaultWarningBanner } from "../components/VaultWarningBanner";
import { SolverOutputNotice } from "../components/SolverOutputNotice";
import { LocalDeleteBanner } from "../components/LocalDeleteBanner";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { VaultSearch } from "../components/VaultSearch";
import { useVaultProperties } from "../data/useVaultProperties";
import { SkeletonRows, SkeletonTree } from "../components/Skeleton";
import { RecentActivity } from "../components/RecentActivity";
import { useMoveFile } from "../data/useMoveFile";
import { toast } from "../data/toast";
import { fetchWhereUsed } from "../data/useReferences";
import { whereUsedWarning } from "../data/whereUsedWarning";
import { FileDetailPanel } from "./FileDetailPanel";
import { SwChangesBanner } from "../components/SwChangesBanner";
import { canOpenInSw, openPart } from "../components/SwFileFacts";
import { useReadSwYears } from "../data/useSwYears";
import { byType } from "../data/type-order";
import { DetailPane, DetailPaneToggle, useDetailPaneLayout } from "../components/DetailPane";
import { useWatchedFilesContext } from "../data/WatchedFilesContext";
import type { FileId, FolderId, UserId, VaultFile, Version } from "../data/types";

export function BrowseScreen() {
  // Vault is kept mounted by the Shell when the user switches modules. While it
  // isn't the module on screen (or the window is hidden) the periodic disk walk
  // and the Supabase change-probe stand down — the filesystem WATCHER stays on
  // so background auto-sync still reacts to a SOLIDWORKS save.
  const live = useModuleLive();
  const {
    user, vault, vaultId, vaults, vaultsLoading,
    perms: { isAdmin, canEdit, isVaultAdmin },
    folders, foldersLoading, foldersError, refetchFolders,
    locks, locksError, refetchLocks,
    heliosRoot, vaultFolderPath, setHeliosRoot, vaultArchived, downloadMode, autoSyncEnabled, leaveOut, setSyncBusy,
    localFiles, rootMissing, openInSw, rescan,
    allFiles, allFilesError, refetchAllFiles, refreshFolder, refreshIds,
    refetchDeleted, refetchDeletedFolders,
    peopleNames, holderEmailById,
    unmatched, blockedSolverOutput, autoAdd, refetchAfterAdd,
    versionsByFileId,
  } = useVaultSession({ live });
  const supabase = useSupabaseClient();

  // Watch set — consume the single instance owned by VaultHome (via context).
  // Previously a second independent useWatchedFiles call here caused the
  // notification feed to miss toggles made in FileDetailPanel (HIGH defect).
  const { isWatched, toggle: toggleWatch } = useWatchedFilesContext();

  // Folder navigation keeps a back/forward history (mouse thumb buttons,
  // Alt+←/→ and the arrows by the breadcrumbs), like File Explorer.
  const liveFolderIds = useMemo(
    () => (folders ? new Set<string>(folders.map((f) => f.id)) : undefined),
    [folders],
  );
  // Root element of this screen. The drop-import listeners attach HERE, not on
  // window, so they go inert when the Shell hides the Vault module; the folder
  // history uses it the same way (hidden modules stay mounted, so "showing"
  // means "laid out").
  const browseRootRef = useRef<HTMLDivElement | null>(null);
  const isBrowseVisible = useCallback(() => browseRootRef.current?.offsetParent != null, []);
  const folderNav = useFolderHistory({ isVisible: isBrowseVisible, liveFolderIds });
  const { current: selectedFolder, navigate: setSelectedFolder, reset: resetFolderNav } = folderNav;
  const detailPane = useDetailPaneLayout();

  const [selectedFile, setSelectedFile] = useState<FileId | null>(null);
  const [selected, setSelected] = useState<Set<FileId>>(new Set());

  // Reset folder/file selection on vault switch so we don't show a SDM27 folder
  // tree but a SDM26 file open in the side panel.
  useEffect(() => {
    resetFolderNav();
    setSelectedFile(null);
    setSelected(new Set());
  }, [vaultId, resetFolderNav]);

  // Clear the checkbox multi-selection whenever the effective folder context
  // changes — selecting a different folder shows a different file list, so a
  // stale selection set (ids from the previous folder) is meaningless. Driving
  // this off the folder id rather than the tree's onSelect callback means it
  // fires only on a real folder change, never on file-leaf navigation within
  // the same folder.
  useEffect(() => {
    setSelected(new Set());
  }, [selectedFolder]);

  // "Re-read the folder the user is looking at." Replaces the old
  // refetchFiles() at call sites that only needed the current folder back from
  // the server; call sites that already refetch the whole catalog don't need it.
  const refreshFolderView = useCallback(() => {
    refreshFolder(selectedFolder);
  }, [refreshFolder, selectedFolder]);
  // Property map for search (lazy, loads once per vault). When null (loading)
  // VaultSearch falls back to filename-only matching — no errors.
  const vaultPropertiesMap = useVaultProperties(vaultId ?? undefined, allFiles);

  // The current folder view (selectedFolder === null means the VAULT ROOT, not
  // "nothing selected") derived from the shared catalog. Folder navigation is
  // therefore instant and free — no query at all — and the rows can never
  // reshuffle when a second, differently-ordered result lands, which is what
  // the old per-folder query did.
  const folderFiles = useFolderFiles(selectedFolder);
  // Assemblies, parts, drawings, other CAD, then the rest.
  const files = useMemo(() => (folderFiles ? [...folderFiles].sort(byType) : folderFiles), [folderFiles]);

  // The "Download all" button operates on every file underneath the current
  // view recursively — i.e. picking Brakes downloads every file in Brakes
  // and every subfolder of Brakes, not just the 4 SLDPRTs directly inside.
  // At the vault root this expands to every file in the whole vault.
  // "Download everything" skips what is left out; a selection or a context menu does not.
  const vaultToDownload = useMemo(() => (leaveOut ? (allFiles ?? []).filter((f) => !leaveOut(f)) : allFiles ?? []), [allFiles, leaveOut]);
  const leftHere = folderLeftOut(leaveOut, selectedFolder);
  const leftOutCount = (allFiles?.length ?? 0) - vaultToDownload.length;
  const filesToDownloadAll = useMemo(
    () => filesUnder(selectedFolder, allFiles ?? [], folders ?? []),
    [selectedFolder, allFiles, folders],
  );
  // In a left out folder: what is not here, or is here as an older clean copy. Edited copies are not touched.
  const leftHereMissing = useMemo(
    () => (!leftHere ? [] : filesToDownloadAll.filter((f) => {
      if (!f.latest_version_id) return false;
      const m = matchLocal(f, localFiles ?? null, versionsByFileId, folders ?? []);
      return m.status === "vault-only" || m.status === "no-folder" || (m.status === "modified" && m.local?.readonly === true);
    })),
    [leftHere, filesToDownloadAll, localFiles, versionsByFileId, folders],
  );

  // File-area error/loading state (H1). Every file row now comes from the one
  // catalog query, so a failure there blocks the table wherever the user is.
  // The locks query feeds the per-row status pills — a failure there doesn't
  // blank the list but must not be swallowed, so we fold both into one banner
  // with a single retry rather than leaving either on a permanent spinner.
  const fileAreaError = allFilesError ?? locksError;
  const fileAreaErrorCtx: PgErrorContext = allFilesError ? "file" : "lock";
  // Loading is "we have NOTHING to show" — only the first load of a vault,
  // never ordinary folder-to-folder navigation.
  const fileListLoading = files === null;
  const retryFileArea = useCallback(() => {
    refetchAllFiles();
    refetchLocks();
  }, [refetchAllFiles, refetchLocks]);

  // Background auto-sync lives inside <VaultSyncSection> so its rapid status
  // updates (one per file start + one per file end) re-render only that
  // subtree, never BrowseScreen / FolderTree / FileTable. Busy state and
  // completion are forwarded back up via callbacks for the rescan-pause and
  // refetch wiring.
  const onAutoSyncComplete = useCallback(() => { rescan(); }, [rescan]);
  const onAutoSyncBusy = useCallback((b: boolean) => setSyncBusy(b), [setSyncBusy]);

  // Multi-select in the tree (shift / cmd click + drag marquee) + right-click
  // context menu. The bulk-download hook is shared with ManualDownloadAll's
  // button so the progress UI is identical regardless of trigger.
  const [treeSelection, setTreeSelection] = useState<TreeSelection>(emptyTreeSelection());
  useEffect(() => { setTreeSelection(emptyTreeSelection()); }, [vaultId]);
  // Escape clears the tree selection from anywhere in the Vault module — but
  // NOT when a modal/dialog is open. Otherwise pressing Escape to dismiss the
  // check-in comment box, a confirm dialog, or the new-folder prompt would also
  // wipe the tree multi-selection underneath (the modals live on `window` too,
  // and not all of them stopImmediatePropagation). Guarding on an open
  // [role="dialog"] makes this robust regardless of each modal's Esc handling.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]')) return;
      setTreeSelection(emptyTreeSelection());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Flatten tree selection to a concrete file list — folders contribute
  // every descendant file recursively, de-duped with directly-selected files.
  const selectedFiles = useMemo(() => {
    const all = allFiles ?? [];
    if (treeSelection.files.size === 0 && treeSelection.folders.size === 0) return [];
    const wanted = descendantFolderIds(treeSelection.folders, folders ?? []);
    return all.filter((f) => treeSelection.files.has(f.id) || (f.folder_id !== null && wanted.has(f.folder_id)));
  }, [treeSelection, allFiles, folders]);

  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: TreeContextTarget } | null>(null);
  // Folder-level check-out / check-in dialog (toolbar button or right-click).
  const [folderBatch, setFolderBatch] = useState<{
    op: FolderBatchOp;
    scope: React.ComponentProps<typeof FolderBatchDialog>["scope"];
    /** Selection scope only: the picked file ids. */
    ids: FileId[];
  } | null>(null);
  // A vault switch must not leave a plan open over the other vault's files.
  useEffect(() => { setFolderBatch(null); }, [vaultId]);
  // The dialog's files are derived LIVE from the catalog (not frozen at click
  // time), so a rename, move or new check-in while the plan is open is seen.
  const folderBatchFiles = useMemo(() => {
    if (!folderBatch) return [];
    const all = allFiles ?? [];
    const sc = folderBatch.scope;
    if (sc.kind === "vault") return all;
    if (sc.kind === "selection") {
      const want = new Set(folderBatch.ids);
      return all.filter((f) => want.has(f.id));
    }
    return filesUnder(sc.folderId, all, folders ?? []);
  }, [folderBatch, allFiles, folders]);
  const bulk = useBulkDownload({
    heliosRoot,
    vaultName: vault?.name ?? null,
    vaultId: vaultId ?? null,
    folders: folders ?? [],
    versionsByFileId,
    onPickedRoot: setHeliosRoot,
    onDone: () => { refreshFolderView(); rescan(); },
  });
  function handleTreeContextMenu(target: TreeContextTarget, x: number, y: number) {
    setCtxMenu({ x, y, target });
  }
  /** Right-click on nothing in particular: the folder on show. A row, a button and a field keep theirs. */
  const [emptyMenu, setEmptyMenu] = useState<{ x: number; y: number } | null>(null);
  function handleEmptyContextMenu(e: React.MouseEvent) {
    if (e.defaultPrevented || (e.target as Element).closest('[data-row-kind], tr[role="button"], thead, button, a, input, textarea, select, [role="menu"], [role="dialog"]')) return;
    e.preventDefault();
    setCtxMenu(null);
    setEmptyMenu({ x: e.clientX, y: e.clientY });
  }

  function toggleOne(id: FileId) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      if (prev.size === (files?.length ?? 0)) return new Set();
      return new Set((files ?? []).map((f) => f.id));
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  const createFolder = useCreateFolder();
  const createFile = useCreateFile();
  const deleteFolder = useDeleteFolder();
  const deleteFile = useDeleteFile();

  // Right-click "New folder…" parents the new folder at the clicked folder
  // rather than the navigation selection. Set when opening the prompt from the
  // folder context menu; reset to null whenever the prompt closes so a later
  // toolbar "+ Folder" parents at `selectedFolder` as before.
  const [promptParent, setPromptParent] = useState<FolderId | null>(null);

  // Generic confirm dialog for destructive context-menu actions (delete folder
  // / delete files). Held as a render-prop bundle so one <ConfirmDialog> serves
  // every call site. `error` surfaces an RPC failure message inline afterward.
  const [confirm, setConfirm] = useState<
    | {
        title: string;
        body: string;
        confirmLabel: string;
        onConfirm: () => void | Promise<void>;
        // Optional where-used impact line, populated asynchronously after the
        // dialog is already open (so a slow/hung fetch never blocks the dialog
        // from appearing). null = nothing extra to show.
        whereUsedNote?: string | null;
      }
    | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Tauri's webview doesn't render window.prompt(), so we use an in-app modal.
  const [prompt, setPrompt] = useState<{ kind: "folder" | "file" } | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [promptError, setPromptError] = useState<string | null>(null);

  // Reset the right-click "New folder…" parent override whenever the prompt
  // closes, so a subsequent toolbar "+ Folder" parents at the navigation
  // selection rather than a stale clicked-folder id.
  useEffect(() => {
    if (!prompt) setPromptParent(null);
  }, [prompt]);

  async function handlePromptSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = promptValue.trim();
    if (!name || !vaultId || !prompt) return;
    setPromptError(null);
    const bad = nameProblem(name) ?? (prompt.kind === "file" ? fileTypeProblem(name) : null);
    if (bad) {
      setPromptError(bad);
      return;
    }
    // Friendly duplicate check BEFORE the RPC: the server's unique constraint
    // still backstops races.
    const parentForDup = prompt.kind === "folder" ? (promptParent ?? selectedFolder) : selectedFolder;
    const dup = duplicateProblem(prompt.kind, name, parentForDup, folders ?? [], allFiles ?? []);
    if (dup) {
      setPromptError(dup);
      return;
    }
    if (prompt.kind === "folder") {
      // A right-click "New folder…" sets promptParent to the clicked folder;
      // the toolbar button leaves it null → parent at the navigation selection.
      const parent = promptParent ?? selectedFolder;
      const r = await createFolder.run(vaultId, name, parent);
      if (r) {
        refetchFolders();
        setPrompt(null);
        setPromptValue("");
        toast(`Created folder ${name}`);
      } else if (createFolder.error) {
        setPromptError(createFolder.error.message);
      }
    } else {
      const r = await createFile.run(vaultId, selectedFolder, name);
      if (r) {
        refreshFolderView();
        setPrompt(null);
        setPromptValue("");
        toast(`Created ${name}`);
      } else if (createFile.error) {
        setPromptError(createFile.error.message);
      }
    }
  }

  function openPrompt(kind: "folder" | "file") {
    setPromptValue("");
    setPromptError(null);
    setPrompt({ kind });
  }

  function handleActionComplete(fileId?: FileId) {
    refetchLocks();
    // One row changed (check out, check in, cancel, get latest): re-read that
    // row. Each click used to pull every page of the vault's catalog.
    if (fileId) refreshIds([fileId]);
    // No id: the row itself went away (a discarded draft), so the whole list.
    else refetchAllFiles();
    rescan();
  }

  // Drag-and-drop import (T13). Active only for editors with an active vault.
  // The hook registers the OS drag-drop listener, exposes the hover-highlight
  // target for the tree, runs the sequential import, and reports per-item
  // results for the strip below. On batch completion it refreshes everything
  // (folders may have been created; files added as locked drafts) + rescans.
  // Unmount guard for the fire-and-forget single-file delete path.  The async
  // buildBody() fetches where-used references before opening the confirm dialog;
  // if the component unmounts while that fetch is in-flight the .then() callback
  // would still call setConfirm() on a dead component tree (MED defect).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const dropImport = useVaultDropImport({
    enabled: canEdit && !!vaultId,
    containerRef: browseRootRef,
    vaultId: vaultId ?? null,
    folders: folders ?? [],
    selectedFolder,
    vaultRoot: vaultFolderPath ?? null,
    onComplete: () => {
      refetchFolders();
      refetchAllFiles();
      refetchLocks();
      rescan();
    },
  });

  // Human name of the live drop target, for the full-pane drag overlay.
  const dropTargetName = useMemo(() => {
    const rootName = vault?.name ?? "vault root";
    const id = dropImport.hoverFolderId ?? (selectedFolder || "");
    if (id === "") return rootName;
    return (folders ?? []).find((f) => f.id === id)?.name ?? rootName;
  }, [dropImport.hoverFolderId, selectedFolder, folders, vault]);

  // Search / recent-activity pick: navigate to the file's folder + select it.
  const jumpToFile = useCallback((fileId: FileId, folderId: FolderId | null) => {
    setSelectedFolder(folderId);
    setSelectedFile(fileId);
  }, []);

  // Tree drag-to-move (vault admins — the files UPDATE policy is admin-only).
  const moveFile = useMoveFile();
  const moveLane = useRef<Promise<unknown>>(Promise.resolve());
  // What is true when a file's turn comes, not when it was dropped.
  const moveNow = useRef({ allFiles, locks, locksError, vaultId, vaultFolderPath, folders, user, holderEmailById, run: moveFile.run });
  moveNow.current = { allFiles, locks, locksError, vaultId, vaultFolderPath, folders, user, holderEmailById, run: moveFile.run };
  const handleMoveFiles = useCallback(
    (dropped: FileId[], targetFolderId: FolderId | null) => {
      if (!vaultId) return;
      const where =
        targetFolderId === null
          ? (vault?.name ?? "the vault")
          : ((folders ?? []).find((f) => f.id === targetFolderId)?.name ?? "the folder");
      const fileOf = (id: string) => (moveNow.current.allFiles ?? []).find((f) => f.id === id);
      const { ids, ask } = moveAsk(dropped, targetFolderId, fileOf, where);
      if (ids.length === 0) return;
      const go = () => {
        moveLane.current = moveLane.current.then(async () => {
          const r = await moveInTurn(ids, targetFolderId, {
            file: fileOf,
            lockOf: (id) => (moveNow.current.locks ?? []).find((l) => l.file_id === id && l.released_at === null) ?? null,
            locksKnown: () => moveNow.current.locks !== null && !moveNow.current.locksError,
            me: moveNow.current.user?.id ?? null,
            nameOf: (id) => moveNow.current.holderEmailById.get(id) ?? "Somebody else",
            run: (f) => moveNow.current.run(f, targetFolderId, { vaultRoot: moveNow.current.vaultFolderPath ?? null, folders: moveNow.current.folders ?? [], vaultId }),
            // The hook's state is stale here; its refs are not.
            error: () => moveFile.errorRef.current?.message ?? null,
            left: () => moveFile.leftRef.current,
            same: () => moveNow.current.vaultId === vaultId,
          });
          const said = movedText(r, where);
          if (said) (said.error ? toast(said.text, "error") : toast(said.text));
          if (r.moved.length === 0) return;
          refetchAllFiles();
          rescan();
          // One that throws must not hold back those after it.
        }).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
      };
      if (ask === null) return go();
      setConfirm({ title: "Move files", body: ask, confirmLabel: `Move ${ids.length}`, onConfirm: go });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vaultId, vault, folders, refetchAllFiles, rescan],
  );

  // Out of Helios, into SolidWorks or a folder. Which files are here, older or of a newer
  // SolidWorks is known before anybody drags: a drag cannot wait for it.
  useEffect(() => {
    if (!IS_WINDOWS) return;
    const ask = () => void noteRunningYear();
    ask();
    const t = setInterval(ask, 20_000);
    window.addEventListener("focus", ask);
    return () => { clearInterval(t); window.removeEventListener("focus", ask); };
  }, []);
  const handleDragOut = (e: React.DragEvent, ids: FileId[], pickedFolders = 0) => {
    e.stopPropagation();
    const all = new Map((allFiles ?? []).map((f) => [f.id, f]));
    const picked = ids.flatMap((id) => { const f = all.get(id); return f ? [f] : []; });
    const get = (gets: string[]) => bulk.start(picked.filter((f) => gets.includes(f.id)));
    void beginDrag(e, {
      files: picked.map((f): DragFile => {
        const m = matchLocal(f, localFiles ?? null, versionsByFileId, folders ?? []);
        // A copy that nobody may write to and that is not the newest is an older one.
        const older = m.status === "modified" && m.local?.readonly === true;
        return { id: f.id, name: f.name, path: m.local?.absolutePath ?? null, sha: m.local?.sha256 ?? null, here: localFiles ? !!m.local : null, older: older ? { have: null, newest: f.latest?.version_num ?? null } : null };
      }),
      root: heliosRoot,
      mayMove: isVaultAdmin,
      folders: pickedFolders,
      say: (s) => toast(s.text, s.error ? "error" : "info", s.action ? { action: s.action, durationMs: 12_000 } : undefined),
      get,
    });
  };

  // Subfolders of the current view, shown as navigable rows in the file table
  // (file-manager convention) — a folder of folders is not a dead end.
  const childFolders = useMemo(
    () => (folders ?? []).filter((f) => f.parent_id === selectedFolder),
    [folders, selectedFolder],
  );
  // Recursive file count per folder for the subfolder rows' "Folder · N files".
  const folderCounts = useMemo(() => fileCountByFolder(allFiles ?? [], folders ?? []), [allFiles, folders]);

  // First-run onboarding: a brand-new vault (no folders, no files) gets a
  // 3-step walkthrough instead of a bare empty table.
  const vaultIsEmpty =
    folders !== null && (folders?.length ?? 0) === 0 &&
    allFiles !== null && (allFiles?.length ?? 0) === 0;

  // No active vault — either the user has no vaults at all, or vaults are
  // still loading. Vault creation now lives in the NavRail switcher, so
  // empty-state copy points there.
  useReadSwYears(localFiles);
  const selectedRow = selectedFile ? (allFiles ?? []).find((f) => f.id === selectedFile) : undefined;
  const selectedLocal = selectedRow ? (matchLocal(selectedRow, localFiles ?? null, versionsByFileId, folders ?? []).local ?? null) : null;

  if (!vaultsLoading && !vaultId) {
    return (
      <div className="flex h-full items-center justify-center bg-helios-base">
        <p className="text-sm text-helios-dim">
          {vaults.length === 0
            ? (isAdmin
                ? "No vaults yet. Use the vault switcher in the top-left to create one."
                : "You don't have access to any vault yet — contact an admin.")
            : "Choose a vault from the switcher in the top-left."}
        </p>
      </div>
    );
  }

  return (
    <div ref={browseRootRef} className="flex h-full flex-col">
      {/* SW PDM parity: in auto mode, new local files vault themselves as
          private checked-out drafts — no "add to vault" click. Manual mode
          keeps the explicit banner. Both flows are write paths, so neither
          is offered to read-only users (their adds are RLS-denied anyway). */}
      {!canEdit ? null : autoSyncEnabled ? (
        <AutoAddBanner status={autoAdd} />
      ) : (
        <UnmatchedFilesBanner
          vaultId={vaultId ?? undefined}
          unmatched={unmatched}
          onDone={refetchAfterAdd}
        />
      )}
      {canEdit && <SolverOutputNotice blocked={blockedSolverOutput} />}
      <LocalDeleteBanner />
      {vaultArchived && (
        <div className="flex items-center gap-2 border-b border-helios-line bg-asu-gold/10 px-3 py-1.5 text-xs text-helios-text">
          <span className="font-semibold text-asu-gold">{vault?.name} is archived.</span>
          <span className="text-helios-dim">
            It's a previous year's car, so Helios doesn't auto-sync it. Download the files or folders you need.
          </span>
        </div>
      )}
      <VaultWarningBanner />
      <SwChangesBanner
        files={allFiles}
        folders={folders}
        vaultPath={vaultFolderPath}
        locks={locks}
        me={user?.id ?? null}
        nameOf={(id) => holderEmailById.get(id) ?? null}
        onSelect={setSelectedFile}
      />
      <div className="flex min-h-0 flex-1">
      <div className="flex w-56 shrink-0 flex-col border-r border-helios-line bg-helios-base xl:w-64">
        <header className="flex items-center justify-between border-b border-helios-line px-3 py-2">
          <span className="text-xs uppercase tracking-wider text-helios-dim">
            {vault?.name ?? "(no vault)"}
          </span>
          {canEdit && vaultId && (
            <button
              onClick={() => openPrompt("folder")}
              className="rounded px-1.5 py-0.5 text-xs text-helios-dim hover:bg-helios-line hover:text-helios-text"
              title="New folder"
            >
              + Folder
            </button>
          )}
        </header>
        <div className="flex-1 overflow-auto" onContextMenu={handleEmptyContextMenu}>
          {/* Three distinct states: error (with retry) → loading → loaded.
              useFolders nulls `data` on error, so the error branch must come
              first or a failed query would sit on the loading placeholder
              forever (H1). */}
          {foldersError ? (
            <InlineError
              message={friendlyPgError(foldersError, "folder").message}
              fallback="Couldn't load folders."
              onRetry={refetchFolders}
            />
          ) : folders ? (
            <FolderTree
              folders={folders}
              selected={selectedFolder}
              onSelect={(id) => setSelectedFolder(id)}
              files={allFiles ?? []}
              selectedFile={selectedFile}
              onSelectFile={setSelectedFile}
              locks={locks ?? []}
              currentUserId={user?.id ?? ""}
              treeSelection={treeSelection}
              onTreeSelectionChange={setTreeSelection}
              onContextMenu={handleTreeContextMenu}
              dropHoverId={dropImport.hoverFolderId}
              holderLabelById={holderEmailById}
              onMoveFiles={isVaultAdmin ? handleMoveFiles : undefined}
              onDragOut={IS_WINDOWS ? handleDragOut : undefined}
              leaveOut={leaveOut}
            />
          ) : foldersLoading ? (
            <SkeletonTree />
          ) : (
            <div className="p-3 text-sm text-helios-dim">No folders yet.</div>
          )}
        </div>
        <RecentActivity
          allFiles={allFiles ?? []}
          nameById={peopleNames}
          currentUserId={user?.id ?? null}
          onPick={jumpToFile}
        />
        {/* Lock-dot legend — the tree's blue/red dots are otherwise learned by
            accident. One quiet line makes them self-explaining. */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 whitespace-nowrap border-t border-helios-line px-3 py-1.5 text-[10px] text-helios-dim">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full bg-sky-400" /> yours
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full bg-[#EF5350]" /> checked out
          </span>
          {leaveOut && <span className="flex items-center gap-1"><LeftOutIcon /> not synced</span>}
          {isVaultAdmin && <span className="ml-auto italic">drag files to move</span>}
        </div>
      </div>
      {/* min-w-0 lets this flex child SHRINK below its content width — without
          it a narrow window clipped the toolbar and pushed the detail panel
          off-screen instead of truncating/wrapping (SQUEEZE). */}
      <div className="min-w-0 flex-1 overflow-auto" onContextMenu={handleEmptyContextMenu}>
        {/* selectedFolder === null means "vault root view", not "nothing
            selected" — files at the vault root were previously unreachable
            because the FileTable was gated behind this check. Now we always
            render the table; the `files` variable above derives root files
            from allFiles when selectedFolder is null. */}
        <>
          {/* Orientation bar: clickable folder path + vault-wide search. */}
          <div className="flex items-center gap-3 border-b border-helios-line px-3 py-1.5">
            <div className="-mr-1 flex shrink-0 items-center">
              <button
                type="button"
                onClick={folderNav.goBack}
                disabled={!folderNav.canGoBack}
                title="Back (mouse back button · Alt+←)"
                aria-label="Back"
                className="rounded px-1.5 py-0.5 text-sm text-helios-dim hover:bg-helios-line hover:text-helios-text disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
              >
                ←
              </button>
              <button
                type="button"
                onClick={folderNav.goForward}
                disabled={!folderNav.canGoForward}
                title="Forward (mouse forward button · Alt+→)"
                aria-label="Forward"
                className="rounded px-1.5 py-0.5 text-sm text-helios-dim hover:bg-helios-line hover:text-helios-text disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
              >
                →
              </button>
            </div>
            <Breadcrumbs
              vaultName={vault?.name ?? "Vault"}
              folders={folders ?? []}
              selectedFolder={selectedFolder}
              onNavigate={setSelectedFolder}
            />
            <VaultSearch
              allFiles={allFiles ?? []}
              folders={folders ?? []}
              propertiesMap={vaultPropertiesMap}
              onPick={jumpToFile}
              onDragOut={IS_WINDOWS ? handleDragOut : undefined}
            />
            <DetailPaneToggle hidden={detailPane.hidden} onToggle={detailPane.toggleHidden} />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 border-b border-helios-line px-3 py-1.5">
              {vaultFolderPath && autoSyncEnabled && (
                <VaultSyncSection
                  enabled
                  files={allFiles}
                  localFiles={localFiles ?? null}
                  versionsByFileId={versionsByFileId}
                  locks={locks}
                  currentUserId={user?.id ?? null}
                  vaultRoot={vaultFolderPath}
                  folders={folders ?? []}
                  vaultId={vaultId ?? null}
                  rootMissing={rootMissing}
                  leaveOut={leaveOut}
                  onComplete={onAutoSyncComplete}
                  onBusyChange={onAutoSyncBusy}
                  onRescan={rescan}
                />
              )}
              {autoSyncEnabled && !vaultFolderPath && (
                /* Auto mode is on but no Helios root is configured. Without a
                   local destination useAutoSync can't run and useLocalFolderScan
                   has nothing to scan — previously this rendered NOTHING (the
                   VaultSyncSection and Manual-mode pills are both gated out),
                   so auto-download looked completely dead. Surface the state +
                   a one-click way to pick a folder (which activates sync). */
                <span
                  className="flex items-center gap-1.5 rounded px-2 py-0.5 text-xs text-[#FFB800]"
                  title="Auto-download is on for this vault, but you haven't picked a local Helios folder yet. Pick one to start syncing — or switch to Manual in Settings."
                >
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#FFB800]" />
                  Auto-download on — no sync folder set
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const picked = await openDirDialog({ directory: true, multiple: false });
                        if (typeof picked === "string") setHeliosRoot(picked);
                      } catch {
                        /* user cancelled or dialog unavailable — no-op */
                      }
                    }}
                    className="ml-1 rounded border border-asu-gold/70 bg-asu-gold/15 px-2 py-0.5 text-xs text-helios-text hover:bg-asu-gold/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
                  >
                    Set folder
                  </button>
                </span>
              )}
              {!autoSyncEnabled && (
                <>
                  <span
                    className="flex items-center gap-1.5 rounded px-2 py-0.5 text-xs text-helios-dim"
                    title="Auto-sync is off for this vault. Click Download on a row, shift-click to multi-select, or use the bulk buttons. Change in Settings."
                  >
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-helios-line" />
                    Manual mode
                  </span>
                  {selectedFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => bulk.start(selectedFiles)}
                      disabled={bulk.running}
                      className="rounded border border-asu-gold/70 bg-asu-gold/15 px-2 py-0.5 text-xs text-helios-text hover:bg-asu-gold/25 disabled:opacity-50"
                      title={`Download ${selectedFiles.length} selected file${selectedFiles.length === 1 ? "" : "s"}`}
                    >
                      Download {selectedFiles.length} selected
                    </button>
                  )}
                  {/* Context button: recursive descent of current folder view
                      (or whole vault when at root). Distinct from the master
                      vault button below — at root they're identical and the
                      master one wins for clarity. */}
                  {selectedFiles.length === 0 && selectedFolder !== null && (
                    <ManualDownloadAll
                      files={leaveOut ? filesToDownloadAll.filter((f) => !leaveOut(f)) : filesToDownloadAll}
                      versionsByFileId={versionsByFileId}
                      heliosRoot={heliosRoot}
                      vaultName={vault?.name ?? null}
                      folders={folders ?? []}
                      onPickedRoot={setHeliosRoot}
                      onDone={() => { refreshFolderView(); rescan(); }}
                    />
                  )}
                  {/* Master vault button — always visible, never about the
                      current folder, always grabs the entire active vault.
                      Lives outside the row-selection logic on purpose so
                      "download the whole thing" is one click from any view. */}
                  {(allFiles?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => bulk.start(vaultToDownload)}
                      disabled={bulk.running}
                      className="rounded bg-asu-gold px-2 py-0.5 text-xs text-white hover:bg-asu-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50"
                      title={`Download every file in ${vault?.name ?? "the active vault"} (${vaultToDownload.length} files${leftOutCount ? `, ${leftOutCount} left out` : ""})`}
                    >
                      Download {vault?.name ?? "vault"} ({vaultToDownload.length})
                    </button>
                  )}
                </>
              )}
              {canEdit && filesToDownloadAll.length > 0 && (() => {
                const folderRow = selectedFolder !== null ? (folders ?? []).find((f) => f.id === selectedFolder) : undefined;
                const scope: React.ComponentProps<typeof FolderBatchDialog>["scope"] = folderRow
                  ? { kind: "folder", name: folderRow.name, folderId: folderRow.id }
                  : { kind: "vault", name: vault?.name ?? "Vault" };
                const what = folderRow ? "folder" : "all";
                const tip = folderRow
                  ? `every file in ${folderRow.name} and its subfolders (${filesToDownloadAll.length})`
                  : `every file in ${vault?.name ?? "this vault"} (${filesToDownloadAll.length})`;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setFolderBatch({ op: "checkout", scope, ids: [] })}
                      title={`Check out ${tip}. Shows what's already checked out first.`}
                      className="rounded border border-helios-line px-2 py-0.5 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
                    >
                      Check out {what}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFolderBatch({ op: "checkin", scope, ids: [] })}
                      title={`Check in ${tip}. Shows what will be checked in first.`}
                      className="rounded border border-helios-line px-2 py-0.5 text-xs text-helios-text hover:bg-helios-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
                    >
                      Check in {what}
                    </button>
                  </>
                );
              })()}
              {canEdit && (
                <button
                  onClick={() => openPrompt("file")}
                  title="Create an empty file entry (no versions yet)"
                  className="rounded px-2 py-0.5 text-xs text-helios-dim hover:bg-helios-line hover:text-helios-text"
                >
                  + File
                </button>
              )}
            </div>
            {leftHere && selectedFolder && (
              <LeftOutBar
                l={leftHere}
                folder={selectedFolder}
                folders={folders ?? []}
                count={leftHereMissing.length}
                busy={bulk.running}
                onDownload={() => bulk.start(leftHereMissing)}
              />
            )}
            {/* Three distinct states for the file list (H1): a failed query
                shows an inline error + retry, an initial load shows a
                placeholder, and the table (with its own per-row empty copy)
                shows otherwise. Previously a failed query left a permanent
                spinner because the error was never read. */}
            {fileAreaError ? (
              <InlineError
                message={friendlyPgError(fileAreaError, fileAreaErrorCtx).message}
                fallback="Couldn't load files."
                onRetry={retryFileArea}
              />
            ) : fileListLoading ? (
              <SkeletonRows />
            ) : vaultIsEmpty ? (
              <VaultOnboarding
                vaultName={vault?.name ?? "this vault"}
                canEdit={canEdit}
                hasLocalFolder={!!vaultFolderPath}
                onPickFolder={async () => {
                  try {
                    const picked = await openDirDialog({ directory: true, multiple: false });
                    if (typeof picked === "string") setHeliosRoot(picked);
                  } catch { /* cancelled */ }
                }}
              />
            ) : (
              <>
                <BulkActionBar
                  selectedIds={Array.from(selected)}
                  onClear={clearSelection}
                  onDone={() => {
                    refreshFolderView();
                    refetchLocks();
                    rescan();
                    // Intentionally do NOT clearSelection() here: clearing the
                    // selection unmounts BulkActionBar (it returns null when
                    // nothing is selected), which destroys the aria-live result
                    // status ("Checked out 2/2 (1 failed)") in the same commit
                    // it's set — the user/screen-reader never sees it. Leave the
                    // selection so the result stays visible; the user clears it
                    // with the bar's own Clear button when ready.
                  }}
                  files={files ?? []}
                  localFiles={localFiles}
                  versionsByFileId={versionsByFileId}
                  vaultRoot={vaultFolderPath}
                  folders={folders ?? []}
                  vaultId={vaultId ?? null}
                  locks={locks ?? []}
                  currentUserId={user?.id ?? null}
                  holderLabelById={holderEmailById}
                  canEdit={canEdit}
                  openInSw={openInSw}
                  disk={diskGuard}
                />
                <FileTable
                  files={files ?? []}
                  selected={selectedFile}
                  locks={locks ?? []}
                  holderEmailById={holderEmailById}
                  currentUserId={user?.id ?? ""}
                  canEdit={canEdit}
                  onSelect={setSelectedFile}
                  onActionComplete={handleActionComplete}
                  selectedIds={selected}
                  onToggleSelect={toggleOne}
                  onToggleSelectAll={toggleAll}
                  allSelected={files !== null && files.length > 0 && selected.size === files.length}
                  localFiles={localFiles}
                  versionsByFileId={versionsByFileId}
                  vaultRoot={vaultFolderPath}
                  folders={folders ?? []}
                  vaultId={vaultId ?? null}
                  downloadMode={downloadMode}
                  openInSw={openInSw}
                  onRowMenu={(f, x, y) =>
                    handleTreeContextMenu({ kind: "files", files: [f] }, x, y)
                  }
                  onDragOut={IS_WINDOWS ? handleDragOut : undefined}
                  childFolders={childFolders}
                  onOpenFolder={(id) => setSelectedFolder(id)}
                  fileCountByFolder={folderCounts}
                  leaveOut={leaveOut}
                />
              </>
            )}
        </>
      </div>
      {/* Pass `undefined` (not `[]`) while allFiles is still loading so the
          panel shows its normal state, not a false "file deleted" message. It
          only treats a selection as missing once the list has actually loaded. */}
      <DetailPane
        width={detailPane.width}
        onResize={detailPane.setWidth}
        hidden={detailPane.hidden}
        hideWhenNarrow={!selectedFile}
      >
      <FileDetailPanel
        fileId={selectedFile}
        files={allFiles ?? undefined}
        vaultRoot={vaultFolderPath}
        folders={folders ?? []}
        canEdit={canEdit}
        heldByMe={
          selectedFile
            ? (locks ?? []).some((l) => l.file_id === selectedFile && l.released_at === null && l.user_id === user?.id)
            : undefined
        }
        vaultId={vaultId ?? null}
        isWatched={selectedFile ? isWatched(selectedFile) : false}
        onToggleWatch={toggleWatch}
        localFile={selectedLocal}
        scanReady={localFiles != null}
      />
      </DetailPane>
      </div>
      {/* Full-pane drag overlay: names the live drop target so a drop is never
          a guess. pointer-events-none keeps the underlying hit-testing (tree
          row hover) working while it's up. */}
      {dropImport.dragActive && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-end justify-center bg-asu-gold/5 pb-16">
          <div className="rounded-lg border-2 border-dashed border-asu-gold bg-helios-base/95 px-6 py-3 shadow-2xl">
            <p className="text-sm font-semibold text-helios-text">
              Drop to add to <span className="text-asu-gold">{dropTargetName}</span>
            </p>
            <p className="mt-0.5 text-center text-[11px] text-helios-dim">
              Hover a folder in the tree to target it
            </p>
          </div>
        </div>
      )}
      {/* Bulk-download progress modal shared by ManualDownloadAll and the
          right-click context menu. */}
      <BulkDownloadModal api={bulk} />
      {/* Drag-and-drop import progress / result strip (T13). Mirrors the
          BulkActionBar visual language. Shows a live "Importing…" state while
          files land, then a per-item result list with errors + a dismiss. */}
      {(dropImport.importing || dropImport.results.length > 0) && (
        <div className="fixed bottom-3 right-3 z-40 w-80 rounded-lg border border-helios-line bg-helios-panel p-3 text-xs shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-helios-text">
              {dropImport.importing
                ? `Importing ${Math.min(dropImport.results.length + 1, dropImport.total)} of ${dropImport.total}…`
                : (() => {
                    const ok = dropImport.results.filter((r) => r.ok).length;
                    const total = dropImport.results.length;
                    const failed = total - ok;
                    return `Imported ${ok}/${total}${failed ? ` (${failed} failed)` : ""}`;
                  })()}
            </span>
            {!dropImport.importing && (
              <button
                type="button"
                onClick={dropImport.clearResults}
                className="rounded px-1.5 py-0.5 text-helios-dim hover:bg-helios-line hover:text-helios-text"
              >
                Dismiss
              </button>
            )}
          </div>
          {dropImport.importing && (
            <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-helios-line">
              <div
                className="h-full rounded-full bg-asu-gold transition-[width] duration-300"
                style={{ width: `${dropImport.total ? (dropImport.results.length / dropImport.total) * 100 : 0}%` }}
              />
            </div>
          )}
          {dropImport.results.some((r) => r.error === ANSYS_SOLVER_OUTPUT_NOTE) && (
            <p className="mb-2 text-[11px] text-[#FFB300]">{ANSYS_SOLVER_OUTPUT_NOTE}</p>
          )}
          {dropImport.results.length > 0 && (
            <ul className="max-h-40 space-y-0.5 overflow-auto">
              {dropImport.results.map((r, i) => (
                <li
                  key={i}
                  title={r.error ?? r.name}
                  className={
                    "flex items-center gap-1.5 truncate font-mono-num text-[11px] " +
                    (r.ok ? "text-helios-dim" : "text-[#EF5350]")
                  }
                >
                  <span className={"inline-block h-1.5 w-1.5 shrink-0 rounded-full " + (r.ok ? "bg-green-400" : "bg-[#EF5350]")} />
                  <span className="truncate">{r.name}</span>
                  {!r.ok && r.error && (
                    // The reason inline, not hover-only.
                    <span className="ml-auto min-w-0 truncate text-[10px]">{r.error}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Right-click context menu on tree rows. Folder → download every file
          under it; files → download the current multi-selection. */}
      {ctxMenu && (() => {
        const actions: MenuAction[] = [];
        // Capture the concrete file list ONCE up front, narrowed against the
        // discriminated target. The click handler closes over this local const
        // instead of re-narrowing ctxMenu.target.kind (which could drift), and
        // we guard bulk.start so an empty list never opens an empty progress
        // modal (V9).
        // Run a destructive action then refresh the affected slices, surfacing
        // any RPC failure inline (the RPC's own message passes through).
        const afterMutate = () => {
          refetchFolders();
          refetchAllFiles();
          refetchDeleted();
          refetchDeletedFolders();
          refetchLocks();
          rescan();
        };

        if (ctxMenu.target.kind === "folder") {
          const folder = ctxMenu.target.folder;
          const targetFiles = ctxMenu.target.descendantFiles;
          const n = targetFiles.length;
          actions.push({
            label: `Download ${n} file${n === 1 ? "" : "s"} in ${folder.name}`,
            disabledReason: n === 0 ? "Folder has no files" : undefined,
            onClick: () => { if (targetFiles.length > 0) bulk.start(targetFiles); },
          });
          const editReason = canEdit ? undefined : "You don't have edit access";
          actions.push({
            label: "Check out folder…",
            disabledReason: n === 0 ? "Folder has no files" : editReason,
            onClick: () => setFolderBatch({ op: "checkout", scope: { kind: "folder", name: folder.name, folderId: folder.id }, ids: [] }),
          });
          actions.push({
            label: "Check in folder…",
            disabledReason: n === 0 ? "Folder has no files" : editReason,
            onClick: () => setFolderBatch({ op: "checkin", scope: { kind: "folder", name: folder.name, folderId: folder.id }, ids: [] }),
          });
          actions.push({
            label: "New folder…",
            disabledReason: canEdit ? undefined : "You don't have edit access",
            onClick: () => {
              setPromptParent(folder.id);
              openPrompt("folder");
            },
          });
          actions.push({
            label: "Copy vault path",
            onClick: () => {
              void navigator.clipboard.writeText(folderPath(folder.id, folders ?? []));
            },
          });
          actions.push({
            label: `Reveal in ${FILE_MANAGER}`,
            disabledReason: vaultFolderPath ? undefined : "No local folder set",
            onClick: () => {
              if (vaultFolderPath) {
                void revealInExplorer(`${vaultFolderPath}/${folderPath(folder.id, folders ?? [])}`);
              }
            },
          });
          // Delete-folder gating: an empty subtree (0 live descendant files) is
          // deletable by any editor; a non-empty one needs a vault admin (else
          // the user must check out + delete the files first to empty it).
          let deleteReason: string | undefined;
          if (n === 0) deleteReason = canEdit ? undefined : "You don't have edit access";
          else deleteReason = isVaultAdmin ? undefined : "Contains files — admins only (or empty it first)";
          actions.push({
            label: "Delete folder",
            danger: true,
            disabledReason: deleteReason,
            onClick: () => {
              setActionError(null);
              setConfirm({
                title: "Delete folder",
                body: `Move '${folder.name}' and everything in it to Deleted? (${n} file${n === 1 ? "" : "s"})`,
                confirmLabel: "Delete folder",
                onConfirm: async () => {
                  const ok = await deleteFolder.run(folder.id);
                  if (ok) {
                    // M16: reset selectedFolder if it IS the deleted folder or
                    // any descendant of it. Navigate to the nearest still-live
                    // ancestor (or null/root if all ancestors are also gone).
                    if (
                      selectedFolder !== null &&
                      (selectedFolder === folder.id ||
                        isDescendantOf(folders ?? [], selectedFolder, folder.id))
                    ) {
                      const allFolders = folders ?? [];
                      // Build the set of ids that will still be live after the
                      // deletion: everything except the deleted folder and all
                      // its descendants (the server soft-deletes the whole subtree).
                      const deletedSubtree = new Set<FolderId>([folder.id]);
                      for (const f of allFolders) {
                        if (isDescendantOf(allFolders, f.id, folder.id)) {
                          deletedSubtree.add(f.id);
                        }
                      }
                      const liveIds = new Set(
                        allFolders.map((f) => f.id).filter((id) => !deletedSubtree.has(id)),
                      );
                      setSelectedFolder(
                        nearestLiveAncestor(allFolders, liveIds, selectedFolder),
                      );
                    }
                    toast(`Moved ${folder.name} to Deleted`, "info");
                    afterMutate();
                  } else {
                    setActionError(deleteFolder.error?.message ?? "Couldn't delete the folder.");
                  }
                },
              });
            },
          });
        } else {
          const targetFiles = ctxMenu.target.files;
          const n = targetFiles.length;
          actions.push({
            label: `Download ${n} selected file${n === 1 ? "" : "s"}`,
            disabledReason: n === 0 ? "Nothing selected" : undefined,
            onClick: () => { if (targetFiles.length > 0) bulk.start(targetFiles); },
          });
          const editReasonFiles = n === 0 ? "Nothing selected" : canEdit ? undefined : "You don't have edit access";
          actions.push({
            label: `Check out ${n} file${n === 1 ? "" : "s"}…`,
            disabledReason: editReasonFiles,
            onClick: () => setFolderBatch({ op: "checkout", scope: { kind: "selection" }, ids: targetFiles.map((f) => f.id) }),
          });
          actions.push({
            label: `Check in ${n} file${n === 1 ? "" : "s"}…`,
            disabledReason: editReasonFiles,
            onClick: () => setFolderBatch({ op: "checkin", scope: { kind: "selection" }, ids: targetFiles.map((f) => f.id) }),
          });
          // Delete gating mirrors BulkActionBar: a file is deletable when the
          // current user holds its lock, or is an admin. Enabled only when EVERY
          // selected file qualifies.
          const liveLockByFile = new Map<FileId, UserId>();
          for (const l of locks ?? []) {
            if (l.released_at === null) liveLockByFile.set(l.file_id, l.user_id);
          }
          const everyDeletable =
            n > 0 &&
            targetFiles.every(
              (f) => isVaultAdmin || liveLockByFile.get(f.id) === (user?.id ?? ""),
            );
          actions.push({
            label: `Delete ${n} file${n === 1 ? "" : "s"}`,
            danger: true,
            disabledReason:
              n === 0
                ? "Nothing selected"
                : everyDeletable
                  ? undefined
                  : "Only files you have checked out (or admins) can be deleted",
            onClick: () => {
              setActionError(null);
              const baseBody = `Move ${n} file${n === 1 ? "" : "s"} to Deleted? They can be restored from the recycle bin.`;
              const onConfirm = async () => {
                const succeeded: FileId[] = [];
                // Collect the NAMES of the files that failed locally. `deleteFile`
                // is a single shared hook instance, so its `.error` only ever holds
                // the LAST call's message — reading it after the loop would clobber
                // every earlier failure. Naming the failed files here (mirroring
                // BulkActionBar.bulkDelete) tells the user exactly which rows still
                // need attention instead of a bare count whose message is stale.
                const failedNames: string[] = [];
                for (const f of targetFiles) {
                  const ok = await deleteFile.run(f.id);
                  if (ok) succeeded.push(f.id);
                  else failedNames.push(f.name);
                }
                const failed = failedNames.length;
                // M14: remove successfully-deleted ids from the selection even
                // on partial failure, mirroring BulkActionBar.bulkDelete which
                // keeps only the failed ids selected so the user can retry.
                setSelected((prev) => selectionAfterPartialDelete(prev, succeeded));
                if (failed > 0) {
                  setActionError(
                    `${failed} of ${n} file${failed === 1 ? "" : "s"} couldn't be deleted: ${failedNames.join(", ")}`,
                  );
                } else {
                  toast(`Moved ${n} file${n === 1 ? "" : "s"} to Deleted`, "info");
                }
                afterMutate();
              };

              // Open the confirm dialog IMMEDIATELY so a slow/hung where-used
              // query can never prevent it from appearing. For a single-file
              // delete we then fetch where-used in the background and patch the
              // impact line in once it resolves (mirrors SW PDM impact warning).
              if (n !== 1) {
                setConfirm({ title: `Delete ${n} files`, body: baseBody, confirmLabel: "Delete", whereUsedNote: null, onConfirm });
                return;
              }

              const f = targetFiles[0]!;
              setConfirm({
                title: "Delete 1 file",
                body: baseBody,
                confirmLabel: "Delete",
                whereUsedNote: "Checking where this file is used...",
                onConfirm,
              });
              void fetchWhereUsed(supabase, f.id).then(
                (parents) => {
                  if (!mountedRef.current) return;
                  const warning = whereUsedWarning(parents);
                  // Only patch the note if the dialog is still the one we opened.
                  setConfirm((prev) =>
                    prev && prev.onConfirm === onConfirm
                      ? { ...prev, whereUsedNote: warning ? warning.message : null }
                      : prev,
                  );
                },
                () => {
                  if (!mountedRef.current) return;
                  setConfirm((prev) =>
                    prev && prev.onConfirm === onConfirm
                      ? { ...prev, whereUsedNote: "Couldn't check where this file is used." }
                      : prev,
                  );
                },
              );
            },
          });
          // Single-file local affordances. matchLocal resolves the on-disk copy.
          if (n === 1) {
            const f = targetFiles[0]!;
            const m = matchLocal(f, localFiles ?? null, versionsByFileId, folders ?? []);
            const localPath = m.local?.absolutePath ?? null;
            if (canOpenInSw(f.name)) {
              actions.push({
                label: "Open in SolidWorks",
                disabledReason: localPath ? undefined : "No local copy of this file",
                onClick: () => { if (localPath) openPart(localPath, f.name); },
              });
            }
            actions.push({
              label: "Copy local path",
              disabledReason: localPath ? undefined : "No local copy of this file",
              onClick: () => { if (localPath) void navigator.clipboard.writeText(localPath); },
            });
            actions.push({
              label: "Copy name",
              onClick: () => { void navigator.clipboard.writeText(f.name); },
            });
            actions.push({
              label: `Reveal in ${FILE_MANAGER}`,
              disabledReason: localPath ? undefined : "No local copy of this file",
              onClick: () => { if (localPath) void revealInExplorer(localPath); },
            });
          }
        }
        return (
          <TreeContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            actions={actions}
            onClose={() => setCtxMenu(null)}
          />
        );
      })()}
      {emptyMenu && (
        <TreeContextMenu
          x={emptyMenu.x}
          y={emptyMenu.y}
          onClose={() => setEmptyMenu(null)}
          actions={[
            {
              label: "New folder…",
              disabledReason: !vaultId ? "No vault is open" : canEdit ? undefined : "You don't have edit access",
              onClick: () => openPrompt("folder"),
            },
            {
              label: `Reveal in ${FILE_MANAGER}`,
              disabledReason: vaultFolderPath ? undefined : "No local folder set",
              onClick: () => {
                if (!vaultFolderPath) return;
                const sub = selectedFolder ? folderPath(selectedFolder, folders ?? []) : "";
                void revealInExplorer(sub ? `${vaultFolderPath}/${sub}` : vaultFolderPath);
              },
            },
          ]}
        />
      )}
      {folderBatch && (        <FolderBatchDialog
          op={folderBatch.op}
          scope={folderBatch.scope}
          scopeFiles={folderBatchFiles}
          locksReady={locks != null}
          ctx={{
            files: allFiles ?? [],
            localFiles,
            versionsByFileId,
            vaultRoot: vaultFolderPath,
            folders: folders ?? [],
            vaultId: vaultId ?? null,
            locks: locks ?? [],
            locksKnown: locks != null,
            currentUserId: user?.id ?? null,
            holderLabelById: holderEmailById,
            openInSw,
            disk: diskGuard,
          }}
          onClose={() => setFolderBatch(null)}
          onDone={(ids) => {
            refreshIds(ids);
            refetchLocks();
            rescan();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          body={
            confirm.whereUsedNote != null ? (
              <div className="space-y-2">
                <div className="text-[#FFB300] whitespace-pre-line">{confirm.whereUsedNote}</div>
                <div className="whitespace-pre-line">{confirm.body}</div>
              </div>
            ) : (
              <span className="whitespace-pre-line">{confirm.body}</span>
            )
          }
          confirmLabel={confirm.confirmLabel}
          confirmTone="danger"
          cancelLabel="Cancel"
          onConfirm={() => { void confirm.onConfirm(); }}
          onClose={() => setConfirm(null)}
        />
      )}
      {actionError && (
        <ConfirmDialog
          title="Action failed"
          body={<span className="text-red-200">{actionError}</span>}
          confirmLabel="Dismiss"
          confirmTone="default"
          onConfirm={() => {}}
          onClose={() => setActionError(null)}
        />
      )}
      {prompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setPrompt(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label={prompt.kind === "folder" ? "New folder" : "New file"}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPrompt(null); } }}
            onSubmit={handlePromptSubmit}
            className="w-80 space-y-3 rounded-lg border border-helios-line bg-helios-panel p-4 shadow-lg"
          >
            <h3 className="text-sm font-semibold text-helios-text">
              {prompt.kind === "folder" ? "New folder" : "New file"}
              {/* Say WHERE it lands — the toolbar parents at the navigation
                  selection, the context menu at the clicked folder. */}
              <span className="mt-0.5 block truncate text-[11px] font-normal text-helios-dim">
                in {(() => {
                  const target = prompt.kind === "folder" ? (promptParent ?? selectedFolder) : selectedFolder;
                  return target ? `${folderPath(target, folders ?? [])}/` : "the vault root";
                })()}
              </span>
            </h3>
            {prompt.kind === "file" && (
              <p className="text-[11px] text-helios-dim">
                Creates an empty vault entry with no versions yet. To add a file from your
                computer, drop it into the vault folder or onto a folder here.
              </p>
            )}
            <input
              autoFocus
              type="text"
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={prompt.kind === "folder" ? "Folder name" : "File name (e.g. frame.sldprt)"}
              className="w-full rounded border border-helios-line bg-helios-base px-2 py-1 text-sm text-helios-text placeholder-helios-dim focus:outline-none focus:ring-1 focus:ring-asu-gold"
            />
            {promptError && <p className="text-xs text-[#EF5350]">{promptError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPrompt(null)}
                className="rounded px-3 py-1 text-xs text-helios-dim hover:bg-helios-line"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!promptValue.trim() || createFolder.loading || createFile.loading}
                className="rounded bg-asu-gold px-3 py-1 text-xs text-white hover:bg-asu-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/** First-run walkthrough shown when the active vault has zero folders AND zero
 *  files — three concrete steps instead of a bare empty table. */
function VaultOnboarding({
  vaultName,
  canEdit,
  hasLocalFolder,
  onPickFolder,
}: {
  vaultName: string;
  canEdit: boolean;
  hasLocalFolder: boolean;
  onPickFolder: () => void;
}) {
  const steps: Array<{ title: string; body: React.ReactNode; done?: boolean }> = [
    {
      title: "Pick your local folder",
      done: hasLocalFolder,
      body: hasLocalFolder ? (
        <span>Done — files sync to your Helios folder.</span>
      ) : (
        <span>
          Choose where {vaultName} lives on this machine.{" "}
          <button
            type="button"
            onClick={onPickFolder}
            className="rounded border border-asu-gold/70 bg-asu-gold/15 px-2 py-0.5 text-helios-text hover:bg-asu-gold/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Set folder
          </button>
        </span>
      ),
    },
    {
      title: "Drop files in",
      body: canEdit
        ? "Drag files or whole folders from Explorer anywhere onto this screen — they're vaulted and checked out to you."
        : "An editor drops files here to populate the vault; you'll see them appear live.",
    },
    {
      title: "Check out to edit",
      body: "Files are read-only until you check them out. Check Out grabs the lock + latest version; Check In publishes your changes for the team.",
    },
  ];
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-md space-y-4">
        <h2 className="text-sm font-semibold text-helios-text">
          {vaultName} is empty — here's how it works
        </h2>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-3 rounded-lg border border-helios-line bg-helios-panel p-3">
              <span
                className={
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono-num text-xs " +
                  (s.done ? "bg-[#66BB6A]/20 text-[#9CCC65]" : "bg-asu-gold/15 text-asu-gold")
                }
              >
                {s.done ? "✓" : i + 1}
              </span>
              <div className="min-w-0 text-xs text-helios-dim">
                <p className="mb-0.5 font-medium text-helios-text">{s.title}</p>
                <p>{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Inline error placeholder with a retry affordance. Rendered where a loading
 *  spinner would otherwise sit so a failed query is visibly distinct from
 *  loading and empty states (H1). */
function InlineError({ message, fallback, onRetry }: {
  message: string;
  fallback: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="m-3 rounded border border-[#EF5350]/50 bg-[#EF5350]/10 p-3 text-sm text-red-200">
      <p className="font-medium">{message || fallback}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 rounded border border-[#EF5350]/60 px-2 py-0.5 text-xs text-red-100 hover:bg-[#EF5350]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
      >
        Retry
      </button>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Owns the autoSync state so its frequent status updates don't re-render the
 *  parent BrowseScreen (and therefore don't churn FolderTree / FileTable on
 *  every individual file download). */
function VaultSyncSection(props: {
  enabled: boolean;
  files: VaultFile[] | null | undefined;
  localFiles: import("../data/useLocalFolderScan").LocalFile[] | null;
  versionsByFileId: Map<FileId, Version[]>;
  locks: import("../data/types").Lock[] | null | undefined;
  currentUserId: string | null;
  vaultRoot: string | null;
  folders: import("../data/types").Folder[];
  vaultId: string | null;
  rootMissing: boolean;
  leaveOut: import("../data/leave-out").LeaveOutTest | null;
  onComplete: () => void;
  onBusyChange: (busy: boolean) => void;
  onRescan: () => void;
}) {
  const status = useAutoSync({
    enabled: props.enabled,
    files: props.files,
    localFiles: props.localFiles,
    versionsByFileId: props.versionsByFileId,
    locks: props.locks,
    currentUserId: props.currentUserId,
    vaultRoot: props.vaultRoot,
    folders: props.folders,
    vaultId: props.vaultId,
    rootMissing: props.rootMissing,
    leaveOut: props.leaveOut,
    onComplete: props.onComplete,
  });
  const onBusyChange = props.onBusyChange;
  useEffect(() => { onBusyChange(status.busy); }, [status.busy, onBusyChange]);
  return <SyncStatusPill status={status} onRescan={props.onRescan} onResume={status.resume} />;
}

function SyncStatusPill({ status, onRescan, onResume }: {
  status: import("../data/useAutoSync").AutoSyncStatus;
  onRescan: () => void;
  onResume: () => void;
}) {
  // Tick once a second while syncing AND the popover is open, so elapsed/ETA
  // updates inside the popover. Toolbar pill itself only re-renders on real
  // status changes — no per-second flicker for users who aren't looking at
  // the detail.
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!status.busy || !open) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [status.busy, open]);

  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const { busy, lastDownloaded, lastFailed, lastRunAt, totalTasks, completedTasks,
    totalBytes, completedBytes, activeFiles, startedAt, pausedOverBudget, repeatBlocked } = status;

  let label: string;
  let tone: string;
  let dot: string;
  if (busy) {
    // Always show what's in-flight inline so the user doesn't have to click
    // the pill to find out. Up to two filenames; truncates per-name so the
    // pill doesn't blow out the toolbar.
    const inFlight = activeFiles.slice(0, 2).join(", ");
    const base = totalTasks > 0 ? `Syncing ${completedTasks}/${totalTasks}` : "Syncing…";
    label = inFlight ? `${base} · ${inFlight}` : base;
    tone = "text-asu-gold";
    dot = "bg-asu-gold animate-pulse";
  } else if (pausedOverBudget) {
    label = "Sync paused";
    tone = "text-[#EF5350]";
    dot = "bg-[#EF5350]";
  } else if (lastFailed > 0) {
    label = `${lastFailed} failed`;
    tone = "text-[#EF5350]";
    dot = "bg-[#EF5350]";
  } else if (lastDownloaded > 0) {
    label = `Pulled ${lastDownloaded}`;
    tone = "text-green-400";
    dot = "bg-green-400";
  } else if (lastRunAt) {
    label = "Up to date";
    tone = "text-helios-dim";
    dot = "bg-helios-line";
  } else {
    label = "Idle";
    tone = "text-helios-dim";
    dot = "bg-helios-line";
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        onDoubleClick={onRescan}
        className={"flex items-center gap-1.5 rounded px-2 py-0.5 text-xs hover:bg-helios-line " + tone}
        title="Click for sync detail · double-click to rescan"
      >
        <span className={"inline-block h-1.5 w-1.5 rounded-full " + dot} />
        {label}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-80 rounded-md border border-helios-line bg-helios-panel p-3 text-xs shadow-lg">
          {busy ? (() => {
            const pct = totalBytes > 0 ? Math.floor((completedBytes / totalBytes) * 100) : 0;
            const elapsed = startedAt ? Date.now() - startedAt : 0;
            const eta = completedBytes > 0 && totalBytes > completedBytes
              ? Math.round((elapsed / completedBytes) * (totalBytes - completedBytes))
              : null;
            return (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-helios-text">Syncing</span>
                  <span className="text-helios-dim">{completedTasks}/{totalTasks} files</span>
                </div>
                <div className="mb-1 h-1.5 overflow-hidden rounded-full bg-helios-line">
                  <div
                    className="h-full bg-asu-gold transition-[width] duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mb-2 flex items-center justify-between text-[11px] text-helios-dim">
                  <span>{formatBytes(completedBytes)} / {formatBytes(totalBytes)} ({pct}%)</span>
                  <span>
                    {formatDuration(elapsed)} elapsed
                    {eta != null && ` · ~${formatDuration(eta)} left`}
                  </span>
                </div>
                {activeFiles.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="text-[10px] uppercase tracking-wider text-helios-dim">In flight</div>
                    {activeFiles.map((name) => (
                      <div key={name} className="truncate font-mono-num text-[11px] text-helios-text">
                        {name}
                      </div>
                    ))}
                  </div>
                )}
              </>
            );
          })() : (
            <>
              <div className="mb-1 font-semibold text-helios-text">{label}</div>
              <div className="text-helios-dim">
                {lastRunAt
                  ? `Last sync: ${new Date(lastRunAt).toLocaleTimeString()}`
                  : "No sync yet this session."}
              </div>
              {pausedOverBudget && (
                <div className="mt-2 space-y-2 rounded border border-[#EF5350]/40 bg-[#EF5350]/10 p-2 text-helios-text">
                  <p>
                    Auto-sync has downloaded far more than usual today on this computer (more than
                    the whole vault one and a half times), so it paused in case something is wrong.
                  </p>
                  <button
                    onClick={() => { setOpen(false); onResume(); }}
                    className="w-full rounded border border-helios-line bg-helios-base px-2 py-1 hover:bg-helios-line"
                  >
                    Continue syncing
                  </button>
                </div>
              )}
              {repeatBlocked.length > 0 && (
                <div className="mt-2 rounded border border-helios-line p-2 text-helios-dim">
                  Not downloading again today (already downloaded 3 times on this computer):{" "}
                  <span className="text-helios-text">{repeatBlocked.slice(0, 5).join(", ")}</span>
                  {repeatBlocked.length > 5 && ` and ${repeatBlocked.length - 5} more`}. Use Get Latest if you need one.
                </div>
              )}
              <button
                onClick={() => { setOpen(false); onRescan(); }}
                className="mt-2 w-full rounded border border-helios-line px-2 py-1 text-helios-text hover:bg-helios-line"
              >
                Rescan local folder
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
