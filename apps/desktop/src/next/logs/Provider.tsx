/* Light: loads with the frame. The runs themselves load on the first visit. */
import { useMemo } from "react";
import { loadRecentSessions, loadSessionMeta } from "../../lib/app-state";
import { labelFromPath, userSessionIdFor } from "../../lib/load-user-session";
import { matchScore, useCommands, useShell, useSearchSource, type ProviderProps, type SearchHit, type SearchSource } from "../shell";

/** Remembered runs, found before Logs was opened. */
function RunSource() {
  const { open } = useShell();
  const source = useMemo((): SearchSource => ({
    id: "logs-runs",
    label: "Runs",
    scope: "On this computer",
    search: (q) => {
      const out: SearchHit[] = [];
      let recents: string[] = [];
      try { recents = loadRecentSessions(); } catch { /* private window */ }
      for (const path of recents) {
        const id = userSessionIdFor(path);
        const label = loadSessionMeta(id)?.label?.trim() || labelFromPath(path);
        const score = Math.max(matchScore(q, label), matchScore(q, path) * 0.5);
        if (score > 0) out.push({ id: `run:${id}`, kind: "run", title: label, fact: "Log", score, open: () => open("logs", { run: id, path }) });
      }
      return out;
    },
  }), [open]);
  useSearchSource(source);
  return null;
}

/** Of the layouts only the names: their panes come with the View. */
function coldLayouts(): { id: string; label: string }[] {
  try {
    const raw = JSON.parse(localStorage.getItem("helios.logs.layouts.v1") ?? "null") as { version?: unknown; layouts?: unknown } | null;
    if (raw?.version === 1 && Array.isArray(raw.layouts)) {
      const got = raw.layouts.filter((l): l is { id: string; label: string } => !!l && typeof l.id === "string" && typeof l.label === "string");
      if (got.length) return got;
    }
  } catch { /* unreadable or a private window: the ones that come with Helios */ }
  return [{ id: "driver", label: "Driver" }, { id: "health", label: "Engine health" }, { id: "brakes", label: "Brakes" }, { id: "dampers", label: "Dampers" }];
}

/** Before Logs was opened once, its own commands are not there to be found. */
function ColdCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "logs.open", title: "Open a log...", also: "csv file motec link", keys: "Mod+O", module: "logs", run: () => { open("logs"); void import("./runs").then((m) => m.openLog()); } },
    ...coldLayouts().map((l) => ({ id: `logs.layout.${l.id}`, title: `Layout ${l.label}`, also: "workspace", module: "logs" as const, run: () => open("logs", { layout: l.id }) })),
    { id: "logs.import", title: "Open layouts from a file...", also: "import workspace helios bundle", module: "logs", run: () => { open("logs"); void import("./exports").then((m) => m.importLayouts()); } },
    { id: "logs.math", title: "New math channel...", also: "formula expression", module: "logs", run: () => { open("logs"); void import("./MathPanel").then((m) => m.newMath()); } },
  ], [open]);
  return null;
}

export function LogsProvider({ enabled, visited, children }: ProviderProps) {
  return (
    <>
      <RunSource />
      {enabled && !visited.has("logs") && <ColdCommands />}
      {children}
    </>
  );
}
