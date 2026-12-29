// Project report: one self-contained HTML file (inline CSS, plots as PNG
// data URIs) with the project's description, contents, models, fit results,
// plots and changelog. Always rendered in the light theme, for printing.

import { coeffsFor, plausibility, STAGE_BY_ID, STEP_LABEL, VARIANT_LABEL } from "@helios/tire-core";
import { chartPng } from "../charts/chartDraw";
import { toast, writeFile } from "../host";
import { PLOT_LABEL } from "../project/actions";
import { collectionOf, conditionsOf, datasetOf } from "../project/cache";
import { appliedOf } from "../project/types";
import { getProject, logOnly } from "../project/store";
import { comparePng } from "./comparePage";
import { buildPlot } from "./plotSeries";
import { errorText, r2Text, fmt, levelText, slug, stamp } from "./format";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const date = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const KEY_COEFFS = ["PCY1", "PDY1", "PDY2", "PEY1", "PKY1", "PKY2", "PCX1", "PDX1", "PDX2", "PKX1", "QBZ1", "QCZ1", "QDZ1"];
const OPERATING = ["FNOMIN", "NOMPRES", "LONGVL", "UNLOADED_RADIUS", "VERTICAL_STIFFNESS"];

function table(head: string[], rows: (string | number)[][], numCols: number[] = []): string {
  if (rows.length === 0) return `<p class="q">None.</p>`;
  const td = (v: string | number, i: number) => `<td${numCols.includes(i) ? ' class="n"' : ""}>${v}</td>`;
  return `<table><thead><tr>${head.map((h, i) => `<th${numCols.includes(i) ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map(td).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

export async function buildReport(): Promise<string> {
  const p = getProject();
  const m = p.meta;
  const parts: string[] = [];

  // Light-theme tokens for the plots, whatever theme the app is in: <body>
  // carries data-theme, so the probe hangs off <html>.
  const probe = document.createElement("div");
  probe.className = "nx";
  probe.style.cssText = "position:absolute;left:-9999px;top:0";
  document.documentElement.appendChild(probe);

  try {
    const facts = [
      ["Tire", m.tire],
      ["Size", m.size],
      ["Rim", m.rim],
      ["Compound", m.compound],
      ["Test data", m.testSource],
      ["Owner", m.owner],
      ["Tags", m.tags.join(", ")],
      ["Created", date(m.created)],
      ["Report", date(Date.now())],
    ].filter(([, v]) => v);
    parts.push(`<header><h1>${esc(m.name)}</h1><dl>${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>${m.description ? `<p>${esc(m.description)}</p>` : ""}</header>`);

    // Data
    parts.push(`<h2>Data sets</h2>`);
    parts.push(
      table(
        ["Name", "File", "Samples", "Loads", "Cambers", "Pressures"],
        p.datasets.map((d) => {
          if (!d.raw.columns.length) return [esc(d.name), esc(d.file), "not loaded", "", "", ""];
          const ds = datasetOf(d);
          const c = conditionsOf(ds);
          return [
            esc(d.name),
            esc(d.file),
            ds.n.toLocaleString(),
            esc(c.fz.levels.map((v) => fmt(v, 3)).join(", ") + " N"),
            esc(c.ia ? c.ia.levels.map((v) => levelText("IA", v)).join(", ") : "—"),
            esc(c.p ? c.p.levels.map((v) => levelText("P", v)).join(", ") : "—"),
          ];
        }),
        [2],
      ),
    );
    parts.push(`<h2>Processed data</h2>`);
    parts.push(
      table(
        ["Name", "Sources", "Steps", "Points"],
        p.collections.map((c) => {
          const r = collectionOf(p, c);
          return [
            esc(c.name),
            esc(c.sources.map((s) => (p.datasets.find((d) => d.id === s) ?? p.collections.find((d) => d.id === s))?.name ?? "?").join(", ")),
            esc(c.steps.slice(0, appliedOf(c)).filter((s) => s.enabled).map((s) => STEP_LABEL[s.kind]).join(" → ") || "all samples"),
            r ? r.ds.n.toLocaleString() : "—",
          ];
        }),
        [3],
      ),
    );

    // Models
    parts.push(`<h2>Models</h2>`);
    if (!p.models.length) parts.push(`<p class="q">None.</p>`);
    for (const it of p.models) {
      const c = it.model.coeffs;
      const known = new Set(coeffsFor(it.model.variant).map((x) => x.name));
      const flags = coeffsFor(it.model.variant).filter((x) => c[x.name] !== undefined && plausibility(x.name, c[x.name]) !== "ok");
      parts.push(`<h3>${esc(it.name)} <span class="q">· ${esc(VARIANT_LABEL[it.model.variant])} · ${esc(it.origin)}</span></h3>`);
      if (it.notes) parts.push(`<p>${esc(it.notes)}</p>`);
      parts.push(`<div class="cols">`);
      parts.push(table(["Operating value", "Value"], OPERATING.filter((k) => known.has(k)).map((k) => [k, c[k] === undefined ? "—" : fmt(c[k], 6)]), [1]));
      parts.push(table(["Coefficient", "Value"], KEY_COEFFS.filter((k) => known.has(k)).map((k) => [k, c[k] === undefined ? "—" : fmt(c[k], 5)]), [1]));
      parts.push(`</div>`);
      if (flags.length) parts.push(`<p class="warn">Outside typical range: ${flags.map((x) => `${x.name} = ${fmt(c[x.name], 4)}`).join(", ")}</p>`);
    }

    // Fits
    parts.push(`<h2>Fits</h2>`);
    if (!p.fits.length) parts.push(`<p class="q">None.</p>`);
    for (const f of p.fits) {
      const start = p.models.find((x) => x.id === f.startModelId);
      const out = p.models.find((x) => x.id === f.outputModelId);
      parts.push(`<h3>${esc(f.name)}</h3>`);
      parts.push(
        `<p class="q">${esc(start?.name ?? "no start model")} → ${esc(out?.name ?? "not run yet")}${f.lastRun ? ` · last run ${date(f.lastRun.at)}${f.lastRun.cancelled ? " (cancelled)" : ""}` : ""}</p>`,
      );
      const rows = f.steps.map((s) => {
        const r = f.lastRun?.results.find((x) => x.stepId === s.id);
        const sk = f.lastRun?.skipped.find((x) => x.stepId === s.id);
        return [
          esc(STAGE_BY_ID.get(s.stageId)?.label ?? s.stageId) + (s.enabled ? "" : ' <span class="q">(off)</span>'),
          esc(p.collections.find((c) => c.id === s.collectionId)?.name ?? "—"),
          r ? r.points.toLocaleString() : "",
          r?.kept === false ? `<b>${r2Text(r.metricsAfter.r2)}</b> <span class="q">(no better fit found)</span>` : r ? `${r2Text(r.metricsBefore.r2)} → <b>${r2Text(r.metricsAfter.r2)}</b>` : sk ? `<span class="warn">skipped: ${esc(sk.reason)}</span>` : '<span class="q">not run</span>',
          r ? `${errorText(r.metricsBefore.rmse, r.metricsAfter.rmse, STAGE_BY_ID.get(r.stageId)?.channel)} (${fmt(r.metricsAfter.nrmsePct, 2)}% of peak)` : "",
          r?.atBound.length ? `<span class="warn">${esc(r.atBound.join(", "))}</span>` : "",
        ];
      });
      parts.push(table(["Step", "Data", "Points", "R²", "Error (RMS)", "At bound"], rows, [2]));
    }

    // Plots
    parts.push(`<h2>Plots</h2>`);
    if (!p.plots.length) parts.push(`<p class="q">None.</p>`);
    for (const pl of p.plots) {
      const view = buildPlot(p, pl);
      parts.push(`<h3>${esc(pl.name)} <span class="q">· ${esc(PLOT_LABEL[pl.kind])}</span></h3>`);
      if (view.type === "chart") {
        const png = await chartPng(view.spec, probe, { w: 900, h: 520 });
        parts.push(`<img alt="${esc(pl.name)}" src="data:image/png;base64,${b64(png)}">`);
      } else parts.push(`<p class="q">${esc(view.reason)}</p>`);
      if (pl.notes) parts.push(`<p>${esc(pl.notes)}</p>`);
    }

    // Comparisons
    parts.push(`<h2>Comparisons</h2>`);
    if (!p.compares.length) parts.push(`<p class="q">None.</p>`);
    for (const c of p.compares) {
      parts.push(`<h3>${esc(c.name)} <span class="q">· ${c.plotIds.length} plot${c.plotIds.length === 1 ? "" : "s"}</span></h3>`);
      const png = await comparePng(p, c, probe);
      parts.push(`<img alt="${esc(c.name)}" src="data:image/png;base64,${b64(png)}">`);
      if (c.notes) parts.push(`<p>${esc(c.notes)}</p>`);
    }

    // Changelog
    parts.push(`<h2>Changelog</h2>`);
    parts.push(table(["When", "What", "Item", "Change"], [...p.changelog].reverse().map((e) => [esc(date(e.at)), esc(e.kind), esc(e.item?.name ?? "project"), esc(e.summary)])));
  } finally {
    probe.remove();
  }

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(m.name)} — Tire Lab report</title><style>${CSS}</style></head><body>${parts.join("\n")}<footer>Made with Helios Tire Lab</footer></body></html>`;
}

export async function exportReport(): Promise<void> {
  const p = getProject();
  try {
    const html = await buildReport();
    const name = `${slug(p.meta.name)}-report-${stamp()}.html`;
    if (await writeFile(html, name)) {
      logOnly({ kind: "export", item: null, summary: `Exported the project report (${name})` });
      toast("Saved report");
    }
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

const CSS = `
:root{--ink:#211D1A;--ink2:#655E58;--line:#E7E2DC;--accent:#8C1D40;--warn:#A15C07}
*{box-sizing:border-box}
body{font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);max-width:960px;margin:32px auto;padding:0 24px}
h1{font-size:24px;margin:0 0 12px;letter-spacing:-.01em}
h2{font-size:16px;margin:32px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line)}
h3{font-size:14px;margin:20px 0 6px}
header dl{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 24px;margin:0 0 12px}
header dt{font-size:11px;color:var(--ink2)}header dd{margin:0}
table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-variant-numeric:tabular-nums}
th{font-size:11px;font-weight:600;color:var(--ink2);text-align:left;padding:4px 8px;border-bottom:1px solid var(--line)}
td{padding:4px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.n{text-align:right}.q{color:var(--ink2);font-weight:400}.warn{color:var(--warn)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}
img{width:100%;border:1px solid var(--line);border-radius:6px}
footer{margin-top:40px;color:var(--ink2);font-size:11px}
@media print{body{margin:0}h2{break-after:avoid}img,table{break-inside:avoid}}
`;
