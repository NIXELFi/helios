import { useMemo, useState } from "react";
import { IconCopy, IconDots, IconPlayerPlay, IconPlayerStop, IconPlus, IconWand } from "@tabler/icons-react";
import {
  defaultBounds,
  evaluate,
  planStage,
  plausibility,
  STAGE_BY_ID,
  STAGES,
  stageParams,
  type Conditions,
  type StageDef,
  type TireDataset,
  type TireModel,
} from "@helios/tire-core";
import { XYChart, type XYSeries } from "../charts/XYChart";
import { cancelFit } from "../fit/runner";
import { runFitItem } from "../fit/runFitItem";
import { useRunState } from "../fit/runState";
import { sweepAlpha, sweepKappa, type Output } from "../lib/curves";
import { DEG, errorText, fitUnit, fmt, levelText, r2Text } from "../lib/format";
import { Btn, Check, Cmd, cx, Empty, Facts, FoldBlock, Icon, NumField, Popup, Sec, Switch, Tag, Tb } from "../nx/kit";
import { duplicateItem, editFit, stepsFor } from "../project/actions";
import { collectionData } from "../project/cache";
import { findItem, select, uid, useProject } from "../project/store";
import type { FitItem, FitStep, FitStepResult } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";
import { MenuButton } from "../shell/Menu";
import { BIN_COLORS } from "./CollectionBlock";

type OnlyKey = "nominalLoad" | "zeroCamber" | "nominalPressure";
const ONLY: { key: OnlyKey; label: string; title: string }[] = [
  { key: "nominalLoad", label: "FNOMIN", title: "Only the load set point nearest FNOMIN" },
  { key: "zeroCamber", label: "0°", title: "Only the camber set point nearest 0°" },
  { key: "nominalPressure", label: "NOMPRES", title: "Only the pressure set point nearest NOMPRES" },
];

const effOnly = (s: FitStep, def: StageDef) => s.only ?? def.only ?? {};

export function FitBlock({ id }: { id: string }) {
  const p = useProject((x) => x);
  const fit = findItem(p, "fit", id);
  const run = useRunState();
  const [selId, setSelId] = useState<string | null>(null);
  if (!fit) return <Frame title="Fit">{<Empty title="This fit was deleted" />}</Frame>;
  const start = findItem(p, "model", fit.startModelId);
  const out = findItem(p, "model", fit.outputModelId);
  const running = run?.fitId === fit.id;
  const busyElsewhere = !!run && !running;
  // Point counts use the model the next run would start from.
  const planModel = start?.model ?? null;
  const sel = fit.steps.find((s) => s.id === selId) ?? fit.steps[0] ?? null;

  const edit = (fn: (f: FitItem) => FitItem, what: string) => editFit(fit.id, fn, [what]);
  const setStep = (sid: string, patch: Partial<FitStep>, what: string) => edit((f) => ({ ...f, steps: f.steps.map((s) => (s.id === sid ? { ...s, ...patch } : s)) }), what);
  const label = (s: FitStep) => STAGE_BY_ID.get(s.stageId)?.label ?? s.stageId;

  const autoSetup = (collId: string | null) => {
    if (!start) return;
    edit((f) => ({ ...f, steps: stepsFor(start.model.variant, collId) }), "steps (auto-setup)");
  };

  const result = (sid: string) => fit.lastRun?.results.find((r) => r.stepId === sid);
  const skip = (sid: string) => fit.lastRun?.skipped.find((r) => r.stepId === sid);

  return (
    <Frame
      title={fit.name}
      kind={`Fit · ${fit.steps.filter((s) => s.enabled).length} of ${fit.steps.length} steps on`}
      commands={
        <>
          <MenuButton
            label="Auto-setup"
            className="nx-btn nx-sm"
            trigger={
              <>
                <Icon as={IconWand} />
                Auto-setup
              </>
            }
            items={[
              { head: "Standard stages, all on" },
              ...(p.collections.length
                ? p.collections.map((c) => ({ label: c.name, onClick: () => autoSetup(c.id), disabled: !start }))
                : [{ label: "No processed data yet", onClick: () => autoSetup(null), disabled: !start }]),
            ]}
          />
          <MenuButton
            label="Add step"
            className="nx-tb"
            trigger={<Icon as={IconPlus} />}
            items={
              start
                ? STAGES.filter((s) => stageParams(s, start.model.variant).length > 0).map((s) => ({
                    label: s.label,
                    onClick: () =>
                      edit(
                        (f) => ({ ...f, steps: [...f.steps, { id: uid("fs"), stageId: s.id, enabled: true, collectionId: f.steps.at(-1)?.collectionId ?? p.collections[0]?.id ?? null, only: null, locked: [], bounds: {} }] }),
                        `added step ${s.label}`,
                      ),
                  }))
                : [{ head: "Pick a start model first" }]
            }
          />
          <Tb icon={IconCopy} label="Duplicate fit" onClick={() => duplicateItem("fit", fit.id)} />
          {running ? (
            <Btn sm icon={IconPlayerStop} onClick={cancelFit}>
              Stop
            </Btn>
          ) : (
            <Btn sm filled icon={IconPlayerPlay} disabled={!start || busyElsewhere || !fit.steps.some((s) => s.enabled)} onClick={() => void runFitItem(fit.id)} title={busyElsewhere ? "Another fit is running" : undefined}>
              Run all
            </Btn>
          )}
        </>
      }
      inspector={
        <ItemInspector kind="fit" item={fit}>
          {sel && <StepInspector fit={fit} step={sel} model={planModel} result={result(sel.id)} set={(patch, what) => setStep(sel.id, patch, `${label(sel)} ${what}`)} />}
        </ItemInspector>
      }
    >
      <div className="tl-pad">
        <div className="tl-block">
          <div className="tl-grid2">
            <div className="tl-lab">
              <span>Start model</span>
              <Popup
                value={fit.startModelId ?? ""}
                onChange={(v) => edit((f) => ({ ...f, startModelId: v || null, steps: f.steps.length || !v ? f.steps : stepsFor(findItem(p, "model", v)!.model.variant, p.collections[0]?.id ?? null) }), "start model")}
                options={[{ value: "", label: "Choose…" }, ...p.models.filter((m) => m.id !== fit.outputModelId).map((m) => ({ value: m.id, label: m.name }))]}
              />
            </div>
            <div className="tl-lab">
              <span>Output model</span>
              <div className="tl-row" style={{ minHeight: 28 }}>
                {out ? <Cmd onClick={() => select({ kind: "model", id: out.id })}>{out.name}</Cmd> : <span className="nx-q">Created on the first run</span>}
              </div>
            </div>
          </div>
        </div>

        {running && run && <Progress fit={fit} run={run} label={label} />}

        <div className="tl-block">
          <div className="tl-h">
            <h2 title="Each step fits one stage's coefficients to its processed data, starting from the step before.">Steps</h2>
          </div>
          {!start ? (
            <Empty title="Pick a start model">The fit copies it, fits each step in turn and writes the result to an output model.</Empty>
          ) : fit.steps.length === 0 ? (
            <Empty title="No steps">Use Auto-setup to add the standard stages, or add steps one by one.</Empty>
          ) : (
            <table className="tl-table">
              <thead>
                <tr>
                  <th style={{ width: 28 }} />
                  <th>Stage</th>
                  <th>Data</th>
                  <th>Restrict to</th>
                  <th className="tl-end">Points</th>
                  <th title="Typical (RMS) error before → after the fit, and R²: how much of the data's variation the model explains">Error</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {fit.steps.map((s, i) => {
                  const def = STAGE_BY_ID.get(s.stageId);
                  if (!def) return null;
                  const r = result(s.id);
                  const sk = skip(s.id);
                  const only = effOnly(s, def);
                  return (
                    <tr key={s.id} className={cx("tl-click", sel?.id === s.id && "tl-sel", !s.enabled && "tl-off")} onClick={() => setSelId(s.id)}>
                      <td>
                        <Check checked={s.enabled} onChange={(v) => setStep(s.id, { enabled: v }, `${def.label} ${v ? "on" : "off"}`)} />
                      </td>
                      <td>
                        <span className="nx-num nx-q">{i + 1}</span> {def.label}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <Popup
                          sm
                          width={160}
                          value={s.collectionId ?? ""}
                          onChange={(v) => setStep(s.id, { collectionId: v || null }, `${def.label} data`)}
                          options={[{ value: "", label: "None" }, ...p.collections.map((c) => ({ value: c.id, label: c.name }))]}
                        />
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <span className="tl-row tl-tight" style={{ flexWrap: "nowrap" }}>
                          {ONLY.map((o) => (
                            <button
                              key={o.key}
                              type="button"
                              className={cx("tl-chip", only[o.key] && "tl-on")}
                              aria-pressed={!!only[o.key]}
                              title={o.title}
                              onClick={() => setStep(s.id, { only: { ...only, [o.key]: !only[o.key] } }, `${def.label} restrictions`)}
                            >
                              {o.label}
                            </button>
                          ))}
                        </span>
                      </td>
                      <td className="tl-end nx-num">
                        <PointCount fitStep={s} def={def} model={planModel} />
                      </td>
                      <td className="tl-small" style={{ whiteSpace: "nowrap" }}>
                        <ResultCell r={r} skipped={sk?.reason} running={running && run?.progress?.stepId === s.id} queued={running && !!run?.stepIds.includes(s.id)} />
                      </td>
                      <td className="tl-end" onClick={(e) => e.stopPropagation()}>
                        <span className="tl-row tl-tight" style={{ flexWrap: "nowrap" }}>
                          <Tb icon={IconPlayerPlay} label="Run this step only" disabled={!!run} onClick={() => void runFitItem(fit.id, s.id)} />
                          <MenuButton
                            right
                            label="Step actions"
                            trigger={<Icon as={IconDots} />}
                            items={[
                              { label: "Move up", disabled: i === 0, onClick: () => edit((f) => ({ ...f, steps: move(f.steps, i, i - 1) }), "step order") },
                              { label: "Move down", disabled: i === fit.steps.length - 1, onClick: () => edit((f) => ({ ...f, steps: move(f.steps, i, i + 1) }), "step order") },
                              "sep",
                              { label: "Remove step", onClick: () => edit((f) => ({ ...f, steps: f.steps.filter((x) => x.id !== s.id) }), `removed step ${def.label}`) },
                            ]}
                          />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <FoldBlock title="Settings" fold="fit.settings" defaultOpen={false} summary={`${fit.settings.maxPoints.toLocaleString()} points · ${fit.settings.maxIter} iterations · robust ${fit.settings.robust}${fit.settings.seed ? " · seeded" : ""}`}>
          <div className="tl-row" style={{ gap: 18 }}>
            <span className="tl-row tl-tight nx-q tl-small">
              Max points per step
              <NumField value={fit.settings.maxPoints} width={90} onCommit={(v) => v !== null && edit((f) => ({ ...f, settings: { ...f.settings, maxPoints: Math.max(200, Math.round(v)) } }), "max points")} />
            </span>
            <span className="tl-row tl-tight nx-q tl-small">
              Iterations
              <NumField value={fit.settings.maxIter} width={70} onCommit={(v) => v !== null && edit((f) => ({ ...f, settings: { ...f.settings, maxIter: Math.max(5, Math.round(v)) } }), "iterations")} />
            </span>
            <span className="tl-row tl-tight nx-q tl-small" title="Huber threshold as a fraction of the data range; 0 = least squares">
              Robust
              <NumField value={fit.settings.robust} width={70} onCommit={(v) => v !== null && edit((f) => ({ ...f, settings: { ...f.settings, robust: Math.max(0, v) } }), "robust")} />
            </span>
            <Check checked={fit.settings.seed} onChange={(v) => edit((f) => ({ ...f, settings: { ...f.settings, seed: v } }), "seeding")}>
              Seed shape stages from the data
            </Check>
          </div>
        </FoldBlock>

        {sel && planModel && (
          <>
            <hr className="tl-hair" />
            <StepPlots fit={fit} step={sel} startModel={planModel} outModel={out?.model ?? null} outColor={out?.color ?? "--nx-accent"} />
          </>
        )}
      </div>
    </Frame>
  );
}

function move<T>(a: T[], from: number, to: number): T[] {
  const b = a.slice();
  const [x] = b.splice(from, 1);
  b.splice(to, 0, x);
  return b;
}

function PointCount({ fitStep, def, model }: { fitStep: FitStep; def: StageDef; model: TireModel | null }) {
  const p = useProject((x) => x);
  const data = collectionData(p, fitStep.collectionId);
  const plan = useMemo(() => (data && model ? planStage(def, data.ds, data.cond, model, effOnly(fitStep, def)) : null), [data, model, def, fitStep]);
  if (!fitStep.collectionId) return <span className="nx-q">—</span>;
  if (!plan) return <span className="nx-q">0</span>;
  if (!plan.ok) return <Tag tone="warn" title={plan.reason}>none</Tag>;
  return (
    <span title={`${plan.levels.loads} loads · ${plan.levels.cambers} cambers · ${plan.levels.pressures} pressures`}>
      {plan.indices.length.toLocaleString()}
      {plan.note && (
        <>
          {" "}
          <Tag tone="warn" title={plan.note}>{plan.levels.pressures} pressures mixed</Tag>
        </>
      )}
    </span>
  );
}

function ResultCell({ r, skipped, running, queued }: { r?: FitStepResult; skipped?: string; running: boolean; queued: boolean }) {
  if (running) return <span className="tl-accentc">Fitting…</span>;
  if (queued) return <span className="nx-q">Queued</span>;
  if (skipped) return <Tag tone="warn" title={skipped}>skipped</Tag>;
  if (!r) return <span className="nx-q">Not run</span>;
  const channel = STAGE_BY_ID.get(r.stageId)?.channel;
  const better = r.metricsAfter.rmse <= r.metricsBefore.rmse;
  return (
    <span
      className="nx-num"
      title={`Typical error (RMS) ${errorText(r.metricsBefore.rmse, r.metricsAfter.rmse, channel)}, ${fmt(r.metricsAfter.nrmsePct, 2)}% of the peak · R² ${r2Text(r.metricsBefore.r2)} → ${r2Text(r.metricsAfter.r2)} · ${r.points} points · ${r.iterations} iterations · ${r.reason}`}
    >
      {fmt(r.metricsBefore.rmse, 3)} → <b className={better ? "tl-okc" : "tl-warnc"}>{fmt(r.metricsAfter.rmse, 3)}</b> {fitUnit(channel)}
      {r.kept === false && (
        <>
          {" "}
          <Tag title="This step found nothing better, so the model keeps the coefficients it had">no change</Tag>
        </>
      )}
      {r.atBound.length > 0 && (
        <>
          {" "}
          <Tag tone="warn">{r.atBound.length} at bound</Tag>
        </>
      )}
      <span className="nx-q" style={{ display: "block" }}>
        R² {r2Text(r.metricsAfter.r2)}
      </span>
    </span>
  );
}

function Progress({ fit, run, label }: { fit: FitItem; run: NonNullable<ReturnType<typeof useRunState>>; label: (s: FitStep) => string }) {
  const pr = run.progress;
  const step = pr ? fit.steps.find((s) => s.id === pr.stepId) : null;
  const frac = pr ? (pr.index + Math.min(1, pr.iteration / Math.max(1, fit.settings.maxIter))) / pr.total : 0;
  return (
    <div className="tl-block">
      <div className="tl-row">
        <span className="nx-b6">{step ? `Step ${pr!.index + 1} of ${pr!.total}: ${label(step)}` : "Starting…"}</span>
        {pr && <span className="nx-q tl-small nx-num">iteration {pr.iteration} · cost {fmt(pr.cost, 4)}</span>}
      </div>
      <div className="tl-prog">
        <i style={{ width: `${Math.round(frac * 100)}%` }} />
      </div>
    </div>
  );
}

// ── selected step: inspector ───────────────────────────────────────────────

function StepInspector({ fit, step, model, result, set }: { fit: FitItem; step: FitStep; model: TireModel | null; result?: FitStepResult; set: (patch: Partial<FitStep>, what: string) => void }) {
  const def = STAGE_BY_ID.get(step.stageId);
  if (!def) return null;
  const params = model ? stageParams(def, model.variant) : def.params;
  const only = effOnly(step, def);
  void fit;
  return (
    <>
      <Sec title="Step" fold="fit.step" defaultOpen summary={def.label}>
        <div className="tl-block">
          <span className="nx-b6">{def.label}</span>
          <p className="tl-small nx-q" style={{ margin: 0 }}>
            {def.explain}
          </p>
          <Facts
            rows={[
              ["Fits", `${def.channel} (${def.target.endsWith("0") ? "pure slip" : "combined"})`],
              ["Sweeps", def.slip === "lateral" ? "cornering" : def.slip === "longitudinal" ? "drive / brake" : "combined"],
              ["Restricted to", ONLY.filter((o) => only[o.key]).map((o) => (o.key === "zeroCamber" ? "0° camber" : o.label)).join(", ") || "nothing (all set points)"],
              ...(def.needs ? [["Needs", Object.entries(def.needs).map(([k, n]) => `${n}+ ${k}`).join(", ")] as [string, string]] : []),
            ]}
          />
          {step.only && (
            <Cmd onClick={() => set({ only: null }, "restrictions reset")}>Use the stage's own restrictions</Cmd>
          )}
        </div>
      </Sec>
      <Sec title="Coefficients" fold="fit.coeffs" defaultOpen summary={`${params.filter((n) => !step.locked.includes(n)).length} fitted, ${params.filter((n) => step.locked.includes(n)).length} locked`} actions={step.locked.length || Object.keys(step.bounds).length ? <Cmd onClick={() => set({ locked: [], bounds: {} }, "locks and bounds reset")}>Reset</Cmd> : undefined}>
        <table className="tl-table tl-compact">
          <thead>
            <tr>
              <th>Fit</th>
              <th className="tl-end">Min</th>
              <th className="tl-end">Max</th>
              {result && <th className="tl-end">Result</th>}
            </tr>
          </thead>
          <tbody>
            {params.map((name) => {
              const locked = step.locked.includes(name);
              const [lo, hi] = step.bounds[name] ?? defaultBounds(name);
              const custom = !!step.bounds[name];
              const after = result?.after[name];
              const pl = after !== undefined ? plausibility(name, after) : "ok";
              const se = result?.stdErr[name];
              const loose = se !== undefined && after !== undefined && Number.isFinite(se) && Math.abs(se) > Math.abs(after) && Math.abs(after) > 0;
              return (
                <tr key={name} className={locked ? "tl-off" : undefined}>
                  <td>
                    <Check
                      checked={!locked}
                      onChange={(on) => set({ locked: on ? step.locked.filter((x) => x !== name) : [...step.locked, name] }, `${name} ${on ? "unlocked" : "locked"}`)}
                      title={locked ? "Locked: keeps its current value" : "Fitted"}
                    >
                      <span className="tl-mono">{name}</span>
                    </Check>
                  </td>
                  <td className="tl-end">
                    <NumField value={lo} width={74} dim={!custom} onCommit={(v) => v !== null && set({ bounds: { ...step.bounds, [name]: [v, hi] } }, `${name} bounds`)} />
                  </td>
                  <td className="tl-end">
                    <NumField value={hi} width={74} dim={!custom} onCommit={(v) => v !== null && set({ bounds: { ...step.bounds, [name]: [lo, v] } }, `${name} bounds`)} />
                  </td>
                  {result && (
                    <td className="tl-end nx-num" title={se !== undefined && Number.isFinite(se) ? `± ${fmt(se, 2)} (std. error)` : undefined}>
                      {after !== undefined ? fmt(after, 4) : "—"}
                      {result.atBound.includes(name) && <Tag tone="warn">bound</Tag>}
                      {pl !== "ok" && <Tag tone={pl === "invalid" ? "bad" : "warn"}>{pl}</Tag>}
                      {loose && <Tag tone="q">loose</Tag>}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Sec>
    </>
  );
}

// ── selected step: plots ───────────────────────────────────────────────────

const outKey = (def: StageDef): Output => (def.channel === "FY" ? "Fy" : def.channel === "FX" ? "Fx" : def.channel === "MX" ? "Mx" : "Mz");

function mostCommon(labels: Int32Array | Int16Array | number[], idx: Int32Array): number {
  const n = new Map<number, number>();
  for (const i of idx) n.set(labels[i], (n.get(labels[i]) ?? 0) + 1);
  let best = -1;
  let bc = -1;
  for (const [k, c] of n) if (k >= 0 && c > bc) (best = k), (bc = c);
  return best;
}

function StepPlots({ fit, step, startModel, outModel, outColor }: { fit: FitItem; step: FitStep; startModel: TireModel; outModel: TireModel | null; outColor: string }) {
  const p = useProject((x) => x);
  const def = STAGE_BY_ID.get(step.stageId)!;
  const data = collectionData(p, step.collectionId);
  const model = outModel ?? startModel;
  const [showPts, setShowPts] = useState(true);
  const view = useMemo(() => (data ? buildPlots(def, step, data.ds, data.cond, startModel, model, outModel ? outColor : "--nx-ink2") : null), [data, def, step, startModel, model, outModel, outColor]);
  void fit;
  if (!data) return <Empty title="No points for this step">Choose processed data for it in the table.</Empty>;
  if (!view) return null;
  if (!view.ok) return <Empty title="No candidate points">{view.reason}</Empty>;
  const unit = fitUnit(def.channel);
  return (
    <FoldBlock title={def.label} fold="fit.stepplots" actions={<Switch checked={showPts} onChange={setShowPts} label="Show candidate points" />}>
      <span className="nx-q tl-small">
        {view.count.toLocaleString()} candidate points
        {view.cond ? ` · curves at ${view.cond}` : ""} · {outModel ? "output model" : "start model (not run yet)"}
      </span>
      <div className="tl-grid2 tl-wide">
        <XYChart series={showPts ? view.curve : view.curve.filter((s) => s.mode !== "points")} xLabel={def.slip === "longitudinal" ? "slip ratio κ (−)" : "slip angle α (°)"} yLabel={`${def.channel} (${unit})`} height={320} />
        <XYChart series={view.parity} xLabel={`measured ${def.channel} (${unit})`} yLabel={`model ${def.channel} (${unit})`} height={320} />
      </div>
    </FoldBlock>
  );
}

function buildPlots(def: StageDef, step: FitStep, ds: TireDataset, cond: Conditions, startModel: TireModel, model: TireModel, color: string) {
  const plan = planStage(def, ds, cond, startModel, effOnly(step, def));
  if (!plan.ok) return { ok: false as const, reason: plan.reason ?? "" };
  const idx = plan.indices;
  const ch = ds.ch;
  const y = ch[def.channel]!;
  const xCh = def.slip === "longitudinal" ? "SL" : "SA";
  const X = ch[xCh];
  const xs = (i: number) => (X ? (xCh === "SA" ? X[i] / DEG : X[i]) : 0);
  const out = outKey(def);

  // Candidate points, one colour per load set point.
  const groups = new Map<number, { x: number[]; y: number[] }>();
  const stepN = Math.max(1, Math.ceil(idx.length / 4000));
  for (let j = 0; j < idx.length; j += stepN) {
    const i = idx[j];
    const g = cond.fz.labels[i];
    let e = groups.get(g);
    if (!e) groups.set(g, (e = { x: [], y: [] }));
    e.x.push(xs(i));
    e.y.push(y[i]);
  }
  const curve: XYSeries[] = [];
  const sorted = [...groups.entries()].sort((a, b) => a[0] - b[0]);
  for (const [g, d] of sorted) curve.push({ label: g >= 0 ? levelText("FZ", cond.fz.levels[g]) : "other", ...d, mode: "points", color: BIN_COLORS[Math.max(0, g) % BIN_COLORS.length], alpha: 0.4 });

  // Model curves at each load, at the candidates' most common camber and pressure.
  const iaK = cond.ia ? mostCommon(cond.ia.labels, idx) : -1;
  const pK = cond.p ? mostCommon(cond.p.labels, idx) : -1;
  const gammaDeg = iaK >= 0 && cond.ia ? cond.ia.levels[iaK] / DEG : 0;
  const pres = pK >= 0 && cond.p ? cond.p.levels[pK] : undefined;
  if (def.target.endsWith("0") && def.channel !== "MX") {
    for (const [g] of sorted) {
      if (g < 0) continue;
      const Fz = cond.fz.levels[g];
      const s = def.slip === "longitudinal" ? sweepKappa(model, out, { Fz, gammaDeg, p: pres }, -0.25, 0.25) : sweepAlpha(model, out, { Fz, gammaDeg, p: pres });
      curve.push({ label: "model", ...s, color: BIN_COLORS[g % BIN_COLORS.length], width: 2, noLegend: g !== sorted[0][0] });
    }
  }

  // Measured vs model at the candidate points.
  const meas: number[] = [];
  const pred: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  const pStep = Math.max(1, Math.ceil(idx.length / 1500));
  for (let j = 0; j < idx.length; j += pStep) {
    const i = idx[j];
    const o = evaluate(model, { Fz: ch.FZ![i], alpha: ch.SA?.[i] ?? 0, kappa: ch.SL?.[i] ?? 0, gamma: ch.IA?.[i] ?? 0, p: ch.P?.[i], Vx: ch.V?.[i] });
    const v = o[out];
    meas.push(y[i]);
    pred.push(v);
    lo = Math.min(lo, y[i], v);
    hi = Math.max(hi, y[i], v);
  }
  const parity: XYSeries[] = [{ label: "points", x: meas, y: pred, mode: "points", color, alpha: 0.4 }];
  if (Number.isFinite(lo)) parity.push({ label: "y = x", x: [lo, hi], y: [lo, hi], color: "--nx-glyph", dash: [4, 4], width: 1, noLegend: true });

  const condText = [iaK >= 0 && cond.ia ? levelText("IA", cond.ia.levels[iaK]) : null, pres !== undefined ? levelText("P", pres) : null].filter(Boolean).join(", ");
  return { ok: true as const, count: idx.length, curve, parity, cond: condText };
}
