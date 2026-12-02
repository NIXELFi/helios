import {
  Fragment, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type DragEvent, type HTMLAttributes, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type ReactNode, type Ref,
} from "react";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { cx } from "./cx";
import { focusVisible } from "./keysUsed";
import { Icon } from "./Icon";
import { OS } from "./os";
import { openContextMenu, openMenu, type MenuItem } from "./float";
import { buildOffsets, scrollTo } from "./windowing";
import { useViewport } from "./useViewport";
import { usePresses } from "./press";
import { click, contextClick, jump, move, prune, selectAll, type Selection } from "./selection";
import { useStored } from "./store";
import { middle, nameTail } from "./format";
import { nameWidth } from "./names";

export interface RowState {
  selected: boolean;
  lead: boolean;
  /** Selected, and the list has the keyboard. Text is white. */
  focused: boolean;
  cold: boolean;
}

export interface Column<T> {
  id: string;
  /** Head text. Empty draws an unlabelled column. */
  head: string;
  headTip?: string;
  /** Fixed px, or `flex` (shares what is left by `grow`). */
  width: number | "flex";
  /** Wider on Windows, where the face is. */
  winWidth?: number;
  grow?: number;
  min?: number;
  align?: "start" | "end" | "center";
  /** Dropped when the list is narrower than this many px. */
  hideBelow?: number;
  sortable?: boolean;
  resizable?: boolean;
  cell: (item: T, row: RowState) => ReactNode;
}

export interface ListGroup<T> {
  id: string;
  /** No title draws no heading row. */
  title?: ReactNode;
  count?: number;
  /** Command text at the right edge of the heading. */
  command?: ReactNode;
  /** `3 changes`, held until the person lets them in. */
  held?: number;
  onReleaseHeld?: () => void;
  collapsed?: boolean;
  items: readonly T[];
}

export interface TreeShape<T> {
  level: (item: T) => number;
  /** undefined: not a folder. */
  expanded: (item: T) => boolean | undefined;
  onToggle: (item: T, open: boolean) => void;
}

export interface DataListHandle {
  /** Bring a row into view. Does not select it. */
  reveal: (id: string, where?: "nearest" | "center" | "top") => void;
  focus: () => void;
  element: () => HTMLElement | null;
}

export interface DataListProps<T> {
  label: string;
  groups: readonly ListGroup<T>[];
  getId: (item: T) => string;
  /** Plain name: type to jump, and the start of what a screen reader says. */
  getLabel: (item: T) => string;
  /** State sentence for a screen reader, such as `version 14, edited, with you`. */
  describe?: (item: T) => string;
  columns: readonly Column<T>[];
  /** 28 unless the person set 24. Headings stay 28. */
  rowHeight?: number;
  selection: Selection;
  onSelect: (s: Selection) => void;
  /** Rows went away: `prune` whatever is selected by then. Without it the answer goes to `onSelect`, which may be one commit old. */
  onPrune?: (all: readonly string[], before: readonly string[]) => void;
  multi?: boolean;
  /** Enter, Mod Enter, double click. Enter never reaches anyone. */
  onOpen?: (item: T, how: "enter" | "double") => void;
  /** Space. */
  onPeek?: (item: T) => void;
  menu?: (item: T, selectedIds: ReadonlySet<string>) => MenuItem[];
  /** Right click on the empty part of the list. */
  backgroundMenu?: () => MenuItem[];
  onToggleGroup?: (id: string, collapsed: boolean) => void;
  tree?: TreeShape<T>;
  sort?: { id: string; dir: "asc" | "desc" } | null;
  onSort?: (id: string) => void;
  head?: boolean;
  /** Remembers dragged column widths under this key. */
  persist?: string;
  /** Drawn instead of rows when every group is empty. */
  empty?: ReactNode;
  rowProps?: (item: T, id: string) => HTMLAttributes<HTMLDivElement> & { [k: `data-${string}`]: string | undefined };
  /** Files from Explorer or Finder, or rows dragged here. Return a drop handler to accept. */
  onDropAt?: (item: T | null, e: DragEvent) => void;
  canDropAt?: (item: T | null, e: DragEvent) => boolean;
  onKey?: (e: RKeyboardEvent, lead: T | null) => boolean | void;
  className?: string;
  testId?: string;
  rowTestId?: string;
  /** What a row is, for "What's this?": an id of Help's things, like `vault.file`. */
  help?: string;
  /** Space above the first row. */
  pad?: number;
}

const HEAD_H = 28;
const GAP = 12;

type Line<T> = { kind: "head"; group: ListGroup<T>; gap: number } | { kind: "row"; item: T; id: string; group: string; index: number };

/** Between two columns, and what a row has left and right of them. */
const COL_GAP = 12;
const ROW_PAD = 20;

/**
 * The columns that fit. Under its `hideBelow` a column goes; then, while the
 * least the rest need is more than the list has, the one that may go first
 * (the highest `hideBelow`) goes too. A column without one always stays.
 */
export function columnWidths<T>(cols: readonly Column<T>[], width: number, stored: Record<string, number>, os: "mac" | "win" = OS): { cols: Column<T>[]; template: string; need: number } {
  const fixed = (c: Column<T>) => (c.width === "flex" ? (c.min ?? 0) : os === "win" && c.winWidth ? c.winWidth : c.width);
  // A width somebody dragged gives way before a column does.
  const least = (c: Column<T>) => { const s = stored[c.id]; return s ? Math.min(s, c.min ?? 48) : fixed(c); };
  let live = cols.filter((c) => !c.hideBelow || width === 0 || width >= c.hideBelow);
  const need = () => live.reduce((n, c) => n + least(c), 0) + COL_GAP * Math.max(0, live.length - 1) + ROW_PAD;
  while (width > 0 && need() > width) {
    const out = live.reduce<Column<T> | null>((a, c) => (c.hideBelow && (!a || c.hideBelow >= a.hideBelow!) ? c : a), null);
    if (!out) break;
    live = live.filter((c) => c !== out);
  }
  const template = live
    .map((c) => {
      const s = stored[c.id];
      if (s) return `minmax(${least(c)}px, ${s}px)`;
      return c.width === "flex" ? `minmax(${c.min ?? 0}px, ${c.grow ?? 1}fr)` : `${fixed(c)}px`;
    })
    .join(" ");
  return { cols: live, template, need: need() };
}

interface RowProps<T> {
  item: T;
  id: string;
  top: number;
  height: number;
  rowIndex: number;
  cols: Column<T>[];
  template: string;
  selected: boolean;
  lead: boolean;
  focused: boolean;
  cold: boolean;
  joinTop: boolean;
  joinBottom: boolean;
  dropping: boolean;
  /** The keyboard is in the list and nothing is picked: it stands here. */
  cursor: boolean;
  label: string;
  tree?: TreeShape<T>;
  extra?: HTMLAttributes<HTMLDivElement>;
  testId?: string;
  /** Changes when a cell may draw differently with the same item. */
  stamp: unknown;
}

function RowImpl<T>({ item, id, top, height, rowIndex, cols, template, selected, lead, focused, cold, joinTop, joinBottom, dropping, cursor, label, tree, extra, testId }: RowProps<T>) {
  const state: RowState = { selected, lead, focused, cold };
  const level = tree?.level(item) ?? 0;
  const open = tree?.expanded(item);
  return (
    <div
      role="row"
      id={`nx-row-${id}`}
      aria-rowindex={rowIndex}
      aria-selected={selected}
      aria-level={tree ? level + 1 : undefined}
      aria-expanded={open}
      aria-label={label}
      data-id={id}
      data-t={testId}
      {...extra}
      className={cx("nx-row", selected && "nx-sel", cold && "nx-cold", joinTop && "nx-jt", joinBottom && "nx-jb", lead && "nx-lead", cursor && "nx-cursor", dropping && "nx-drop", extra?.className)}
      style={{ transform: `translateY(${top}px)`, height, gridTemplateColumns: template, ...extra?.style }}
    >
      {cols.map((c, i) => (
        <div key={c.id} role="gridcell" className={cx("nx-cell", c.align === "end" && "nx-end", c.align === "center" && "nx-center")} style={i === 0 && tree ? ({ paddingLeft: 8 + level * 16 } as CSSProperties) : undefined}>
          {i === 0 && tree && (
            <span className={cx("nx-twist", open && "nx-open")} data-twist={open === undefined ? undefined : ""} aria-hidden>
              {open !== undefined && <Icon as={IconChevronDown} size={12} stroke={2} />}
            </span>
          )}
          {c.cell(item, state)}
        </div>
      ))}
    </div>
  );
}
const Row = memo(RowImpl) as typeof RowImpl;

function DataListInner<T>(props: DataListProps<T>, handle: Ref<DataListHandle>) {
  const {
    label, groups, getId, getLabel, describe, columns, rowHeight = 28, selection, onSelect, onPrune, multi = true, onOpen, onPeek, menu, backgroundMenu,
    onToggleGroup, tree, sort, onSort, head = true, persist, empty, rowProps, onDropAt, canDropAt, onKey, className, testId, rowTestId, pad = 4, help,
  } = props;

  const scroller = useRef<HTMLDivElement>(null);
  const [hasFocus, setHasFocus] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const [dropId, setDropId] = useState<string | null | undefined>(undefined);
  const [widths, setWidths] = useStored<Record<string, number>>(persist ? `helios.next.columns.${persist}` : null, {});

  const { lines, order, labels, byId, lineOf } = useMemo(() => {
    const lines: Line<T>[] = [];
    const order: string[] = [];
    const labels: string[] = [];
    const byId = new Map<string, T>();
    const lineOf = new Map<string, number>();
    for (const g of groups) {
      if (g.title !== undefined) lines.push({ kind: "head", group: g, gap: lines.length ? GAP : 0 });
      if (g.collapsed) continue;
      for (const item of g.items) {
        const id = getId(item);
        if (byId.has(id)) continue;
        byId.set(id, item);
        lineOf.set(id, lines.length);
        lines.push({ kind: "row", item, id, group: g.id, index: order.length });
        order.push(id);
        labels.push(getLabel(item));
      }
    }
    return { lines, order, labels, byId, lineOf };
    // getId and getLabel are read, not watched: they describe the items.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const offsets = useMemo(() => buildOffsets(lines.map((l) => (l.kind === "head" ? HEAD_H + l.gap : rowHeight)), pad, 12), [lines, rowHeight, pad]);
  const { range, width } = useViewport(scroller, offsets);
  const { cols, template } = useMemo(() => columnWidths(columns, width, widths), [columns, width, widths]);

  // Rows that went away leave the selection; the keyboard stays near.
  // (A collapsed group hides its rows; that is not gone.)
  const before = useRef<readonly string[]>([]);
  useEffect(() => {
    const all: string[] = [];
    for (const g of groups) for (const i of g.items) all.push(getId(i));
    const was = before.current;
    const next = prune(selection, all, was);
    before.current = all;
    if (next !== selection) (onPrune ? onPrune(all, was) : onSelect(next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const reveal = useCallback((id: string, where: "nearest" | "center" | "top" = "nearest") => {
    const el = scroller.current;
    const i = lineOf.get(id);
    if (!el || i === undefined) return;
    const sticky = groups.some((g) => g.title !== undefined) ? HEAD_H : 0;
    let y = scrollTo(offsets, i, el.scrollTop, el.clientHeight || 600, sticky, where);
    // Never come to rest with a heading half pushed out: the next one takes its place.
    if (y !== null && where !== "nearest") {
      for (let k = 0; k < i; k++) {
        const top = offsets.tops[k]!;
        if (lines[k]!.kind === "head" && top > y && top < y + HEAD_H) y = top;
      }
    }
    if (y !== null) el.scrollTop = y;
  }, [lineOf, offsets, groups, lines]);

  useImperativeHandle(handle, () => ({ reveal, focus: () => scroller.current?.focus({ preventScroll: true }), element: () => scroller.current }), [reveal]);

  const pick = (s: Selection) => {
    onSelect(s);
    if (s.lead) reveal(s.lead);
  };
  const leadItem = selection.lead ? (byId.get(selection.lead) ?? null) : null;

  const typed = useRef({ text: "", at: 0 });
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // a field or button inside a row owns its own keys
    if (onKey?.(e, leadItem)) return;
    const mod = OS === "mac" ? e.metaKey : e.ctrlKey;
    const mods = { shift: e.shiftKey, mod };
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / rowHeight) - 1);
    const k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") pick(move(selection, order, k === "ArrowDown" ? 1 : -1, mods, multi));
    else if (k === "Home") pick(move(selection, order, "home", mods, multi));
    else if (k === "End") pick(move(selection, order, "end", mods, multi));
    else if (k === "PageDown" || k === "PageUp") pick(move(selection, order, k === "PageDown" ? page : -page, mods, multi));
    else if (mod && k.toLowerCase() === "a" && multi) onSelect(selectAll(selection, order));
    else if ((k === "ArrowRight" || k === "ArrowLeft") && tree && leadItem) {
      const open = tree.expanded(leadItem);
      if (k === "ArrowRight" && open === false) tree.onToggle(leadItem, true);
      else if (k === "ArrowLeft" && open) tree.onToggle(leadItem, false);
      else if (k === "ArrowLeft") {
        const lvl = tree.level(leadItem);
        const i = order.indexOf(selection.lead!);
        for (let j = i - 1; j >= 0; j--) if (tree.level(byId.get(order[j]!)!) < lvl) { pick(move(selection, order, j - i, {}, multi)); break; }
      } else pick(move(selection, order, 1, {}, multi));
    } else if (k === "Enter" && leadItem && !e.altKey && !e.shiftKey) onOpen?.(leadItem, "enter");
    else if (k === " " && leadItem && typed.current.text === "" ) {
      if (mod) pick(click(selection, order, selection.lead!, { mod: true }, multi));
      else onPeek?.(leadItem);
    } else if ((k === "F10" && e.shiftKey) || k === "ContextMenu") {
      if (menu && leadItem) keyboardMenu();
    } else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && k !== " ") {
      const now = performance.now();
      const text = (now - typed.current.at < 700 ? typed.current.text : "") + k;
      typed.current = { text, at: now };
      setTimeout(() => { if (performance.now() - typed.current.at >= 690) typed.current = { text: "", at: 0 }; }, 700);
      const i = jump(labels, selection.lead ? order.indexOf(selection.lead) : -1, text);
      if (i >= 0) pick({ ids: new Set([order[i]!]), anchor: order[i]!, lead: order[i]!, hand: true });
      // Letters a module uses (Y, N) still reach it: typing is not swallowed.
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const keyboardMenu = () => {
    const el = scroller.current?.querySelector(`[data-id="${CSS.escape(selection.lead!)}"]`);
    if (!el || !menu || !leadItem) return;
    const r = el.getBoundingClientRect();
    const s = contextClick(selection, selection.lead!);
    onSelect(s);
    openMenu({ x: r.left + 48, y: r.bottom - 2 }, menu(leadItem, s.ids));
  };

  const rowFrom = (e: { target: EventTarget }): { id: string; item: T } | null => {
    const el = (e.target as Element).closest?.("[data-id]");
    const id = el?.getAttribute("data-id");
    if (!id) return null;
    const item = byId.get(id);
    return item === undefined ? null : { id, item };
  };
  const inControl = (e: { target: EventTarget }) => !!(e.target as Element).closest?.("button, a, input, textarea, select, [data-control]");

  const presses = usePresses();
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || inControl(e)) return;
    const r = rowFrom(e);
    // A tree turns on every press of its arrow: no pairs there.
    if (!(tree && (e.target as Element).closest("[data-twist]")) && presses.strayed(r?.id ?? null, e)) return;
    if (!r) {
      if (!(e.target as Element).closest(".nx-ghead")) onSelect({ ...selection, ids: new Set(), anchor: null, hand: true });
      return;
    }
    if (tree && (e.target as Element).closest("[data-twist]")) {
      tree.onToggle(r.item, !tree.expanded(r.item));
      return;
    }
    const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    // Pressing inside a selection keeps it for a drag; the release narrows it.
    if (selection.ids.has(r.id) && !m.shift && !m.mod && selection.ids.size > 1) return;
    onSelect(click(selection, order, r.id, m, multi));
  };
  const onClick = (e: RMouseEvent) => {
    if (inControl(e)) return;
    const r = rowFrom(e);
    const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    if (r && selection.ids.size > 1 && selection.ids.has(r.id) && !m.shift && !m.mod && e.detail === 1) onSelect(click(selection, order, r.id, {}, multi));
  };
  const onDouble = (e: RMouseEvent) => {
    if (inControl(e) || (e.target as Element).closest("[data-twist]")) return;
    const id = presses.opened(rowFrom(e)?.id ?? null);
    const item = id === null ? undefined : byId.get(id);
    if (item !== undefined) onOpen?.(item, "double");
  };
  const onContext = (e: RMouseEvent) => {
    const r = rowFrom(e);
    if (!r) {
      if (backgroundMenu && !(e.target as Element).closest(".nx-ghead")) openContextMenu(e, backgroundMenu());
      return;
    }
    if (!menu) return;
    const s = contextClick(selection, r.id);
    onSelect(s);
    openContextMenu(e, menu(r.item, s.ids));
  };

  const drag = onDropAt
    ? {
        onDragOver: (e: DragEvent) => {
          const r = rowFrom(e);
          const ok = canDropAt?.(r?.item ?? null, e) ?? true;
          if (!ok) return setDropId(undefined);
          e.preventDefault();
          e.stopPropagation();
          setDropId(r?.id ?? null);
        },
        onDragLeave: (e: DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropId(undefined);
        },
        onDrop: (e: DragEvent) => {
          const r = rowFrom(e);
          setDropId(undefined);
          if (!(canDropAt?.(r?.item ?? null, e) ?? true)) return;
          e.preventDefault();
          e.stopPropagation();
          onDropAt(r?.item ?? null, e);
        },
      }
    : {};

  const total = order.length;
  const isEmpty = total === 0 && !groups.some((g) => g.title !== undefined && g.items.length > 0);
  const pinned = useMemo(() => {
    if (!groups.some((g) => g.title !== undefined)) return null;
    return lines;
  }, [groups, lines]);

  const visible = lines.slice(range[0], range[1]);
  // Nothing picked: the keyboard still has to be somewhere a person can see.
  const cursor = hasFocus && byKeys && (!selection.lead || !byId.has(selection.lead)) ? (order[0] ?? null) : null;
  const active = selection.lead && byId.has(selection.lead) ? selection.lead : cursor;
  return (
    <div className={cx("nx-list", className)} data-t={testId}>
      {head && (
        <ColumnHead cols={cols} template={template} sort={sort ?? null} onSort={onSort} tree={!!tree} onResize={persist ? (id, w) => setWidths({ ...widths, [id]: w }) : undefined} onReset={persist ? (id) => { const n = { ...widths }; delete n[id]; setWidths(n); } : undefined} />
      )}
      <div
        ref={scroller}
        // A message and its button are not rows: an empty list is not a grid.
        role={isEmpty ? "group" : tree ? "treegrid" : "grid"}
        aria-label={label}
        data-help={help}
        aria-rowcount={isEmpty ? undefined : total}
        aria-colcount={isEmpty ? undefined : cols.length}
        aria-multiselectable={(!isEmpty && multi) || undefined}
        aria-activedescendant={active && hasFocus ? `nx-row-${active}` : undefined}
        tabIndex={0}
        data-pane
        className={cx("nx-listbody nx-scroll", hasFocus && "nx-haskeys", hasFocus && byKeys && active === null && "nx-nocursor", dropId === null && "nx-dropall")}
        onKeyDown={onKeyDown}
        onFocus={(e) => { if (e.target !== e.currentTarget) return; setHasFocus(true); setByKeys(focusVisible(e.currentTarget)); }}
        onBlur={(e) => e.target === e.currentTarget && setHasFocus(false)}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onDoubleClick={onDouble}
        onContextMenu={onContext}
        {...drag}
      >
        {pinned && !isEmpty && <PinnedHead lines={lines} offsets={offsets.tops} scroller={scroller} onToggle={onToggleGroup} />}
        {isEmpty ? (
          empty ?? null
        ) : (
          <div className="nx-listspace" style={{ height: offsets.total }}>
            {visible.map((l, k) => {
              const i = range[0] + k;
              const top = offsets.tops[i]!;
              if (l.kind === "head") {
                return (
                  <div key={`h-${l.group.id}`} role="row" className="nx-lineh" style={{ transform: `translateY(${top + l.gap}px)` }}>
                    <GroupHead group={l.group} onToggle={onToggleGroup} cell />
                  </div>
                );
              }
              const sel = selection.ids.has(l.id);
              const prev = lines[i - 1];
              const next = lines[i + 1];
              const lbl = describe ? `${getLabel(l.item)}, ${describe(l.item)}` : getLabel(l.item);
              return (
                <Row
                  key={l.id}
                  item={l.item}
                  id={l.id}
                  top={top}
                  height={rowHeight}
                  rowIndex={l.index + 1}
                  cols={cols as Column<unknown>[]}
                  template={template}
                  selected={sel}
                  lead={selection.lead === l.id}
                  focused={sel && hasFocus && selection.hand}
                  cold={sel && !selection.hand}
                  joinTop={sel && prev?.kind === "row" && selection.ids.has(prev.id)}
                  joinBottom={sel && next?.kind === "row" && selection.ids.has(next.id)}
                  dropping={dropId === l.id}
                  cursor={cursor === l.id}
                  label={lbl}
                  tree={tree as TreeShape<unknown> | undefined}
                  extra={rowProps?.(l.item, l.id)}
                  testId={rowTestId}
                  stamp={columns}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function GroupHead<T>({ group: g, onToggle, cell }: { group: ListGroup<T>; onToggle?: (id: string, collapsed: boolean) => void; /** Inside a row of a grid. */ cell?: boolean }) {
  return (
    <div className="nx-ghead" role={cell ? "gridcell" : undefined}>
      {onToggle ? (
        <button type="button" className="nx-chev" aria-expanded={!g.collapsed} aria-label={g.collapsed ? "Show" : "Hide"} onClick={() => onToggle(g.id, !g.collapsed)}>
          <Icon as={IconChevronDown} size={12} stroke={2} />
        </button>
      ) : null}
      <span className="nx-cut">{g.title}</span>
      <span className="nx-ct">{(g.count ?? g.items.length).toLocaleString("en-US")}</span>
      {g.held ? (
        <button type="button" className="nx-cmd nx-held" onClick={g.onReleaseHeld}>
          {g.held === 1 ? "1 change" : `${g.held} changes`}
        </button>
      ) : null}
      {g.command && <span className="nx-gcmd">{g.command}</span>}
    </div>
  );
}

/** The heading of whatever group is at the top, kept in view. */
function PinnedHead<T>({ lines, offsets, scroller, onToggle }: { lines: Line<T>[]; offsets: Float64Array; scroller: React.RefObject<HTMLDivElement>; onToggle?: (id: string, c: boolean) => void }) {
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const heads: { i: number; y: number }[] = [];
    lines.forEach((l, i) => l.kind === "head" && heads.push({ i, y: offsets[i]! + l.gap }));
    const read = () => {
      const y = el.scrollTop;
      let found = -1;
      let end = Infinity;
      for (const h of heads) {
        if (h.y >= y) { // at rest the heading is in its own place
          end = offsets[h.i]!;
          break;
        }
        found = h.i;
      }
      setAt(found);
      // Its last row gone, the heading goes with it: it never stands over another group's rows.
      if (box.current) box.current.style.transform = end - y < HEAD_H ? `translateY(${end - y - HEAD_H}px)` : "";
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  }, [lines, offsets, scroller, at]);
  const l = at >= 0 ? lines[at] : undefined;
  if (!l || l.kind !== "head") return null;
  return (
    <div className="nx-pin">
      <div ref={box}>
        <GroupHead group={l.group} onToggle={onToggle} />
      </div>
    </div>
  );
}

function ColumnHead<T>({ cols, template, sort, onSort, tree, onResize, onReset }: { cols: Column<T>[]; template: string; sort: { id: string; dir: "asc" | "desc" } | null; onSort?: (id: string) => void; tree: boolean; onResize?: (id: string, w: number) => void; onReset?: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className="nx-colhead" role="presentation" style={{ gridTemplateColumns: template }}>
      {cols.map((c, i) => {
        const on = sort?.id === c.id;
        const inner = (
          <>
            <span className="nx-cut">{c.head}</span>
            {on && <Icon as={sort.dir === "asc" ? IconChevronUp : IconChevronDown} size={12} stroke={2} />}
          </>
        );
        const cls = cx("nx-colh", c.align === "end" && "nx-end", i === 0 && tree && "nx-treeh");
        return (
          <div key={c.id} className="nx-colwrap" data-col={c.id}>
            {c.sortable && onSort ? (
              <button type="button" className={cls} data-tip={c.headTip} aria-label={`Sort by ${c.head}${on ? (sort.dir === "asc" ? ", ascending" : ", descending") : ""}`} onClick={() => onSort(c.id)}>
                {inner}
              </button>
            ) : (
              <div className={cls} data-tip={c.headTip}>{inner}</div>
            )}
            {onResize && c.resizable && (
              <span
                className="nx-colgrip"
                role="separator"
                aria-orientation="vertical"
                onDoubleClick={() => onReset?.(c.id)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  const wrap = e.currentTarget.parentElement!;
                  const start = wrap.getBoundingClientRect().width;
                  const x0 = e.clientX;
                  const el = e.currentTarget;
                  el.setPointerCapture(e.pointerId);
                  const mv = (ev: PointerEvent) => onResize(c.id, Math.round(Math.max(c.min ?? 48, start + ev.clientX - x0)));
                  const up = () => {
                    el.removeEventListener("pointermove", mv);
                    el.removeEventListener("pointerup", up);
                  };
                  el.addEventListener("pointermove", mv);
                  el.addEventListener("pointerup", up);
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Virtualized list, table and tree in one. 13,000 rows keep about 60 in the DOM. */
export const DataList = forwardRef(DataListInner) as <T>(p: DataListProps<T> & { ref?: Ref<DataListHandle> }) => JSX.Element;

/**
 * A file name cell: the extension stays, dim, however long the name is. With the
 * `room` it has in px, a long one is cut at a letter, with no hole behind the dots.
 */
export function FileName({ name: full, row, className, room }: { name: string; row?: RowState; className?: string; room?: number }) {
  const name = room !== undefined && nameWidth(full) > room ? middle(full, (t) => nameWidth(t) <= room) : full;
  const i = name.lastIndexOf(".");
  const has = i > 0 && name.length - i <= 8;
  const stem = has ? name.slice(0, i) : name;
  // The last word never shrinks, so a long name is cut in front of it. This is
  // the one place a name in a row is cut: hand it over whole.
  const tail = name === full ? nameTail(stem) : "";
  return (
    <span className={cx("nx-fname", row?.focused && "nx-on", className)}>
      <span className="nx-fstem">{tail ? stem.slice(0, -tail.length) : stem}</span>
      {tail && <span className="nx-ftail">{tail}</span>}
      {has && <span className="nx-fext">{name.slice(i)}</span>}
    </span>
  );
}

/** A name under a picture: two lines, broken where people break it, the extension whole. */
export function CaptionName({ name, max = 24 }: { name: string; max?: number }) {
  const text = name.length <= max ? name : middle(name, (t) => t.length <= max);
  const i = text.lastIndexOf(".");
  const has = i > 0 && text.length - i <= 8;
  const parts = (has ? text.slice(0, i) : text).split(/(?<=[_ -])/);
  return (
    <span className="nx-gname" data-tip={text === name ? undefined : name}>
      <span>
        {parts.map((p, k) => (
          <Fragment key={k}>{p}<wbr /></Fragment>
        ))}
        {has && <span className="nx-fext">{text.slice(i)}</span>}
      </span>
    </span>
  );
}
