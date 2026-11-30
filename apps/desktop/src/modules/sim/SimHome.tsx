import { useCallback, useMemo, useState } from "react";
import {
  IconList, IconPlayerPlayFilled, IconRefresh, IconTrophy,
} from "@tabler/icons-react";
import { useHeliosAuth, userDisplayName } from "../../auth/AuthShell";
import { ToastHost } from "../../components/ToastHost";
import { requestSignIn } from "../../lib/open-auth";
import { LaunchPanel } from "./components/LaunchPanel";
import { Leaderboard } from "./components/Leaderboard";
import { RunDetail } from "./components/RunDetail";
import { RunsTable } from "./components/RunsTable";
import { SessionSummary } from "./components/SessionSummary";
import { SyncPill } from "./components/SyncPill";
import { simToasts } from "./lib/toast";
import { useSimCenter } from "./state/useSimCenter";

type Tab = "launch" | "runs" | "board";

const TAB_KEY = "helios:sim:tab";

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "launch", label: "Launch", icon: <IconPlayerPlayFilled size={14} /> },
  { id: "runs", label: "Runs", icon: <IconList size={14} /> },
  { id: "board", label: "Leaderboard", icon: <IconTrophy size={14} /> },
];

/**
 * The simulator's home in Helios.
 *
 * Three things, because a race team does three things with a simulator: get
 * somebody into it, look at what came out, and argue about who is quickest.
 *
 * The run archive is a directory on disk that the simulator writes to while
 * Helios is running, so the listing is re-read on a timer as well as on
 * demand — a driver finishing a lap next door should see it appear here
 * without anyone pressing anything.
 */
export function SimHome({ active }: { active: boolean }) {
  const { user, client } = useHeliosAuth();
  // The one identity the whole module trusts. Null means signed out, and
  // signed out means no run can be started at all: a lap time has to be
  // attributable to a person before it can go on a board.
  const driver = useMemo(
    () => (user ? { id: user.id, name: userDisplayName(user) } : null),
    [user],
  );
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY);
      return saved === "runs" || saved === "board" || saved === "launch" ? saved : "runs";
    } catch {
      return "runs";
    }
  });
  const selectTab = useCallback((t: Tab) => {
    setTab(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* private mode */ }
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Come back to Runs when the session ends: the one thing the driver wants to
  // know is how it went.
  const onSession = useCallback(() => selectTab("runs"), [selectTab]);
  const {
    status, setStatus, update, runs, sync, fetching, pending, loading, session, setSession, running, setRunning,
    refresh, requestSync, allRuns, allRunsRef, canReplay, sharedLapIds, replay, watchSector, openInLogs, compareRuns,
    compareSector, launchCourse, chase, sessionRuns, removed,
  } = useSimCenter({ active, client, driver, onSession });

  const selected = useMemo(
    () => allRuns.find((r) => r.runId === selectedId) ?? null,
    [allRuns, selectedId],
  );

  const findRun = (id: string) => allRunsRef.current.find((r) => r.runId === id);
  // The detail panel sits beside the Runs table AND the Leaderboard: a row on
  // the board opens the run where you are, instead of throwing you to another
  // tab to look at it.
  const showDetail = !!selected && (tab === "runs" || tab === "board");
  const teamState: "ok" | "offline" | "signed-out" =
    sync.kind === "signed-out" ? "signed-out" : sync.kind === "offline" ? "offline" : "ok";

  return (
    <div data-module="sim" className="relative flex h-full flex-col bg-helios-base text-helios-text">
      <header className="flex items-center gap-1 border-b border-helios-line px-3 py-2">
        <div role="tablist" aria-label="Sim" className="flex items-center gap-1">
          {TABS.map((t) => (
            <TabBtn key={t.id} active={tab === t.id} onClick={() => selectTab(t.id)} icon={t.icon} id={t.id}>
              {t.label}
              {t.id === "runs" && runs.length > 0 && <Count>{runs.length}</Count>}
            </TabBtn>
          ))}
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-3">
          {/* Visible from every tab: a driver on Runs should know the
              executable is changing under them before they press Replay. */}
          {update.installing && update.build && (
            <span className="rounded-full bg-asu-gold/15 px-2 py-0.5 text-[11px] text-asu-gold">
              Updating simulator to {update.build.version}
              {update.build.bytes ? ` · ${Math.min(100, (update.got / update.build.bytes) * 100).toFixed(0)}%` : ""}
            </span>
          )}
          <SyncPill state={sync} fetching={fetching} onSignIn={requestSignIn} onRetry={requestSync} />
          <button
            className="rounded p-1 text-helios-dim transition hover:text-helios-text"
            title="Re-read the run archive and sync with the team"
            aria-label="Re-read the run archive and sync with the team"
            onClick={() => { void refresh(); requestSync(); }}
          >
            <IconRefresh size={15} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto" role="tabpanel" aria-labelledby={`sim-tab-${tab}`}>
          {/* Launching needs the simulator's status and nothing else, so the
              Launch tab does not wait for the archive to be read. */}
          {tab === "launch" ? (
            <LaunchPanel
              status={status}
              driver={driver}
              onStatusChange={setStatus}
              onLaunched={(what) => { setRunning(what); void refresh(); }}
              running={running}
              onSignIn={requestSignIn}
              update={update}
            />
          ) : loading ? (
            <p className="p-8 text-center text-sm text-helios-dim">Reading the run archive…</p>
          ) : tab === "board" ? (
            <Leaderboard
              runs={allRuns}
              onLaunchCourse={launchCourse}
              canReplay={canReplay}
              selectedId={selectedId}
              compact={showDetail}
              onOpenRun={(id) => setSelectedId((cur) => (cur === id ? null : id))}
              onReplayRun={(id) => replay(id, null)}
              onChaseRun={(id) => { const r = findRun(id); if (r) chase(r); }}
              onCompareRuns={(id, againstId, tag) => {
                const r = findRun(id), a = findRun(againstId);
                if (r && a) compareRuns(r, a, tag);
              }}
              pending={pending}
              driverId={driver?.id ?? null}
              teamState={teamState}
              onSignIn={requestSignIn}
              onWatchSector={watchSector}
              onCompareSector={compareSector}
            />
          ) : (
            <RunsTable
              runs={allRuns}
              selectedId={selectedId}
              canReplay={canReplay}
              driverId={driver?.id ?? null}
              pending={pending}
              onSelect={(r) => setSelectedId(r.runId === selectedId ? null : r.runId)}
              onReplay={(r) => replay(r.runId, null)}
              onOpenInLogs={openInLogs}
            />
          )}
        </div>

        {session && (
          <SessionSummary
            runs={sessionRuns}
            session={session}
            allRuns={allRuns}
            viewerId={driver?.id ?? null}
            canReplay={canReplay}
            onClose={() => setSession(null)}
            onOpenRun={(id) => { setSelectedId(id); setSession(null); }}
            onReplay={(id) => { setSession(null); replay(id, null); }}
          />
        )}

        {showDetail && selected && (
          <RunDetail
            run={selected}
            allRuns={allRuns}
            canReplay={canReplay}
            driverId={driver?.id ?? null}
            pending={pending}
            lapShared={driver && selected.driverId === driver.id ? sharedLapIds.has(selected.runId) : null}
            onClose={() => setSelectedId(null)}
            onReplay={(r, ghostId) => replay(r.runId, ghostId)}
            onOpenInLogs={openInLogs}
            onCompareInLogs={compareRuns}
            onChase={chase}
            onDeleted={(id) => {
              setSelectedId(null);
              removed(id);
            }}
          />
        )}
      </div>
      <ToastHost store={simToasts} />
    </div>
  );
}

function TabBtn({
  active, onClick, icon, children, id,
}: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode; id: string }) {
  return (
    <button
      role="tab"
      id={`sim-tab-${id}`}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      onKeyDown={(e) => {
        // Arrow keys move along the tab bar, as a tablist is expected to.
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const tabs = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
        const i = tabs.indexOf(e.currentTarget);
        const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        next?.focus();
        next?.click();
      }}
      className={
        "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-asu-gold " +
        (active
          ? "bg-asu-gold/15 text-asu-gold"
          : "text-helios-dim hover:bg-helios-line/40 hover:text-helios-text")
      }
    >
      {icon}
      {children}
    </button>
  );
}

function Count({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-1 rounded-full bg-helios-line px-1.5 text-[10px] font-normal text-helios-dim">
      {children}
    </span>
  );
}
