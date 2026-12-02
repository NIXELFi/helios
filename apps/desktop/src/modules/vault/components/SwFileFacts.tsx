import { useState } from "react";
import { IS_WINDOWS } from "../../../lib/platform";
import { openInSolidWorks } from "../data/sw-open";
import { noType, tooNew, useSwYears } from "../data/useSwYears";
import { toast } from "../data/toast";

const CAD = /\.(sldprt|sldasm|slddrw)$/i;
export const canOpenInSw = (name: string | null): boolean => IS_WINDOWS && !!name && CAD.test(name);

/** SolidWorks is asked, and what it says is said: a large assembly takes a while. */
export function openPart(path: string, name: string): void {
  toast(`Opening ${name} in SolidWorks`, "info");
  void openInSolidWorks(path, name).then((r) => { if (!r.ok) toast(r.text, "error"); });
}

/** What SolidWorks is to this file: which one saved it, whether the one here may
 *  open it, and the way to open it. Nothing for other files. */
export function SwFileFacts({ name, path, sha }: { name: string; path: string | null; sha: string | null }) {
  const { yearOf, newestHere } = useSwYears();
  const [busy, setBusy] = useState(false);
  const year = yearOf(sha);
  const warn = [tooNew(year, newestHere), noType(name, year)].filter((x): x is string => !!x);
  const open = canOpenInSw(name);
  if (!open && year === null) return null;
  return (
    <div className="space-y-1.5 border-b border-helios-line px-3 py-2 text-xs">
      {warn.map((w) => <p key={w} role="status" className="text-helios-danger">{w}</p>)}
      <div className="flex items-center justify-between gap-2">
        <span className="text-helios-dim">{year !== null ? `Saved in SolidWorks ${year}` : ""}</span>
        {open && (
          <button
            type="button"
            disabled={!path || busy}
            title={path ? "Open the copy on this computer" : "Download it first"}
            onClick={() => { if (!path) return; setBusy(true); openPart(path, name); setTimeout(() => setBusy(false), 1500); }}
            className="rounded border border-helios-line px-2 py-0.5 text-helios-text hover:bg-helios-line disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-asu-gold"
          >
            Open in SolidWorks
          </button>
        )}
      </div>
    </div>
  );
}
