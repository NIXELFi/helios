import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode, type WheelEvent } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import { Face } from "./Face";
import { EASE_OUT, reducedMotion } from "./motion";

/**
 * Its time below. Scrolls sideways by wheel, Shift wheel, arrows, Home, End and
 * the two buttons that appear on hover: nothing here needs a gesture.
 */
export function Strip({ title, count, command, children, className, label, currentKey, band }: {
  title?: ReactNode;
  count?: number;
  command?: ReactNode;
  children: ReactNode;
  className?: string;
  label: string;
  /** Scrolls the item with this `data-key` whole into view when it changes. */
  currentKey?: string | null;
  /** It runs across a pane that scrolls: its ground goes on under a classic scroll bar (kit/bands). */
  band?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ l: false, r: false });
  const read = () => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 1;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEnds((e) => (e.l === l && e.r === r ? e : { l, r }));
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  // The item may be listed a moment after it becomes the current one.
  const shownKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!currentKey || shownKey.current === currentKey) return;
    const el = ref.current;
    const it = el?.querySelector<HTMLElement>(`[data-key="${CSS.escape(currentKey)}"]`);
    if (!el || !it) return;
    shownKey.current = currentKey;
    // Clear of the two buttons, where there is more to scroll to.
    const a = it.offsetLeft - 36;
    const b = it.offsetLeft + it.offsetWidth + 36;
    if (a < el.scrollLeft) el.scrollLeft = a;
    else if (b > el.scrollLeft + el.clientWidth) el.scrollLeft = b - el.clientWidth;
  });
  const page = (d: number) => ref.current && (ref.current.scrollLeft += d * ref.current.clientWidth * 0.8);
  const onWheel = (e: WheelEvent) => {
    const el = ref.current;
    if (!el || Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft += e.deltaY;
  };
  return (
    <section className={cx("nx-strip", className)} aria-label={label} data-band={band ? "" : undefined}>
      {(title || command) && (
        <div className="nx-striphead">
          <span className="nx-b6">{title}</span>
          {count !== undefined && <span className="nx-q">{count.toLocaleString("en-US")}</span>}
          <span className="nx-gcmd">{command}</span>
        </div>
      )}
      <div className="nx-stripwrap">
        <div ref={ref} className="nx-striprow" onScroll={read} onWheel={onWheel}>
          {children}
        </div>
        {ends.l && <button type="button" className="nx-stripbtn nx-l" aria-label="Earlier" tabIndex={-1} onClick={() => page(-1)}><Icon as={IconChevronLeft} /></button>}
        {ends.r && <button type="button" className="nx-stripbtn nx-r" aria-label="Later" tabIndex={-1} onClick={() => page(1)}><Icon as={IconChevronRight} /></button>}
      </div>
    </section>
  );
}

export interface TimeItem {
  id: string;
  /** `v14` */
  label: string;
  date: string;
  /** The sentence a screen reader says. */
  describe: string;
  person?: string | null;
  /** null: no note was written. */
  note?: string | null;
  /** `Rev B` */
  tag?: string | null;
  picture?: ReactNode;
  /** Records that are not here: `v2 to v7, not kept here`. Not selectable. */
  gap?: boolean;
}

/** Pictures of versions. Left and Right move, Home and End jump, dragging across scrubs 1 to 1. */
export function TimeStrip({ items, value, onChange, onSettle, title, command, label, menu, noCount }: {
  items: readonly TimeItem[];
  value: string | null;
  /** Every step while scrubbing. Cross cut the stage, no fade. */
  onChange: (id: string) => void;
  onSettle?: (id: string) => void;
  title?: ReactNode;
  command?: ReactNode;
  label: string;
  menu?: (id: string, e: React.MouseEvent) => void;
  noCount?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const live = items.filter((i) => !i.gap);
  // One more at the end of the same strip slides in (200 ms). A strip of another thing just appears.
  const had = useRef<readonly string[]>([]);
  const ids = live.map((i) => i.id);
  const sign = ids.join("|");
  useLayoutEffect(() => {
    const was = had.current;
    had.current = ids;
    const came = ids.filter((id) => !was.includes(id));
    if (!was.length || came.length !== 1 || !was.every((id) => ids.includes(id)) || reducedMotion()) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(came[0]!)}"]`);
    el?.animate?.([{ opacity: 0, transform: "translateX(28px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: EASE_OUT });
  }, [sign]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = live.findIndex((i) => i.id === value);
  const go = (n: number) => {
    const it = live[Math.max(0, Math.min(live.length - 1, n))];
    if (it && it.id !== value) onChange(it.id);
    if (it) onSettle?.(it.id);
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowLeft") go(at - 1);
    else if (k === "ArrowRight") go(at + 1);
    else if (k === "Home") go(0);
    else if (k === "End") go(live.length - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useLayoutEffect(() => {
    const root = list.current;
    if (root?.contains(document.activeElement) && value) root.querySelector<HTMLElement>(`[data-key="${CSS.escape(value)}"]`)?.focus({ preventScroll: true });
  }, [value]);
  const onPointerDown = (e: React.PointerEvent) => {
    const hit = (ev: { clientX: number; clientY: number }) => (document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-key]") as HTMLElement | null)?.dataset.key;
    const id = hit(e);
    if (e.button !== 0 || !id) return;
    onChange(id);
    let last = id;
    const x0 = e.clientX;
    let scrub = false;
    const mv = (ev: PointerEvent) => {
      if (!scrub && Math.abs(ev.clientX - x0) < 4) return;
      scrub = true;
      const n = hit(ev);
      if (n && n !== last) {
        last = n;
        onChange(n);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      onSettle?.(last);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  return (
    <Strip title={title} count={title && !noCount ? live.length : undefined} command={command} label={label} currentKey={value}>
      <div ref={list} role="listbox" aria-label={label} aria-orientation="horizontal" className="nx-time" onKeyDown={onKeyDown} onPointerDown={onPointerDown}>
        {items.map((i) =>
          i.gap ? (
            <div key={i.id} className="nx-timegap nx-q nx-s12">{i.label}</div>
          ) : (
            <div
              key={i.id}
              role="option"
              aria-selected={i.id === value}
              aria-label={i.describe}
              tabIndex={i.id === value || (at < 0 && i === live[live.length - 1]) ? 0 : -1}
              data-key={i.id}
              data-tile
              className={cx("nx-timeitem", i.id === value && "nx-sel")}
              onContextMenu={menu ? (e) => menu(i.id, e) : undefined}
            >
              <div className="nx-timepic" data-tilepic>
                {i.picture}
                {i.tag && <span className="nx-tag">{i.tag}</span>}
              </div>
              <div className="nx-timecap">
                <span className="nx-b6">{i.label}</span>
                <span className="nx-q">{i.date}</span>
              </div>
              <div className="nx-timenote nx-s12">
                {i.person && <Face name={i.person} size={18} />}
                {i.note ? <span className="nx-cut">{i.note}</span> : <span className="nx-cut nx-q"><i className="nx-hollow" />No note</span>}
              </div>
            </div>
          ),
        )}
      </div>
    </Strip>
  );
}

/** The strip at its smallest, 44 high: filled has a note, hollow has none, square is a released revision. */
export function TickLine({ items, value, onChange, label, menu }: { items: readonly TimeItem[]; value: string | null; onChange: (id: string) => void; label: string; menu?: (id: string, e: React.MouseEvent) => void }) {
  const live = items.filter((i) => !i.gap);
  const [hover, setHover] = useState<string | null>(null);
  const at = live.findIndex((i) => i.id === value);
  const shown = live.find((i) => i.id === (hover ?? value)) ?? live[live.length - 1];
  return (
    <div className="nx-ticks" role="listbox" aria-label={label} aria-orientation="horizontal"
      onKeyDown={(e) => {
        const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        const n = live[at + d];
        if (!d || !n) return;
        e.preventDefault();
        e.stopPropagation();
        onChange(n.id);
        (e.currentTarget.querySelector(`[data-key="${CSS.escape(n.id)}"]`) as HTMLElement | null)?.focus();
      }}>
      <div className="nx-tickrow">
        {live.map((i) => (
          <button key={i.id} type="button" role="option" aria-selected={i.id === value} aria-label={i.describe} data-key={i.id} tabIndex={i.id === value || (at < 0 && i === live[live.length - 1]) ? 0 : -1}
            className={cx("nx-tickm", i.tag ? "nx-square" : i.note ? "nx-full" : "nx-open", i.id === value && "nx-sel")}
            onClick={() => onChange(i.id)} onContextMenu={menu ? (e) => menu(i.id, e) : undefined} onPointerEnter={() => setHover(i.id)} onPointerLeave={() => setHover(null)}><i /></button>
        ))}
      </div>
      {shown && (
        <span className="nx-tickcap nx-cut">
          <span className="nx-b6">{shown.label}</span> <span className="nx-q">{[shown.date, shown.person].filter(Boolean).join(", ")}</span> {shown.note ?? <span className="nx-q">No note</span>}
        </span>
      )}
    </div>
  );
}
