import type { ReactNode } from "react";
import { NoteBar, PaneEdge, cx, useMedia, useNote, usePaneSize } from "../kit";
import "./bench.css";

/** Stage above the list, details at the right, time below. */
export interface FrameProps { stage?: ReactNode; stageHeight?: number; body?: ReactNode; side?: ReactNode; strip?: ReactNode; /** The stage takes what the body leaves. */ fill?: boolean }
export function Bench({ stage, stageHeight, body, side, strip, fill, note, open, pane }: FrameProps & { note: ReturnType<typeof useNote>; open: boolean; pane: string }) {
  const wide = useMedia("(min-width: 1800px)");
  const mid = useMedia("(min-width: 1400px)");
  const under = useMedia("(max-width: 1099px)");
  const low = useMedia("(max-height: 799px)");
  const base = wide ? 420 : mid ? 360 : 312;
  const [w, setW] = usePaneSize(pane, base, 280, 560);
  const shown = open && !!side;
  return (
    <div className={cx("nx-bn-view", under && "nx-bn-under")} style={{ gridTemplateColumns: shown && !under ? `minmax(0,1fr) ${w}px` : "minmax(0,1fr)" }}>
      <div className="nx-bn-main">
        {stage && <div className="nx-bn-stagebox" style={fill ? { flex: "1 1 0", minHeight: 200 } : { height: stageHeight ?? (low ? 220 : wide ? 360 : 292) }}>{stage}</div>}
        {body && <div className="nx-bn-body" style={fill ? { flex: "0 1 auto" } : undefined}>{body}</div>}
        <NoteBar note={note.note} onClear={note.clear} />
      </div>
      {shown && <div className="nx-bn-side">{side}{!under && <PaneEdge side="start" value={w} onChange={setW} min={280} max={560} label="Details width" reset={base} />}</div>}
      {strip && !(under && low) && <div className="nx-bn-strip">{strip}</div>}
    </div>
  );
}
