/* Every design: its gas path over its torque, all to one scale so they can be told apart by eye. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconFileImport, IconLock, IconPlus } from "@tabler/icons-react";
import { useModuleKeys } from "../shell";
import { Button, Command, ConfirmDialog, Empty, ErrorBlock, Icon, LoadingRows, NoteBar, OS, PictureGrid, coldSelection, dateText, only, openContextMenu, openMenu, plural, sizeText, useSize, type DataListHandle, type MenuItem, type Selection } from "../kit";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { TEMPLATES } from "./templates";
import { useHub, type Design } from "./hub";
import { useDataUse } from "./dataUse";
import { addPin } from "./pins";
import { exportAll, importFile } from "./exports";
import { PathPicture, PathStage } from "./parts/Path";
import { RunStrip } from "./parts/RunStrip";
import type { Raw } from "./model/fields";
import { MiniCurve, Panes, num, type Trace } from "./parts/Panes";
import { metric, peak, pointsOf, rpmText, runNumbers, series, type Pt } from "./model/runs";
import { openReport } from "./Report";

const TQ = metric("tq");
const KW = metric("kw");

export function scaleOf(list: readonly (readonly Pt[])[]): { lo: number; hi: number; x0: number; x1: number } {
  const all = list.flat();
  if (!all.length) return { lo: 0, hi: 1, x0: 0, x1: 1 };
  const ys = all.map((p) => p.y);
  const xs = all.map((p) => p.x);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const g = (hi - lo) * 0.08 || 1;
  return { lo: lo - g, hi: hi + g, x0: Math.min(...xs), x1: Math.max(...xs) };
}

export function newDesignMenu(hub: ReturnType<typeof useHub>): MenuItem[] {
  const o = hub.open;
  return [
    o && { label: `Copy of ${o.name}...`, run: () => void hub.saveCopy(o.draft, `${o.file.replace(/\.json$/i, "")}_copy`) },
    o && "-",
    { head: "From a template" },
    ...TEMPLATES.map((t): MenuItem => ({ label: `${t.name}...`, run: () => void hub.saveCopy(structuredClone(t.raw) as Record<string, unknown>, t.file) })),
    "-",
    { label: "Open a design...", keys: "Mod+O", run: () => void hub.pickFile() },
  ];
}

export function Library() {
  const hub = useHub();
  const cfd = useCfd();
  const [box, size] = useSize<HTMLDivElement>();
  const list = useRef<DataListHandle>(null);
  const [sel, setSel] = useState<Selection>(() => coldSelection(hub.designs[0]?.path ?? null));
  const [clearing, setClearing] = useState(false);
  const data = useDataUse();

  const designs = hub.designs;
  useEffect(() => designs.forEach((d) => hub.wantRaw(d.path)), [designs, hub]);
  const curves = useMemo(() => new Map(designs.map((d) => [d.path, d.last ? series(pointsOf(d.last), TQ, "brake") : []])), [designs]);
  const scale = useMemo(() => scaleOf([...curves.values()]), [curves]);
  const raws = designs.map((d) => hub.rawOf(d.path)?.raw ?? null);

  const open = (d: Design) => hub.go({ at: "design", path: d.path, view: "curves" });
  const menu = (d: Design): MenuItem[] => [
    { label: "Open", keys: "Enter", run: () => open(d) },
    { label: "Open inputs", run: () => hub.go({ at: "design", path: d.path, view: "inputs" }) },
    "-",
    { label: "Make a copy...", why: hub.rawOf(d.path)?.raw ? null : "The file is not read", run: () => void hub.saveCopy(hub.rawOf(d.path)!.raw!, `${d.file.replace(/\.json$/i, "")}_copy`) },
    { label: "Add to Compare", why: d.last ? null : "No finished run yet", run: () => { addPin(d.last!.id); hub.go({ at: "compare" }); } },
    { label: "Report of its runs...", why: d.runs.length ? null : "No runs yet", run: () => openReport(d.runs.map((r) => r.id)) },
    "-",
    { label: "Take off the list", why: d.example ? "Examples come with Helios" : d.runs.length ? "Delete its runs first" : null, run: () => hub.forget(d.path) },
  ];
  useModuleKeys({ "Mod+O": () => void hub.pickFile() });

  // 4 to 3 tiles, three across at the usual size.
  const cols = size.w < 620 ? 2 : size.w < 1420 ? 3 : 4;
  const tile = Math.max(200, Math.floor((size.w - 32 - (OS === "win" ? 16 : 0) - 12 * (cols - 1)) / cols));
  const groups = useMemo(() => {
    const own = designs.filter((d) => !d.example || d.runs.length);
    const ex = designs.filter((d) => d.example && !d.runs.length);
    return [
      { id: "own", items: own },
      ...(ex.length ? [{ id: "ex", title: "Examples", count: ex.length, items: ex }] : []),
    ];
  }, [designs]);

  const kept = hub.studies.length;
  const nothing = hub.examplesReady && designs.length === 0;
  const current = designs.find((d) => d.path === only(sel)) ?? null;

  return (
    <div className="nx-cf-lib">
      <div ref={box} className="nx-cf-libbody">
        {nothing ? (
          <Empty action={<div className="nx-actions"><Button kind="filled" icon={IconPlus} onClick={(e) => openMenu(e.currentTarget, newDesignMenu(hub), { label: "New design" })}>New design</Button><Button icon={IconFileImport} onClick={() => void hub.pickFile()}>Open a design...</Button></div>}>No designs on this computer yet.</Empty>
        ) : size.w === 0 ? null : !hub.examplesReady && !designs.length ? (
          <LoadingRows rows={6} />
        ) : groups.reduce((n, g) => n + g.items.length, 0) === 1 && designs[0] ? (
          <Hero d={designs[0]} raw={raws[0] ?? null} pts={curves.get(designs[0].path) ?? []} onOpen={() => open(designs[0]!)} menu={() => menu(designs[0]!)} />
        ) : (
          <PictureGrid
            ref={list}
            label="Designs"
            groups={groups}
            getId={(d) => d.path}
            getLabel={(d) => d.name}
            describe={(d) => (d.last ? "has a run" : "no run yet")}
            size={Math.floor((tile * 3) / 4)}
            captionLines={1}
            selection={sel}
            onSelect={setSel}
            onOpen={open}
            menu={menu}
            picture={(d) => {
              const r = hub.rawOf(d.path);
              const pts = curves.get(d.path) ?? [];
              return (
                <div className="nx-cf-tile">
                  {r?.raw ? <PathPicture raw={r.raw} others={raws} room={18} className="nx-cf-tilepath" /> : r?.error ? <div className="nx-cf-tilepath nx-cf-tileerr nx-q">{d.runs.length ? "The file is not where it was" : "Cannot be read"}</div> : <div className="nx-cf-tilepath" />}
                  <div className="nx-cf-tilecurve">{pts.length > 1 ? <MiniCurve pts={pts} {...scale} w={300} h={90} /> : <span className="nx-q nx-s12">Not run yet</span>}</div>
                </div>
              );
            }}
            caption={(d) => <Caption d={d} />}
            empty={<Empty>Nothing here.</Empty>}
          />
        )}
      </div>
      <NoteBar note={hub.note.note} onClear={hub.note.clear} />
      <footer className="nx-cf-foot">
        <span className="nx-cut nx-seltext nx-q">{current ? (hub.rawOf(current.path)?.error ? `${current.path}. ${hub.rawOf(current.path)!.error}` : current.path) : ""}</span>
        <span className="nx-cf-footr">
          {cfd.saveLevel > 0 && <span className="nx-b5" data-tip={LEVEL_TIP}>{cfd.saveLevel >= 4 ? "Storage is full, results will not survive a restart" : "Storage is nearly full, cycle history is not kept"}</span>}
          <span className="nx-q" data-tip="Twenty are kept on this computer. A new one drops the oldest. Export what should last.">{kept >= 20 ? `${kept} kept, the oldest go first` : `${plural(kept, "result")} of 20 kept`}</span>
          {data.bytes !== null && <span className="nx-q">{data.bytes > 0 ? `${sizeText(data.bytes)} of waves on this computer` : "No waves stored"}</span>}
          {(data.bytes ?? 0) > 0 && <Command why={hub.running.length ? "A run is using it" : null} onClick={() => setClearing(true)}>Clear waves...</Command>}
        </span>
      </footer>
      {data.error && !clearing && <ErrorBlock onRetry={data.again}>{data.error}</ErrorBlock>}
      {clearing && (
        <ConfirmDialog
          title="Clear saved waves?"
          confirm="Clear waves"
          destructive
          busy={data.clearing}
          error={data.clearError}
          onConfirm={() => void data.clear().then((ok) => ok && setClearing(false))}
          onClose={() => setClearing(false)}
        >
          <p>Deletes the saved waves, P V loops and pipe profiles of every run, {sizeText(data.bytes)}. Designs, curves and study numbers stay.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
/** One design: the engine as wide as the window, its torque and power under it, its runs, and a place for the next design. */
function Hero({ d, raw, pts, onOpen, menu }: { d: Design; raw: Raw | null; pts: readonly Pt[]; onOpen: () => void; menu: () => MenuItem[] }) {
  const hub = useHub();
  const [at, setAt] = useState<number | null>(null);
  const n = useMemo(() => runNumbers(d.runs), [d.runs]);
  const kw = d.last ? series(pointsOf(d.last), KW, "brake") : [];
  const err = hub.rawOf(d.path)?.error;
  const traces: Trace[] = [
    { id: "tq", label: "Torque", unit: "Nm", digits: 1, hue: "tr-rpm", pts, rest: "peak", under: () => <span className="nx-q">at the crank</span> },
    { id: "kw", label: "Power", unit: "kW", digits: 1, hue: "tr-speed", pts: kw, rest: "peak", under: () => <span className="nx-q">at the crank</span> },
  ];
  return (
    <div className="nx-cf-hero nx-scroll" data-pane tabIndex={-1} onContextMenu={(e) => openContextMenu(e, menu())}>
      <div className="nx-cf-herostage">
        {raw ? <PathStage raw={raw} title={d.name} sub={d.example ? "Comes with Helios. Changes are saved as a copy." : d.file} /> : <div className="nx-stage nx-onstage nx-cf-stage nx-cf-tileerr nx-q">{err ? (d.runs.length ? "The file is not where it was" : "The file cannot be read") : "Reading the file"}</div>}
      </div>
      <div className="nx-cf-heroacts"><span className="nx-cut nx-q">{d.last ? `Run ${n.get(d.last.id)}, ${dateText(d.last.startedAt, { time: true })}` : "Not run yet"}</span><Button kind="filled" onClick={onOpen}>Open</Button></div>
      {pts.length > 1 ? (
        <div className="nx-cf-herocurves"><Panes label={`The last run of ${d.name}`} traces={traces} lo={pts[0]!.x} hi={pts[pts.length - 1]!.x} xLabel="rpm" tag={rpmText} cursor={at} onCursor={setAt} minPane={90} /></div>
      ) : <div className="nx-cf-herocurves"><Empty action={<Button onClick={onOpen}>Open it</Button>}>It has not been run.</Empty></div>}
      {d.runs.length > 0 && (
        <div className="nx-cf-herostrip" data-band><RunStrip runs={d.runs} numbers={n} value={d.last?.id ?? null} refId={d.runs.length > 1 ? d.runs[d.runs.length - 2]!.id : null} onChange={(id) => hub.go({ at: "design", path: d.path, view: "curves", run: id })} menu={() => menu()} /></div>
      )}
    </div>
  );
}

const LEVEL_TIP = "The browser store this app keeps results in is full. Delete old runs, or export them first.";

function Caption({ d }: { d: Design }) {
  const hub = useHub();
  const n = useMemo(() => runNumbers(d.runs), [d.runs]);
  const tq = d.last ? peak(series(pointsOf(d.last), TQ, "brake")) : null;
  const kw = d.last ? peak(series(pointsOf(d.last), KW, "brake")) : null;
  const live = hub.running.find((s) => s.configPath === d.path);
  return (
    <>
      <span className="nx-cf-tname nx-b6"><span className="nx-cut nx-gname">{d.name}</span>{d.example && <span data-tip="Comes with Helios. Changes are saved as a copy."><Icon as={IconLock} size={13} /></span>}</span>
      <span className="nx-cut nx-q nx-s12 nx-num">
        {live ? "Running now" : d.last ? `Run ${n.get(d.last.id)}, ${dateText(d.last.startedAt, { time: true })}. ${tq ? num(tq.y, 1) : ""} Nm, ${kw ? num(kw.y, 1) : ""} kW` : d.example ? d.example.description : d.file}
      </span>
    </>
  );
}

export function libraryMenu(hub: ReturnType<typeof useHub>, cfd: ReturnType<typeof useCfd>): MenuItem[] {
  return [
    { label: "Open a design...", keys: "Mod+O", run: () => void hub.pickFile() },
    { label: "Bring in results...", run: () => void importFile(hub, cfd) },
    "-",
    { label: "Export every result...", why: hub.studies.length ? null : "No results yet", run: () => void exportAll(hub) },
    { label: "Report...", why: hub.studies.length ? null : "No results yet", run: () => openReport(null) },
  ];
}
