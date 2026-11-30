import { IconFileText } from "@tabler/icons-react";
import { Button, Icon, Pie, openContextMenu } from "../kit";
import type { RunEntry } from "../../lib/logs/logs-store";
import { findRun, loadRun, openLog, removeRun } from "./runs";

/** Nothing open. A track drawn in two lines, one action, and what was open before. */
export function EmptyLogs({ runs }: { runs: readonly RunEntry[] }) {
  return (
    <div className="nx-logs-none">
      <div className="nx-logs-nt nx-stage nx-flat" aria-hidden="true">
        <svg viewBox="0 0 760 430" fill="none">
          <path d="M120 150C70 190 92 250 150 268c44 14 40 52 92 78 70 34 150 22 214 6 44-11 74 30 122 18 60-15 34-70 8-98-22-24 4-48 44-52 70-7 84-70 30-104-50-32-96-22-130 2-40 28-66 8-110-10-70-28-150-34-206 4-42 28-58 8-94 38Z" stroke="var(--nx-line2)" strokeWidth="18" strokeLinejoin="round" />
          <path d="M120 150C70 190 92 250 150 268c44 14 40 52 92 78 70 34 150 22 214 6 44-11 74 30 122 18 60-15 34-70 8-98-22-24 4-48 44-52 70-7 84-70 30-104-50-32-96-22-130 2-40 28-66 8-110-10-70-28-150-34-206 4-42 28-58 8-94 38Z" stroke="var(--nx-content)" strokeWidth="14" strokeLinejoin="round" />
          <path d="M456 342v22" stroke="var(--nx-glyph)" strokeWidth="4" />
        </svg>
      </div>
      <div className="nx-logs-nc">
        <h2 className="nx-h-obj">No log open</h2>
        <p className="nx-q">MoTeC, Link and plain CSV, read on this computer. Drop one anywhere here.</p>
        <Button kind="filled" onClick={() => void openLog()} testId="open-first">Open a log...</Button>
        {runs.length > 0 && (
          <>
            <h3 className="nx-s12 nx-b6 nx-q">Open before</h3>
            <div className="nx-logs-recs nx-scroll">
              {runs.map((r) => (
                <button key={r.id} type="button" className="nx-logs-rec" aria-disabled={r.status === "loading" || undefined}
                  onClick={() => (r.status === "missing" ? void findRun(r.id) : void loadRun(r.id))}
                  onContextMenu={(e) => openContextMenu(e, [
                    r.status === "missing" ? { label: "Find the file...", run: () => void findRun(r.id) } : { label: "Open", run: () => void loadRun(r.id) },
                    "-",
                    { label: "Remove from this list", run: () => removeRun(r.id) },
                  ])}>
                  {r.status === "loading" ? <Pie value={null} label="Reading" /> : <Icon as={IconFileText} />}
                  <span className="nx-cut"><span className="nx-b5">{r.label}</span><br /><span className="nx-q nx-s12">{r.status === "missing" ? "Not found. Choose where it is" : r.status === "failed" ? "Could not be read" : r.status === "loading" ? "Reading" : r.path}</span></span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
