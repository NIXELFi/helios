import { dragProps, useWindowState, windowMenu } from "./Window";
import { useContext, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconChevronRight, IconFilter, IconLayoutSidebarRight, IconX, type TablerIcon } from "@tabler/icons-react";
import { useModuleActive } from "../../shell/module-activity";
import { arrive, Icon, KEYS, keysUsed, Segmented, TextField, ToolButton, cx, nameTail, openContextMenu, openMenu, type MenuItem, type SegmentItem } from "../kit";
import type { ShellPlace } from "../../shell/useShellServices";
import { useCommands } from "./commands";
import { SlotsContext } from "./context";
import { ModuleIdContext, useModuleKeys } from "./keys";
import { placeLabel } from "./places";
import { stops } from "./panes";

export interface ModuleBarProps<V extends string = string> {
  title: string;
  /** A name whose end tells it from the others: its middle is cut, never its end. */
  titleTail?: boolean;
  /** The second line: a count at rest, the path under 800 high, `From 1:52 PM` when stale. */
  sub?: ReactNode;
  /** Ancestors of where you are. Makes the title a button. */
  titleMenu?: () => MenuItem[];
  views?: { items: readonly SegmentItem<V>[]; value: V; onChange: (v: V) => void; label?: string };
  /** Instead of `views` (the Logs transport). */
  center?: ReactNode;
  /** At most two, unfilled: Button or ToolButton. */
  commands?: ReactNode;
  filter?: { value: string; onChange: (v: string) => void; placeholder: string; onLeave?: () => void; /** This view has no filter: its place is kept, so the view switch does not move. */ off?: boolean };
  inspector?: { shown: boolean; onChange: (v: boolean) => void; /** This view has no details: the key stays where it is, and says so. */ why?: string | null };
}

/** The module's share of the toolbar. Render it once, anywhere in the module. */
export function ModuleBar<V extends string = string>(p: ModuleBarProps<V>) {
  const slots = useContext(SlotsContext);
  const active = useModuleActive();
  const filter = useRef<HTMLInputElement>(null);
  const toggleInspector = () => {
    const on = !p.inspector!.shown;
    p.inspector!.onChange(on);
    if (on) arrive(".nx-insp", "end");
  };
  useModuleKeys({
    [KEYS.filter]: p.filter && !p.filter.off ? [() => (filter.current?.focus(), filter.current?.select()), { inFields: true }] : null,
    [KEYS.inspector]: p.inspector && !p.inspector.why ? [() => toggleInspector(), { inFields: true }] : null,
  });
  // The view control, by the names on it. Found from anywhere once the module was opened.
  const place = useContext(ModuleIdContext) as ShellPlace | null;
  useCommands(
    () => (place && p.views ? p.views.items.map((i) => ({ id: `view:${place}:${i.id}`, title: i.label, also: "view show as", fact: `View of ${placeLabel(place)}`, keys: i.keys, icon: i.icon, module: place, why: i.why ?? null, quiet: true, run: () => p.views!.onChange(i.id) })) : []),
    [place, p.views?.items.map((i) => `${i.id} ${i.label} ${i.why ?? ""}`).join("|")],
  );
  const { maximized } = useWindowState();
  if (!active) return null;
  const put = (el: HTMLElement | null, node: ReactNode) => (el ? createPortal(node, el) : null);
  const tail = p.titleTail ? nameTail(p.title) : "";
  const words = (
    <>
      {tail ? <span className="nx-h-pane nx-ttl" data-tip={p.title}><span className="nx-fstem">{p.title.slice(0, -tail.length)}</span><span className="nx-ftail">{tail}</span></span>
        : <span className="nx-h-pane nx-cut">{p.title}</span>}
      {p.sub && <span className="nx-s12 nx-q nx-cut">{p.sub}</span>}
    </>
  );
  return (
    <>
      {put(slots.where, p.titleMenu ? (
        <button type="button" className="nx-title" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, p.titleMenu!(), { label: p.title })}>{words}</button>
      ) : (
        <div className="nx-title" {...dragProps} onContextMenu={(e) => windowMenu(e, maximized)}>{words}</div>
      ))}
      {put(slots.how, p.center ?? (p.views ? <Segmented label={p.views.label ?? "View"} items={p.views.items} value={p.views.value} onChange={p.views.onChange} /> : null))}
      {put(slots.commands, (
        <>
          {p.commands}
          {p.filter && (
            <span className="nx-fltbox" style={p.filter.off ? { visibility: "hidden" } : undefined} data-no-window-drag data-tip={p.filter.value ? undefined : p.filter.placeholder} data-chord={KEYS.filter}>
              <TextField
                ref={filter}
                soft
                className="nx-flt"
                icon={IconFilter}
                value={p.filter.value}
                placeholder={p.filter.placeholder}
                data-t="filter"
                onChange={p.filter.onChange}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (p.filter!.value) p.filter!.onChange("");
                    else {
                      e.currentTarget.blur();
                      p.filter!.onLeave?.();
                    }
                  } else if (e.key === "Enter" || e.key === "ArrowDown") {
                    e.preventDefault();
                    p.filter!.onLeave?.();
                  }
                }}
              />
            </span>
          )}
        </>
      ))}
      {p.inspector && put(slots.inspector, (
        <ToolButton icon={IconLayoutSidebarRight} label="Details" tip={p.inspector.shown ? "Hide details" : "Show details"} keys={KEYS.inspector} why={p.inspector.why} on={p.inspector.shown && !p.inspector.why} onClick={toggleInspector} />
      ))}
    </>
  );
}

export interface PlaceProps {
  label: string;
  onOpen: () => void;
  current?: boolean;
  count?: number | null;
  icon?: TablerIcon;
  /** A subteam glyph or a mark, instead of an icon. */
  lead?: ReactNode;
  level?: 0 | 1;
  expanded?: boolean;
  onToggle?: (open: boolean) => void;
  why?: string | null;
  menu?: () => MenuItem[];
  testId?: string;
  /** Takes it off the list: a cross at the end of the row. */
  onClose?: () => void;
  /** Files or tasks dragged onto it. */
  onDrop?: (e: React.DragEvent) => void;
  /** Rows of one list that can be reordered by hand: give each a `reorder.id` and one `onMove`. Menus still offer the same. */
  reorder?: { id: string; onMove: (from: string, to: string) => void };
}

/** One row under the open module's heading in the sidebar. */
export function Place(p: PlaceProps) {
  const lead = p.lead ?? (p.icon ? <Icon as={p.icon} /> : null);
  const id = useContext(ModuleIdContext);
  const row = (
    <button
      type="button"
      className={cx("nx-srow nx-pl", p.level === 1 && "nx-lv1")}
      aria-current={p.current ? "true" : undefined}
      aria-expanded={p.expanded}
      aria-disabled={p.why ? true : undefined}
      data-tip={p.why ?? undefined}
      data-t={p.testId}
      onClick={(e) => {
        if (p.why) return;
        if (p.onToggle && p.expanded !== undefined) return p.onToggle(!p.expanded);
        p.onOpen();
        // Chosen with the mouse: the keyboard goes where the place is, so Space plays
        // and does not press this row again. By keyboard it stays, to walk on.
        const row = e.currentTarget;
        if (id && e.detail > 0) requestAnimationFrame(() => {
          if (document.activeElement !== row && !nowhere()) return;
          row.blur();
          settleFocus(id);
        });
      }}
      onContextMenu={p.menu ? (e) => openContextMenu(e, p.menu!()) : undefined}
      draggable={p.reorder ? true : undefined}
      onDragStart={p.reorder ? (e) => { e.dataTransfer.setData("application/x-nx-place", p.reorder!.id); e.dataTransfer.effectAllowed = "move"; } : undefined}
      onDragOver={p.reorder ? (e) => { if (e.dataTransfer.types.includes("application/x-nx-place")) { e.preventDefault(); e.currentTarget.classList.add("nx-droprow"); } } : p.onDrop ? (e) => { e.preventDefault(); e.currentTarget.classList.add("nx-droprow"); } : undefined}
      onDragLeave={p.onDrop || p.reorder ? (e) => e.currentTarget.classList.remove("nx-droprow") : undefined}
      onDrop={p.reorder ? (e) => { const from = e.dataTransfer.getData("application/x-nx-place"); e.currentTarget.classList.remove("nx-droprow"); if (from) { e.preventDefault(); p.reorder!.onMove(from, p.reorder!.id); } } : p.onDrop ? (e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove("nx-droprow"); p.onDrop!(e); } : undefined}
    >
      {lead}
      <span className="nx-cut">{p.label}</span>
      {p.expanded !== undefined && <span className="nx-schev"><Icon as={IconChevronRight} size={14} /></span>}
      {p.count !== undefined && p.count !== null && <span className="nx-ct">{p.count.toLocaleString("en-US")}</span>}
    </button>
  );
  if (!p.onClose) return row;
  return <div className="nx-plx">{row}<ToolButton icon={IconX} label={`Close ${p.label}`} tip="Close" size={13} onClick={p.onClose} /></div>;
}

/** A second heading among places, such as `Layouts`. */
export const PlaceHead = ({ children }: { children: ReactNode }) => <div className="nx-subh">{children}</div>;

/** The open module's places. Only this part of the sidebar ever changes. */
export function ModulePlaces({ label, children }: { label: string; children: ReactNode }) {
  const slots = useContext(SlotsContext);
  const active = useModuleActive();
  if (!active || !slots.places) return null;
  return createPortal(
    <>
      <h2 className="nx-shh">{label}</h2>
      {children}
    </>,
    slots.places,
  );
}

const shows = new Map<string, () => void>();
/** The keyboard is nowhere that means anything: the page, or a whole module. */
const nowhere = (): boolean => {
  const el = document.activeElement;
  return !el || el === document.body || el.classList.contains("nx-scene") || (el instanceof HTMLElement && el.getClientRects().length === 0);
};

/** Put the keyboard in this list when the module comes on screen with nothing focused. */
export function useFocusOnShow(focus: () => void): void {
  const active = useModuleActive();
  const id = useContext(ModuleIdContext);
  const f = useRef(focus);
  f.current = focus;
  useEffect(() => {
    if (!active) return;
    const run = () => f.current();
    if (id) shows.set(id, run);
    if (nowhere()) run();
    return () => {
      if (id && shows.get(id) === run) shows.delete(id);
    };
  }, [active, id]);
}

/** A key here does something, or changes a value or the view: the keyboard never lands on it by itself. */
const isVerb = (el: Element): boolean => el.matches(".nx-btn, .nx-cmd, .nx-tb, .nx-rowbtn, .nx-seg button, input, textarea, select");

/** Where the keyboard stands in a module without a list: a plot, a strip, a tile. Never a verb; with nothing else, the pane. */
export function homeIn(scene: HTMLElement, shown: (el: Element) => boolean = (el) => el.getClientRects().length > 0): HTMLElement | null {
  return (
    stops(scene, shown).find((el) => !isVerb(el)) ??
    [...scene.querySelectorAll<HTMLElement>("[tabindex='0']:not([role=separator])")].find((el) => shown(el) && !isVerb(el)) ??
    [...scene.querySelectorAll<HTMLElement>("[data-pane][tabindex]")].find(shown) ??
    null
  );
}

/** After a jump, or when Search closes: the module's own list, else its first list, else the module itself. */
export function settleFocus(id: string, listOnly = false): void {
  if (!nowhere()) return;
  shows.get(id)?.();
  if (!nowhere()) return;
  const scene = document.querySelector<HTMLElement>(`.nx-scene[data-scene="${id}"]`);
  const list = [...(scene?.querySelectorAll<HTMLElement>(".nx-listbody[tabindex='0'], .nx-grid[tabindex='0']") ?? [])].find((el) => el.getClientRects().length > 0);
  // By the keyboard it lands on something that shows it; otherwise on the module itself, with no ring.
  (list ?? (scene && !listOnly && keysUsed() ? homeIn(scene) : null) ?? scene)?.focus({ preventScroll: true });
}
