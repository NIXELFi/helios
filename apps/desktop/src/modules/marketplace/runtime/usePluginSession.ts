import { useCallback, useMemo, useState } from "react";
import type { CallObservation } from "./broker";

export interface SessionLine {
  kind: "log" | "notify" | "call";
  text: string;
  level?: "info" | "warn" | "error";
}

const LINES = 200;

/** What one running plugin said: its log, its notices and the calls it was refused. */
export function usePluginSession() {
  const [lines, setLines] = useState<SessionLine[]>([]);
  const add = useCallback((l: SessionLine) => setLines((c) => [...c, l].slice(-LINES)), []);
  const onLog = useCallback((text: string) => add({ kind: "log", text }), [add]);
  const onNotify = useCallback((text: string, level: "info" | "warn" | "error") => add({ kind: "notify", text, level }), [add]);
  const onCall = useCallback(
    (obs: CallObservation) => {
      if (obs.outcome === "ok") return; // only rejections and errors are worth reading
      add({ kind: "call", text: `${obs.method} -> ${obs.outcome}${obs.code ? ` (${obs.code})` : ""}`, level: "warn" });
    },
    [add],
  );
  /** The newest thing it asked the host to say out loud. */
  const notice = useMemo(() => [...lines].reverse().find((l) => l.kind === "notify") ?? null, [lines]);
  return { lines, notice, onLog, onNotify, onCall };
}
