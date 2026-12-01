import { Suspense, lazy, useEffect } from "react";
import { useCommands, useFaces, useShell, type ProviderProps } from "../shell";
import { sleepProjects, useWoken } from "./wake";

// The frame loads this file. The store, the reads and realtime come with Runtime.
const Runtime = lazy(() => import("./Runtime"));

/** Before Projects was opened once, its own commands are not there to be found. */
function ColdCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "pm:new", title: "New task...", also: "add create todo", keys: "Mod+N", module: "pm", run: () => open("pm", { create: {} }) },
    { id: "pm:mine", title: "Go to Mine", also: "my tasks work", module: "pm", run: () => open("pm", { scope: "mine" }) },
    { id: "pm:car", title: "Go to All subteams", also: "whole car all teams everyone", module: "pm", run: () => open("pm", { scope: "car" }) },
    { id: "pm:late", title: "Go to Late, everyone", also: "overdue", module: "pm", run: () => open("pm", { scope: "late" }) },
    { id: "pm:calendar", title: "Show the calendar", also: "month events deadlines", module: "pm", run: () => open("pm", { view: "calendar" }) },
    { id: "pm:gantt", title: "Show the gantt", also: "bars plan", module: "pm", run: () => open("pm", { view: "gantt" }) },
    { id: "pm:timeline", title: "Show the timeline", also: "plan chain season", module: "pm", run: () => open("pm", { view: "timeline" }) },
    { id: "pm:board", title: "Show the board", also: "kanban columns", module: "pm", run: () => open("pm", { view: "board" }) },
    { id: "pm:table", title: "Show the table", also: "list tasks", module: "pm", run: () => open("pm", { view: "table" }) },
    { id: "pm:productivity", title: "Show productivity", also: "progress statistics velocity", module: "pm", run: () => open("pm", { view: "productivity" }) },
  ], [open]);
  return null;
}

/** One workspace for Projects, Today and Search. Nothing runs until one of them is opened. */
export function ProjectsProvider({ enabled, visited, active, children }: ProviderProps) {
  useFaces(enabled);
  const woken = useWoken();
  // A sign out ends what Search asked for. Not Runtime's own unmount: that would
  // take it down again the moment it was asked for.
  useEffect(() => {
    if (!enabled) sleepProjects();
  }, [enabled]);
  const wanted = enabled && (visited.has("pm") || visited.has("today") || woken);
  return (
    <>
      {children}
      {enabled && !visited.has("pm") && <ColdCommands />}
      {wanted && (
        <Suspense fallback={null}>
          <Runtime onScreen={active === "pm" || active === "today"} />
        </Suspense>
      )}
    </>
  );
}
