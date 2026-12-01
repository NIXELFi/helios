import { folderLeftOut, type LeaveOutTest } from "../data/leave-out";
import { LeftOutIcon, leftOutTip } from "./LeftOutMark";
import { useMemo } from "react";
import { CheckOutButton, CheckInButton, CancelButton, GetLatestButton } from "./RowActions";
import { matchLocal, vaultRelativePath, normalizePathForCompare, type LocalMatch } from "../data/local-match";
import { revealInExplorer } from "../data/reveal";
import { FILE_MANAGER } from "../../../lib/platform";
import { useLocalVersionNums, localVersionKey } from "../data/useLocalVersionNums";
import { versionBadge } from "./version-badge";
import type { FileId, Folder, Lock, UserId, VaultFile, Version } from "../data/types";
import type { LocalFile } from "../data/useLocalFolderScan";

interface Props {
  files: VaultFile[];
  selected: FileId | null;
  locks: Lock[];
  /** Resolves a lock holder's user id → display string (email or name) so a
   *  locked-by-other row shows "Checked out by <person>". Optional: callers that
   *  don't supply it fall through to the generic "Checked out by someone else" label. */
  holderEmailById?: Map<UserId, string>;
  currentUserId: UserId;
  canEdit?: boolean;
  onSelect: (id: FileId) => void;
  /** A row action finished. With the file's id only that row changed; without
   *  one the catalog itself did (a never-checked-in draft was discarded). */
  onActionComplete?: (fileId?: FileId) => void;
  // Multi-select
  selectedIds?: Set<FileId>;
  onToggleSelect?: (id: FileId) => void;
  onToggleSelectAll?: () => void;
  allSelected?: boolean;
  // Local folder sync
  localFiles?: LocalFile[] | null;
  versionsByFileId?: Map<FileId, Version[]>;
  /**
   * Relative paths (as built by useLocalFolderScan, i.e. folder hierarchy +
   * filename) of files SolidWorks currently has open for editing — derived
   * from its `~$` lock sidecars. A row whose relativePath is in this set shows
   * an informational "Open in SolidWorks" badge. Informational only; no action.
   */
  openInSw?: Set<string>;
  // Download support
  vaultRoot?: string | null;
  folders?: Folder[];
  /** Active vault id — threaded to the row actions so a successful per-row
   *  download / get-latest / check-in records the materialization in the sync
   *  ledger (T6). Optional; null disables ledger recording. */
  vaultId?: string | null;
  /**
   * Per-vault download mode. In "manual" mode every server file with a known
   * latest version shows a "Download" action regardless of localMatch status,
   * because the user has opted out of background syncing and the row action
   * is their only way to pull bytes. Defaults to "auto" so callers that don't
   * pass this prop see the legacy behavior.
   */
  downloadMode?: "auto" | "manual";
  /**
   * Opens the row's action menu (same actions as the tree right-click) at the
   * given screen coords. Wired to a per-row kebab button AND the row's own
   * context-menu event, so file actions are discoverable without knowing
   * about right-click.
   */
  onRowMenu?: (file: VaultFile, x: number, y: number) => void;
  /** Begin dragging this file (all that are ticked, when it is) out of Helios. */
  onDragOut?: (e: React.DragEvent, ids: FileId[]) => void;
  /**
   * Direct subfolders of the current view, rendered as navigable rows ABOVE
   * the files (file-manager convention). Without these, a folder containing
   * only nested folders showed the "No files in this folder" empty state,
   * which read as a dead end.
   */
  childFolders?: Folder[];
  onOpenFolder?: (id: string) => void;
  /** Recursive file count per folder id, for the subfolder rows' detail. */
  fileCountByFolder?: Map<string, number>;
  /** What is left out of downloads: a file or folder that is not here because of it says so. */
  leaveOut?: LeaveOutTest | null;
}

/** Compact relative time for the Modified column ("3h ago", "2d ago"). */
function ago(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(iso).toLocaleDateString();
}

/**
 * Combined per-row state. Derives a single visual state from lock state +
 * local sync state. Lock takes priority because "someone owns this" is the
 * most actionable signal.
 */
type RowState =
  | "locked-other"          // someone else has it — don't touch
  | "locked-me-modified"    // you hold it AND have local changes — ready to check in
  | "locked-me"             // you hold it, no local changes yet
  | "modified-unlocked"     // local changes exist but no lock — danger; should check out
  | "vault-only"            // server-only; not on disk
  | "synced"                // matches latest, no lock
  | "neutral";              // no local-folder context, or vault-only with no folder

function lockStateFor(file: VaultFile, locks: Lock[], me: UserId) {
  const lock = locks.find((l) => l.file_id === file.id && l.released_at === null);
  if (!lock) return { kind: "none" as const };
  return lock.user_id === me
    ? { kind: "me" as const, lock }
    : { kind: "other" as const, lock };
}

interface RowStateInfo {
  state: RowState;
  /** Tailwind border-color class for the left stripe. */
  stripe: string;
  /** Tailwind classes for the status pill background + text. */
  pill: string;
  /** Pill label. */
  label: string;
  /** Optional pill prefix (small icon char). */
  glyph?: string;
}

// The vault status palette. This is now the SINGLE live renderer of vault
// status — the old LockBadge / LocalStatusBadge components were dead code and
// were deleted (DEAD-BADGES / V14), so there's no second palette to drift
// against. green = good, gold = needs attention, red = locked, neutral =
// absent; locked-by-me gets a slightly stronger red fill than locked-by-other
// so the user can tell at a glance which lock is theirs.
const PILL = {
  green: "bg-[#66BB6A]/20 text-[#9CCC65] border-[#66BB6A]/40",
  gold: "bg-[#FFB800]/20 text-asu-gold/90 border-[#FFB800]/40",
  redMe: "bg-[#EF5350]/30 text-[#EF9A9A] border-[#EF5350]/50",
  redOther: "bg-[#EF5350]/20 text-[#E57373] border-[#EF5350]/40",
  neutral: "bg-helios-line/40 text-helios-dim border-helios-line",
} as const;

function deriveRowState(
  lockK: ReturnType<typeof lockStateFor>,
  localStatus: "synced" | "modified" | "vault-only" | "no-folder" | undefined,
  holderEmailById: Map<UserId, string>,
): RowStateInfo {
  if (lockK.kind === "other") {
    const email = holderEmailById.get(lockK.lock.user_id);
    return {
      state: "locked-other",
      stripe: "border-[#EF5350]",
      pill: PILL.redOther,
      label: email ? `Checked out by ${email}` : "Checked out by someone else",
      glyph: "🔒",
    };
  }
  if (lockK.kind === "me") {
    if (localStatus === "modified") {
      return {
        state: "locked-me-modified",
        stripe: "border-[#FFB800]",
        pill: PILL.gold,
        label: "Checked out by you · Modified",
        glyph: "🔒",
      };
    }
    return {
      state: "locked-me",
      stripe: "border-[#EF5350]",
      pill: PILL.redMe,
      label: "Checked out by you",
      glyph: "🔒",
    };
  }
  if (localStatus === "modified") {
    return {
      state: "modified-unlocked",
      stripe: "border-[#FFB800]",
      pill: PILL.gold,
      label: "Modified",
      glyph: "●",
    };
  }
  if (localStatus === "vault-only") {
    return {
      state: "vault-only",
      stripe: "border-helios-line",
      pill: PILL.neutral,
      label: "Not local",
      glyph: "↓",
    };
  }
  if (localStatus === "synced") {
    return {
      state: "synced",
      stripe: "border-[#66BB6A]",
      pill: PILL.green,
      label: "Synced",
      glyph: "✓",
    };
  }
  // no-folder, or vault file with no local match info — neutral.
  return {
    state: "neutral",
    stripe: "border-helios-line",
    pill: PILL.neutral,
    label: "—",
  };
}

/** Small file-extension icon: same shape, different tint per extension. */
function FileTypeIcon({ name }: { name: string }) {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const tint =
    ext === "sldprt" ? "text-sky-400" :
    ext === "sldasm" ? "text-[#66BB6A]" :
    ext === "slddrw" ? "text-orange-400" :
    "text-helios-dim";
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      className={"shrink-0 " + tint}
      fill="currentColor"
      fillOpacity="0.7"
      stroke="currentColor"
      strokeOpacity="0.95"
      strokeWidth="0.6"
      strokeLinejoin="round"
    >
      <path d="M3 2.5a1 1 0 0 1 1-1h5L13 5.5v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11Z" />
      <path d="M9 1.5V5h4" fill="none" stroke="currentColor" strokeWidth="0.8" />
    </svg>
  );
}

function StatusPill({ info, title }: { info: RowStateInfo; title?: string }) {
  return (
    <span
      title={title ?? info.label}
      className={
        "inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium " +
        info.pill
      }
    >
      {info.glyph && <span aria-hidden className="leading-none">{info.glyph}</span>}
      <span>{info.label}</span>
    </span>
  );
}

/**
 * Informational badge shown next to the status pill when SolidWorks currently
 * has the file open for editing (a `~$` lock sidecar is present on disk). Uses
 * the same gold/amber palette as the attention pills, with a filled dot rather
 * than a glyph so it reads as a live "in use" indicator. No actions.
 */
function OpenInSwBadge() {
  return (
    <span
      className={
        "inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium " +
        PILL.gold
      }
      title="SolidWorks has this file open for editing"
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#FFB800]" />
      <span>Open in SolidWorks</span>
    </span>
  );
}

/** A press here may begin a drag of the row: not on what is pressed for itself, but the name. */
function dragsFrom(at: Element, row: Element): boolean {
  const own = at.closest('button, a, input, textarea, select, [role="dialog"], [data-no-drag]');
  return !own || !row.contains(own) || own === row || own.id.startsWith("file-row-name-");
}

export function FileTable({
  files,
  selected,
  locks,
  holderEmailById,
  currentUserId,
  canEdit = true,
  onSelect,
  onActionComplete,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  allSelected = false,
  localFiles,
  versionsByFileId,
  vaultRoot,
  folders = [],
  vaultId,
  downloadMode = "auto",
  openInSw,
  onRowMenu,
  onDragOut,
  childFolders = [],
  onOpenFolder,
  fileCountByFolder,
  leaveOut = null,
}: Props) {
  const hasMultiSelect = selectedIds !== undefined && onToggleSelect !== undefined;
  const versionsMap = useMemo(
    () => versionsByFileId ?? new Map<FileId, Version[]>(),
    [versionsByFileId],
  );

  // One local match per row, computed once per file/local/version/folder
  // snapshot instead of twice per row on every render (the rows below and
  // modifiedPairs both read it). null when the local scan isn't wired
  // (localFiles === undefined) — rows then show no local status at all.
  const localMatchById = useMemo(() => {
    if (localFiles === undefined) return null;
    const m = new Map<FileId, LocalMatch>();
    for (const f of files) m.set(f.id, matchLocal(f, localFiles, versionsMap, folders));
    return m;
  }, [files, localFiles, versionsMap, folders]);

  // (fileId, local sha256) for every "modified" row in view - the only rows
  // that need an older-version lookup (synced is already at latest,
  // vault-only has no local file). Memoized on the file/local/version
  // snapshots so useLocalVersionNums only refetches when the underlying data
  // actually changes, not on every render.
  const modifiedPairs = useMemo(() => {
    if (!localFiles || !localMatchById) return [];
    const pairs: { fileId: FileId; sha256: string; at: string | null }[] = [];
    for (const f of files) {
      const m = localMatchById.get(f.id);
      if (m?.status === "modified" && m.local?.sha256) {
        pairs.push({ fileId: f.id, sha256: m.local.sha256, at: f.latest_version_id });
      }
    }
    return pairs;
  }, [files, localFiles, localMatchById]);
  const localVersionNums = useLocalVersionNums(modifiedPairs);

  // A vault folder is set and its scan has not landed (null, not left out):
  // the row actions that write bytes wait for it.
  const scanReady = !(vaultRoot && localFiles === null);

  // Lock-holder name resolution is supplied by the parent (BrowseScreen wires
  // useVaultUsers). When absent we use an empty map, which falls through to the
  // generic "Checked out by someone else" label in deriveRowState.
  const holderEmails = holderEmailById ?? new Map<UserId, string>();

  // Normalize the "open in SolidWorks" paths the same way matchLocal compares
  // (NFC + lowercase), so a row's expected path lines up regardless of case /
  // Unicode form. Built once per render; empty when the prop is absent.
  const openInSwNorm = useMemo(
    () => (openInSw ? new Set(Array.from(openInSw, (p) => normalizePathForCompare(p))) : null),
    [openInSw],
  );

  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 z-10 bg-helios-base/95 backdrop-blur text-left text-[11px] uppercase tracking-wider text-helios-dim">
        <tr>
          {hasMultiSelect && (
            <th className="w-10 px-3 py-2.5">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={onToggleSelectAll}
                aria-label="Select all"
                className="accent-asu-gold"
              />
            </th>
          )}
          <th className="px-2.5 py-2 font-medium">Name</th>
          <th className="px-2.5 py-2 font-medium">Status</th>
          {/* "Updated", not "Modified" — the Status pill already uses
              "Modified" for local-changes state; this column is the latest
              check-in time. Hidden on narrow panels — Name/Status/Actions are
              the load-bearing columns and must not be squeezed into wrapping. */}
          <th className="hidden px-2.5 py-2 font-medium lg:table-cell">Updated</th>
          <th className="px-2.5 py-2 font-medium">Actions</th>
          {onRowMenu && <th className="w-8 px-1 py-2" aria-label="Row menu" />}
          {/* Trailing spacer absorbs slack so Name/Status/Actions cluster on
              the left and sit next to each other, instead of Actions drifting
              to the far right edge on a wide panel. */}
          <th className="w-full" aria-hidden />
        </tr>
      </thead>
      <tbody>
        {[...childFolders]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((folder) => {
            const count = fileCountByFolder?.get(folder.id);
            const leftTip = leftOutTip(folderLeftOut(leaveOut, folder.id), folders, folder.id);
            return (
              <tr
                key={`folder-${folder.id}`}
                role="button"
                tabIndex={0}
                aria-label={`Open folder ${folder.name}`}
                onClick={() => onOpenFolder?.(folder.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenFolder?.(folder.id);
                  }
                }}
                className="group cursor-pointer border-b border-helios-line/60 outline-none transition-colors hover:bg-helios-panel/60 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-asu-gold"
              >
                {hasMultiSelect && <td className="w-10 px-3 py-2" />}
                <td className="border-l-[3px] border-transparent px-2.5 py-1.5 text-helios-text">
                  <div className="flex items-center gap-2">
                    <svg
                      aria-hidden
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      className="shrink-0 text-asu-gold/80"
                      fill="currentColor"
                      fillOpacity="0.7"
                      stroke="currentColor"
                      strokeWidth="0.6"
                      strokeLinejoin="round"
                    >
                      <path d="M2 4a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4Z" />
                    </svg>
                    <span className="block max-w-[14rem] xl:max-w-[22rem] truncate text-[13px]" title={folder.name}>{folder.name}</span>
                    {leftTip && <LeftOutIcon title={leftTip} />}
                  </div>
                </td>
                <td className="whitespace-nowrap px-2.5 py-1.5 text-xs text-helios-dim" title={leftTip ?? undefined}>
                  {leftTip ? "Not synced · " : ""}Folder{count !== undefined ? ` · ${count} file${count === 1 ? "" : "s"}` : ""}
                </td>
                <td className="hidden px-2.5 py-1.5 font-mono-num text-xs text-helios-dim lg:table-cell">—</td>
                <td className="whitespace-nowrap px-2.5 py-1.5 text-xs text-helios-dim opacity-40 transition-opacity group-hover:opacity-100">
                  Open →
                </td>
                {onRowMenu && <td className="w-8 px-1 py-1.5" />}
                <td aria-hidden />
              </tr>
            );
          })}
        {files.length === 0 && childFolders.length === 0 && (
          <tr>
            <td
              colSpan={(hasMultiSelect ? 6 : 5) + (onRowMenu ? 1 : 0)}
              className="px-3 py-8 text-center text-sm italic text-helios-dim"
            >
              No files in this folder{canEdit ? " — drag files from Explorer to add them" : ""}
            </td>
          </tr>
        )}
        {files.map((f) => {
          const isSel = selected === f.id;
          const lk = lockStateFor(f, locks, currentUserId);
          const localMatch = localMatchById?.get(f.id) ?? null;
          let info = deriveRowState(
            lk,
            localMatch?.status,
            holderEmails,
          );
          const leftTip = info.state === "vault-only" ? leftOutTip(leaveOut?.(f), folders) : null;
          if (leftTip) info = { ...info, label: "Not synced", glyph: undefined };
          // Open-in-SolidWorks: a `~$` sidecar for this file was seen by the
          // scan. Compute the row's expected relative path exactly like
          // matchLocal (vaultRelativePath → normalize) so the key lines up.
          const isOpenInSw =
            openInSwNorm?.has(normalizePathForCompare(vaultRelativePath(f, folders))) ?? false;
          return (
            <tr
              key={f.id}
              role="button"
              tabIndex={0}
              aria-current={isSel ? "page" : undefined}
              // Name the row via aria-labelledby pointing at the visible file
              // name span (below) instead of a redundant aria-label string.
              // This drops the double-announce AND scopes the row's accessible
              // name to just the file name — without it, a role="button" row
              // would otherwise absorb the inner action-button labels (Check
              // In, Get Latest, …) into its own name (FileTable aria-label
              // a11y smell).
              aria-labelledby={`file-row-name-${f.id}`}
              draggable={!!onDragOut}
              // Decided by what is pressed, before the browser decides whether a drag
              // may begin: the dialogs of a row are inside it, and their text is picked.
              onPointerDownCapture={onDragOut && ((e) => { e.currentTarget.draggable = dragsFrom(e.target as Element, e.currentTarget); })}
              onDragStart={onDragOut && ((e) => { if (e.target === e.currentTarget && e.currentTarget.draggable) onDragOut(e, selectedIds?.has(f.id) ? [...selectedIds] : [f.id]); })}
              onClick={() => onSelect(f.id)}
              // Double-click = file-manager convention: jump to the local
              // copy in Explorer when one exists (single click already opens
              // the detail panel).
              onDoubleClick={() => {
                if (localMatch?.local) void revealInExplorer(localMatch.local.absolutePath);
              }}
              onContextMenu={(e) => {
                if (!onRowMenu) return;
                e.preventDefault();
                onRowMenu(f, e.clientX, e.clientY);
              }}
              onKeyDown={(e) => {
                // Only react to keys pressed ON THE ROW ITSELF. The row's
                // action buttons render modals (check-in comment, confirms) as
                // DOM descendants of this <tr>, so without this guard every
                // Space/Enter typed in the comment textarea bubbled here and
                // got preventDefault'd — users literally could not type spaces
                // in check-in notes (SPACE-EATER).
                if (e.target !== e.currentTarget) return;
                // Keyboard parity with the row's click affordance: Enter/Space
                // opens the file detail panel. Other keys (Tab etc.) pass
                // through untouched.
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(f.id);
                }
              }}
              className={
                "group cursor-pointer border-b border-helios-line/60 outline-none transition-colors " +
                "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-asu-gold " +
                (isSel
                  ? "bg-helios-line/80"
                  : "hover:bg-helios-panel/60")
              }
            >
              {hasMultiSelect && (
                <td
                  // Stop propagation on the whole cell so clicks in the
                  // cell padding (around the small checkbox itself) toggle
                  // selection instead of falling through to the <tr>
                  // onClick which would open the file detail panel.
                  className="w-10 px-3 py-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleSelect!(f.id);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds!.has(f.id)}
                    // onChange still has stopPropagation as a backup —
                    // some browsers fire change before the cell's click
                    // handler reaches stopPropagation.
                    onChange={(e) => e.stopPropagation()}
                    aria-label={`Select ${f.name}`}
                    className="accent-asu-gold"
                  />
                </td>
              )}
              <td
                className={
                  "px-2.5 py-1.5 text-helios-text border-l-[3px] " + info.stripe
                }
              >
                <div className="flex items-center gap-2">
                  <FileTypeIcon name={f.name} />
                  {localMatch?.local ? (
                    // Local copy exists — name is a button that reveals it in
                    // Explorer. stopPropagation prevents the row's onSelect from
                    // also firing (row stays selected where it already was).
                    <button
                      id={`file-row-name-${f.id}`}
                      type="button"
                      title={`${f.name}
Click to reveal in ${FILE_MANAGER}`}
                      className="block max-w-[14rem] xl:max-w-[22rem] truncate font-mono-num text-[13px] hover:underline cursor-pointer bg-transparent border-0 p-0 text-left text-helios-text"
                      onClick={(e) => {
                        e.stopPropagation();
                        void revealInExplorer(localMatch.local!.absolutePath);
                      }}
                    >
                      {f.name}
                    </button>
                  ) : (
                    <span id={`file-row-name-${f.id}`} className="block max-w-[14rem] xl:max-w-[22rem] truncate font-mono-num text-[13px]" title={f.name}>{f.name}</span>
                  )}
                </div>
              </td>
              <td className="px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {leftTip && <LeftOutIcon title={leftTip} />}
                  <StatusPill
                    info={info}
                    title={
                      leftTip ?? (lk.kind !== "none"
                        ? `${info.label} — since ${ago(lk.lock.acquired_at)}`
                        : info.label)
                    }
                  />
                  {isOpenInSw && <OpenInSwBadge />}
                </div>
              </td>
              <td
                className="hidden whitespace-nowrap px-2.5 py-1.5 font-mono-num text-xs text-helios-dim lg:table-cell"
                title={
                  f.latest
                    ? `v${f.latest.version_num}${f.latest.comment ? ` · "${f.latest.comment}"` : ""}`
                    : "No versions yet"
                }
              >
                <span className="flex items-center gap-1.5">
                  {(() => {
                    // Which version the LOCAL copy actually is, not just that
                    // it's stale - versionsMap only carries the latest per
                    // file, so an older "modified" revision is named via the
                    // separate localVersionNums lookup (by fileId + local sha).
                    const localNum = localMatch?.local?.sha256
                      ? localVersionNums.get(localVersionKey(f.id, localMatch.local.sha256))
                      : undefined;
                    const badge = versionBadge(localMatch?.status, f.latest?.version_num, localNum);
                    if (!badge) return null;
                    return (
                      <span
                        className={
                          "rounded border px-1 py-0.5 text-[10px] font-medium leading-none " +
                          (badge.tone === "warn"
                            ? "border-[#FFB800]/40 bg-[#FFB800]/20 text-asu-gold/90"
                            : "border-helios-line bg-helios-line/40 text-helios-dim")
                        }
                        title={badge.title}
                      >
                        {badge.text}
                      </span>
                    );
                  })()}
                  {f.latest ? ago(f.latest.created_at) : "-"}
                </span>
              </td>
              <td className="px-2.5 py-1.5" data-no-drag>
                <div className="flex flex-wrap items-center justify-start gap-1.5">
                  {info.state !== "locked-me" && info.state !== "locked-me-modified" && info.state !== "locked-other" && canEdit && (
                    <CheckOutButton
                      fileId={f.id}
                      onDone={() => onActionComplete?.(f.id)}
                      vaultRoot={vaultRoot ?? null}
                      folderId={f.folder_id}
                      fileName={f.name}
                      folders={folders}
                      vaultId={vaultId ?? null}
                      latestSha={versionsMap.get(f.id)?.[0]?.sha256 ?? null}
                      localFile={localMatch?.local}
                      scanReady={scanReady}
                    />
                  )}
                  {(info.state === "locked-me" || info.state === "locked-me-modified") && (
                    <>
                      <CheckInButton
                        fileId={f.id}
                        localFile={localMatch?.local}
                        onDone={() => onActionComplete?.(f.id)}
                        vaultRoot={vaultRoot ?? null}
                        folderId={f.folder_id}
                        fileName={f.name}
                        folders={folders}
                        vaultId={vaultId ?? null}
                        latest={versionsMap.get(f.id)?.[0] ?? null}
                      />
                      <CancelButton
                        fileId={f.id}
                        // Cancel on a draft soft-deletes the file: the row leaves the catalog.
                        onDone={() => onActionComplete?.(f.latest_version_id == null ? undefined : f.id)}
                        vaultRoot={vaultRoot ?? null}
                        folderId={f.folder_id}
                        fileName={f.name}
                        folders={folders}
                        vaultId={vaultId ?? null}
                        latestSha={versionsMap.get(f.id)?.[0]?.sha256 ?? null}
                        latestVersionId={f.latest_version_id ?? null}
                        localFile={localMatch?.local}
                      />
                    </>
                  )}
                  {(() => {
                    // Manual mode: surface a Download action on every file that
                    // has a latest version, regardless of localMatch — including
                    // "synced" (user may want to re-pull after a local edit) and
                    // "no-folder" (vaultRoot is unset → button uses a save
                    // dialog so the user can still get the bytes).
                    //
                    // Auto mode: keep the original gate — button only shows for
                    // "vault-only" or "modified" rows that have a vault folder,
                    // because background sync already handles the rest.
                    const showButton =
                      downloadMode === "manual"
                        ? true
                        : (localMatch?.status === "vault-only" || localMatch?.status === "modified") && !!vaultRoot;
                    if (!showButton) return null;
                    return (
                      <GetLatestButton
                        fileId={f.id}
                        fileName={f.name}
                        folderId={f.folder_id}
                        latestSha={versionsMap.get(f.id)?.[0]?.sha256 ?? null}
                        vaultRoot={vaultRoot ?? null}
                        folders={folders}
                        vaultId={vaultId ?? null}
                        onDone={() => onActionComplete?.(f.id)}
                        variant={downloadMode}
                        // Only a WRITABLE differing copy can hold edits: a read-only
                        // copy that just lags a teammate's newer version is clean
                        // (reconciliation only ever freezes synced copies), so
                        // pulling the update shouldn't warn about lost changes.
                        localModified={localMatch?.status === "modified" && localMatch.local?.readonly !== true}
                        scanReady={scanReady}
                        localSeen={localMatch && localMatch.status !== "no-folder" ? !!localMatch.local : undefined}
                      />
                    );
                  })()}
                </div>
              </td>
              {onRowMenu && (
                <td className="w-8 px-1 py-1.5">
                  <button
                    type="button"
                    aria-label={`Actions for ${f.name}`}
                    title="More actions"
                    onClick={(e) => {
                      e.stopPropagation();
                      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      onRowMenu(f, r.left, r.bottom + 2);
                    }}
                    className="rounded px-1.5 py-0.5 text-helios-dim opacity-40 transition-opacity hover:bg-helios-line hover:text-helios-text focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-asu-gold group-hover:opacity-100"
                  >
                    ⋯
                  </button>
                </td>
              )}
              {/* Slack-absorbing spacer so the columns above cluster left. */}
              <td aria-hidden />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
