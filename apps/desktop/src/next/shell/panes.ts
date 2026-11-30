/** F6: from pane to pane, forward and back, in the order they are drawn. */

const seen = (el: Element): boolean => el.getClientRects().length > 0;

/** Panes may hold panes. The one a thing belongs to is the innermost. */
const paneOf = (el: Element | null): HTMLElement | null => el?.closest<HTMLElement>("[data-pane], .nx-legacy:not(.nx-gone)") ?? null;

/** Where the keyboard goes in a pane: the pane itself when it takes keys, else what is current, else its first control. */
export function targetIn(pane: HTMLElement, shown: (el: Element) => boolean = seen): HTMLElement | null {
  if (pane.matches("[tabindex='0']")) return pane;
  const find = (q: string) => [...pane.querySelectorAll<HTMLElement>(q)].find((el) => paneOf(el) === pane && shown(el));
  return (
    find("[aria-current]") ??
    find("[tabindex='0']:not([role=separator])") ??
    find("input, button:not([aria-disabled=true]):not([tabindex='-1']), a[href]") ??
    null
  );
}

/** Every stop, in order. A pane whose only controls are in panes inside it is not a stop of its own. */
export function stops(root: ParentNode = document, shown: (el: Element) => boolean = seen): HTMLElement[] {
  const panes = [...root.querySelectorAll<HTMLElement>(".nx-app [data-pane], .nx-legacy:not(.nx-gone)")].filter(shown);
  const out: HTMLElement[] = [];
  for (const p of panes) {
    const t = targetIn(p, shown);
    // With nothing in it, only a pane that can take the keyboard itself is a stop.
    const self = p.hasAttribute("tabindex") && !panes.some((q) => q !== p && p.contains(q)) ? p : null;
    const to = t ?? self;
    if (to && !out.includes(to)) out.push(to);
  }
  return out;
}

export function movePane(dir: 1 | -1, root: ParentNode = document, shown: (el: Element) => boolean = seen): void {
  const list = stops(root, shown);
  if (!list.length) return;
  const now = document.activeElement;
  let at = now ? list.indexOf(now as HTMLElement) : -1;
  if (at < 0) {
    const mine = paneOf(now);
    at = mine ? list.findIndex((t) => t === mine || paneOf(t) === mine) : -1;
  }
  const from = at < 0 ? (dir > 0 ? -1 : 0) : at;
  const next = list[(from + dir + list.length) % list.length]!;
  next.focus({ preventScroll: true });
}
