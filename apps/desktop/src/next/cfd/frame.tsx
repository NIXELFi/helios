/* The same four panes in every view of a design: stage, body, inspector, strip. */
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { PaneEdge, NoteBar, cx, useMedia, usePaneSize, useStored } from "../kit";
import { useHub } from "./hub";

interface Frame {
  inspector: boolean;
  /** The view on screen has something for the pane at the right. */
  hasSide: boolean;
  /** The view on screen acts from the pane at the right: it is not hidden there. */
  kept: boolean;
  setInspector: (v: boolean) => void;
  /** No `side`: the page has nothing beside it. `tall`: the stage takes the room, the body is a line under it. */
  layout: (p: { stage?: ReactNode; body: ReactNode; side?: ReactNode; strip?: ReactNode; className?: string; tall?: boolean; /** The main action is in `side`: it shows with Details hidden too. */ keep?: boolean }) => JSX.Element;
}
const Ctx = createContext<Frame | null>(null);
export const useFrame = (): Frame => useContext(Ctx)!;

export function FrameProvider({ children }: { children: ReactNode }) {
  const hub = useHub();
  const [inspector, setInspector] = useStored("helios.next.cfd.inspector", true);
  const [has, setHas] = useState({ side: true, kept: false });
  const wide = useMedia("(min-width: 1800px)");
  const mid = useMedia("(min-width: 1400px)");
  const under = useMedia("(max-width: 1099px)");
  const low = useMedia("(max-height: 799px)");
  const base = wide ? 440 : mid ? 368 : 304;
  const [w, setW] = usePaneSize("cfd.side", base, 264, 560);
  const sh = low ? 196 : wide ? 336 : mid ? 268 : 224;
  const layout: Frame["layout"] = ({ stage, body, side, strip, className, tall, keep }) => {
    const on = (inspector || !!keep) && !!side;
    return (
    <div className={cx("nx-cf-view", !on && "nx-cf-noside", under && "nx-cf-under", tall && "nx-cf-tall", className)} style={{ gridTemplateColumns: on && !under ? `minmax(0,1fr) ${w}px` : "minmax(0,1fr)" }}>
      <HasSide on={!!side} kept={!!side && !!keep} set={setHas} />
      <div className="nx-cf-main">
        {stage && <div className="nx-cf-stagebox" style={{ height: tall ? undefined : sh }}>{stage}</div>}
        <div className="nx-cf-body" data-pane tabIndex={-1}>{body}</div>
        <NoteBar note={hub.note.note} onClear={hub.note.clear} />
      </div>
      {on && (
        <div className="nx-cf-side">
          {side}
          {!under && <PaneEdge side="start" value={w} onChange={setW} min={264} max={560} label="Details width" reset={base} />}
        </div>
      )}
      {strip && <div className="nx-cf-strip">{strip}</div>}
    </div>
    );
  };
  return <Ctx.Provider value={{ inspector, setInspector, hasSide: has.side, kept: has.kept, layout }}>{children}</Ctx.Provider>;
}

function HasSide({ on, kept, set }: { on: boolean; kept: boolean; set: (v: { side: boolean; kept: boolean }) => void }) {
  useLayoutEffect(() => { set({ side: on, kept }); return () => set({ side: true, kept: false }); }, [on, kept, set]);
  return null;
}
