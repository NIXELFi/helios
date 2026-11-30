// SolidWorks changes assemblies that use an edited part, also ones nobody opened.
// Said over the list, while it is so.

import { useEffect, useMemo, useState } from "react";
import { useModuleLive } from "../../../shell/module-activity";
import { IS_WINDOWS } from "../../../lib/platform";
import { useSwDocs } from "../data/useSwDocs";
import { swUnsaved } from "../data/sw-unsaved";
import type { Folder, Lock, UserId, VaultFile } from "../data/types";

/** Hide is about these changes: gone for this long, the next ones are news. */
const FORGET_MS = 20_000;

interface Props {
  files: readonly VaultFile[] | null | undefined;
  folders: Folder[] | null | undefined;
  vaultPath: string | null;
  locks: readonly Lock[] | null | undefined;
  me: UserId | null;
  nameOf: (id: UserId) => string | null;
  onSelect: (id: string) => void;
}

export function SwChangesBanner({ files, folders, vaultPath, locks, me, nameOf, onSelect }: Props) {
  const live = useModuleLive();
  const docs = useSwDocs(live && IS_WINDOWS);
  const list = useMemo(() => swUnsaved(docs, files ?? [], folders ?? [], vaultPath, locks ?? null, me), [docs, files, folders, vaultPath, locks, me]);
  const key = list.map((x) => `${x.file.id}:${x.holder ?? ""}`).sort().join("|");
  const [hidden, setHidden] = useState("");
  const none = list.length === 0;
  useEffect(() => {
    if (!none) return;
    const t = setTimeout(() => setHidden(""), FORGET_MS);
    return () => clearTimeout(t);
  }, [none]);
  if (none || key === hidden) return null;
  return (
    <div role="status" data-testid="sw-changes" className="border-b border-[#FFB300]/40 bg-[#FFB300]/10 px-3 py-1.5 text-xs">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 text-helios-text">
          SolidWorks has unsaved changes in {list.length === 1 ? "a file" : `${list.length} files`} you have not checked out:{" "}
          {list.slice(0, 5).map((x, n) => (
            <span key={x.file.id}>
              {n > 0 && ", "}
              <button type="button" className="underline underline-offset-2" onClick={() => onSelect(x.file.id)}>{x.file.name}</button>
              {x.holder && ` (${nameOf(x.holder) ?? "another member"} has it)`}
            </span>
          ))}
          {list.length > 5 && ` and ${list.length - 5} more`}. Check them out to keep the changes, or close them without saving.
        </span>
        <button type="button" onClick={() => setHidden(key)} className="text-[10px] uppercase tracking-wider text-helios-dim hover:text-helios-text">Hide</button>
      </div>
    </div>
  );
}
