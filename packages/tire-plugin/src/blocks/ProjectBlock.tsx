import { IconFileExport } from "@tabler/icons-react";
import { STAGE_BY_ID, VARIANT_LABEL } from "@helios/tire-core";
import { Btn, Cmd, Facts, FoldBlock, NumField, Popup, Sec, Switch, Tag, TextField } from "../nx/kit";
import { conditionsOf, datasetOf } from "../project/cache";
import { editMeta, newProcessed, newFit, newPlot, newTemplateModel } from "../project/actions";
import { select, useProject } from "../project/store";
import { Frame } from "../shell/Frame";
import { fmt, levelText, r2Text, when } from "../lib/format";
import { exportReport } from "../lib/report";
import { importFiles } from "./DatasetBlock";
import { ChangeRows } from "./ChangelogBlock";

export function ProjectBlock() {
  const p = useProject((x) => x);
  const m = p.meta;

  const steps: { label: string; done: boolean; detail: string; action: string; run: () => void; disabled?: boolean }[] = [
    { label: "Import test data", done: p.datasets.length > 0, detail: `${p.datasets.length} data set(s)`, action: "Import…", run: () => void importFiles() },
    {
      label: "Process data: clip, bin, combine",
      done: p.collections.length > 0,
      detail: `${p.collections.length} processed data set(s)`,
      action: "New processed data set",
      run: () => newProcessed(p.datasets.map((d) => d.id)),
      disabled: p.datasets.length === 0,
    },
    { label: "Create or import a model", done: p.models.length > 0, detail: `${p.models.length} model(s)`, action: "New MF 6.1", run: () => void newTemplateModel("mf61") },
    {
      label: "Fit coefficients",
      done: p.fits.some((f) => f.lastRun),
      detail: `${p.fits.length} fit(s), ${p.fits.filter((f) => f.lastRun).length} run`,
      action: "New fit",
      run: () => newFit(p.models[0]?.id ?? null, p.collections[0]?.id ?? null),
      disabled: p.models.length === 0,
    },
    {
      label: "Compare and report",
      done: p.plots.length > 0,
      detail: `${p.plots.length} plot(s)`,
      action: "New plot",
      run: () => newPlot("fy-alpha", p.models.slice(0, 2).map((x) => x.id), p.collections.slice(0, 1).map((c) => c.id)),
      disabled: p.models.length === 0,
    },
  ];

  const done = steps.filter((s) => s.done).length;
  const details = [m.tire, m.size, m.rim].filter(Boolean).join(" · ") || "Not filled in";
  const v = m.vehicle;

  return (
    <Frame
      title={m.name}
      kind="Tire project"
      commands={
        <Btn sm icon={IconFileExport} onClick={() => void exportReport()}>
          Export report
        </Btn>
      }
      inspector={
        <>
          <Sec title="Project">
            <Facts
              rows={[
                ["Created", when(m.created)],
                ["Changed", when(m.modified)],
                ["Data sets", p.datasets.length],
                ["Processed", p.collections.length],
                ["Models", p.models.length],
                ["Fits", p.fits.length],
                ["Plots", p.plots.length],
              ]}
            />
          </Sec>
          <Sec title="Vehicle" fold="project.vehicle" summary={v ? `${fmt(v.massKg, 4)} kg · ${v.axle}` : "Off"}>
            <p className="nx-q tl-small" style={{ margin: "0 0 8px" }}>
              Sets FNOMIN from the car's corner load.
            </p>
            <VehicleFields />
          </Sec>
        </>
      }
    >
      <div className="tl-pad">
        <FoldBlock title="Details" fold="project.details" defaultOpen={false} summary={details}>
          <div className="tl-grid3">
            <Field label="Project name" value={m.name} onCommit={(v) => editMeta({ name: v || "Untitled tire project" })} />
            <Field label="Tire (make, model)" value={m.tire} onCommit={(v) => editMeta({ tire: v })} placeholder="Hoosier R25B" />
            <Field label="Size" value={m.size} onCommit={(v) => editMeta({ size: v })} placeholder="16x7.5-10" />
            <Field label="Rim" value={m.rim} onCommit={(v) => editMeta({ rim: v })} placeholder="7 in" />
            <Field label="Compound" value={m.compound} onCommit={(v) => editMeta({ compound: v })} placeholder="R25B" />
            <Field label="Test source" value={m.testSource} onCommit={(v) => editMeta({ testSource: v })} placeholder="TTC Round 8" />
            <Field label="Owner" value={m.owner} onCommit={(v) => editMeta({ owner: v })} />
            <Field
              label="Tags (comma separated)"
              value={m.tags.join(", ")}
              onCommit={(v) =>
                editMeta({
                  tags: v
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>
          <label className="tl-lab">
            <span>Description</span>
            <TextField value={m.description} onCommit={(v) => editMeta({ description: v })} area rows={3} placeholder="What this project is for, which car and season, what's decided." />
          </label>
        </FoldBlock>

        <FoldBlock title="Workflow" fold="project.workflow" summary={`${done} of ${steps.length} done`}>
          <table className="tl-table">
            <tbody>
              {steps.map((s, i) => (
                <tr key={s.label}>
                  <td style={{ width: 28 }}>
                    <span className="tl-stepnum" style={s.done ? { background: "var(--nx-accent)", color: "var(--nx-on-accent)" } : undefined}>
                      {i + 1}
                    </span>
                  </td>
                  <td className="nx-b5">{s.label}</td>
                  <td className="nx-q">{s.detail}</td>
                  <td className="tl-end">
                    <Btn sm onClick={s.run} disabled={s.disabled}>
                      {s.action}
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </FoldBlock>

        {p.datasets.length > 0 && (
          <FoldBlock title="Test coverage" fold="project.coverage" defaultOpen={false} summary={`${p.datasets.length} data set${p.datasets.length === 1 ? "" : "s"}`}>
            <table className="tl-table">
              <thead>
                <tr>
                  <th>Data set</th>
                  <th className="tl-end">Samples</th>
                  <th>Loads</th>
                  <th>Cambers</th>
                  <th>Pressures</th>
                </tr>
              </thead>
              <tbody>
                {p.datasets.map((d) => {
                  if (d.raw.columns.length === 0)
                    return (
                      <tr key={d.id}>
                        <td>{d.name}</td>
                        <td colSpan={4} className="nx-q">
                          Data not loaded (open the project file)
                        </td>
                      </tr>
                    );
                  const ds = datasetOf(d);
                  const c = conditionsOf(ds);
                  return (
                    <tr key={d.id} className="tl-click" onClick={() => select({ kind: "dataset", id: d.id })}>
                      <td className="nx-b5">{d.name}</td>
                      <td className="tl-end nx-num">{ds.n.toLocaleString()}</td>
                      <td className="nx-num">{c.fz.levels.map((v) => fmt(v, 3)).join(", ")} N</td>
                      <td className="nx-num">{c.ia?.levels.map((v) => levelText("IA", v)).join(", ") ?? "—"}</td>
                      <td className="nx-num">{c.p?.levels.map((v) => levelText("P", v)).join(", ") ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </FoldBlock>
        )}

        {p.models.length > 0 && (
          <FoldBlock title="Models" fold="project.models" summary={p.models.length}>
            <table className="tl-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Type</th>
                  <th className="tl-end">FNOMIN</th>
                  <th>Latest fit</th>
                </tr>
              </thead>
              <tbody>
                {p.models.map((mi) => {
                  const fit = p.fits.filter((f) => f.outputModelId === mi.id && f.lastRun).sort((a, b) => b.lastRun!.at - a.lastRun!.at)[0];
                  const fy = fit?.lastRun?.results.filter((r) => r.stageId.startsWith("fy")).pop();
                  return (
                    <tr key={mi.id} className="tl-click" onClick={() => select({ kind: "model", id: mi.id })}>
                      <td className="nx-b5">
                        <span className="tl-row tl-tight">
                          <span className="tl-swatch" style={{ background: `var(${mi.color})` }} />
                          {mi.name}
                        </span>
                      </td>
                      <td>{VARIANT_LABEL[mi.model.variant]}</td>
                      <td className="tl-end nx-num">{fmt(mi.model.coeffs.FNOMIN ?? NaN, 4)} N</td>
                      <td>
                        {fit ? (
                          <span className="tl-row tl-tight">
                            <Cmd onClick={() => select({ kind: "fit", id: fit.id })}>{fit.name}</Cmd>
                            {fy && <Tag tone="ok" title={`Typical (RMS) error of “${STAGE_BY_ID.get(fy.stageId)?.label}”, the last Fy step`}>Fy R² {r2Text(fy.metricsAfter.r2)} · {fmt(fy.metricsAfter.rmse, 3)} N</Tag>}
                            <span className="nx-q">{when(fit.lastRun!.at)}</span>
                          </span>
                        ) : (
                          <span className="nx-q">{mi.origin}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </FoldBlock>
        )}

        <FoldBlock title="Recent changes" fold="project.changes" defaultOpen={false} summary={`${p.changelog.length} change${p.changelog.length === 1 ? "" : "s"}`} actions={<Cmd onClick={() => select({ kind: "changelog" })}>All {p.changelog.length} changes</Cmd>}>
          <ChangeRows entries={p.changelog.slice(-8).reverse()} />
        </FoldBlock>
      </div>
    </Frame>
  );
}

function Field({ label, value, onCommit, placeholder }: { label: string; value: string; onCommit: (v: string) => void; placeholder?: string }) {
  return (
    <label className="tl-lab">
      <span>{label}</span>
      <TextField value={value} onCommit={onCommit} placeholder={placeholder} />
    </label>
  );
}

function VehicleFields() {
  const v = useProject((p) => p.meta.vehicle);
  const on = v !== null;
  const cur = v ?? { massKg: 300, frontFraction: 0.47, axle: "rear" as const };
  return (
    <div className="tl-block">
      <Switch checked={on} onChange={(x) => editMeta({ vehicle: x ? cur : null })} label="Use the car's static corner load" />
      {on && (
        <div className="tl-grid2">
          <label className="tl-lab">
            <span>Car + driver</span>
            <NumField value={cur.massKg} unit="kg" onCommit={(x) => x !== null && editMeta({ vehicle: { ...cur, massKg: x } })} />
          </label>
          <label className="tl-lab">
            <span>Front weight</span>
            <NumField value={cur.frontFraction * 100} unit="%" onCommit={(x) => x !== null && editMeta({ vehicle: { ...cur, frontFraction: x / 100 } })} />
          </label>
          <label className="tl-lab">
            <span>Axle</span>
            <Popup
              sm
              value={cur.axle}
              onChange={(a) => editMeta({ vehicle: { ...cur, axle: a } })}
              options={[
                { value: "front", label: "Front" },
                { value: "rear", label: "Rear" },
              ]}
            />
          </label>
        </div>
      )}
    </div>
  );
}

