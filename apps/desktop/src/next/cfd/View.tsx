import { useMemo } from "react";
import { IconAdjustments, IconAdjustmentsHorizontal, IconChartLine, IconDots, IconEngine, IconFileDescription, IconGitCompare, IconLayoutGrid, IconLock, IconPlus, IconRoute, IconTargetArrow, IconWaveSine } from "@tabler/icons-react";
import { CfdProvider, useCfd } from "../../modules/cfd/state/CfdContext";
import { EditorProvider } from "../../modules/cfd/editor/state/editor-context";
import { ModuleBar, ModulePlaces, Place, PlaceHead, useCommands, useModuleKeys } from "../shell";
import { Button, Command, ErrorBlock, LoadingRows, Mark, ToolButton, dateText, openMenu, openPopover, plural, useMedia, type MenuItem } from "../kit";
import { Compare, useSources } from "./Compare";
import { Curves, useRuns } from "./Curves";
import { HubProvider, useHub, type Design } from "./hub";
import { InputsView } from "./Inputs";
import { Lap } from "./Lap";
import { Library, libraryMenu, newDesignMenu } from "./Library";
import { FrameProvider, useFrame } from "./frame";
import type { CfdView } from "./place";
import { RefineProvider } from "./refine";
import { ReportHost, openReport } from "./Report";
import { RunSetup } from "./parts/Setup";
import { runLine } from "./model/setup";
import { changes } from "./model/fields";
import { progress } from "./model/runs";
import { Studies } from "./Studies";
import { useNothingToVary } from "./StudySetup";
import { Waves } from "./Waves";
import "./cfd.css";

/** One CfdProvider in the window. The shell keeps this mounted and never keys it on the theme. */
export function View() {
  return (
    <CfdProvider>
      <EditorProvider>
        <HubProvider>
          <RefineProvider>
            <FrameProvider>
              <Body />
              <ReportHost />
            </FrameProvider>
          </RefineProvider>
        </HubProvider>
      </EditorProvider>
    </CfdProvider>
  );
}

const VIEWS: readonly { id: CfdView; label: string; icon: typeof IconEngine; keys: string }[] = [
  { id: "curves", label: "Curves", icon: IconChartLine, keys: "Mod+1" },
  { id: "waves", label: "Waves", icon: IconWaveSine, keys: "Mod+2" },
  { id: "studies", label: "Studies", icon: IconTargetArrow, keys: "Mod+3" },
  { id: "lap", label: "Lap", icon: IconRoute, keys: "Mod+4" },
  { id: "inputs", label: "Inputs", icon: IconAdjustments, keys: "Mod+5" },
];

function Body() {
  const hub = useHub();
  const { place } = hub;
  return (
    <div className="nx-cf">
      <Places />
      {place.at === "designs" ? <><LibraryBar /><Library /></> : place.at === "compare" ? <><CompareBar /><Compare /></> : <DesignBody />}
    </div>
  );
}

function Places() {
  const hub = useHub();
  const { place } = hub;
  const own = hub.designs.filter((d) => !d.example || d.runs.length);
  const ex = hub.designs.filter((d) => d.example && !d.runs.length);
  const row = (d: Design) => {
    const live = hub.running.find((s) => s.configPath === d.path);
    const p = live ? progress(live) : null;
    return (
      <Place
        key={d.path}
        label={d.name}
        icon={d.example ? IconLock : IconEngine}
        current={place.at === "design" && place.path === d.path}
        count={p ? Math.round((100 * p.done) / Math.max(1, p.of)) : undefined}
        onOpen={() => hub.go({ at: "design", path: d.path, view: place.at === "design" ? (place.view ?? "curves") : "curves" })}
        menu={() => [
          { label: "Open", run: () => hub.go({ at: "design", path: d.path, view: "curves" }) },
          { label: "Take off the list", why: d.example ? "Examples come with Helios" : d.runs.length ? "Delete its runs first" : null, run: () => hub.forget(d.path) },
        ]}
      />
    );
  };
  return (
    <ModulePlaces label="CFD">
      <Place label="All designs" icon={IconLayoutGrid} count={hub.designs.length} current={place.at === "designs"} onOpen={() => hub.go({ at: "designs" })} />
      <Place label="Compare" icon={IconGitCompare} current={place.at === "compare"} onOpen={() => hub.go({ at: "compare" })} />
      {own.length > 0 && <PlaceHead>Designs</PlaceHead>}
      {own.slice(0, 12).map(row)}
      {own.length === 0 && ex.length > 0 && <PlaceHead>Examples</PlaceHead>}
      {own.length === 0 && ex.slice(0, 4).map(row)}
    </ModulePlaces>
  );
}

function LibraryBar() {
  const hub = useHub();
  const cfd = useCfd();
  return (
    <ModuleBar
      title="Designs"
      sub={hub.running.length ? `${plural(hub.running.length, "run")} going` : plural(hub.designs.length, "design")}
      commands={
        <>
          <Button icon={IconPlus} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, newDesignMenu(hub), { label: "New design" })}>New design</Button>
          <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, libraryMenu(hub, cfd))} />
        </>
      }
    />
  );
}

function CompareBar() {
  const n = useSources().length;
  return <ModuleBar title="Compare" sub={n ? `${plural(n, "run")} to choose from` : "Nothing to compare yet"} />;
}

function DesignBody() {
  const hub = useHub();
  const place = hub.place.at === "design" ? hub.place : null;
  const view: CfdView = place?.view ?? "curves";
  const frame = useFrame();
  const open = hub.open;
  const R = useRuns();
  const { run } = R;
  const setView = (v: CfdView) => place && hub.go({ ...place, view: v });
  useModuleKeys({ ...Object.fromEntries(VIEWS.map((v) => [v.keys, () => void setView(v.id)])), "Mod+O": () => void hub.pickFile() });
  const nothing = useNothingToVary(hub.openPath) && view === "studies";
  const live = hub.running.find((s) => s.configPath === hub.openPath) ?? null;
  const wide = useMedia("(min-width: 1400px)");
  const studying = view === "studies" && !live;
  const p = live ? progress(live) : null;
  // Run is the one filled button when there is something new to run. Nothing else in the window is.
  const fresh = useMemo(() => !!open && !live && (open.dirty || !run || (!!run.config && changes(run.config, open.saved).length > 0)), [open, live, run]);
  const design = hub.designs.find((d) => d.path === hub.openPath);
  const sub = live && p ? `${live.kind === "optimization" ? "Study" : "Running"}, ${p.done} of ${p.of}` : open?.dirty ? "Edited, not saved" : run ? `${R.name(run)}, ${dateText(run.startedAt, { time: true })}` : design?.example ? "Example" : "Not run yet";
  const more = (): MenuItem[] => [
    { label: open?.example ? "Save a copy..." : "Save", keys: "Mod+S", why: open?.dirty ? (Object.values(open.errors)[0] ?? null) : "Nothing changed", run: () => void (open?.example ? hub.saveCopy() : hub.save()) },
    { label: "Save a copy...", keys: "Mod+Shift+S", why: open ? null : "Reading the design", run: () => void hub.saveCopy() },
    { label: "Put the file's inputs back", why: open?.dirty ? null : "Nothing changed", run: hub.discard },
    "-",
    { label: "All inputs", keys: "Mod+5", run: () => setView("inputs") },
    { label: "Report of its runs...", why: design?.runs.length ? null : "No runs yet", run: () => openReport(design!.runs.map((r) => r.id)) },
    "-",
    ...newDesignMenu(hub),
  ];
  useCommands(() => [
    { id: "cfd-run", title: open?.dirty ? "Save and run" : "Run this design", keys: "Mod+Enter", module: "cfd", fact: open?.name, why: hub.runWhy, run: () => void hub.run() },
    live && { id: "cfd-stop", title: "Stop", keys: "Mod+.", module: "cfd", fact: open?.name, run: () => void hub.stop(live.id) },
    open?.dirty && { id: "cfd-save", title: open.example ? "Save a copy of the design" : "Save the design", keys: "Mod+S", module: "cfd", fact: open.name, run: () => void (open.example ? hub.saveCopy() : hub.save()) },
  ], [open?.dirty, open?.name, open?.example, hub.runWhy, live?.id, place?.path]);

  return (
    <>
      <ModuleBar<CfdView>
        title={open?.name ?? design?.name ?? ""}
        sub={sub}
        titleMenu={() => [{ label: "All designs", run: () => hub.go({ at: "designs" }) }, "-", ...hub.designs.slice(0, 14).map((d): MenuItem => ({ label: d.name, checked: d.path === hub.openPath, run: () => hub.go({ at: "design", path: d.path, view }) }))]}
        views={{ items: VIEWS, value: view, onChange: setView, label: "View" }}
        commands={
          <>
            {/* Run and New study share one place, as wide as the wider, so the view switch beside them never moves. */}
            <span className="nx-cf-runslot">
              {live ? (
                <Button keys="Mod+." busy={live.status === "cancelling"} onClick={() => void hub.stop(live.id)}>Stop</Button>
              ) : (
                <span className={studying ? "nx-cf-kept" : undefined}><Button kind={fresh ? "filled" : "plain"} keys="Mod+Enter" tip={runLine(hub.prefs)} why={hub.runWhy} busy={hub.starting} onClick={() => void hub.run()}>{open?.dirty ? (open.example ? "Save and run..." : "Save and run") : "Run"}</Button></span>
              )}
              <span className={live || !studying || place?.study === "new" || nothing ? "nx-cf-kept" : undefined}><Button onClick={() => place && hub.go({ ...place, study: "new" }, { replace: true })} aria-label="New study" tip={wide ? undefined : "New study"}>{wide ? "New study" : "New"}</Button></span>
            </span>
            <ToolButton icon={IconAdjustmentsHorizontal} label="What to run" why={studying ? "A study says its own runs" : null} tip={`What to run: ${runLine(hub.prefs)}`} menu onClick={(e) => openPopover(e.currentTarget, () => <RunSetup prefs={hub.prefs} setPrefs={hub.setPrefs} />, { label: "What to run", width: 340 })} />
            <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, more())} />
          </>
        }
        inspector={{ shown: frame.inspector || frame.kept, onChange: frame.setInspector, why: !frame.hasSide || (nothing && !hub.studies.some((x) => x.configPath === hub.openPath)) ? "Nothing to show here" : frame.kept ? "The study starts from it, so it stays" : null }}
      />
      {hub.openError ? (
        <Missing design={design ?? null} />
      ) : !open ? (
        <LoadingRows label="Reading the design" />
      ) : view === "inputs" ? <InputsView /> : view === "waves" ? <Waves /> : view === "studies" ? <Studies /> : view === "lap" ? <Lap /> : <Curves />}
    </>
  );
}

/** The file is gone or broken. What it did is still here, if a run kept its inputs. */
function Missing({ design }: { design: Design | null }) {
  const hub = useHub();
  const kept = [...(design?.runs ?? [])].reverse().find((r) => r.config);
  return (
    <div className="nx-cf-missing">
      <ErrorBlock detail={hub.openError} onRetry={hub.retryOpen}>{design?.file ?? "This design"} could not be read. It may have been moved, or a drive may be away.</ErrorBlock>
      {design && design.runs.length > 0 && (
        <p className="nx-q nx-cf-missrow"><Mark name="cloud" title="Results" /> {plural(design.runs.length, "result")} of it {design.runs.length === 1 ? "is" : "are"} still here. <Command onClick={() => openReport(design.runs.map((r) => r.id))}>Report...</Command>{kept?.config && <Command onClick={() => void hub.saveCopy(structuredClone(kept.config!), design.file.replace(/\.json$/i, ""))}>Save its last inputs as a file...</Command>}</p>
      )}
      <p className="nx-cf-missrow"><IconFileDescription size={16} stroke={1.75} aria-hidden /><span className="nx-q nx-seltext">{hub.openPath}</span></p>
    </div>
  );
}
