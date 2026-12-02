import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { Strip, cx, nameLines, nameWidth } from "../kit";

export interface FilmItem {
  id: string;
  run: string;
  name: string;
  fact: string;
  danger?: boolean;
  picture: ReactNode;
  describe: string;
  open: () => void;
  menu: (e: React.MouseEvent) => void;
}

/** What I left open, as one row of pictures. Arrows move, Enter opens it where it lives. */
export function Film({ items, value, onChange, onGrow }: { items: readonly FilmItem[]; value: string | null; onChange: (id: string) => void; onGrow: (from: Element | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const at = items.findIndex((i) => i.id === value);
  // What a tile has for its name, in px. A name that needs two lines gets them; the film is that much higher.
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(".nx-td-fi");
    if (!el) return;
    const read = () => setRoom(el.clientWidth);
    read();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [items.length]);
  const named = (name: string) => (room ? nameLines(name, room - 2, nameWidth, 2).lines : [name]);
  const tall = items.some((i) => named(i.name).length > 1);
  const runs: { run: string; items: FilmItem[] }[] = [];
  for (const i of items) {
    const last = runs[runs.length - 1];
    if (last?.run === i.run) last.items.push(i);
    else runs.push({ run: i.run, items: [i] });
  }
  const pick = (id: string, el: Element | null) => {
    if (id === value) return;
    onGrow(el?.querySelector(".nx-td-fp img, .nx-td-fp svg, .nx-td-fp") ?? null);
    onChange(id);
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    const k = e.key;
    const n = k === "ArrowRight" ? at + 1 : k === "ArrowLeft" ? at - 1 : k === "Home" ? 0 : k === "End" ? items.length - 1 : -2;
    if (k === "Enter" && at >= 0) items[at]!.open();
    else if (n >= 0 && n < items.length) {
      const el = box.current?.querySelector(`[data-key="${CSS.escape(items[n]!.id)}"]`) as HTMLElement | null;
      pick(items[n]!.id, el);
      el?.focus({ preventScroll: true });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <Strip band className={cx("nx-td-film", tall && "nx-td-tall", items.length <= 6 && "nx-td-fit")} label="Open things" currentKey={value}>
      <div ref={box} className="nx-td-runs" style={{ "--n": items.length, "--gaps": `${22 * (runs.length - 1) + 10 * (items.length - runs.length)}px` } as CSSProperties} role="listbox" aria-label="Open things" aria-orientation="horizontal" onKeyDown={onKeyDown}>
        {runs.map((r) => (
          <div key={r.run} className="nx-td-run" role="group" aria-label={r.run}>
            <h3 className="nx-b6" role="presentation" aria-hidden>{r.run}</h3>
            <div>
              {r.items.map((i) => (
                <div
                  key={i.id}
                  className="nx-td-fi"
                  data-tile
                  role="option"
                  aria-selected={i.id === value}
                  aria-label={i.describe}
                  tabIndex={i.id === value || (at < 0 && i === items[0]) ? 0 : -1}
                  data-key={i.id}
                  data-tip={i.name}
                  onClick={(e) => pick(i.id, e.currentTarget)}
                  onDoubleClick={i.open}
                  onContextMenu={i.menu}
                >
                  <span className="nx-td-fp" data-tilepic>{i.picture}</span>
                  <span className="nx-td-fn">{named(i.name).map((l, k) => <Fragment key={k}>{k > 0 && <br />}{l}</Fragment>)}</span>
                  <span className={cx("nx-td-fs nx-cut", i.danger && "nx-danger")}>{i.fact}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Strip>
  );
}
