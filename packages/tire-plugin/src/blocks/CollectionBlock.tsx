// A processed data set: the data after clipping, binning and combining, as a
// log you can look at. Tools (clip, bin, sample range …) act on it either one
// step at a time or queued and previewed first.

import { useEffect, useMemo, useState } from "react";
import { IconArrowDown, IconArrowUp, IconCheck, IconClock, IconCopy, IconFileExport, IconPlus, IconTarget, IconTrash } from "@tabler/icons-react";
import {
  applySteps,
  CHANNEL_DEF,
  channelData,
  channelRefs,
  defaultStep,
  STEP_LABEL,
  writeCsv,
  type ChannelId,
  type CollectionStep,
  type LevelsStep,
  type RangeStep,
  type SamplesStep,
  type StepReport,
  type SweepKind,
  type TireDataset,
} from "@helios/tire-core";
import type { TraceLimit } from "../charts/TimePlot";
import { DEG, displayUnit, fmt, fromDisplay, levelText, slug, toDisplay } from "../lib/format";
import { Btn, Check, Cmd, Empty, Facts, Icon, NumField, Popup, Sec, Seg, Switch, Tb } from "../nx/kit";
import { toast } from "../host";
import { exportFile } from "../lib/exportFile";
import {
  applyQueued,
  commitStep,
  discardQueued,
  duplicateItem,
  moveQueued,
  newFit,
  queueStep,
  removeStep,
  setProcessMode,
  setSources,
  setView,
  splitProcessed,
  undoLast,
  updateStep,
} from "../project/actions";
import { collectionSources, committedOf, conditionsOf, dependsOn, inputOf, previewOf, unitsOf } from "../project/cache";
import { findItem, logOnly, refOf, uid, useProject } from "../project/store";
import { appliedOf, type CollectionItem, type TireProject } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";
import { MenuButton } from "../shell/Menu";
import { ApplyBar, type ApplyHow } from "./ApplyBar";
import { BinTool } from "./BinTool";
import { defaultViewFor, LogView, logX } from "./LogView";

export const BIN_COLORS = ["--nx-tr-speed", "--nx-tr-aps", "--nx-tr-tps", "--nx-tr-brake", "--nx-tr-damper", "--nx-tr-rpm", "--nx-tr-lat", "--nx-tr-steer", "--nx-tr-oil"];

const pts = (n: number) => n.toLocaleString();

interface Tool {
  kind: CollectionStep["kind"];
  draft: CollectionStep;
  /** The committed / queued step being edited (primary button: Update). */
  editId: string | null;
  /** Make new processed data sets instead of adding a step. */
  split: boolean;
  nonce: number;
}

export function CollectionBlock({ id }: { id: string }) {
  const coll = useProject((p) => findItem(p, "collection", id));
  if (!coll) return <Frame title="Processed data set">{<Empty title="This processed data set was deleted" />}</Frame>;
  return <Editor key={coll.id} coll={coll} />;
}

function effectLine(before: number, after: number): string {
  const d = after - before;
  return `${pts(before)} → ${pts(after)} points (${d === 0 ? "no change" : `${d < 0 ? "−" : "+"}${pts(Math.abs(d))}`})`;
}

function finiteRange(data: Float64Array | undefined): [number, number] | null {
  if (!data) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (Number.isFinite(v)) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return Number.isFinite(lo) ? [lo, hi] : null;
}

/** A keep-between clip on `ref`, bounds preset to its current min / max. */
function rangePreset(ds: TireDataset, ref: string): Pick<RangeStep, "min" | "max" | "minOn" | "maxOn"> {
  const r = finiteRange(channelData(ds, ref));
  return { min: r ? r[0] : null, max: r ? r[1] : null, minOn: !!r, maxOn: !!r };
}

function Editor({ coll }: { coll: CollectionItem }) {
  const p = useProject((x) => x);
  const mode = coll.mode ?? "step";
  const k = appliedOf(coll);
  const queued = coll.steps.length - k;
  const committed = committedOf(p, coll);
  const input = inputOf(p, coll);
  const preview = previewOf(p, coll);
  const base = committed?.ds ?? null;
  const units = useMemo(() => unitsOf(p, coll), [p.datasets, p.collections, coll.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = collectionSources(p, coll).map((s) => s.id);
  const keyStr = keys.join("|");

  const [tool, setTool] = useState<Tool | null>(null);
  const [binDraft, setBinDraft] = useState<LevelsStep | null>(null);
  const [splitLimits, setSplitLimits] = useState<TraceLimit[] | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [showPreview, setShowPreview] = useState(true);

  const closeTool = () => {
    setTool(null);
    setBinDraft(null);
    setSplitLimits(null);
  };
  // The step being edited was removed or undone elsewhere.
  useEffect(() => {
    if (tool?.editId && !coll.steps.some((s) => s.id === tool.editId)) closeTool();
  }, [coll.steps, tool?.editId]);

  // The data a tool works on: what the log shows (the committed output), or, when editing a step, what enters that step.
  const editIdx = tool?.editId ? coll.steps.findIndex((s) => s.id === tool.editId) : -1;
  const toolBase = useMemo<TireDataset | null>(() => {
    if (!base) return null;
    // Queue mode appends after the queued steps, so a new step works on the queued result. Splits read the committed output.
    if (editIdx < 0) return mode === "queue" && preview && !tool?.split ? preview.ds : base;
    if (!input) return base;
    return applySteps(input, coll.steps.slice(0, editIdx), keyStr ? keyStr.split("|") : []).ds;
  }, [base, input, editIdx, coll.steps, keyStr, mode, preview, tool?.split]);
  const logBase = tool && toolBase ? toolBase : base;

  const activeDraft: CollectionStep | null = tool ? (tool.kind === "levels" ? binDraft : tool.split ? null : tool.draft) : null;
  // The draft's effect on the data shown. Origin is dropped so the mask is over `toolBase` (0 … n−1).
  const eff = useMemo(() => (toolBase && activeDraft && toolBase.n > 0 ? applySteps({ ...toolBase, origin: undefined }, [activeDraft]) : null), [toolBase, activeDraft]);

  const view = coll.view ?? (logBase ? defaultViewFor(logBase) : null);
  const by = logBase && view ? logX(logBase, view.x).by : "time";
  const xFmt = (v: number) => (by === "time" ? `${fmt(v, 5)} s` : `#${Math.round(v)}`);
  const refs = useMemo(() => (logBase ? channelRefs(logBase) : []), [logBase]);
  const unitOf = (ref: string) => (ref in CHANNEL_DEF ? displayUnit(ref) : (units[ref] ?? ""));

  const logData = useMemo(() => (logBase ? [{ ds: logBase, units, name: coll.name }] : []), [logBase, units, coll.name]);
  const masks = useMemo(() => {
    if (tool) return eff ? [eff.kept] : undefined;
    if (showPreview && preview && base && preview.kept.length === base.n) return [preview.kept];
    return undefined;
  }, [tool, eff, showPreview, preview, base]);

  const limits = useMemo<TraceLimit[] | undefined>(() => {
    if (!tool) return undefined;
    if (tool.split) return splitLimits ?? undefined;
    const d = tool.draft;
    if (d.kind !== "range" || !d.enabled) return undefined;
    return [{ channelId: d.channel, min: (d.minOn ?? d.min !== null) ? d.min : null, max: (d.maxOn ?? d.max !== null) ? d.max : null, mode: d.mode ?? "include" }];
  }, [tool, splitLimits]);

  // ── tools ────────────────────────────────────────────────────────────────
  const open = (kind: CollectionStep["kind"], draft: CollectionStep, split = false) => {
    setBinDraft(null);
    setSplitLimits(null);
    setTool({ kind, draft, editId: null, split, nonce: Date.now() });
  };
  const openClip = (ref: string, split = false) => {
    if (!logBase) return;
    open("range", { id: uid("st"), kind: "range", enabled: true, channel: ref, mode: "include", ...rangePreset(logBase, ref) }, split);
  };
  const openSimple = (kind: "samples" | "sweep" | "smooth" | "decimate") => {
    const d = defaultStep(kind, uid("st"));
    if (d.kind === "samples") {
      const snap = (v: number) => (by === "sample" ? Math.round(v) : Math.round(v * 1000) / 1000);
      open(kind, { ...d, by, ranges: sel ? [{ from: snap(sel[0]), to: snap(sel[1]) }] : [{ from: null, to: null }] });
    } else open(kind, d);
  };
  const openBin = (split = false) => open("levels", { id: uid("st"), kind: "levels", enabled: true, channel: "FZ", bins: [], keep: null, dropBetween: true }, split);
  const openEdit = (step: CollectionStep) => {
    setBinDraft(null);
    setSplitLimits(null);
    setTool({ kind: step.kind, draft: { ...step }, editId: step.id, split: false, nonce: Date.now() });
  };
  const setDraft = (patch: Partial<CollectionStep>) => setTool((t) => (t ? { ...t, draft: { ...t.draft, ...patch } as CollectionStep } : t));

  const finish = (how: ApplyHow, step: CollectionStep) => {
    if (how === "update") updateStep(coll.id, step.id, step, STEP_LABEL[step.kind].toLowerCase());
    else if (how === "queue") queueStep(coll.id, step);
    else commitStep(coll.id, step);
    closeTool();
    setSel(null);
  };
  const doSplit = (parts: { name: string; step: CollectionStep }[], folder: string) => {
    const ids = splitProcessed(coll.id, parts, folder);
    if (ids.length) toast(`Created ${ids.length} processed data set${ids.length === 1 ? "" : "s"} in “${folder}”`);
    closeTool();
  };

  /** Selection on the log → a sample-range step on the shown data. */
  const selectionStep = (m: "include" | "exclude") => {
    if (!sel) return;
    const snap = (v: number) => (by === "sample" ? Math.round(v) : Math.round(v * 1000) / 1000);
    const step: SamplesStep = { ...(defaultStep("samples", uid("st")) as SamplesStep), by, mode: m, source: null, ranges: [{ from: snap(sel[0]), to: snap(sel[1]) }] };
    if (mode === "queue") queueStep(coll.id, step);
    else commitStep(coll.id, step);
    setSel(null);
  };

  const exportCsv = async () => {
    if (!base) return;
    const columns = channelRefs(base).map((ref) => {
      const raw = channelData(base, ref)!;
      if (ref in CHANNEL_DEF) {
        const f = toDisplay(ref, 1);
        return { name: ref, unit: displayUnit(ref), data: f === 1 ? raw : raw.map((v) => v * f) };
      }
      return { name: ref, unit: units[ref] ?? "", data: raw };
    });
    const name = `${slug(coll.name)}.csv`;
    if (await exportFile(name, () => writeCsv({ source: coll.name, description: "", columns, warnings: [] }))) {
      logOnly({ kind: "export", item: refOf("collection", coll), summary: `Exported processed data set “${coll.name}” as ${name}` });
    }
  };

  const cond = base && base.n > 0 ? conditionsOf(base) : null;
  const effect = eff && toolBase ? effectLine(toolBase.n, eff.ds.n) : null;
  const toolTitle = tool ? `${tool.editId ? "Edit " : ""}${STEP_LABEL[tool.kind]}${tool.split ? (tool.kind === "levels" ? " · split by bins" : " · split by clip ranges") : ""}` : "";

  const ctx: StepCtx = {
    refs,
    unitOf,
    sel,
    by,
    preset: (ref) => (toolBase ? rangePreset(toolBase, ref) : { min: null, max: null, minOn: false, maxOn: false }),
  };

  let body: React.ReactNode;
  if (!input) {
    body = (
      <Empty
        title="Choose what to process"
        action={<AddSource p={p} coll={coll} label="Add a source" />}
      >
        Add a data set, or another processed data set, as the source. Its samples appear here as a log.
      </Empty>
    );
  } else if (!base || base.n === 0) {
    body = (
      <Empty title="No points">
        {base ? "The committed steps remove every sample. Remove or undo one in the history on the right." : "The source has no data."}
      </Empty>
    );
  } else {
    body = (
      <div className="tl-pad">
        <div className="tl-row tl-proc-bar">
          <MenuButton
            label="Clip by variable"
            className="nx-btn nx-sm"
            trigger="Clip"
            items={clipItems(refs, (r) => openClip(r))}
          />
          <Btn sm onClick={() => openBin()}>
            Bin
          </Btn>
          <Btn sm onClick={() => openSimple("samples")}>
            Sample range
          </Btn>
          <Btn sm onClick={() => openSimple("sweep")}>
            Sweep type
          </Btn>
          <Btn sm onClick={() => openSimple("smooth")}>
            Smooth
          </Btn>
          <Btn sm onClick={() => openSimple("decimate")}>
            Decimate
          </Btn>
          <MenuButton
            label="Split into several processed data sets"
            className="nx-btn nx-sm"
            trigger="Split…"
            items={[
              { label: "By bins…", onClick: () => openBin(true) },
              { label: "By clip ranges…", onClick: () => openClip(refs.includes("SA") ? "SA" : (refs[0] ?? ""), true) },
            ]}
          />
          <span className="tl-grow" />
          <Seg<"step" | "queue">
            value={mode}
            onChange={(m) => setProcessMode(coll.id, m)}
            options={[
              { value: "step", label: "Apply each step" },
              { value: "queue", label: "Queue steps" },
            ]}
          />
        </div>

        {tool && toolBase && (
          <div className="tl-proc-panel">
            <div className="tl-h">
              <h2>{toolTitle}</h2>
            </div>
            {tool.kind === "levels" ? (
              <BinTool
                key={tool.nonce}
                base={toolBase}
                units={units}
                name={coll.name}
                init={tool.editId ? (tool.draft as LevelsStep) : null}
                mode={mode}
                editing={!!tool.editId}
                split={tool.split}
                effect={effect}
                onDraft={setBinDraft}
                onApply={finish}
                onSplit={doSplit}
                onCancel={closeTool}
              />
            ) : tool.kind === "range" && tool.split ? (
              <ClipSplit key={tool.nonce} base={toolBase} refs={refs} unitOf={unitOf} name={coll.name} first={(tool.draft as RangeStep).channel} onLimits={setSplitLimits} onSplit={doSplit} onCancel={closeTool} />
            ) : (
              <div className="tl-block">
                <StepForm step={tool.draft} ctx={ctx} set={setDraft} />
                <div className="tl-flow tl-proc-effect">{effect}</div>
                <ApplyBar mode={mode} editing={!!tool.editId} onApply={(how) => finish(how, tool.draft)} onCancel={closeTool} />
              </div>
            )}
          </div>
        )}

        {queued > 0 && (
          <div className="tl-row">
            <Switch checked={showPreview} onChange={setShowPreview} label={`Preview ${queued} queued`} />
            {preview && committed && (
              <span className="nx-q tl-small nx-num">
                {pts(committed.ds.n)} → {pts(preview.ds.n)} points
              </span>
            )}
          </div>
        )}

        {view && logBase && (
          <LogView
            data={logData}
            view={view}
            onView={(v) => setView("collection", coll.id, v)}
            masks={masks}
            limits={limits}
            selection={sel}
            onSelect={setSel}
            extraToolbar={
              sel ? (
                <span className="tl-row tl-tight">
                  <span className="nx-q tl-small nx-num">
                    {xFmt(sel[0])} – {xFmt(sel[1])}
                  </span>
                  <Btn sm onClick={() => selectionStep("include")}>
                    Keep only this
                  </Btn>
                  <Btn sm onClick={() => selectionStep("exclude")}>
                    Exclude this
                  </Btn>
                  <Cmd onClick={() => setSel(null)}>Clear</Cmd>
                </span>
              ) : (
                <span className="nx-q tl-small">Shift-drag on the plot to select samples</span>
              )
            }
          />
        )}
      </div>
    );
  }

  return (
    <Frame
      title={coll.name}
      kind={`Processed data set · ${base ? `${pts(base.n)} points` : "no data"}`}
      inspector={
        <ItemInspector kind="collection" item={coll}>
          <SourcesSection p={p} coll={coll} />
          {input && input.warnings.length > 0 && (
            <Sec title="Warnings" fold="proc.warnings" defaultOpen summary={input.warnings.length}>
              <ul className="tl-block tl-small tl-warnc">
                {input.warnings.slice(0, 8).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Sec>
          )}
          <HistorySection
            coll={coll}
            k={k}
            reports={[...(committed?.reports ?? []), ...(preview?.reports ?? [])]}
            units={units}
            editId={tool?.editId ?? null}
            onOpen={openEdit}
          />
          <Sec title="Output" fold="proc.output" summary={base ? `${pts(base.n)} points` : "—"}>
            <Facts
              rows={[
                ["Points", base ? pts(base.n) : "—"],
                ["Loads", cond ? cond.fz.levels.map((v) => fmt(v, 3)).join(", ") + " N" : "—"],
                ["Cambers", cond?.ia ? cond.ia.levels.map((v) => levelText("IA", v)).join(", ") : "—"],
                ["Pressures", cond?.p ? cond.p.levels.map((v) => levelText("P", v)).join(", ") : "—"],
              ]}
            />
            <div className="tl-row">
              <Btn sm icon={IconTarget} onClick={() => newFit(p.models[0]?.id ?? null, coll.id)} disabled={p.models.length === 0 || !base} title={p.models.length ? "New fit on this data set" : "Create a model first"}>
                Fit on this
              </Btn>
              <Btn sm icon={IconFileExport} onClick={() => void exportCsv()} disabled={!base}>
                Export CSV
              </Btn>
              <Btn sm icon={IconCopy} onClick={() => duplicateItem("collection", coll.id)}>
                Duplicate
              </Btn>
            </div>
          </Sec>
        </ItemInspector>
      }
    >
      {body}
    </Frame>
  );
}

function clipItems(refs: string[], pick: (r: string) => void) {
  const tire = refs.filter((r) => r in CHANNEL_DEF);
  const other = refs.filter((r) => !(r in CHANNEL_DEF));
  return [
    { head: "Tire channels" },
    ...tire.map((r) => ({ label: r, onClick: () => pick(r) })),
    ...(other.length ? [{ head: "Other logged" }, ...other.map((r) => ({ label: r, onClick: () => pick(r) }))] : []),
  ];
}

// ── inspector sections ─────────────────────────────────────────────────────

function AddSource({ p, coll, label = "Add source" }: { p: TireProject; coll: CollectionItem; label?: string }) {
  const free = (id: string) => !coll.sources.includes(id);
  const datasets = p.datasets.filter((d) => free(d.id) && d.raw.columns.length > 0);
  const sets = p.collections.filter((c) => free(c.id) && !dependsOn(p, coll.id, c.id));
  const add = (id: string) => setSources(coll.id, [...coll.sources, id]);
  const items = [
    ...(datasets.length ? [{ head: "Data sets" }, ...datasets.map((d) => ({ label: d.name, onClick: () => add(d.id) }))] : []),
    ...(sets.length ? [{ head: "Processed data sets" }, ...sets.map((c) => ({ label: c.name, onClick: () => add(c.id) }))] : []),
  ];
  return (
    <MenuButton
      label={label}
      className="nx-btn nx-sm"
      trigger={
        <>
          <Icon as={IconPlus} />
          {label}
        </>
      }
      items={items.length ? items : [{ label: "Nothing left to add", disabled: true, onClick: () => undefined }]}
    />
  );
}

function SourcesSection({ p, coll }: { p: TireProject; coll: CollectionItem }) {
  const nameOf = (id: string) => (findItem(p, "dataset", id) ?? findItem(p, "collection", id))?.name ?? "(deleted)";
  const move = (i: number, to: number) => {
    const next = coll.sources.slice();
    const [m] = next.splice(i, 1);
    next.splice(to, 0, m);
    setSources(coll.id, next);
  };
  return (
    <Sec title="Sources" fold="proc.sources" defaultOpen summary={coll.sources.length} actions={<AddSource p={p} coll={coll} />}>
      <div className="tl-proc-list">
        {coll.sources.length === 0 && <p className="nx-q tl-small">No sources yet.</p>}
        {coll.sources.map((id, i) => (
          <div key={id} className="tl-proc-row">
            <span className="nx-cut tl-grow" title={nameOf(id)}>
              {nameOf(id)}
            </span>
            <Tb icon={IconArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)} />
            <Tb icon={IconArrowDown} label="Move down" disabled={i === coll.sources.length - 1} onClick={() => move(i, i + 1)} />
            <Tb icon={IconTrash} label="Remove source" onClick={() => setSources(coll.id, coll.sources.filter((s) => s !== id))} />
          </div>
        ))}
      </div>
      {coll.sources.length > 1 && <p className="nx-q tl-small">Appended in this order; samples renumbered from 0 and time runs on from 0.</p>}
    </Sec>
  );
}

/** One-line description of a step's settings. */
function stepSummary(s: CollectionStep, units: Record<string, string>): string {
  const off = s.enabled ? "" : " (off)";
  switch (s.kind) {
    case "range": {
      const tire = s.channel in CHANNEL_DEF;
      const u = tire ? displayUnit(s.channel) : (units[s.channel] ?? "");
      const v = (x: number) => fmt(tire ? toDisplay(s.channel, x) : x, 4);
      const lo = (s.minOn ?? s.min !== null) && s.min !== null ? v(s.min) : "−∞";
      const hi = (s.maxOn ?? s.max !== null) && s.max !== null ? v(s.max) : "∞";
      return `${s.mode === "exclude" ? "not " : ""}${s.channel} ${lo}…${hi}${u === "°" ? "°" : u ? ` ${u}` : ""}${off}`;
    }
    case "samples":
      return `${s.mode === "include" ? "keep" : "drop"} ${s.ranges.length} ${s.by === "time" ? "time" : "sample"} range${s.ranges.length === 1 ? "" : "s"}${off}`;
    case "sweep":
      return `${s.keep.map((x) => ({ lateral: "cornering", longitudinal: "drive/brake", combined: "combined" })[x]).join(", ") || "nothing"}${off}`;
    case "levels":
      return s.bins ? `${s.channel}: ${s.keep ? s.keep.length : s.bins.length} of ${s.bins.length} bins${off}` : `${s.channel} automatic set points${off}`;
    case "smooth":
      return `${s.channels.join(", ")} · window ${s.window}${off}`;
    case "decimate":
      return `1 in ${s.every} points${off}`;
  }
}

function HistorySection({
  coll,
  k,
  reports,
  units,
  editId,
  onOpen,
}: {
  coll: CollectionItem;
  k: number;
  reports: StepReport[];
  units: Record<string, string>;
  editId: string | null;
  onOpen: (s: CollectionStep) => void;
}) {
  const committed = coll.steps.slice(0, k);
  const queued = coll.steps.slice(k);
  const row = (s: CollectionStep, i: number, isQueued: boolean) => {
    const rep = reports.find((r) => r.stepId === s.id);
    return (
      <div key={s.id} className={`tl-proc-step${editId === s.id ? " tl-sel" : ""}${s.enabled ? "" : " tl-off"}`} role="button" tabIndex={0} onClick={() => onOpen(s)} onKeyDown={(e) => e.key === "Enter" && onOpen(s)} title="Click to edit this step">
        <Icon as={isQueued ? IconClock : IconCheck} className="tl-proc-stepic" />
        <div className="tl-proc-steptext">
          <div className="nx-b6 nx-cut">{STEP_LABEL[s.kind]}</div>
          <div className="nx-q tl-small nx-cut">{stepSummary(s, units)}</div>
          {rep && (
            <div className="tl-flow nx-num">
              {pts(rep.input)} → <b>{pts(rep.output)}</b>
            </div>
          )}
        </div>
        {isQueued && (
          <>
            <Tb icon={IconArrowUp} label="Move up in the queue" disabled={i === k} onClick={() => moveQueued(coll.id, i, i - 1)} />
            <Tb icon={IconArrowDown} label="Move down in the queue" disabled={i === coll.steps.length - 1} onClick={() => moveQueued(coll.id, i, i + 1)} />
          </>
        )}
        <Tb icon={IconTrash} label="Remove step" onClick={() => removeStep(coll.id, s.id)} />
      </div>
    );
  };
  return (
    <Sec title="History" fold="proc.history" defaultOpen summary={`${committed.length} applied${queued.length ? `, ${queued.length} queued` : ""}`}>
      <div className="tl-proc-list">
        {coll.steps.length === 0 && <p className="nx-q tl-small">No steps yet: this is every sample of its sources. Use a tool above to clip, bin or thin the data.</p>}
        {committed.map((s, i) => row(s, i, false))}
        {queued.length > 0 && <div className="nx-q tl-small tl-proc-cap">Queued</div>}
        {queued.map((s, i) => row(s, k + i, true))}
      </div>
      <div className="tl-row">
        {queued.length > 0 && (
          <>
            <Btn sm filled onClick={() => applyQueued(coll.id)}>
              Apply queued ({queued.length})
            </Btn>
            <Btn sm onClick={() => discardQueued(coll.id)}>
              Discard queued
            </Btn>
          </>
        )}
        <Btn sm disabled={k === 0} onClick={() => undoLast(coll.id)} title="Move the last applied step back to the queue">
          Undo last
        </Btn>
      </div>
    </Sec>
  );
}

// ── clip: split by ranges ──────────────────────────────────────────────────

function ClipSplit({
  base,
  refs,
  unitOf,
  name,
  first,
  onLimits,
  onSplit,
  onCancel,
}: {
  base: TireDataset;
  refs: string[];
  unitOf: (ref: string) => string;
  name: string;
  first: string;
  onLimits: (l: TraceLimit[]) => void;
  onSplit: (parts: { name: string; step: CollectionStep }[], folder: string) => void;
  onCancel: () => void;
}) {
  const [channel, setChannel] = useState(first);
  const tire = channel in CHANNEL_DEF;
  const fromD = (v: number) => (tire ? fromDisplay(channel, v) : v);
  const u = unitOf(channel);
  const fullRange = (ch: string): { lo: number | null; hi: number | null } => {
    const r = finiteRange(channelData(base, ch));
    const f = (v: number) => (ch in CHANNEL_DEF ? toDisplay(ch, v) : v);
    return r ? { lo: f(r[0]), hi: f(r[1]) } : { lo: null, hi: null };
  };
  const [ranges, setRanges] = useState<{ lo: number | null; hi: number | null }[]>(() => [fullRange(first)]);
  const setRange = (i: number, patch: Partial<{ lo: number | null; hi: number | null }>) => setRanges((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  useEffect(() => {
    onLimits(ranges.map((r) => ({ channelId: channel, min: r.lo === null ? null : fromD(r.lo), max: r.hi === null ? null : fromD(r.hi), mode: "include" as const })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranges, channel]);

  const suffix = u ? ` ${u}` : "";
  const label = (r: { lo: number | null; hi: number | null }) => `${r.lo === null ? "min" : fmt(r.lo, 4)}…${r.hi === null ? "max" : fmt(r.hi, 4)}`;
  const part = (r: { lo: number | null; hi: number | null }, mode: "include" | "exclude", nm: string): { name: string; step: CollectionStep } => ({
    name: nm,
    step: { id: uid("st"), kind: "range", enabled: true, channel, mode, min: r.lo === null ? null : fromD(r.lo), max: r.hi === null ? null : fromD(r.hi), minOn: r.lo !== null, maxOn: r.hi !== null },
  });
  const folder = `${name} split by ${channel}`;
  const valid = ranges.length > 0 && ranges.every((r) => r.lo !== null || r.hi !== null);
  return (
    <div className="tl-block">
      <div className="tl-row">
        <span className="nx-q tl-small">Channel</span>
        <Popup
          sm
          width={140}
          value={channel}
          onChange={(c) => {
            setChannel(c);
            setRanges([fullRange(c)]);
          }}
          options={refs.map((r) => ({ value: r, label: r }))}
        />
      </div>
      {ranges.map((r, i) => (
        <div key={i} className="tl-row tl-tight">
          <span className="nx-q tl-small" style={{ width: 36 }}>
            from
          </span>
          <NumField value={r.lo} allowEmpty placeholder="−∞" unit={u} width={110} onCommit={(v) => setRange(i, { lo: v })} />
          <span className="nx-q tl-small">to</span>
          <NumField value={r.hi} allowEmpty placeholder="+∞" unit={u} width={110} onCommit={(v) => setRange(i, { hi: v })} />
          <Tb icon={IconTrash} label="Remove range" onClick={() => setRanges((rs) => rs.filter((_, j) => j !== i))} />
        </div>
      ))}
      <div className="tl-row tl-tight">
        <Cmd onClick={() => setRanges((rs) => [...rs, fullRange(channel)])}>Add range</Cmd>
      </div>
      <div className="tl-flow tl-proc-effect">
        {ranges.length} range{ranges.length === 1 ? "" : "s"} → {ranges.length} new processed data set{ranges.length === 1 ? "" : "s"} in “{folder}”
      </div>
      <div className="tl-row tl-proc-acts">
        <Btn sm filled disabled={!valid} onClick={() => onSplit(ranges.map((r) => part(r, "include", `${name} · ${channel} ${label(r)}${suffix}`)), folder)}>
          Create one processed data set per range
        </Btn>
        <Btn
          sm
          disabled={!valid}
          title="Two new data sets from the first range: the samples inside it and the samples outside it"
          onClick={() => onSplit([part(ranges[0], "include", `${name} · ${channel} inside ${label(ranges[0])}${suffix}`), part(ranges[0], "exclude", `${name} · ${channel} outside ${label(ranges[0])}${suffix}`)], folder)}
        >
          Inside / outside the first range
        </Btn>
        <Btn sm onClick={onCancel}>
          Cancel
        </Btn>
      </div>
    </div>
  );
}

// ── step forms ─────────────────────────────────────────────────────────────

const snapX = (v: number, by: "time" | "sample") => (by === "sample" ? Math.round(v) : Math.round(v * 1000) / 1000);

interface StepCtx {
  refs: string[];
  unitOf: (ref: string) => string;
  sel: [number, number] | null;
  by: "time" | "sample";
  /** Bounds preset for a channel (canonical units). */
  preset: (ref: string) => Pick<RangeStep, "min" | "max" | "minOn" | "maxOn">;
}

function StepForm({ step, ctx, set }: { step: CollectionStep; ctx: StepCtx; set: (patch: Partial<CollectionStep>) => void }) {
  switch (step.kind) {
    case "samples": {
      const setRange = (i: number, patch: Partial<SamplesStep["ranges"][number]>) => set({ ranges: step.ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
      const unit = step.by === "time" ? "s" : "#";
      return (
        <div className="tl-block">
          <div className="tl-row">
            <Seg<SamplesStep["mode"]>
              value={step.mode}
              onChange={(mode) => set({ mode })}
              options={[
                { value: "include", label: "Keep only" },
                { value: "exclude", label: "Exclude" },
              ]}
            />
            <Seg<SamplesStep["by"]>
              value={step.by}
              onChange={(b) => set({ by: b })}
              options={[
                { value: "time", label: "Run time" },
                { value: "sample", label: "Sample number" },
              ]}
            />
          </div>
          {step.ranges.map((r, i) => (
            <div key={i} className="tl-row tl-tight">
              <span className="nx-q tl-small" style={{ width: 36 }}>
                from
              </span>
              <NumField value={r.from} allowEmpty placeholder="start" unit={unit} width={110} onCommit={(v) => setRange(i, { from: v })} />
              <span className="nx-q tl-small">to</span>
              <NumField value={r.to} allowEmpty placeholder="end" unit={unit} width={110} onCommit={(v) => setRange(i, { to: v })} />
              <Tb icon={IconTrash} label="Remove range" onClick={() => set({ ranges: step.ranges.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <div className="tl-row tl-tight">
            <Cmd onClick={() => set({ ranges: [...step.ranges, { from: null, to: null }] })}>Add range</Cmd>
            {ctx.sel && ctx.by === step.by && <Cmd onClick={() => set({ ranges: [...step.ranges, { from: snapX(ctx.sel![0], step.by), to: snapX(ctx.sel![1], step.by) }] })}>Add the selection</Cmd>}
          </div>
        </div>
      );
    }
    case "range": {
      const tire = step.channel in CHANNEL_DEF;
      const u = ctx.unitOf(step.channel);
      const toD = (v: number) => (tire ? toDisplay(step.channel, v) : v);
      const fromD = (v: number) => (tire ? fromDisplay(step.channel, v) : v);
      const minOn = (step.minOn ?? step.min !== null) && step.min !== null;
      const maxOn = (step.maxOn ?? step.max !== null) && step.max !== null;
      const opts = (ctx.refs.includes(step.channel) ? ctx.refs : [step.channel, ...ctx.refs]).map((c) => ({ value: c, label: c }));
      return (
        <div className="tl-row">
          <Seg<"include" | "exclude">
            value={step.mode ?? "include"}
            onChange={(mode) => set({ mode })}
            options={[
              { value: "include", label: "Keep" },
              { value: "exclude", label: "Exclude" },
            ]}
          />
          <Popup sm width={120} value={step.channel} onChange={(c) => set({ channel: c, ...ctx.preset(c) })} options={opts} />
          <Check checked={minOn} onChange={(on) => set({ minOn: on, min: step.min ?? 0 })}>
            min
          </Check>
          <NumField value={step.min === null ? null : toD(step.min)} dim={!minOn} allowEmpty placeholder="−∞" unit={u} onCommit={(v) => set({ min: v === null ? null : fromD(v), minOn: v !== null })} />
          <Check checked={maxOn} onChange={(on) => set({ maxOn: on, max: step.max ?? 0 })}>
            max
          </Check>
          <NumField value={step.max === null ? null : toD(step.max)} dim={!maxOn} allowEmpty placeholder="+∞" unit={u} onCommit={(v) => set({ max: v === null ? null : fromD(v), maxOn: v !== null })} />
        </div>
      );
    }
    case "sweep": {
      const toggle = (kd: SweepKind, on: boolean) => set({ keep: on ? [...step.keep, kd] : step.keep.filter((x) => x !== kd) });
      return (
        <div className="tl-row" style={{ gap: 16 }}>
          <Check checked={step.keep.includes("lateral")} onChange={(v) => toggle("lateral", v)}>
            Cornering
          </Check>
          <Check checked={step.keep.includes("longitudinal")} onChange={(v) => toggle("longitudinal", v)}>
            Drive / brake
          </Check>
          <Check checked={step.keep.includes("combined")} onChange={(v) => toggle("combined", v)}>
            Combined
          </Check>
          <span className="tl-row tl-tight nx-q">
            pure when |κ| ≤
            <NumField value={step.pureKappa * 100} unit="%" width={70} onCommit={(v) => v !== null && set({ pureKappa: v / 100 })} />
            or |α| ≤
            <NumField value={step.pureAlpha / DEG} unit="°" width={64} onCommit={(v) => v !== null && set({ pureAlpha: v * DEG })} />
          </span>
        </div>
      );
    }
    case "smooth": {
      const opts: ChannelId[] = ["FX", "FY", "MZ", "MX", "FZ", "SA", "SL"];
      return (
        <div className="tl-row" style={{ gap: 12 }}>
          {opts.map((c) => (
            <Check key={c} checked={step.channels.includes(c)} onChange={(on) => set({ channels: on ? [...step.channels, c] : step.channels.filter((x) => x !== c) })}>
              {c}
            </Check>
          ))}
          <span className="tl-row tl-tight nx-q">
            window
            <NumField value={step.window} unit="samples" width={110} onCommit={(v) => v !== null && set({ window: Math.max(1, Math.round(v)) })} />
          </span>
        </div>
      );
    }
    case "decimate":
      return (
        <div className="tl-row nx-q">
          keep 1 in every
          <NumField value={step.every} width={64} onCommit={(v) => v !== null && set({ every: Math.max(1, Math.round(v)) })} />
          points
        </div>
      );
    case "levels":
      return null;
  }
}
