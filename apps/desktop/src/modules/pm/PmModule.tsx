import { useEffect, type ReactNode } from "react";
import { ModuleTransition } from "../../components/ModuleTransition";
import { useThemeVersion } from "../../lib/theme";
import { IconClipboardList } from "@tabler/icons-react";
import { useSupabaseClientOrNull, useUser } from "@helios/auth";
import { useModuleActive, useModuleLive } from "../../shell/module-activity";
import { hexToRgba } from "@helios/pm-ui";
import { SubteamThemeProvider, useSubteamTheme } from "@pm/lib/subteamTheme";
import { usePmStore } from "@pm/lib/pmStore";
import { usePmWorkspace } from "@pm/lib/usePmWorkspace";
import { useWriteError } from "@pm/lib/useWriteError";
import { PmRouterProvider, usePathname } from "@pm/lib/router";
import { activeTeamSlug, activeViewSegment, activeWorkspace, recallScopeView, scopeKey } from "@pm/lib/nav";
import { Sidebar } from "@pm/components/Sidebar";
import { TaskDetailSheet } from "@pm/components/TaskDetailSheet";
import { DeadlineReportWindow } from "@pm/components/DeadlineReportWindow";
import { DashboardViewClient } from "@pm/views/DashboardViewClient";
import { TableViewClient } from "@pm/views/TableViewClient";
import { BoardViewClient } from "@pm/views/BoardViewClient";
import { GanttViewClient } from "@pm/views/GanttViewClient";
import { GraphViewClient } from "@pm/views/GraphViewClient";
import { CalendarViewClient } from "@pm/views/CalendarViewClient";
import { ActivityFeedClient } from "@pm/views/ActivityFeedClient";
import { ProductivityViewClient } from "@pm/views/ProductivityViewClient";
import "./pm.css";

// Colored backdrop "aura" that tints the active view in the current scope's
// identity color (subteam color, or ASU maroon+gold for all-subteams). Purely
// decorative, sits behind the view content so it's instantly clear which
// subteam you're in.
function ScopeAura() {
  const { primary, secondary, isAllTeams } = useSubteamTheme();
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 0 }} aria-hidden>
      <div
        className="pm-aura pm-aura-tl"
        style={{ background: `radial-gradient(circle at center, ${hexToRgba(primary, 0.2)} 0%, transparent 62%)` }}
      />
      <div
        className="pm-aura pm-aura-br"
        style={{
          background: `radial-gradient(circle at center, ${hexToRgba(isAllTeams ? secondary : primary, isAllTeams ? 0.16 : 0.12)} 0%, transparent 62%)`,
        }}
      />
      <div
        className="pm-aura pm-aura-glow"
        style={{ background: `radial-gradient(circle at center, ${hexToRgba(primary, 0.1)} 0%, transparent 70%)` }}
      />
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-helios-base px-6 text-center text-sm text-helios-dim">
      {children}
    </div>
  );
}

function ComingSoon({ label }: { label: string }) {
  return <Centered>{label} is coming to the desktop PM tab soon.</Centered>;
}

// Reads the local router pathname and renders the matching PM view. Replaces
// the Next.js file-based routes.
function CurrentView() {
  const pathname = usePathname();
  const ws = activeWorkspace(pathname);
  const teamSlug = activeTeamSlug(pathname);
  const view = activeViewSegment(pathname) ?? "table";

  if (ws === "build") return <ComingSoon label="The Build workspace" />;
  if (ws === "compete") return <ComingSoon label="Competition planning" />;

  switch (view) {
    case "dashboard":
      // Keyed per scope: the dashboard's shared-layout state (fetch, dirty
      // tracking, pending saves) must be a fresh instance per scope, not a
      // prop change — see useSharedDashboardLayout.ts.
      return <DashboardViewClient key={scopeKey(teamSlug)} teamSlug={teamSlug} />;
    case "board":
      return <BoardViewClient teamSlug={teamSlug} />;
    case "gantt":
      return <GanttViewClient key={scopeKey(teamSlug)} teamSlug={teamSlug} />;
    case "graph":
      return <GraphViewClient teamSlug={teamSlug} />;
    case "calendar":
      return <CalendarViewClient teamSlug={teamSlug} />;
    case "activity":
      return <ActivityFeedClient teamSlug={teamSlug} />;
    case "productivity":
      // Keyed per scope: the view owns its own fetch + range state, and a scope
      // switch must start that over rather than re-filter a stale window.
      return <ProductivityViewClient key={scopeKey(teamSlug)} teamSlug={teamSlug} />;
    case "pages":
      return <ComingSoon label="The Pages editor" />;
    case "table":
    default:
      return <TableViewClient teamSlug={teamSlug} />;
  }
}

// Returns true when keyboard focus is inside an editable element, so the global
// undo/redo shortcut yields to native text-field undo there.
function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return el.isContentEditable;
}

// Global Cmd/Ctrl+Z (undo) and Cmd/Ctrl+Shift+Z (redo) for task edits. Routed
// through the store's command stack so it reverses both inline and bulk edits.
// Mounted once; no UI of its own.
//
// Only while PM is the module on screen (BUGS-pm B3): the Shell keeps PM mounted
// and hidden, so without the gate a stray Cmd+Z in any other module reverted PM
// edits nobody could see, and posted the reversal to Slack.
export function UndoRedoHotkeys() {
  const undo = usePmStore((s) => s.undo);
  const redo = usePmStore((s) => s.redo);
  const report = usePmStore((s) => s.reportWriteError);
  const active = useModuleActive();
  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.key.toLowerCase() !== "z") return;
      if (isEditableTarget(e.target)) return; // let text fields undo themselves
      e.preventDefault();
      const { applied, skipped } = e.shiftKey ? redo() : undo();
      if (skipped.length > 0) {
        report(
          skipped.length === 1
            ? `"${skipped[0]!.title}" was changed since, so it was left alone.`
            : `${skipped.length} tasks were changed since, so they were left alone${applied > 0 ? "" : " and nothing was undone"}.`,
        );
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, report, active]);
  return null;
}

// Surfaces a failed write (optimistic change rolled back) as a dismissible
// toast. Auto-clears after a few seconds so it never lingers.
function WriteErrorToast() {
  const { error, clear, retryReload } = useWriteError(6000);
  if (!error) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-md border border-red-500/40 bg-red-950/95 px-4 py-3 text-sm text-red-100 shadow-lg">
      <div className="font-medium">
        {error.needsReload ? "Only part of that saved" : "Change not saved"}
      </div>
      <div className="mt-0.5 break-words text-red-200/80">{error.message}</div>
      {error.needsReload && (
        <div className="mt-1.5 text-xs text-red-200/70">
          {error.reload === "pending" && "Reloading from the server…"}
          {error.reload === "done" && "Reloaded — this is what actually saved."}
          {error.reload === "failed" && "Reload failed — what you see may be out of date."}
        </div>
      )}
      <div className="mt-1.5 flex gap-3">
        {error.needsReload && error.reload !== "pending" && (
          <button
            type="button"
            onClick={retryReload}
            className="text-xs font-medium text-red-200 underline underline-offset-2 hover:text-red-100"
          >
            {error.reload === "failed" ? "Reload now" : "Reload again"}
          </button>
        )}
        <button
          type="button"
          onClick={clear}
          className="text-xs text-red-300 underline underline-offset-2 hover:text-red-200"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

// Mounts the Deadlines report window, driven by the session-only store flag the
// Sidebar button toggles. Kept as its own subscriber so the rest of PmModule
// doesn't re-render when the window opens/closes.
function DeadlineReportHost() {
  const reportOpen = usePmStore((s) => s.reportOpen);
  const setReportOpen = usePmStore((s) => s.setReportOpen);
  return <DeadlineReportWindow open={reportOpen} onClose={() => setReportOpen(false)} />;
}

// The PM desktop module. Mounted by the Shell only when a user is signed in
// (same gate as Vault), so the shared Supabase client + session are available.
// Loads the workspace from the `pm` schema, hydrates the store, then renders the
// PM UI with a local router.
export function PmModule() {
  const client = useSupabaseClientOrNull();
  const user = useUser();
  // The lifecycle keys its effects on the user's ID, never the user object
  // (see usePmWorkspace): onAuthStateChange hands out a fresh one hourly.
  const live = useModuleLive();
  const { phase, error } = usePmWorkspace({ client, userId: user?.id ?? null, live });

  // SVG/canvas views read theme colors at render; remount on a theme change.
  const themeVersion = useThemeVersion();

  if (phase === "loading") return <ModuleTransition label="Loading your projects" Icon={IconClipboardList} />;
  if (phase === "error")
    return (
      <Centered>
        <span className="text-red-300">Could not load PM data: {error}</span>
      </Centered>
    );

  return (
    // Reopen the project's last-used view (rememberScopeView, written by the
    // Sidebar on every navigation) instead of always landing on the table.
    <PmRouterProvider initialPath={`/${recallScopeView(null) ?? "table"}`}>
      <div className="pm-root flex h-full w-full overflow-hidden bg-helios-base text-helios-text">
        <Sidebar />
        <SubteamThemeProvider>
          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <ScopeAura />
            <div className="relative z-10 flex min-h-0 flex-1 flex-col">
              <CurrentView key={themeVersion} />
            </div>
          </main>
        </SubteamThemeProvider>
        <TaskDetailSheet />
        <DeadlineReportHost />
        <WriteErrorToast />
        <UndoRedoHotkeys />
      </div>
    </PmRouterProvider>
  );
}
