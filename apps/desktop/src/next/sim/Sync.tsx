/* Where the team's half stands. Said at the foot, always, and never as a toast that is gone. */
import { useEffect, useState } from "react";
import { Command, Mark, ageText, dateText } from "../kit";
import { useHub } from "./hub";

export function SyncFoot({ extra, extraTip }: { extra?: string; extraTip?: string }) {
  const hub = useHub();
  const { c } = hub;
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const s = c.sync;
  return (
    <footer className="nx-sm-foot">
      <span className="nx-cut nx-q">
        {c.fetching ? <><Mark name="ask" title="Fetching" /> Bringing a lap here</>
          : s.kind === "signed-out" ? "Only what is on this computer. "
          : s.kind === "syncing" ? (s.at ? `Team times from ${dateText(s.at, { time: true })}` : "Reading the team's times")
          : s.kind === "offline" ? <span data-tip={s.message}>{s.at ? `Team times from ${dateText(s.at, { time: true })}, the server cannot be reached` : "The team's times cannot be reached. This is what is on this computer."}</span>
          : `Team times, ${ageText(s.at) === "0 s" ? "just now" : `${ageText(s.at)} ago`}`}
      </span>
      {c.shareError && <span className="nx-danger nx-cut" data-tip={c.shareError}>Your runs did not reach the team</span>}
      {c.archiveError && <span className="nx-danger nx-cut" data-tip={c.archiveError}>This computer's runs could not be read</span>}
      <span className="nx-sm-footr">
        {extra && <span className="nx-q" data-tip={extraTip}>{extra}</span>}
        {s.kind === "signed-out" ? <Command onClick={hub.signIn}>Sign in...</Command> : <Command why={s.kind === "syncing" ? "Reading now" : null} onClick={() => { void c.refresh(); c.requestSync(); }}>{s.kind === "offline" || c.shareError ? "Try again" : "Read again"}</Command>}
      </span>
    </footer>
  );
}
