import { memo, useEffect } from "react";
import { useThemeVersion } from "../../../lib/theme";
import { PmRouterProvider } from "@pm/lib/router";
import { SubteamThemeProvider } from "@pm/lib/subteamTheme";
import { DashboardViewClient } from "@pm/views/DashboardViewClient";
import { GraphViewClient } from "@pm/views/GraphViewClient";
import { TaskDetailSheet } from "@pm/components/TaskDetailSheet";
import { scopeKey } from "@pm/lib/nav";
import { usePmStore } from "@pm/lib/pmStore";
import { Button } from "../../kit";
import "@pm/pm.css";

/**
 * Two classic views that have no place in the new plan yet: the team board
 * (shared data, it must not be lost) and the dependency map. Untouched, in an
 * inset of their own colors, on the same store. The map opens the classic sheet.
 */
export default memo(function Inset({ kind, slug, title, onBack }: { kind: "team" | "graph"; slug: string | null; title: string; onBack: () => void }) {
  const version = useThemeVersion();
  const view = kind === "team" ? "dashboard" : "graph";
  useEffect(() => () => usePmStore.getState().selectTask(null), []);
  return (
    <div className="nx-pj-inset" data-t={`inset-${kind}`}>
      <div className="nx-pj-insethead">
        <span className="nx-b6">{kind === "team" ? "Team board" : "Dependency map"}, {title}</span>
        <span className="nx-q nx-s12 nx-cut">{kind === "team" ? "Shared with everyone in it" : "As it was before the new look"}</span>
        <span className="nx-pj-right"><Button small onClick={onBack}>Back to the plan</Button></span>
      </div>
      <div className="nx-pj-insetbody">
        <PmRouterProvider key={slug ?? "all"} initialPath={slug ? `/team/${slug}/${view}` : `/${view}`}>
          <div className="pm-root flex h-full w-full overflow-hidden bg-helios-base text-helios-text">
            <SubteamThemeProvider>
              <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div className="relative z-10 flex min-h-0 flex-1 flex-col">
                  {kind === "team" ? <DashboardViewClient key={`${scopeKey(slug)}${version}`} teamSlug={slug} /> : <GraphViewClient key={version} teamSlug={slug} />}
                </div>
              </main>
            </SubteamThemeProvider>
            <TaskDetailSheet />
          </div>
        </PmRouterProvider>
      </div>
    </div>
  );
});
