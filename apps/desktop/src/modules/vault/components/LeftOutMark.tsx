import { leftOutWhy, type LeftOut, type LeftOutNames } from "../data/leave-out";
import type { Folder, FolderId } from "../data/types";

/** Cloud with a line through it: left out of downloads, so not synced. The words are in its tooltip. */
export function LeftOutIcon({ title }: { title?: string }) {
  return (
    <span className="shrink-0 text-helios-dim" title={title} role="img" aria-label="Not synced">
      <svg aria-hidden width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4.6 3.6a3.6 3.6 0 0 1 5.8 2.8a2.4 2.4 0 0 1 1 4.3M9.4 11.2H4.2a2.8 2.8 0 0 1-.8-5.5" strokeWidth="1.3" />
        <path d="M1.8 1.8l10.4 10.4" strokeWidth="1.4" />
      </svg>
    </span>
  );
}

const HOW = "It is in the vault. To get it anyway, right-click it and choose Download.";

export function leftOutTip(l: LeftOut | null | undefined, folders: readonly Folder[], self?: FolderId): string | null {
  return l ? `Not synced. ${leftOutWhy(l, nameIn(folders), self)} ${HOW}` : null;
}
const nameIn = (folders: readonly Folder[]): LeftOutNames => (id) => folders.find((f) => f.id === id)?.name;

/** Over the list of a folder that is left out: that it is, why, and the way to have it. */
export function LeftOutBar({ l, folder, folders, count, busy, onDownload }: {
  l: LeftOut; folder: FolderId; folders: readonly Folder[]; count: number; busy: boolean; onDownload: () => void;
}) {
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-helios-line bg-helios-panel px-3 py-1.5 text-xs text-helios-dim">
      <LeftOutIcon />
      <span className="min-w-0 flex-1"><span className="font-medium text-helios-text">Not synced.</span> {leftOutWhy(l, nameIn(folders), folder)} Newer versions come when you download them.</span>
      {count > 0 && (
        <button type="button" disabled={busy} onClick={onDownload} className="rounded border border-asu-gold/70 bg-asu-gold/15 px-2 py-0.5 text-helios-text hover:bg-asu-gold/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold disabled:opacity-50">
          Download anyway ({count} file{count === 1 ? "" : "s"})
        </button>
      )}
    </div>
  );
}
