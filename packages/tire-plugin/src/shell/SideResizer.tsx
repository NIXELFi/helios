// The drag handle on the sidebar's right edge: drag to resize (160–560px),
// release below 110px to collapse, drag from the left edge to reopen,
// double-click to toggle. The width lives in `--nx-side-w` on `.tl-root`.

import { useEffect, useRef } from "react";
import { loadPref, storePref } from "../host";

const MIN = 160;
const MAX = 560;
const SNAP = 110;
const DEFAULT = 236;
const PREF = "tirelab.sideW";

export function SideResizer() {
  const handle = useRef<HTMLDivElement>(null);
  const width = useRef<number | null>(null); // null = stylesheet default
  const lastOpen = useRef(DEFAULT);
  const drag = useRef<{ raw: number; left: number; moved: boolean; start: number } | null>(null);

  const root = () => handle.current?.closest<HTMLElement>(".tl-root") ?? null;

  const apply = (w: number) => {
    const r = root();
    if (!r) return;
    r.style.setProperty("--nx-side-w", `${w}px`);
    r.dataset.side = w === 0 ? "closed" : "open";
    width.current = w;
    if (w > 0) lastOpen.current = w;
  };

  useEffect(() => {
    let live = true;
    void loadPref<number>(PREF).then((w) => {
      if (!live || typeof w !== "number" || !Number.isFinite(w)) return;
      apply(w <= 0 ? 0 : Math.min(MAX, Math.max(MIN, w)));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = () => width.current ?? root()?.querySelector(".nx-side")?.getBoundingClientRect().width ?? DEFAULT;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const win = handle.current?.parentElement?.getBoundingClientRect();
    if (!win) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { raw: current(), left: win.left, moved: false, start: Math.round(current()) };
    if (width.current === null) width.current = Math.round(current());
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    handle.current?.classList.add("tl-dragging");
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const raw = e.clientX - d.left;
    if (!d.moved && Math.abs(raw - d.raw) < 2) return;
    d.moved = true;
    d.raw = raw;
    apply(raw < SNAP ? 0 : Math.min(MAX, Math.max(MIN, Math.round(raw))));
  };

  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    handle.current?.classList.remove("tl-dragging");
    // Snapped closed: reopen (double-click) at the width the drag started from.
    if (d.moved && (width.current ?? 0) === 0 && d.start > 0) lastOpen.current = d.start;
    if (d.moved) void storePref(PREF, width.current ?? 0);
  };

  const toggle = () => {
    const w = (width.current ?? current()) > 0 ? 0 : lastOpen.current;
    if (w === 0) lastOpen.current = Math.round(current()) || DEFAULT;
    apply(w);
    void storePref(PREF, w);
  };

  return (
    <div
      ref={handle}
      className="tl-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      title="Drag to resize · double-click to collapse"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={toggle}
    />
  );
}
