import type { ReactNode } from "react";
import { NoteBar, PaneEdge, ToastNotes, cx, useMedia, usePaneSize } from "../../kit";
import { simToasts } from "../../../modules/sim/lib/toast";
import { useHub } from "../hub";

export function Frame({ top, stage, stageHeight, body, side, strip, className, foot, fill, bodyHeight }: { /** Above everything in the pane. */ top?: ReactNode; stage?: ReactNode; stageHeight?: number; body: ReactNode; side?: ReactNode; strip?: ReactNode; className?: string; foot?: ReactNode; /** The body needs little: the stage takes the rest. */ fill?: boolean; bodyHeight?: number }) {
  const hub = useHub();
  const wide = useMedia("(min-width: 1800px)");
  const mid = useMedia("(min-width: 1400px)");
  const under = useMedia("(max-width: 1099px)");
  const low = useMedia("(max-height: 799px)");
  const base = wide ? 440 : mid ? 368 : 304;
  const [w, setW] = usePaneSize("sim.side", base, 264, 560);
  const shown = hub.inspector && !!side;
  return (
    <div className={cx("nx-sm-view", under && "nx-sm-under", className)} style={{ gridTemplateColumns: shown && !under ? `minmax(0,1fr) ${w}px` : "minmax(0,1fr)" }}>
      <div className="nx-sm-main">
        {top}
        {stage && <div className="nx-sm-stagebox" style={fill ? { flex: "1 1 0", minHeight: 168 } : { height: stageHeight ?? (under && low ? 168 : low ? 208 : wide ? 336 : 268) }}>{stage}</div>}
        <div className="nx-sm-body" style={fill ? { flex: bodyHeight ? `0 1 ${bodyHeight}px` : "0 1 auto" } : undefined}>{body}</div>
        <NoteBar note={hub.note.note} onClear={hub.note.clear} />
        <ToastNotes store={simToasts} />
        {foot}
      </div>
      {shown && <div className="nx-sm-side">{side}{!under && <PaneEdge side="start" value={w} onChange={setW} min={264} max={560} label="Details width" reset={base} />}</div>}
      {strip && !(under && low) && <div className="nx-sm-strip">{strip}</div>}
    </div>
  );
}
