import { useMemo, useState } from "react";
import { IconCopy, IconFileExport, IconSearch, IconTarget } from "@tabler/icons-react";
import {
  COEFF_BY_NAME,
  coeffsFor,
  deriveNominals,
  GROUP_LABEL,
  plausibility,
  resolve,
  VARIANT_FITTYP,
  VARIANT_LABEL,
  writeTir,
  type CoeffGroup,
  type CoeffInfo,
  type MfVariant,
  type TireModel,
} from "@helios/tire-core";
import { toast } from "../host";
import { exportFile } from "../lib/exportFile";
import { fmt, slug } from "../lib/format";
import { Btn, Check, cx, Empty, Facts, Icon, NumField, Popup, Sec, Tag, Tb } from "../nx/kit";
import { duplicateItem, editMeta, newFit, setCoeffs, setVariant } from "../project/actions";
import { collectionData } from "../project/cache";
import { findItem, getUi, logOnly, refOf, useProject } from "../project/store";
import type { ModelItem } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";

const GROUPS: CoeffGroup[] = ["dimension", "operating", "vertical", "limits", "Fy0", "Mz0", "Fx0", "Fyc", "Fxc", "Mzc", "Mx", "My", "scaling"];
const VARIANTS = (["mf61", "mf62", "mf52"] as MfVariant[]).map((v) => ({ value: v, label: VARIANT_LABEL[v] }));

export function ModelBlock({ id }: { id: string }) {
  const item = useProject((p) => findItem(p, "model", id));
  const [group, setGroup] = useState<CoeffGroup | "auto">("Fy0");
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [setOnly, setSetOnly] = useState(false);
  if (!item) return <Frame title="Model">{<Empty title="This model was deleted" />}</Frame>;
  const m = item.model;
  const q = query.trim().toUpperCase();
  const rows = q ? coeffsFor(m.variant).filter((c) => c.name.includes(q) || c.desc.toUpperCase().includes(q)) : group === "auto" ? [] : coeffsFor(m.variant, group);
  const shown = setOnly ? rows.filter((c) => m.coeffs[c.name] !== undefined) : rows;
  const info = sel ? COEFF_BY_NAME.get(sel) : undefined;

  const exportTir = async () => {
    if (await exportFile(`${slug(item.name)}.tir`, () => writeTir(m, { note: item.notes || undefined }))) {
      logOnly({ kind: "export", item: refOf("model", item), summary: `Exported model “${item.name}” as ${slug(item.name)}.tir` });
      toast("Saved .tir");
    }
  };

  return (
    <Frame
      title={item.name}
      kind={`Model · ${VARIANT_LABEL[m.variant]}`}
      center={
        <label className="nx-field nx-sm nx-soft" style={{ width: 220 }}>
          <Icon as={IconSearch} />
          <input placeholder="Find coefficient" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      }
      commands={
        <>
          <Tb icon={IconCopy} label="Duplicate model" onClick={() => duplicateItem("model", item.id)} />
          <Btn sm icon={IconTarget} onClick={() => newFit(item.id, findDefaultCollection())}>
            Fit…
          </Btn>
          <Btn sm icon={IconFileExport} onClick={() => void exportTir()}>
            Export .tir
          </Btn>
        </>
      }
      inspector={
        <ItemInspector kind="model" item={item}>
          {info ? <CoeffInfoSec info={info} model={m} /> : null}
          <Sec title="Model" fold="model.facts" defaultOpen summary={VARIANT_LABEL[m.variant]}>
            <div className="tl-block">
              <div className="tl-row">
                <span className="nx-q tl-small" style={{ width: 56 }}>
                  Variant
                </span>
                <Popup<MfVariant> sm value={m.variant} onChange={(v) => setVariant(item.id, v)} options={VARIANTS} />
              </div>
              <Facts
                rows={[
                  ["Source", item.origin],
                  ["FITTYP", VARIANT_FITTYP[m.variant]],
                  ["Set", `${coeffsFor(m.variant).filter((c) => m.coeffs[c.name] !== undefined).length} of ${coeffsFor(m.variant).length}`],
                  ["Flagged", flaggedCount(m) || "none"],
                ]}
              />
            </div>
          </Sec>
        </ItemInspector>
      }
    >
      <div className="tl-model">
        <nav className="tl-groups">
          <button type="button" className="nx-srow" aria-current={group === "auto" && !q ? "true" : undefined} onClick={() => (setGroup("auto"), setQuery(""))}>
            <span className="nx-cut">Operating values</span>
          </button>
          <div className="tl-mh">Coefficients</div>
          {GROUPS.map((g) => {
            const list = coeffsFor(m.variant, g);
            if (list.length === 0) return null;
            const flagged = list.filter((c) => m.coeffs[c.name] !== undefined && plausibility(c.name, m.coeffs[c.name]) !== "ok").length;
            return (
              <button key={g} type="button" className="nx-srow" aria-current={g === group && !q ? "true" : undefined} onClick={() => (setGroup(g), setQuery(""))}>
                <span className="nx-cut">{GROUP_LABEL[g]}</span>
                {flagged > 0 && <Tag tone="warn">{flagged}</Tag>}
              </button>
            );
          })}
        </nav>
        <div className="tl-pad">
          {group === "auto" && !q ? (
            <Nominals item={item} />
          ) : (
            <div className="tl-block">
              <div className="tl-h">
                <h2>{q ? `Matching “${query.trim()}”` : GROUP_LABEL[group as CoeffGroup]}</h2>
                <div className="tl-hacts">
                  <Check checked={setOnly} onChange={setSetOnly} title="Hide coefficients that use their default">
                    Set values only
                  </Check>
                </div>
              </div>
              {rows.length === 0 ? <p className="nx-q">No coefficients match.</p> : shown.length === 0 ? <p className="nx-q">No values are set in this group.</p> : <CoeffTable item={item} rows={shown} sel={sel} onSel={setSel} />}
            </div>
          )}
        </div>
      </div>
    </Frame>
  );
}

function findDefaultCollection(): string | null {
  const p = getUi().project;
  return p.collections[0]?.id ?? null;
}

function flaggedCount(m: TireModel): number {
  return coeffsFor(m.variant).filter((c) => m.coeffs[c.name] !== undefined && plausibility(c.name, m.coeffs[c.name]) !== "ok").length;
}

export function CoeffTable({ item, rows, sel, onSel }: { item: ModelItem; rows: CoeffInfo[]; sel: string | null; onSel: (n: string) => void }) {
  const m = item.model;
  const used = useMemo(() => resolve(m).c, [m]);
  return (
    <table className="tl-table">
      <thead>
        <tr>
          <th>Name</th>
          <th className="tl-end">Value</th>
          <th>Unit</th>
          <th style={{ width: 170 }}>Typical range</th>
          <th>Meaning</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => {
          const v = m.coeffs[c.name];
          const set = v !== undefined;
          const pl = set ? plausibility(c.name, v) : "ok";
          return (
            <tr key={c.name} className={cx("tl-click", sel === c.name && "tl-sel")} onClick={() => onSel(c.name)}>
              <td className="tl-mono">
                {c.name} {pl !== "ok" && <Tag tone={pl === "invalid" ? "bad" : "warn"}>{pl}</Tag>}
              </td>
              <td className="tl-end" onClick={(e) => e.stopPropagation()}>
                <NumField
                  value={set ? v : used[c.name]}
                  dim={!set}
                  width={104}
                  title={set ? undefined : `Not set: the model uses ${fmt(used[c.name], 6)}`}
                  onCommit={(nv) => nv !== null && setCoeffs(item.id, { [c.name]: nv })}
                />
              </td>
              <td className="nx-q tl-small">{c.unit}</td>
              <td>
                <RangeBar info={c} value={set ? v : used[c.name]} />
              </td>
              <td className="nx-q tl-small">{c.desc}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Where a value sits relative to its typical band and hard limits. */
export function RangeBar({ info, value }: { info: CoeffInfo; value: number }) {
  if (!info.typical) return <span className="nx-q tl-small">—</span>;
  const [lo, hi] = info.typical;
  const v = info.absTypical ? Math.abs(value) : value;
  const span = hi - lo || Math.abs(hi) || 1;
  const a = lo - span * 0.5;
  const b = hi + span * 0.5;
  const pos = (x: number) => Math.min(100, Math.max(0, ((x - a) / (b - a)) * 100));
  const pl = plausibility(info.name, value);
  return (
    <div title={`typical ${info.absTypical ? "|x| " : ""}${fmt(lo)} … ${fmt(hi)}${info.hard ? ` · hard ${fmt(info.hard[0])} … ${fmt(info.hard[1])}` : ""}`}>
      <div className="tl-range">
        <i style={{ left: `${pos(lo)}%`, width: `${pos(hi) - pos(lo)}%` }} />
        <b className={pl === "atypical" ? "tl-warnbg" : pl === "invalid" ? "tl-badbg" : undefined} style={{ left: `${pos(v)}%` }} />
      </div>
      <div className="tl-rangeends nx-num">
        <span>{fmt(lo, 3)}</span>
        <span>{fmt(hi, 3)}</span>
      </div>
    </div>
  );
}

function CoeffInfoSec({ info, model }: { info: CoeffInfo; model: TireModel }) {
  const v = model.coeffs[info.name];
  return (
    <Sec title={info.name}>
      <p className="tl-small" style={{ margin: "0 0 8px" }}>
        {info.desc}
      </p>
      <Facts
        rows={[
          ["Value", v === undefined ? `not set (the model uses ${fmt(resolve(model).c[info.name], 6)})` : `${fmt(v, 6)} ${info.unit}`],
          ["Typical", info.typical ? `${info.absTypical ? "|x| " : ""}${fmt(info.typical[0])} … ${fmt(info.typical[1])}` : "—"],
          ["Hard limits", info.hard ? `${fmt(info.hard[0])} … ${fmt(info.hard[1])}` : "—"],
          ["Section", info.section],
          ["Used in", info.variants === "all" ? "all variants" : info.variants === "6x" ? "MF6.1 / 6.2" : "MF5.2"],
        ]}
      />
    </Sec>
  );
}

// ── operating values ───────────────────────────────────────────────────────

function Nominals({ item }: { item: ModelItem }) {
  const p = useProject((x) => x);
  const [collId, setCollId] = useState<string>(() => p.collections[0]?.id ?? "");
  const data = collectionData(p, collId);
  const vehicle = p.meta.vehicle;
  const m = item.model;
  const derived = useMemo(() => (data ? deriveNominals(data.ds, data.cond, m.variant, vehicle ?? undefined) : []), [data, m.variant, vehicle]);
  const applyAll = () => setCoeffs(item.id, Object.fromEntries(derived.map((d) => [d.key, d.value])));
  const v = vehicle ?? { massKg: 300, frontFraction: 0.47, axle: "rear" as const };

  return (
    <div className="tl-block">
      <div className="tl-h">
        <h2>Operating values</h2>
        <div className="tl-hacts">
          <span className="nx-q tl-small">from</span>
          <Popup
            sm
            width={220}
            value={collId}
            onChange={setCollId}
            options={p.collections.length ? p.collections.map((c) => ({ value: c.id, label: c.name })) : [{ value: "", label: "No processed data yet" }]}
          />
          <Btn sm filled disabled={derived.length === 0} onClick={applyAll}>
            Apply all
          </Btn>
        </div>
      </div>
      <p className="nx-q tl-small" style={{ margin: 0 }}>
        FNOMIN, NOMPRES, LONGVL, radius, vertical stiffness and the validity ranges, computed from processed data. Each value says how it was found.
      </p>
      <div className="tl-row">
        <Check checked={vehicle !== null} onChange={(on) => editMeta({ vehicle: on ? v : null })}>
          FNOMIN from the car's static corner load
        </Check>
        {vehicle && (
          <span className="tl-row tl-tight nx-q tl-small">
            car + driver
            <NumField value={v.massKg} unit="kg" width={84} onCommit={(x) => x !== null && editMeta({ vehicle: { ...v, massKg: x } })} />
            front
            <NumField value={v.frontFraction * 100} unit="%" width={70} onCommit={(x) => x !== null && editMeta({ vehicle: { ...v, frontFraction: x / 100 } })} />
            <Popup
              sm
              value={v.axle}
              onChange={(a) => editMeta({ vehicle: { ...v, axle: a } })}
              options={[
                { value: "front", label: "front axle" },
                { value: "rear", label: "rear axle" },
              ]}
            />
          </span>
        )}
      </div>
      {!data ? (
        <Empty title="No data to compute from">Process a data set, then pick it above.</Empty>
      ) : (
        <table className="tl-table">
          <thead>
            <tr>
              <th>Key</th>
              <th className="tl-end">Current</th>
              <th className="tl-end">From data</th>
              <th>How</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {derived.map((d) => {
              const cur = m.coeffs[d.key];
              const same = cur !== undefined && Math.abs(cur - d.value) <= 1e-9 * Math.max(1, Math.abs(d.value));
              return (
                <tr key={d.key}>
                  <td className="tl-mono">{d.key}</td>
                  <td className="tl-end nx-num nx-q">{cur === undefined ? "—" : fmt(cur, 5)}</td>
                  <td className="tl-end nx-num">
                    {fmt(d.value, 5)} <span className="nx-q">{COEFF_BY_NAME.get(d.key)?.unit ?? ""}</span>
                  </td>
                  <td className="tl-small">
                    <div>{d.method}</div>
                    <div className="nx-q">{d.explanation}</div>
                  </td>
                  <td className="tl-end">
                    <Btn sm disabled={same} onClick={() => setCoeffs(item.id, { [d.key]: d.value })}>
                      {same ? "Applied" : "Apply"}
                    </Btn>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
