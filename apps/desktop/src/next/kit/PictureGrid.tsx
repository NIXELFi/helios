import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type ReactNode, type Ref, type HTMLAttributes } from "react";
import { cx } from "./cx";
import { OS } from "./os";
import { openContextMenu, openMenu, type MenuItem } from "./float";
import { buildOffsets, scrollTo } from "./windowing";
import { useViewport } from "./useViewport";
import { usePresses } from "./press";
import { click, contextClick, jump, move, prune, selectAll, type Selection } from "./selection";
import { focusVisible } from "./keysUsed";
import { GroupHead, type DataListHandle, type ListGroup, type RowState } from "./DataList";

export interface PictureGridProps<T> {
  label: string;
  groups: readonly ListGroup<T>[];
  getId: (item: T) => string;
  getLabel: (item: T) => string;
  describe?: (item: T) => string;
  /** Picture box height; width follows 4 to 3. Default 82 (109 wide). */
  size?: number;
  /** Lines under the picture: name up to two, plus this many. Default 1. */
  captionLines?: number;
  /** Lines its name needs past two. Its row of pictures is that much higher. Must be steady for an item and a width. */
  moreLines?: (item: T, width: number) => number;
  picture: (item: T) => ReactNode;
  /** `width`: what a caption line may take, in px. */
  caption: (item: T, row: RowState, width: number) => ReactNode;
  selection: Selection;
  onSelect: (s: Selection) => void;
  /** As in DataList. */
  onPrune?: (all: readonly string[], before: readonly string[]) => void;
  onOpen?: (item: T, how: "enter" | "double") => void;
  onPeek?: (item: T) => void;
  menu?: (item: T, ids: ReadonlySet<string>) => MenuItem[];
  /** Of the empty part. */
  backgroundMenu?: () => MenuItem[];
  onToggleGroup?: (id: string, collapsed: boolean) => void;
  empty?: ReactNode;
  cellTestId?: string;
  cellClass?: (item: T) => string | undefined;
  /** More on a cell: what makes it draggable. */
  cellProps?: (item: T) => HTMLAttributes<HTMLElement>;
}

interface Seg<T> { group: ListGroup<T>; col: number; span: number }
type Line<T> = { kind: "head"; segs: Seg<T>[]; gap: number } | { kind: "cells"; items: { item: T; id: string; index: number; col: number }[] };

/** How many across: the count that fits, or one more or less when that leaves no picture alone on a row. Pure. */
export function columnsFor(sizes: readonly number[], fit: number, fitsMore: boolean): number {
  const alone = (n: number) => sizes.filter((x) => x > n && x % n === 1 && x <= n * 4).length;
  if (fit < 3 || !alone(fit)) return fit;
  const tries = [fit, ...(fitsMore ? [fit + 1] : []), fit - 1];
  return tries.reduce((best, n) => (alone(n) < alone(best) ? n : best), fit);
}

/** Short groups next to each other share a row. Pure: how many columns each takes, per row. */
export function packGroups(groups: readonly { items: number; wide: boolean; alone: boolean }[], per: number): number[][] {
  const out: number[][] = [];
  let used = 0;
  groups.forEach((g, i) => {
    const span = Math.max(g.items, g.wide ? 3 : 2);
    const last = out[out.length - 1];
    if (last && !g.alone && used > 0 && used + 1 + span <= per) {
      last.push(i);
      used += 1 + span;
    } else {
      out.push([i]);
      used = g.alone || span > per ? 0 : span;
    }
  });
  return out;
}

const Cell = memo(function Cell({ id, selected, focused, cold, lead, cursor, col, label, picture, caption, testId, className, props }: { props?: HTMLAttributes<HTMLElement>; id: string; cursor: boolean; col: number; selected: boolean; focused: boolean; cold: boolean; lead: boolean; label: string; picture: ReactNode; caption: ReactNode; testId?: string; className?: string }) {
  return (
    <div {...props} role="option" id={`nx-cell-${id}`} aria-selected={selected} aria-label={label} data-id={id} data-t={testId} className={cx("nx-gcell", selected && "nx-sel", focused && "nx-foc", cold && "nx-cold", lead && "nx-lead", cursor && "nx-cursor", className)} style={{ gridColumnStart: col + 1 }}>
      <div className="nx-gpic">{picture}</div>
      <div className="nx-gcap">{caption}</div>
    </div>
  );
});

function Inner<T>(p: PictureGridProps<T>, handle: Ref<DataListHandle>) {
  const { label, groups, getId, getLabel, describe, size = 82, captionLines = 1, selection, onSelect, onOpen, onPeek, menu, backgroundMenu, onToggleGroup, empty } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const [hasFocus, setHasFocus] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const [measured, setMeasured] = useState(0);

  const w = Math.round((size * 4) / 3);
  const gap = 12;
  const inner = Math.max(w, (measured || 882) - 32);
  const fit = Math.max(1, Math.floor((inner + gap) / (w + gap)));
  const per = useMemo(
    () => columnsFor(groups.filter((g) => !g.collapsed).map((g) => g.items.length), fit, (inner + gap) / (fit + 1) - gap >= w * 0.86),
    [groups, fit, inner, w],
  );
  const cellW = Math.floor((inner + gap) / per - gap);
  const lh = OS === "win" ? 20 : 16;
  const cellH = size + 6 + lh * 2 + captionLines * 16 + 14;

  const { lines, order, labels, byId, lineOf } = useMemo(() => {
    const lines: Line<T>[] = [];
    const order: string[] = [];
    const labels: string[] = [];
    const byId = new Map<string, T>();
    const lineOf = new Map<string, number>();
    const rows = packGroups(groups.map((g) => ({ items: g.items.length, wide: !!g.command, alone: g.title === undefined || !!g.collapsed || g.items.length === 0 })), per);
    for (const row of rows) {
      const segs: Seg<T>[] = [];
      let col = 0;
      for (const i of row) {
        const g = groups[i]!;
        const span = row.length === 1 ? per : Math.max(g.items.length, g.command ? 3 : 2);
        segs.push({ group: g, col, span });
        col += span + 1;
      }
      const titled = segs.filter((x) => x.group.title !== undefined);
      if (titled.length) lines.push({ kind: "head", segs: titled, gap: lines.length ? 4 : 0 });
      const put = (item: T, at: number, line: number) => {
        const id = getId(item);
        byId.set(id, item);
        lineOf.set(id, line);
        order.push(id);
        labels.push(getLabel(item));
        return { item, id, index: order.length - 1, col: at };
      };
      if (segs.length > 1) {
        const line = lines.length;
        lines.push({ kind: "cells", items: segs.flatMap((x) => x.group.items.map((item, k) => put(item, x.col + k, line))) });
        continue;
      }
      const g = segs[0]!.group;
      if (g.collapsed) continue;
      for (let i = 0; i < g.items.length; i += per) {
        const line = lines.length;
        lines.push({ kind: "cells", items: g.items.slice(i, i + per).map((item, k) => put(item, k, line)) });
      }
    }
    return { lines, order, labels, byId, lineOf };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, per]);

  const more = p.moreLines;
  const heights = useMemo(() => lines.map((l) => (l.kind === "head" ? 30 + l.gap : cellH + (more ? lh * Math.max(...l.items.map((i) => more(i.item, cellW))) : 0))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, cellH, cellW, lh]);
  const offsets = useMemo(() => buildOffsets(heights, 4, 12), [heights]);
  const { range, width } = useViewport(scroller, offsets);
  useEffect(() => setMeasured(width), [width]);

  const before = useRef<readonly string[]>([]);
  useEffect(() => {
    const all: string[] = [];
    for (const g of groups) for (const i of g.items) all.push(getId(i));
    const was = before.current;
    const next = prune(selection, all, was);
    before.current = all;
    if (next !== selection) (p.onPrune ? p.onPrune(all, was) : onSelect(next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const reveal = useCallback((id: string, where: "nearest" | "center" | "top" = "nearest") => {
    const el = scroller.current;
    const i = lineOf.get(id);
    if (!el || i === undefined) return;
    const y = scrollTo(offsets, i, el.scrollTop, el.clientHeight || 600, 4, where);
    if (y !== null) el.scrollTop = y;
  }, [lineOf, offsets]);
  useImperativeHandle(handle, () => ({ reveal, focus: () => scroller.current?.focus({ preventScroll: true }), element: () => scroller.current }), [reveal]);

  const pick = (s: Selection) => {
    onSelect(s);
    if (s.lead) reveal(s.lead);
  };
  /** One line up or down, keeping the column, across headings. */
  const vertical = (dir: 1 | -1): string | null => {
    const at = selection.lead ? lineOf.get(selection.lead) : undefined;
    if (at === undefined) return order[0] ?? null;
    const row = lines[at];
    const col = row?.kind === "cells" ? (row.items.find((c) => c.id === selection.lead)?.col ?? 0) : 0;
    for (let i = at + dir; i >= 0 && i < lines.length; i += dir) {
      const l = lines[i]!;
      if (l.kind === "cells") return l.items.reduce((a, c) => (Math.abs(c.col - col) < Math.abs(a.col - col) ? c : a)).id;
    }
    return null;
  };
  const typed = useRef({ text: "", at: 0 });
  const onKeyDown = (e: RKeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const mod = OS === "mac" ? e.metaKey : e.ctrlKey;
    const m = { shift: e.shiftKey, mod };
    const k = e.key;
    const lead = selection.lead ? byId.get(selection.lead) : undefined;
    if (k === "ArrowRight" || k === "ArrowLeft") pick(move(selection, order, k === "ArrowRight" ? 1 : -1, m));
    else if (k === "ArrowDown" || k === "ArrowUp") {
      const id = vertical(k === "ArrowDown" ? 1 : -1);
      if (id) {
        const from = selection.lead ? order.indexOf(selection.lead) : -1;
        pick(move(selection, order, order.indexOf(id) - from, m));
      }
    } else if (k === "Home" || k === "End") pick(move(selection, order, k === "Home" ? "home" : "end", m));
    else if (mod && k.toLowerCase() === "a") onSelect(selectAll(selection, order));
    else if (k === "Enter" && lead !== undefined) onOpen?.(lead, "enter");
    else if (k === " " && lead !== undefined) onPeek?.(lead);
    else if (((k === "F10" && e.shiftKey) || k === "ContextMenu") && menu && lead !== undefined) {
      const r = scroller.current?.querySelector(`[data-id="${CSS.escape(selection.lead!)}"]`)?.getBoundingClientRect();
      if (r) openMenu({ x: r.left + 24, y: r.top + 48 }, menu(lead, selection.ids));
    } else if (((k === "F10" && e.shiftKey) || k === "ContextMenu") && backgroundMenu && lead === undefined) {
      const r = e.currentTarget.getBoundingClientRect();
      openMenu({ x: r.left + 24, y: r.top + 24 }, backgroundMenu());
    } else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = performance.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + k, at: now };
      const i = jump(labels, selection.lead ? order.indexOf(selection.lead) : -1, typed.current.text);
      if (i >= 0) pick({ ids: new Set([order[i]!]), anchor: order[i]!, lead: order[i]!, hand: true });
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const presses = usePresses();
  const from = (e: { target: EventTarget }) => {
    const id = (e.target as Element).closest?.("[data-id]")?.getAttribute("data-id");
    const item = id ? byId.get(id) : undefined;
    return id && item !== undefined ? { id, item } : null;
  };
  const cursor = hasFocus && byKeys && (!selection.lead || !byId.has(selection.lead)) ? (order[0] ?? null) : null;
  const active = selection.lead && byId.has(selection.lead) ? selection.lead : cursor;
  const isEmpty = order.length === 0 && !groups.some((g) => g.items.length > 0);
  return (
    <div
      ref={scroller}
      // A message and its button are not options: an empty grid is not a listbox.
      role={isEmpty ? "group" : "listbox"}
      aria-label={label}
      aria-multiselectable={!isEmpty || undefined}
      aria-activedescendant={active && hasFocus ? `nx-cell-${active}` : undefined}
      tabIndex={0}
      data-pane
      className={cx("nx-grid nx-scroll", hasFocus && "nx-haskeys", hasFocus && byKeys && active === null && "nx-nocursor")}
      onKeyDown={onKeyDown}
      onFocus={(e) => { if (e.target !== e.currentTarget) return; setHasFocus(true); setByKeys(focusVisible(e.currentTarget)); }}
      onBlur={(e) => e.target === e.currentTarget && setHasFocus(false)}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest("button, a, input")) return;
        const r = from(e);
        if (presses.strayed(r?.id ?? null, e)) return;
        if (!r) onSelect({ ...selection, ids: new Set(), anchor: null, hand: true });
        else {
          const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
          // Pressing inside a selection keeps it for a drag; the release narrows it.
          if (selection.ids.has(r.id) && !m.shift && !m.mod && selection.ids.size > 1) return;
          onSelect(click(selection, order, r.id, m));
        }
      }}
      onClick={(e) => {
        if ((e.target as Element).closest("button, a, input")) return;
        const r = from(e);
        const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
        if (r && selection.ids.size > 1 && selection.ids.has(r.id) && !m.shift && !m.mod && e.detail === 1) onSelect(click(selection, order, r.id, {}));
      }}
      onDoubleClick={(e) => {
        const id = presses.opened(from(e)?.id ?? null);
        const item = id === null ? undefined : byId.get(id);
        if (item !== undefined) onOpen?.(item, "double");
      }}
      onContextMenu={(e) => {
        const r = from(e);
        if (!r) {
          if (backgroundMenu && !(e.target as Element).closest(".nx-ghead")) openContextMenu(e, backgroundMenu());
          return;
        }
        if (!menu) return;
        const s = contextClick(selection, r.id);
        onSelect(s);
        openContextMenu(e, menu(r.item, s.ids));
      }}
    >
      {isEmpty ? (
        empty ?? null
      ) : (
        <div className="nx-listspace" style={{ height: offsets.total }}>
          {lines.slice(range[0], range[1]).map((l, k) => {
            const top = offsets.tops[range[0] + k]!;
            if (l.kind === "head") {
              return l.segs.length === 1 ? (
                <div key={`h-${l.segs[0]!.group.id}`} className="nx-lineh" style={{ transform: `translateY(${top + l.gap}px)` }}>
                  <GroupHead group={l.segs[0]!.group} onToggle={onToggleGroup} />
                </div>
              ) : (
                <div key={`h-${l.segs[0]!.group.id}`} className="nx-gline nx-glineh" style={{ transform: `translateY(${top + l.gap}px)`, gridTemplateColumns: `repeat(${per}, minmax(0, 1fr))` }}>
                  {l.segs.map((x) => <div key={x.group.id} style={{ gridColumn: `${x.col + 1} / span ${x.span}`, minWidth: 0 }}><GroupHead group={x.group} onToggle={onToggleGroup} /></div>)}
                </div>
              );
            }
            return (
              <div key={l.items[0]!.id} role="presentation" className="nx-gline" style={{ transform: `translateY(${top}px)`, height: heights[range[0] + k], gridTemplateColumns: `repeat(${per}, minmax(0, 1fr))`, "--nx-pich": `${size}px` } as CSSProperties}>
                {l.items.map(({ item, id, col }) => {
                  const selected = selection.ids.has(id);
                  const row: RowState = { selected, lead: selection.lead === id, focused: selected && hasFocus && selection.hand, cold: selected && !selection.hand };
                  return (
                    <Cell key={id} id={id} {...row} cursor={cursor === id} col={col} label={describe ? `${getLabel(item)}, ${describe(item)}` : getLabel(item)} picture={p.picture(item)} caption={p.caption(item, row, cellW)} testId={p.cellTestId} className={p.cellClass?.(item)} props={p.cellProps?.(item)} />
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The gallery: grouped pictures, virtualized, arrows in two dimensions. Same selection as DataList. */
export const PictureGrid = forwardRef(Inner) as <T>(p: PictureGridProps<T> & { ref?: Ref<DataListHandle> }) => JSX.Element;
