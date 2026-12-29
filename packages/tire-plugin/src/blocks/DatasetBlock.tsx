import { useState } from "react";
import { IconFilter, IconWand } from "@tabler/icons-react";
import { autoMap, CHANNEL_DEFS, isKnownUnit, UNIT_CHOICES, type ChannelId, type Mapping, type SignConvention } from "@helios/tire-core";
import { displayUnit, fmt, levelText, toDisplay } from "../lib/format";
import { Btn, Check, Empty, Facts, FoldBlock, Popup, Sec, Seg, Tag } from "../nx/kit";
import { newProcessed, setView, updateDataset } from "../project/actions";
import { IMPORT_ACCEPT, importFilesDialog, type ImportTarget } from "../project/bundle";
import { defaultView, LogView } from "./LogView";
import { conditionsOf, datasetOf } from "../project/cache";
import { loadMissingData } from "../project/persist";
import { findItem, useProject } from "../project/store";
import type { DatasetItem } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";

/** Import TTC / CSV / MAT runs (→ data sets), .tir files (→ models) and .zip folders; several files at once. */
export function importFiles(accept = IMPORT_ACCEPT, target: ImportTarget = null): Promise<void> {
  return importFilesDialog(accept, target);
}

export function DatasetBlock({ id }: { id: string }) {
  const item = useProject((p) => findItem(p, "dataset", id));
  const [tab, setTab] = useState<"log" | "setup">("log");
  if (!item) return <Frame title="Data set">{<Empty title="This data set was deleted" />}</Frame>;
  const hasData = item.raw.columns.length > 0;
  const ds = hasData ? datasetOf(item) : null;
  const warnings = [...item.raw.warnings, ...(ds?.warnings ?? [])];
  return (
    <Frame
      title={item.name}
      kind={`Data set · ${item.file}`}
      center={
        <Seg<"log" | "setup">
          value={tab}
          onChange={setTab}
          options={[
            { value: "log", label: "Log" },
            { value: "setup", label: "Channels & set points" },
          ]}
        />
      }
      commands={
        <Btn sm icon={IconFilter} onClick={() => newProcessed([item.id])} disabled={!hasData}>
          Process…
        </Btn>
      }
      inspector={
        <ItemInspector kind="dataset" item={item}>
          <Sec title="File" fold="dataset.file" defaultOpen summary={ds ? `${ds.n.toLocaleString()} samples` : "not loaded"}>
            <Facts
              rows={[
                ["File", item.file],
                ["Samples", ds ? ds.n.toLocaleString() : "not loaded"],
                ["Columns", item.raw.columns.length],
                ["Convention", item.convention],
                ...(item.raw.description ? [["Description", item.raw.description] as [string, string]] : []),
              ]}
            />
          </Sec>
          {warnings.length > 0 && (
            <Sec title="Warnings" fold="dataset.warnings" defaultOpen summary={warnings.length}>
              <ul className="tl-block tl-small tl-warnc">
                {warnings.slice(0, 8).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Sec>
          )}
        </ItemInspector>
      }
    >
      {!hasData ? (
        <Empty title="Data not loaded" action={<Btn onClick={() => void loadMissingData()}>Load data…</Btn>}>
          This data set is too big to keep between sessions. Load it from the project's file, or import {item.file} again. Your edits are kept.
        </Empty>
      ) : (
        <div className="tl-pad">
          {tab === "log" ? (
            <DatasetLog item={item} />
          ) : (
            <>
              <SetPoints item={item} />
              <MappingTable item={item} />
            </>
          )}
        </div>
      )}
    </Frame>
  );
}

function SetPoints({ item }: { item: DatasetItem }) {
  const ds = datasetOf(item);
  const c = conditionsOf(ds);
  let transient = 0;
  const kinds = [0, 0, 0];
  for (let i = 0; i < ds.n; i++) {
    if (c.bin[i] === "") transient++;
    else kinds[c.kind[i]]++;
  }
  const pct = (k: number) => `${((100 * k) / Math.max(1, ds.n)).toFixed(0)}%`;
  const col = (ch: string, lv: { levels: number[]; counts: number[] } | null) => (
    <div className="tl-lab">
      <span>{({ FZ: "Loads", IA: "Cambers", P: "Pressures", V: "Speeds" } as Record<string, string>)[ch]}</span>
      {lv && lv.levels.length ? (
        <div className="tl-row tl-tight">
          {lv.levels.map((v, k) => (
            <Tag key={k} title={`${lv.counts[k].toLocaleString()} samples`}>
              {levelText(ch, v)}
            </Tag>
          ))}
        </div>
      ) : (
        <span className="nx-q">not in data</span>
      )}
    </div>
  );
  const found = [
    [c.fz.levels.length, "loads"],
    [c.ia?.levels.length, "cambers"],
    [c.p?.levels.length, "pressures"],
  ]
    .filter(([n]) => n)
    .map(([n, what]) => `${n} ${what}`)
    .join(" · ");
  return (
    <FoldBlock title="Detected set points" fold="dataset.setpoints" summary={found}>
      <div className="tl-grid2">
        {col("FZ", c.fz)}
        {col("IA", c.ia)}
        {col("P", c.p)}
        {col("V", c.v)}
      </div>
      <div className="tl-stats">
        <div className="tl-stat">
          <b>{ds.n.toLocaleString()}</b>
          <span>samples</span>
        </div>
        <div className="tl-stat">
          <b>{pct(kinds[0])}</b>
          <span>cornering</span>
        </div>
        <div className="tl-stat">
          <b>{pct(kinds[1])}</b>
          <span>drive / brake</span>
        </div>
        <div className="tl-stat">
          <b>{pct(kinds[2])}</b>
          <span>combined</span>
        </div>
        <div className="tl-stat">
          <b>{pct(transient)}</b>
          <span>between set points</span>
        </div>
        <div className="tl-stat">
          <b>{c.bins.length}</b>
          <span>condition bins</span>
        </div>
      </div>
    </FoldBlock>
  );
}

function MappingTable({ item }: { item: DatasetItem }) {
  const ds = datasetOf(item);
  const cols = item.raw.columns.map((c) => c.name);
  const setMap = (id: ChannelId, patch: Partial<NonNullable<Mapping[ChannelId]>> | null) => {
    const next: Mapping = { ...item.mapping };
    if (patch === null) delete next[id];
    else next[id] = { column: "", unit: "", ...next[id], ...patch };
    updateDataset(item.id, { mapping: next }, [`${id} mapping`]);
  };
  return (
    <FoldBlock
      title="Channels"
      fold="dataset.channels"
      summary={`${Object.keys(item.mapping).length} mapped`}
      actions={
        <>
          <span className="nx-q tl-small" title="TTC data is SAE (load negative). Models are always ISO-W.">
            Sign convention in the file
          </span>
          <Seg<SignConvention>
            value={item.convention}
            onChange={(v) => updateDataset(item.id, { convention: v }, ["sign convention"])}
            options={[
              { value: "SAE", label: "SAE" },
              { value: "ISO-W", label: "ISO-W" },
            ]}
          />
          <Btn sm icon={IconWand} onClick={() => updateDataset(item.id, { mapping: autoMap(item.raw) }, ["auto-mapped channels"])}>
            Auto-map
          </Btn>
        </>
      }
    >
      <table className="tl-table">
        <thead>
          <tr>
            <th>Channel</th>
            <th>Column</th>
            <th>Unit in file</th>
            <th>Flip sign</th>
            <th className="tl-end">Range (ISO-W)</th>
          </tr>
        </thead>
        <tbody>
          {CHANNEL_DEFS.map((d) => {
            const m = item.mapping[d.id];
            const arr = ds.ch[d.id];
            const units = UNIT_CHOICES[d.kind];
            const unitOptions = m && !units.includes(m.unit) ? [m.unit, ...units] : units;
            return (
              <tr key={d.id} className={m ? undefined : "tl-off"}>
                <td>
                  <span className="tl-mono nx-b6">{d.id}</span> <span className="nx-q">{d.label}</span> {d.required && !m && <Tag tone="bad">needed</Tag>}
                </td>
                <td>
                  <Popup
                    sm
                    width={130}
                    value={m?.column ?? ""}
                    onChange={(v) => (v ? setMap(d.id, { column: v, unit: m?.unit || d.ttcSi }) : setMap(d.id, null))}
                    options={[{ value: "", label: "—" }, ...cols.map((c) => ({ value: c, label: c }))]}
                  />
                </td>
                <td>
                  {m && (
                    <span className="tl-row tl-tight">
                      <Popup sm width={84} value={m.unit} onChange={(v) => setMap(d.id, { unit: v })} options={unitOptions.map((u) => ({ value: u, label: u || "(none)" }))} />
                      {!isKnownUnit(d.kind, m.unit) && <Tag tone="warn">unknown</Tag>}
                    </span>
                  )}
                </td>
                <td>{m && <Check checked={!!m.invert} onChange={(v) => setMap(d.id, { invert: v })} />}</td>
                <td className="tl-end nx-num nx-q">{arr ? rangeText(d.id, arr) : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </FoldBlock>
  );
}

function rangeText(ch: string, a: Float64Array): string {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < a.length; i++) {
    if (a[i] < lo) lo = a[i];
    if (a[i] > hi) hi = a[i];
  }
  const u = displayUnit(ch);
  return `${fmt(toDisplay(ch, lo), 4)} … ${fmt(toDisplay(ch, hi), 4)}${u ? ` ${u}` : ""}`;
}

function DatasetLog({ item }: { item: DatasetItem }) {
  const [source, setSource] = useState(0);
  return <LogView sources={[item]} view={item.view ?? defaultView(item)} onView={(v) => setView("dataset", item.id, v)} source={source} onSource={setSource} />;
}
