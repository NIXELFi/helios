// Channel list in the manner of the MoTeC channels pane: search, all/none,
// per-row colour swatch, optional min / max columns, optional reorder.
// Needs ./trace.css.

import { useMemo, useState } from "react";
import { IconArrowDown, IconArrowUp, IconSearch } from "@tabler/icons-react";
import { Check, Icon, Tb } from "../nx/kit";

export interface PanelChannel {
  id: string;
  label: string;
  unit: string;
  color: string; // hex
  on: boolean;
  min: number;
  max: number;
  group?: string;
}
export interface ChannelPanelProps {
  channels: PanelChannel[];
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
  onColor: (id: string, hex: string) => void;
  onMove?: (id: string, dir: -1 | 1) => void;
  showMinMax: boolean;
  onShowMinMax: (v: boolean) => void;
}

/** 16 distinct colours readable on #FFFFFF and on #1F1D1C. */
export const TRACE_PALETTE: string[] = [
  "#3B82E0", "#E8683A", "#2BA37A", "#C9479F",
  "#D9A21B", "#7F62E6", "#17A2B8", "#D6453D",
  "#6B9B2E", "#A47C54", "#E87AA8", "#5B7FB0",
  "#E58A1F", "#3FB5A3", "#A85BCF", "#8795A3",
];

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2);
  return String(Number(v.toPrecision(4)));
}

const hex6 = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#888888");

export function ChannelPanel({ channels, onToggle, onToggleAll, onColor, onMove, showMinMax, onShowMinMax }: ChannelPanelProps) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();

  const matches = useMemo(() => (needle ? channels.filter((c) => c.label.toLowerCase().includes(needle)) : channels), [channels, needle]);
  const onCount = channels.reduce((s, c) => s + (c.on ? 1 : 0), 0);
  const mOn = matches.reduce((s, c) => s + (c.on ? 1 : 0), 0);
  const allState: boolean | "mixed" = matches.length > 0 && mOn === matches.length ? true : mOn === 0 ? false : "mixed";

  const toggleAll = (on: boolean) => {
    if (!needle) onToggleAll(on);
    else for (const c of matches) if (c.on !== on) onToggle(c.id, on);
  };

  // Groups in first-appearance order (ungrouped channels form a headerless group).
  const groups = useMemo(() => {
    const order: string[] = [];
    const by = new Map<string, PanelChannel[]>();
    for (const c of matches) {
      const k = c.group ?? "";
      if (!by.has(k)) {
        by.set(k, []);
        order.push(k);
      }
      by.get(k)!.push(c);
    }
    return order.map((k) => ({ name: k, items: by.get(k)! }));
  }, [matches]);

  // Move buttons must act on the full list order, so only offer them unfiltered.
  const canMove = !!onMove && !needle;

  return (
    <div className="tl-tp-cp">
      <div className="tl-tp-cphead">
        <label className="nx-field nx-sm nx-soft tl-tp-search">
          <Icon as={IconSearch} />
          <input value={q} placeholder="Search channels" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
        </label>
        <div className="tl-tp-cprow">
          <Check checked={allState} onChange={toggleAll} disabled={matches.length === 0} title={allState === true ? "Hide all" : "Show all"} />
          <span className="tl-tp-count nx-num">
            {onCount} of {channels.length} shown{needle ? ` · ${matches.length} match` : ""}
          </span>
          <span className="tl-tp-cpspace" />
          <Check checked={showMinMax} onChange={onShowMinMax}>
            <span className="tl-tp-mmlab">Min / Max</span>
          </Check>
        </div>
        {showMinMax && (
          <div className="tl-tp-colhead">
            <span className="tl-tp-colname" />
            <span className="tl-tp-colnum">Min</span>
            <span className="tl-tp-colnum">Max</span>
          </div>
        )}
      </div>
      <div className="tl-tp-cplist nx-scroll">
        {groups.map((gr) => (
          <div key={gr.name || "_"} className="tl-tp-group">
            {gr.name && <div className="tl-tp-grouphead">{gr.name}</div>}
            {gr.items.map((c) => {
              const i = channels.indexOf(c);
              return (
                <div key={c.id} className="tl-tp-row" data-on={c.on || undefined}>
                  <Check checked={c.on} onChange={(v) => onToggle(c.id, v)} title={c.on ? "Hide" : "Show"} />
                  <label className="tl-tp-sw" style={{ background: hex6(c.color) }} title="Change colour">
                    <input type="color" value={hex6(c.color)} onChange={(e) => onColor(c.id, e.target.value)} aria-label={`Colour for ${c.label}`} />
                  </label>
                  <span className="tl-tp-rlab nx-cut" title={c.unit ? `${c.label} (${c.unit})` : c.label} onClick={() => onToggle(c.id, !c.on)}>
                    {c.label}
                    {c.unit && <span className="tl-tp-unit"> {c.unit}</span>}
                  </span>
                  {showMinMax && (
                    <>
                      <span className="tl-tp-colnum nx-num">{fmt(c.min)}</span>
                      <span className="tl-tp-colnum nx-num">{fmt(c.max)}</span>
                    </>
                  )}
                  {canMove && (
                    <span className="tl-tp-move">
                      <Tb icon={IconArrowUp} label="Move up" onClick={() => onMove!(c.id, -1)} disabled={i <= 0} />
                      <Tb icon={IconArrowDown} label="Move down" onClick={() => onMove!(c.id, 1)} disabled={i >= channels.length - 1} />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {matches.length === 0 && <div className="tl-tp-none">No channels match</div>}
      </div>
    </div>
  );
}
