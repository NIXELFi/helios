import { lazy, memo, Suspense, useMemo, type ReactNode } from "react";
import { MODULE_ICON, type ModuleId } from "./ModulePicker";
import { ModuleActivityProvider } from "./module-activity";
import LogsApp from "../App";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ModuleTransition } from "../components/ModuleTransition";
import type { ShellServices } from "./useShellServices";

// Every module except Logs is code-split and fetched the first time the user
// opens it, so launch parses the Logs app instead of one 3.9 MB bundle holding
// Vault + CFD + PM + Games + Amethyst + Marketplace + Org as well.
//
// The CFD specifier is deliberately the same module the marketplace's
// first-party entry lazy-loads (`modules/marketplace/firstParty.tsx` uses
// `import("../cfd")`), so both resolve to ONE chunk rather than duplicating it.
const VaultModule = lazy(() => import("../modules/vault").then((m) => ({ default: m.VaultModule })));
const CfdModule = lazy(() => import("../modules/cfd").then((m) => ({ default: m.CfdModule })));
const PmModule = lazy(() => import("../modules/pm").then((m) => ({ default: m.PmModule })));
const AgoraModule = lazy(() => import("../modules/purchasing").then((m) => ({ default: m.AgoraModule })));
const GamesModule = lazy(() => import("../modules/games").then((m) => ({ default: m.GamesModule })));
const SimModule = lazy(() => import("../modules/sim").then((m) => ({ default: m.SimModule })));
const AmethystModule = lazy(() =>
  import("../modules/amethyst").then((m) => ({ default: m.AmethystModule })),
);
const MarketplaceModule = lazy(() =>
  import("../modules/marketplace").then((m) => ({ default: m.MarketplaceModule })),
);
const OrgModule = lazy(() => import("../modules/org").then((m) => ({ default: m.OrgModule })));

/** Names as the rail writes them; also the crash boundary's label. */
export const MODULE_LABEL: Record<ModuleId, string> = {
  logs: "Logs",
  vault: "Vault",
  cfd: "CFD",
  pm: "PM",
  agora: "Agora",
  paddock: "Paddock",
  setup: "Setup",
  sim: "Sim",
  games: "Games",
  amethyst: "Amethyst",
  marketplace: "Market",
  org: "Admin",
};

const BOUNDARY_LABEL: Partial<Record<ModuleId, string>> = { marketplace: "Marketplace", org: "Org & Access" };

// Shown while a module's chunk is in flight — normally a few hundred ms on
// first open, instant afterwards (the chunk is cached).
function ModuleLoading({ id, label }: { id: ModuleId; label: string }) {
  return <ModuleTransition label={label} Icon={MODULE_ICON[id]} />;
}

/**
 * One module's pane: visibility class, crash boundary, optional Suspense for a
 * code-split module, and the "am I on screen" context.
 *
 * Memoized, and handed a memoized module element as `children`, so a Shell
 * re-render (the updater countdown, a rail click, a modal opening) leaves every
 * pane whose own props did not change alone. Without this every visited
 * module -- all kept mounted -- re-rendered its whole tree on each of those.
 */
const ModulePane = memo(function ModulePane({
  id,
  label,
  isActive,
  lazy: isLazy = true,
  children,
}: {
  id: ModuleId;
  label: string;
  isActive: boolean;
  /** False for Logs, which ships in the main bundle (no Suspense needed). */
  lazy?: boolean;
  children: ReactNode;
}) {
  const inner = <ModuleActivityProvider active={isActive}>{children}</ModuleActivityProvider>;
  return (
    <div className={"helios-pane-in absolute inset-0 " + (isActive ? "" : "hidden")}>
      <ErrorBoundary label={label} compact>
        {isLazy ? <Suspense fallback={<ModuleLoading id={id} label={label} />}>{inner}</Suspense> : inner}
      </ErrorBoundary>
    </div>
  );
});

/** Which shipped modules this account may mount right now. */
export function classicModuleGate(s: ShellServices, id: ModuleId): boolean {
  switch (id) {
    case "logs":
    case "cfd":
    case "paddock":
    case "setup":
    case "sim":
    case "amethyst":
      return true;
    case "vault":
      return s.vaultEnabled && !s.noOrgAccess;
    case "pm":
    case "agora":
      return s.pmEnabled && !s.noOrgAccess;
    case "games":
      return s.gamesEnabled && !s.noOrgAccess;
    case "marketplace":
      return !s.noOrgAccess;
    case "org":
      return s.orgEnabled && !s.noOrgAccess;
  }
}

// Paddock and Setup were made for the new look and are only in it.
const ORDER: ModuleId[] = ["logs", "vault", "cfd", "pm", "agora", "sim", "games", "amethyst", "marketplace", "org"];

/**
 * The shipped modules, each in its own pane, every visited one kept mounted.
 * Used by the classic frame, and by the new frame for modules that have no new
 * view yet (`skip` names the ones that do: a module is never mounted twice).
 */
export function ClassicModulePanes({ s, skip }: { s: ShellServices; skip?: ReadonlySet<string> }) {
  const { active, visited, appVersion, logsPlaying, setLogsPlaying, themeVersion } = s;
  // Module elements, memoized on exactly the props each one takes, so the
  // memoized ModulePane above sees the same `children` across unrelated Shell
  // renders. Every prop here must be stable (setLogsPlaying is a state setter).
  const logsActive = active === "logs";
  const simActive = active === "sim";
  const gamesActive = active === "games";
  const logsEl = useMemo(
    () => (
      <LogsApp
        appVersion={appVersion}
        playing={logsPlaying}
        onPlayingChange={setLogsPlaying}
        keyboardShortcutsEnabled={logsActive}
      />
    ),
    [appVersion, logsPlaying, setLogsPlaying, logsActive],
  );
  const vaultEl = useMemo(() => <VaultModule />, []);
  const cfdEl = useMemo(() => <CfdModule key={themeVersion} />, [themeVersion]);
  const pmEl = useMemo(() => <PmModule />, []);
  const agoraEl = useMemo(() => <AgoraModule />, []);
  const simEl = useMemo(() => <SimModule active={simActive} />, [simActive]);
  const gamesEl = useMemo(() => <GamesModule paused={!gamesActive} />, [gamesActive]);
  const amethystEl = useMemo(() => <AmethystModule />, []);
  const marketplaceEl = useMemo(() => <MarketplaceModule />, []);
  const orgEl = useMemo(() => <OrgModule key={themeVersion} />, [themeVersion]);
  const el: Record<ModuleId, ReactNode> = {
    logs: logsEl, vault: vaultEl, cfd: cfdEl, pm: pmEl, agora: agoraEl, paddock: null, setup: null, sim: simEl,
    games: gamesEl, amethyst: amethystEl, marketplace: marketplaceEl, org: orgEl,
  };

  // Each module gets its own boundary so a crash in one (an unexpected data
  // shape, a render bug) shows a contained error in that pane while the rail +
  // sibling modules stay usable. Each also gets its OWN Suspense boundary: one
  // shared boundary around <main> would unmount the already-mounted Logs tree
  // (and its uPlot canvases) behind the fallback the first time any other
  // module's chunk loads. ModuleActivityProvider tells each module whether it
  // is the one on screen so hidden modules can stand their polling down.
  return (
    <>
      {ORDER.map((id) =>
        visited.has(id) && !skip?.has(id) && classicModuleGate(s, id) ? (
          <ModulePane key={id} id={id} label={BOUNDARY_LABEL[id] ?? MODULE_LABEL[id]} isActive={active === id} lazy={id !== "logs"}>
            {el[id]}
          </ModulePane>
        ) : null,
      )}
    </>
  );
}
