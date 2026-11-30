/**
 * A full bleed stage inside a pane that scrolls. With classic scroll bars the
 * pane keeps 12 px for its bar, and nothing inside it may draw there: the stage
 * would stop short of the edge. The pane itself paints that strip, as high as
 * the stage and moving with it, once for each stage or band in it. One rule for
 * every module.
 */
const BAND = '.nx-scroll .nx-stage, .nx-scroll [class*="stage"], .nx-scroll [data-band]';

function bandOf(pane: HTMLElement, el: HTMLElement): { y: number; h: number } | null {
  const p = pane.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const left = p.left + pane.clientLeft;
  if (r.height < 24 || Math.abs(r.left - left) > 2 || Math.abs(r.width - pane.clientWidth) > 3) return null;
  return { y: Math.round(r.top - p.top - pane.clientTop + pane.scrollTop), h: Math.round(r.height) };
}

/** Watches one token scope. Returns what stops it. */
export function watchBands(root: HTMLElement): () => void {
  if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const on = new Set<HTMLElement>();
  let raf = 0;
  const at = new Map<HTMLElement, { y: number; h: number; c: string }[]>();
  const place = (pane: HTMLElement) => pane.style.setProperty("--nx-band-pos", at.get(pane)!.map((b) => `0 ${b.y - pane.scrollTop}px`).join(", "));
  const read = () => {
    raf = 0;
    const seen = new Map<HTMLElement, { y: number; h: number; c: string }[]>();
    for (const el of root.querySelectorAll<HTMLElement>(BAND)) {
      const pane = el.closest<HTMLElement>(".nx-scroll");
      if (!pane || pane === el || pane.offsetWidth - pane.clientWidth < 2) continue;
      const bg = getComputedStyle(el);
      if (bg.backgroundImage === "none" && bg.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      const band = bandOf(pane, el);
      if (!band) continue;
      const list = seen.get(pane) ?? [];
      // A stage inside a stage is the same strip.
      if (list.some((b) => band.y < b.y + b.h && b.y < band.y + band.h)) continue;
      // The hairlines of the band go on with it.
      const c = bg.backgroundImage === "none" ? bg.backgroundColor : "var(--nx-stage-flat)";
      const t = parseFloat(bg.borderTopWidth) || 0;
      const b = parseFloat(bg.borderBottomWidth) || 0;
      list.push({ ...band, c: `linear-gradient(${bg.borderTopColor} 0 ${t}px, ${c} ${t}px calc(100% - ${b}px), ${bg.borderBottomColor} calc(100% - ${b}px))` });
      seen.set(pane, list);
    }
    for (const [pane, list] of seen) {
      on.add(pane);
      at.set(pane, list);
      pane.classList.add("nx-bandpane");
      pane.style.setProperty("--nx-band-img", list.map((b) => b.c).join(", "));
      pane.style.setProperty("--nx-band-size", list.map((b) => `64px ${b.h}px`).join(", "));
      place(pane);
    }
    for (const pane of on) {
      if (seen.has(pane)) continue;
      on.delete(pane);
      pane.classList.remove("nx-bandpane");
    }
  };
  const soon = () => {
    if (!raf) raf = requestAnimationFrame(read);
  };
  const scroll = (e: Event) => {
    if (e.target instanceof HTMLElement && on.has(e.target)) place(e.target);
  };
  const mo = new MutationObserver(soon);
  mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-theme"] });
  const ro = new ResizeObserver(soon);
  ro.observe(root);
  root.addEventListener("scroll", scroll, { capture: true, passive: true });
  root.addEventListener("load", soon, { capture: true });
  soon();
  return () => {
    cancelAnimationFrame(raf);
    mo.disconnect();
    ro.disconnect();
    root.removeEventListener("scroll", scroll, { capture: true });
    root.removeEventListener("load", soon, { capture: true });
  };
}
