import { lazy } from "react";
import type { NextModule } from "../shell";
import { ProjectsProvider } from "./Provider";

/*
 * Projects. `open("pm", place)` from another module takes a PmPlace (place.ts):
 *   { task: taskId }                          the task, in the scope it is in
 *   { scope: "mine" | "car" | "late" }
 *   { scope: "subteam", subteamId }
 *   { view: "dashboard" | "table" | "board" | "calendar" | "gantt" | "graph" | "activity" | "productivity" }  (timeline, list, progress, team still work)
 *   { create: { title?, subteamId?, due? } }  opens the New task sheet
 * Data: `usePmStore` (@pm/lib/pmStore) and `usePmWorkspaceState` (@pm/lib/usePmWorkspace).
 * The workspace loads when Today or Projects is opened, or when `wakeProjects()` is called.
 */
export const module: NextModule = {
  id: "pm",
  component: lazy(() => import("./View").then((m) => ({ default: m.ProjectsView }))),
  Provider: ProjectsProvider,
  rank: 20,
};
