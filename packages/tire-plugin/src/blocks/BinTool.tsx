// The Bin tool: a user-driven histogram of one channel. Set the bins, read the
// statistics of each, select the ones to keep (or to split into new processed
// data sets). The tool's state is a draft until applied.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconArrowsJoin2, IconArrowsSplit2 } from "@tabler/icons-react";
import { binStats, CHANNEL_DEF, channelData, channelRefs, makeBins, robustRange, type Bin, type BinStat, type CollectionStep, type LevelsStep, type TireDataset } from "@helios/tire-core";
import { Histogram } from "../charts/Histogram";
import { displayUnit, fmt, fromDisplay, toDisplay } from "../lib/format";
import { Btn, Check, FoldBlock, NumField, Popup, Switch } from "../nx/kit";
import { uid } from "../project/store";
import { ApplyBar, type ApplyHow } from "./ApplyBar";

const DEFAULT_COUNT = 12;
const MAX_COUNT = 500;

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Move the edge shared by bins k−1 and k, keeping both non-empty. */
function moveEdge(bins: Bin[], k: number, v: number): Bin[] {
  if (k < 1 || k >= bins.length) return bins;
  const lo = bins[k - 1].lo;
  const hi = bins[k].hi;
  const eps = (hi - lo) * 1e-3;
  const x = Math.min(hi - eps, Math.max(lo + eps, v));
  return bins.map((b, i) => (i === k - 1 ? { ...b, hi: x } : i === k ? { ...b, lo: x } : b));
}

/** Edit one edge of bin k. An edge shared with a neighbour moves both; a free edge stays between its neighbours. */
function setBinEdge(bins: Bin[], k: number, which: "lo" | "hi", v: number): Bin[] {
  const b = bins[k];
  if (!b || !Number.isFinite(v)) return bins;
  if (which === "lo") {
    if (k > 0 && same(bins[k - 1].hi, b.lo)) return moveEdge(bins, k, v);
    const eps = (b.hi - b.lo) * 1e-3;
    const x = Math.min(b.hi - eps, Math.max(k > 0 ? bins[k - 1].hi : -Infinity, v));
    return bins.map((o, i) => (i === k ? { ...o, lo: x } : o));
  }
  if (k < bins.length - 1 && same(b.hi, bins[k + 1].lo)) return moveEdge(bins, k + 1, v);
  const eps = (b.hi - b.lo) * 1e-3;
  const x = Math.max(b.lo + eps, Math.min(k < bins.length - 1 ? bins[k + 1].lo : Infinity, v));
  return bins.map((o, i) => (i === k ? { ...o, hi: x } : o));
}

interface Settings {
  from: number;
  to: number;
  width: number;
  count: number;
}

function build(from: number, to: number, o: { width?: number; count?: number }): { s: Settings; bins: Bin[] } {
  const count = o.count !== undefined ? Math.max(1, Math.min(MAX_COUNT, Math.round(o.count))) : undefined;
  const bins = makeBins(from, to, o.width !== undefined ? { width: Math.max(o.width, (to - from) / MAX_COUNT) } : { count });
  const n = bins.length || (count ?? DEFAULT_COUNT);
  return { s: { from, to, width: o.width !== undefined && bins.length ? o.width : to > from ? (to - from) / n : 0, count: n }, bins };
}

export function BinTool({
  base,
  units,
  name,
  init,
  mode,
  editing,
  split,
  effect,
  onDraft,
  onApply,
  onSplit,
  onCancel,
}: {
  base: TireDataset;
  units: Record<string, string>;
  /** The processed data set's name (for the new sets' names). */
  name: string;
  /** The Bin step being edited, if any. */
  init: LevelsStep | null;
  mode: "step" | "queue";
  editing: boolean;
  /** Split mode: the tool only offers to make new data sets. */
  split: boolean;
  effect: ReactNode;
  onDraft: (s: LevelsStep | null) => void;
  onApply: (how: ApplyHow, step: LevelsStep) => void;
  onSplit: (parts: { name: string; step: CollectionStep }[], folder: string) => void;
  onCancel: () => void;
}) {
  const refs = useMemo(() => channelRefs(base), [base]);
  const legacyInit = init !== null && init.bins === undefined;
  const [legacy, setLegacy] = useState(legacyInit);
  const startCh = init && refs.includes(init.channel) ? init.channel : refs.includes("FZ") ? "FZ" : (refs[0] ?? "");
  const [channel, setChannel] = useState(startCh);
  const idRef = useRef(init?.id ?? uid("st"));

  const values = channelData(base, channel);
  const tire = channel in CHANNEL_DEF;
  const k = tire ? toDisplay(channel, 1) : 1;
  const toD = (v: number) => v * k;
  const fromD = (v: number) => (tire ? fromDisplay(channel, v) : v);
  const unit = tire ? displayUnit(channel) : (units[channel] ?? "");

  const fresh = (ch: string) => {
    const data = channelData(base, ch);
    const [lo, hi] = data ? robustRange(data) : [0, 0];
    return build(lo, hi, { count: DEFAULT_COUNT });
  };
  const seed = useMemo(() => {
    if (init?.bins && init.bins.length) {
      const from = init.bins[0].lo;
      const to = init.bins[init.bins.length - 1].hi;
      return { s: { from, to, width: to > from ? (to - from) / init.bins.length : 0, count: init.bins.length }, bins: init.bins.map((b) => ({ lo: b.lo, hi: b.hi })) };
    }
    return legacyInit ? { s: { from: 0, to: 0, width: 0, count: DEFAULT_COUNT }, bins: [] as Bin[] } : fresh(startCh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [settings, setSettings] = useState<Settings>(seed.s);
  const [bins, setBins] = useState<Bin[]>(seed.bins);
  const [selected, setSelected] = useState<Set<number>>(() => (init?.bins && init.keep ? new Set(init.keep.filter((i) => i < (init.bins?.length ?? 0))) : init?.bins ? new Set(init.bins.map((_, i) => i)) : new Set()));
  const [logY, setLogY] = useState(false);
  const [drop, setDrop] = useState(init ? init.dropBetween : true);

  const setAll = (r: { s: Settings; bins: Bin[] }) => {
    setSettings(r.s);
    setBins(r.bins);
    setSelected(new Set());
  };
  const changeChannel = (ch: string) => {
    setChannel(ch);
    setAll(fresh(ch));
  };

  const stats = useMemo<BinStat[]>(() => (values ? binStats(values, bins, base.ch.ET) : []), [values, bins, base]);
  const dstats = useMemo<BinStat[]>(
    () => (k === 1 ? stats : stats.map((s) => ({ ...s, lo: s.lo * k, hi: s.hi * k, mean: s.mean * k, median: s.median * k, std: s.std * Math.abs(k), min: s.min * k, max: s.max * k }))),
    [stats, k],
  );

  const idx = useMemo(() => [...selected].filter((i) => i < bins.length).sort((a, b) => a - b), [selected, bins.length]);
  const makeStep = (keep: number[], from: Bin[], id: string, dropBetween: boolean): LevelsStep => ({ id, kind: "levels", enabled: true, channel, bins: from.map((b) => ({ lo: b.lo, hi: b.hi })), keep, dropBetween });
  const step = useMemo<LevelsStep | null>(
    () => (legacy || !idx.length ? null : makeStep(idx, bins, idRef.current, drop)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [legacy, idx, bins, channel, drop],
  );
  useEffect(() => onDraft(step), [step, onDraft]);

  const contiguous = idx.length >= 2 && idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  const merge = () => {
    if (!contiguous) return;
    const a = idx[0];
    const z = idx[idx.length - 1];
    setBins([...bins.slice(0, a), { lo: bins[a].lo, hi: bins[z].hi }, ...bins.slice(z + 1)]);
    setSelected(new Set([a]));
  };
  const splitBin = () => {
    if (idx.length !== 1) return;
    const i = idx[0];
    const b = bins[i];
    const mid = (b.lo + b.hi) / 2;
    setBins([...bins.slice(0, i), { lo: b.lo, hi: mid }, { lo: mid, hi: b.hi }, ...bins.slice(i + 1)]);
    setSelected(new Set([i, i + 1]));
  };

  const suffix = unit ? ` ${unit}` : "";
  const binName = (b: Bin) => `${name} · ${channel} ${fmt(toD(b.lo), 4)}…${fmt(toD(b.hi), 4)}${suffix}`;
  // New sets hold only their own bins: samples outside every bin would otherwise land in each of them.
  const perBin = () =>
    onSplit(
      idx.map((i) => ({ name: binName(bins[i]), step: makeStep([0], [bins[i]], uid("st"), true) })),
      `${name} bins of ${channel}`,
    );
  const fromSelected = () => {
    const chosen = idx.map((i) => bins[i]);
    const nm = contiguous ? binName({ lo: chosen[0].lo, hi: chosen[chosen.length - 1].hi }) : `${name} · ${channel} ${chosen.length} bins`;
    onSplit([{ name: nm, step: makeStep(chosen.map((_, i) => i), chosen, uid("st"), true) }], `${name} bins of ${channel}`);
  };

  if (legacy) {
    return (
      <div className="tl-block">
        <p className="nx-q tl-small">Automatic set points (older project) — set bins to edit.</p>
        <div className="tl-row">
          <Btn
            sm
            filled
            onClick={() => {
              setLegacy(false);
              setAll(fresh(startCh));
            }}
          >
            Convert to equal bins
          </Btn>
          <Btn sm onClick={onCancel}>
            Cancel
          </Btn>
        </div>
      </div>
    );
  }

  const none = idx.length === 0;
  const allSel = bins.length > 0 && idx.length === bins.length;
  return (
    <div className="tl-block">
      <div className="tl-row">
        <span className="nx-q tl-small">Channel</span>
        <Popup sm width={140} value={channel} onChange={changeChannel} options={refs.map((r) => ({ value: r, label: r }))} />
        <span className="nx-q tl-small">from</span>
        <NumField value={toD(settings.from)} unit={unit} width={110} onCommit={(v) => v !== null && setAll(build(fromD(v), settings.to, { count: settings.count }))} />
        <span className="nx-q tl-small">to</span>
        <NumField value={toD(settings.to)} unit={unit} width={110} onCommit={(v) => v !== null && setAll(build(settings.from, fromD(v), { count: settings.count }))} />
        <span className="nx-q tl-small">bin width</span>
        <NumField value={toD(settings.width)} unit={unit} width={100} onCommit={(v) => v !== null && v > 0 && setAll(build(settings.from, settings.to, { width: fromD(v) }))} />
        <span className="nx-q tl-small">count</span>
        <NumField value={settings.count} width={64} onCommit={(v) => v !== null && v >= 1 && setAll(build(settings.from, settings.to, { count: v }))} />
        <Switch checked={logY} onChange={setLogY} label="Log count" />
        <Btn sm onClick={() => setAll(build(settings.from, settings.to, { count: settings.count }))} title="Rebuild equal bins from From, To and Count">
          Reset bins
        </Btn>
      </div>

      <Histogram
        stats={dstats}
        selected={selected}
        onSelect={setSelected}
        onEdge={(i, v) => setBins((bs) => moveEdge(bs, i, fromD(v)))}
        logY={logY}
        unit={unit}
        xLabel={channel}
      />

      <div className="tl-row">
        <Btn sm icon={IconArrowsJoin2} disabled={!contiguous} onClick={merge} title="Merge the selected neighbouring bins into one">
          Merge selected
        </Btn>
        <Btn sm icon={IconArrowsSplit2} disabled={idx.length !== 1} onClick={splitBin} title="Split the selected bin into two halves">
          Split bin
        </Btn>
        <Check checked={drop} onChange={setDrop}>
          Drop samples outside the bins
        </Check>
        <span className="tl-grow" />
        <span className="nx-q tl-small">
          {bins.length} bin{bins.length === 1 ? "" : "s"} · {idx.length} selected · drag a bar edge to move it
        </span>
      </div>

      {bins.length > 0 && (
        <FoldBlock title="Bin statistics" fold="bins.stats" summary={`${bins.length} bin${bins.length === 1 ? "" : "s"}`}>
          <div className="tl-proc-scroll">
            <table className="tl-table tl-compact tl-proc-stats">
              <thead>
                <tr>
                  <th>
                    <Check checked={allSel ? true : none ? false : "mixed"} onChange={(on) => setSelected(on ? new Set(bins.map((_, i) => i)) : new Set())} title="Select all bins" />
                  </th>
                  <th className="tl-end">From{suffix && ` (${unit})`}</th>
                  <th className="tl-end">To</th>
                  <th className="tl-end">Count</th>
                  <th className="tl-end">%</th>
                  <th className="tl-end">Mean</th>
                  <th className="tl-end">Median</th>
                  <th className="tl-end">Std</th>
                  <th className="tl-end">Min</th>
                  <th className="tl-end">Max</th>
                  <th className="tl-end">Time (s)</th>
                  <th className="tl-end">Visits</th>
                </tr>
              </thead>
              <tbody>
                {bins.map((b, i) => {
                  const s = dstats[i];
                  const on = selected.has(i);
                  return (
                    <tr key={i} className={on ? "tl-sel" : undefined}>
                      <td>
                        <Check
                          checked={on}
                          onChange={(v) =>
                            setSelected((cur) => {
                              const next = new Set(cur);
                              if (v) next.add(i);
                              else next.delete(i);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td className="tl-end">
                        <NumField value={toD(b.lo)} width={92} onCommit={(v) => v !== null && setBins((bs) => setBinEdge(bs, i, "lo", fromD(v)))} />
                      </td>
                      <td className="tl-end">
                        <NumField value={toD(b.hi)} width={92} onCommit={(v) => v !== null && setBins((bs) => setBinEdge(bs, i, "hi", fromD(v)))} />
                      </td>
                      <td className="tl-end nx-num">{s ? s.count.toLocaleString() : ""}</td>
                      <td className="tl-end nx-num">{s ? (s.frac * 100).toFixed(1) : ""}</td>
                      <td className="tl-end nx-num">{s?.count ? fmt(s.mean, 4) : "—"}</td>
                      <td className="tl-end nx-num">{s?.count ? fmt(s.median, 4) : "—"}</td>
                      <td className="tl-end nx-num">{s?.count ? fmt(s.std, 3) : "—"}</td>
                      <td className="tl-end nx-num">{s?.count ? fmt(s.min, 4) : "—"}</td>
                      <td className="tl-end nx-num">{s?.count ? fmt(s.max, 4) : "—"}</td>
                      <td className="tl-end nx-num">{s && s.time !== null ? fmt(s.time, 4) : "—"}</td>
                      <td className="tl-end nx-num">{s ? s.visits.toLocaleString() : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FoldBlock>
      )}

      <div className="tl-flow tl-proc-effect">{none ? "Select bins to keep or to split out." : effect}</div>

      {split ? (
        <div className="tl-row tl-proc-acts">
          <Btn sm filled disabled={none} onClick={perBin}>
            New data set per selected bin
          </Btn>
          <Btn sm disabled={none} onClick={fromSelected}>
            New data set from selected bins
          </Btn>
          <Btn sm onClick={onCancel}>
            Cancel
          </Btn>
        </div>
      ) : (
        <ApplyBar mode={mode} editing={editing} primary="Keep selected bins" disabled={none || !step} onApply={(how) => step && onApply(how, step)} onCancel={onCancel}>
          {!editing && (
            <>
              <Btn sm disabled={none} onClick={perBin}>
                New data set per selected bin
              </Btn>
              <Btn sm disabled={none} onClick={fromSelected}>
                New data set from selected bins
              </Btn>
            </>
          )}
        </ApplyBar>
      )}
    </div>
  );
}
