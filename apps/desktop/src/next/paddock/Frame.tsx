import { Bench, type FrameProps } from "../bench/Bench";
import { useHub } from "./hub";

export function Frame(p: FrameProps) {
  const hub = useHub();
  return <Bench {...p} note={hub.note} open={hub.inspector} pane="paddock.side" />;
}
