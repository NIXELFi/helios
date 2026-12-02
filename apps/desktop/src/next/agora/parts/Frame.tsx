import type { ReactNode } from "react";
import { NoteBar, PaneEdge, ReachLine, plural, useMedia, usePaneSize, cx } from "../../kit";
import { dropAgoraNote, useAgoraNote } from "../act";
import { useAgora } from "../services";
import { setUi, useUi } from "../ui";

/**
 * List, the thing at the right, its time below. Both sizes are remembered.
 * Under 1100 wide the thing goes below the list.
 */
export function Frame({ list, insp, strip, shown = true, stripId = "strip", stripHeight, slim }: {
  list: ReactNode; insp?: ReactNode; strip?: ReactNode; shown?: boolean;
  /** Pages with a chart below remember another height. */
  stripId?: string; stripHeight?: number;
  /** What is below still says what it must in one line of 44. */
  slim?: boolean;
}) {
  const note = useAgoraNote();
  const narrow = useMedia("(max-width: 1099px)");
  const small = useMedia("(max-width: 1400px)");
  const big = useMedia("(min-width: 1800px)");
  const low = useMedia("(max-height: 799px)");
  const [w, setW] = usePaneSize("agora.insp", big ? 460 : small ? 320 : 368, 280, 560);
  // Short and narrow (200 percent zoom): the list keeps three rows, the strip goes to one line or goes, the thing takes the rest.
  const short = useMedia("(max-height: 659px)") && narrow;
  const below = short && !slim ? undefined : strip;
  const first = stripHeight ?? (low ? 112 : 140);
  const [h, setH] = usePaneSize(`agora.${stripId}`, first, 84, 320);
  const right = !!insp && shown;
  return (
    <div
      className={cx("nx-ag", narrow && "nx-narrow", !right && "nx-noinsp", !below && "nx-nostrip", short && "nx-short")}
      style={narrow
        ? { gridTemplateRows: `minmax(${right ? "236px" : "0"},1fr) ${right ? `minmax(0,var(--ag-ih,${short ? 220 : 264}px))` : "0"} ${below ? `${short ? 44 : Math.min(h, 132)}px` : "0"}` }
        : { gridTemplateColumns: `minmax(0,1fr) ${right ? `${w}px` : "0"}`, gridTemplateRows: `minmax(0,1fr) ${below ? `${h}px` : "0"}` }}
    >
      <div className="nx-ag-main" data-pane-wrap="">
        <div className="nx-ag-list">{list}</div>
        <BackLine />
        <NoteBar note={note} onClear={dropAgoraNote} />
      </div>
      {right && (
        <div className="nx-ag-insp">
          {insp}
          {!narrow && <PaneEdge side="start" value={w} onChange={setW} min={280} max={560} label="Details width" reset={big ? 460 : small ? 320 : 368} />}
        </div>
      )}
      {below && (
        <div className="nx-ag-strip">
          {below}
          {!narrow && <PaneEdge side="top" value={h} onChange={setH} min={84} max={320} label="Height" reset={first} />}
        </div>
      )}
    </div>
  );
}

/** Undo would drop somebody's vote: it says whose part and how many, like the edit did. */
function BackLine() {
  const { back } = useUi();
  const a = useAgora();
  if (!back) return null;
  const names = (xs: readonly string[]) => xs.slice(0, 3).join(", ") + (xs.length > 3 ? ` and ${xs.length - 3} more` : "");
  const votes = back.drops.reduce((n, d) => n + d.votes, 0);
  return (
    <ReachLine commit="Put back and restart approval" testId="undo-restarts" why={a?.off} onClose={() => setUi({ back: null })} onCommit={() => { const run = back.run; setUi({ back: null }); run(); }}>
      <span>Puts back {names(back.rows)}.</span>
      <b className="nx-b5 nx-block">This restarts approval of {names(back.drops.map((d) => d.title))}: {plural(votes, "vote")} {votes === 1 ? "is" : "are"} dropped.</b>
      {back.left && <span className="nx-q nx-block">{back.left}</span>}
    </ReachLine>
  );
}
