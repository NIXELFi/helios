// Comparison block: several plots on one page, optionally with linked axes.

import { useMemo, useRef, useState } from "react";
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconClipboard, IconCopy, IconPhoto, IconPlus, IconX } from "@tabler/icons-react";
import { PlotCanvas } from "../charts/PlotCanvas";
import type { ChartView } from "../charts/plotSpec";
import { toast, writeFile } from "../host";
import { CELL_H, cellViews, compareCells, comparePng, copyCompare, NO_ZOOM, type CompareZoom } from "../lib/comparePage";
import { slug } from "../lib/format";
import { Btn, Empty, Icon, NumField, Popup, Sec, Seg, Switch } from "../nx/kit";
import { setExportLight, useExportLight, withExportInk } from "../charts/theme";
import { duplicateItem, editCompare, PLOT_LABEL } from "../project/actions";
import { findItem, logOnly, refOf, select, useProject } from "../project/store";
import type { CompareItem } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";
import { MenuButton, type MenuItem } from "../shell/Menu";
import "./compare.css";

const LINKS: { value: CompareItem["link"]; label: string }[] = [
  { value: "none", label: "Not linked" },
  { value: "x", label: "X" },
  { value: "y", label: "Y" },
  { value: "xy", label: "X and Y" },
];
const COLS = ["1", "2", "3", "4"] as const;

export function CompareBlock({ id }: { id: string }) {
  const p = useProject((x) => x);
  const c = findItem(p, "compare", id);
  const page = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<CompareZoom>(NO_ZOOM);
  const exportLight = useExportLight();

  const cells = useMemo(() => (c ? compareCells(p, c) : []), [p, c]);
  const views = useMemo(
    () =>
      c
        ? cellViews(
            cells.flatMap((x) => (x.spec ? [{ id: x.id, spec: x.spec }] : [])),
            c.link,
            zoom,
          )
        : {},
    [cells, c, zoom],
  );

  if (!c) return <Frame title="Comparison">{<Empty title="This comparison was deleted" />}</Frame>;

  const lx = c.link === "x" || c.link === "xy";
  const ly = c.link === "y" || c.link === "xy";
  const edit = (fn: (x: CompareItem) => CompareItem, field: string) => editCompare(c.id, fn, [field]);
  const live = c.plotIds.filter((pid) => p.plots.some((x) => x.id === pid));
  const missing = p.plots.filter((x) => !c.plotIds.includes(x.id));

  const addItems: MenuItem[] = missing.length
    ? [
        ...missing.map((x) => ({ label: x.name, hint: PLOT_LABEL[x.kind], onClick: () => edit((k) => ({ ...k, plotIds: [...k.plotIds, x.id] }), "plots") })),
        "sep" as const,
        { label: "Add all", onClick: () => edit((k) => ({ ...k, plotIds: [...k.plotIds, ...missing.map((x) => x.id)] }), "plots") },
      ]
    : [{ label: "Every plot is already on this page", disabled: true, onClick: () => {} }];
  const addPlots = (
    <MenuButton label="Add plots" className="nx-btn nx-sm" trigger={<><Icon as={IconPlus} />Add plots</>} items={addItems} />
  );

  const setView = (pid: string, spec: { xLabel: string; yLabel: string }, v: ChartView | null) =>
    setZoom((z) => {
      const next: CompareZoom = { zx: { ...z.zx }, zy: { ...z.zy }, own: { ...z.own } };
      if (!v) {
        delete next.own[pid];
        if (lx) delete next.zx[spec.xLabel];
        if (ly) delete next.zy[spec.yLabel];
        return next;
      }
      next.own[pid] = v;
      if (lx) next.zx[spec.xLabel] = [v.x0, v.x1];
      if (ly) next.zy[spec.yLabel] = [v.y0, v.y1];
      return next;
    });

  const move = (pid: string, d: -1 | 1) =>
    edit((k) => {
      const ids = [...k.plotIds];
      const i = ids.indexOf(pid);
      const j = i + d;
      if (i < 0 || j < 0 || j >= ids.length) return k;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      return { ...k, plotIds: ids };
    }, "plots");
  const remove = (pid: string) => edit((k) => ({ ...k, plotIds: k.plotIds.filter((x) => x !== pid) }), "plots");

  const exportPng = async () => {
    const el = page.current;
    if (!el) return;
    try {
      const bytes = await withExportInk(el, (ink) => comparePng(p, c, ink, { views }));
      if (await writeFile(bytes, `${slug(c.name)}.png`)) {
        logOnly({ kind: "export", item: refOf("compare", c), summary: `Exported comparison “${c.name}” as PNG` });
        toast("Saved PNG");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const height = c.cellHeight ?? CELL_H;
  return (
    <Frame
      title={c.name}
      kind="Comparison"
      commands={
        <>
          {addPlots}
          <Seg value={String(c.cols) as (typeof COLS)[number]} onChange={(v) => edit((k) => ({ ...k, cols: Number(v) }), "columns")} options={COLS.map((v) => ({ value: v, label: v }))} />
          <Popup<CompareItem["link"]> sm width={110} title="Link axes" value={c.link} onChange={(v) => { setZoom(NO_ZOOM); edit((k) => ({ ...k, link: v }), "link"); }} options={LINKS.map((l) => ({ ...l, label: l.value === "none" ? "Link: off" : `Link: ${l.label}` }))} />
          <Btn sm icon={IconCopy} title="Duplicate comparison" onClick={() => duplicateItem("compare", c.id)}>
            Duplicate
          </Btn>
          <Btn sm icon={IconClipboard} disabled={!cells.length} onClick={() => { const el = page.current; if (el) void withExportInk(el, (ink) => copyCompare(p, c, ink, { views })); }}>
            Copy page
          </Btn>
          <Btn sm icon={IconPhoto} disabled={!cells.length} onClick={() => void exportPng()}>
            PNG
          </Btn>
        </>
      }
      inspector={
        <ItemInspector kind="compare" item={c}>
          <Sec title="Plots" fold="compare.plots" defaultOpen summary={live.length}>
            <div className="tl-cmp-plots">
              {live.map((pid, i) => {
                const pl = p.plots.find((x) => x.id === pid)!;
                return (
                  <div key={pid} className="tl-cmp-prow">
                    <span className="nx-cut" title={pl.name}>{pl.name}</span>
                    <button type="button" className="nx-tb" aria-label="Move up" title="Move up" aria-disabled={i === 0 || undefined} onClick={() => i > 0 && move(pid, -1)}>
                      <Icon as={IconArrowUp} />
                    </button>
                    <button type="button" className="nx-tb" aria-label="Move down" title="Move down" aria-disabled={i === live.length - 1 || undefined} onClick={() => i < live.length - 1 && move(pid, 1)}>
                      <Icon as={IconArrowDown} />
                    </button>
                    <button type="button" className="nx-tb" aria-label="Remove from page" title="Remove from page" onClick={() => remove(pid)}>
                      <Icon as={IconX} />
                    </button>
                  </div>
                );
              })}
              {!live.length && <p className="nx-q tl-small">No plots yet.</p>}
            </div>
          </Sec>
          <Sec title="Page" fold="compare.page" summary={`${height} px`}>
            <div className="tl-row">
              <span className="tl-lab0">Cell height</span>
              <NumField value={height} unit="px" onCommit={(v) => v !== null && edit((k) => ({ ...k, cellHeight: Math.min(900, Math.max(240, Math.round(v))) }), "cell height")} />
            </div>
            <Switch checked={exportLight} onChange={setExportLight} label="Light background for images" />
          </Sec>
        </ItemInspector>
      }
    >
      {!cells.length ? (
        <div className="tl-pad">
          <Empty title="No plots yet" action={addPlots}>
            Or select plots in the sidebar, right-click, Compare.
          </Empty>
        </div>
      ) : (
        <div ref={page} className="tl-cmp" style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(4, c.cols))}, minmax(0, 1fr))` }}>
          {cells.map((cell, i) => (
            <div key={cell.id} className="tl-cmp-cell">
              <div className="tl-cmp-head">
                <button type="button" className="tl-cmp-name" title="Open this plot" onClick={() => select({ kind: "plot", id: cell.id })}>
                  {cell.name}
                </button>
                <span className="tl-cmp-kind">{PLOT_LABEL[p.plots.find((x) => x.id === cell.id)!.kind]}</span>
                <button type="button" className="nx-tb" aria-label="Move earlier" title="Move earlier" aria-disabled={i === 0 || undefined} onClick={() => i > 0 && move(cell.id, -1)}>
                  <Icon as={IconArrowLeft} />
                </button>
                <button type="button" className="nx-tb" aria-label="Move later" title="Move later" aria-disabled={i === cells.length - 1 || undefined} onClick={() => i < cells.length - 1 && move(cell.id, 1)}>
                  <Icon as={IconArrowRight} />
                </button>
                <button type="button" className="nx-tb" aria-label="Remove from page" title="Remove from page" onClick={() => remove(cell.id)}>
                  <Icon as={IconX} />
                </button>
              </div>
              {cell.spec ? (
                <PlotCanvas spec={cell.spec} height={height} view={views[cell.id] ?? null} onViewChange={(v) => setView(cell.id, cell.spec!, v)} />
              ) : (
                <div className="tl-cmp-empty" style={{ minHeight: 60 }}>{cell.reason}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </Frame>
  );
}
