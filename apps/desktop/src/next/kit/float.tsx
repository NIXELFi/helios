import {
  Component, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type KeyboardEvent as RKeyboardEvent, type ReactNode,
} from "react";
import { IconCheck, IconChevronRight } from "@tabler/icons-react";
import { recordBreadcrumb, recordLastError } from "../../lib/breadcrumbs";
import { Portal } from "./scope";
import { pushLayer } from "./layers";
import { leave } from "./motion";
import { keyText } from "./os";
import { cx } from "./cx";
import { Icon } from "./Icon";
import { toward, type Pt } from "./safeArea";

export interface MenuAction {
  label: string;
  /** Chord shown at the right, such as "Mod+E". */
  keys?: string;
  run?: () => void;
  /** A count or a time, quiet, at the right. */
  fact?: string;
  /** Dimmed, and this is why. The item stays in the menu. */
  why?: string | null;
  checked?: boolean;
  /** A face, glyph or swatch. Menus have no decorative icons. */
  lead?: ReactNode;
  items?: MenuItem[];
  testId?: string;
}
export type MenuItem = MenuAction | { head: string } | "-" | null | false | undefined;

export type FloatAt = Element | { x: number; y: number };

interface FloatState {
  id: number;
  at: FloatAt;
  align: "start" | "end";
  /** menu, or popover content */
  items?: MenuItem[];
  content?: (close: () => void) => ReactNode;
  label?: string;
  width?: number;
  onClose?: () => void;
  back: Element | null;
  /** The popover this was opened from: it stays, and is the open one again after. */
  under?: FloatState;
  /** The row or tile a context menu belongs to: outlined while it is open. */
  mark?: Element | null;
  /** Opened by a press: nothing is highlighted until the pointer or a key says so. */
  pointer: boolean;
}

let current: FloatState | null = null;
let seq = 1;
const subs = new Set<() => void>();
const emit = () => {
  for (const s of subs) s();
};

function setExpanded(at: FloatAt | undefined, v: boolean) {
  if (at instanceof Element && at.hasAttribute("aria-haspopup")) {
    if (v) at.setAttribute("aria-expanded", "true");
    else at.removeAttribute("aria-expanded");
  }
}

/** What is open, the lowest first: a popover, and what was opened from inside it. */
function chain(): FloatState[] {
  const out: FloatState[] = [];
  for (let f: FloatState | undefined = current ?? undefined; f; f = f.under) out.unshift(f);
  return out;
}
/** The open one an element is in. A copy that is fading out is in none. */
const holding = (el: Element): FloatState | undefined => {
  const id = el.closest(".nx-floating:not(.nx-leaving)")?.getAttribute("data-float");
  return id ? chain().find((f) => String(f.id) === id) : undefined;
};
/** Closes what lies over `f`. */
function closeOver(f: FloatState): void {
  while (current && current !== f) closeFloat(false, true);
}

/** Over a popover, going back (`restoreFocus`, or `topOnly`) closes only the top one, anything else closes all of them. */
export function closeFloat(restoreFocus = true, topOnly = restoreFocus): void {
  if (!topOnly) while (current?.under) closeFloat(false, true);
  if (!current) return;
  const f = current;
  for (const el of document.querySelectorAll(`[data-float="${f.id}"]:not(.nx-leaving)`)) leave(el);
  current = f.under ?? null;
  setExpanded(f.at, false);
  f.mark?.removeAttribute("data-menuopen");
  emit();
  f.onClose?.();
  if (restoreFocus && f.back instanceof HTMLElement && f.back.isConnected) f.back.focus({ preventScroll: true });
}

let pressed = -Infinity;
let keyed = -Infinity;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { pressed = performance.now(); }, true);
  document.addEventListener("keydown", () => { keyed = performance.now(); }, true);
}

function open(f: Omit<FloatState, "id" | "back" | "pointer">) {
  // It is placed outside every boundary: with nothing to hang on it took the whole window down.
  if (!f.at) return console.error("[float] nothing to open it under", f.label);
  // Opened from inside a popover it lies over that one. From anywhere else it takes its place.
  const within = f.at instanceof Element ? holding(f.at) : undefined;
  const from = within?.content ? within : undefined;
  if (from) closeOver(from);
  else if (current) closeFloat(false);
  // The second press on the thing that opened it only closes it.
  if (f.at instanceof Element && swallowed === f.at && performance.now() - swallowedAt < 400) {
    swallowed = null;
    return;
  }
  f.mark?.setAttribute("data-menuopen", "");
  current = { ...f, under: from, id: seq++, back: document.activeElement, pointer: pressed > keyed };
  setExpanded(f.at, true);
  emit();
}
let swallowed: Element | null = null;
let swallowedAt = 0;

/** What a menu is about, for the "What's this?" at its foot. */
export interface MenuHelpContext {
  items: readonly MenuItem[];
  at: FloatAt;
  /** What was pressed: the element under the pointer, or the button that opened it. */
  target: Element | null;
  /** The row or tile the menu belongs to. */
  mark: Element | null;
}
/** Answers a menu with what "What's this?" does, or null when it has nothing to say. */
export type MenuHelp = (c: MenuHelpContext) => (() => void) | null;
export const WHATS_THIS = "What's this?";
let menuHelp: MenuHelp | null = null;
/** Help puts its answer here. The kit knows nothing of what is said. */
export function setMenuHelp(fn: MenuHelp | null): () => void {
  menuHelp = fn;
  return () => {
    if (menuHelp === fn) menuHelp = null;
  };
}
const actionable = (items: readonly MenuItem[]): number => items.filter((i) => i && i !== "-" && !("head" in i) && i.checked === undefined).length;
/** Last, after a line. A menu of choices only, or one help knows nothing of, stays as it is. */
function withHelp(c: MenuHelpContext, asked: boolean | undefined): MenuItem[] {
  const items = c.items as MenuItem[];
  if (!menuHelp || asked === false) return items;
  if (!asked && !(c.at instanceof Element ? actionable(items) >= 2 : actionable(items) >= 1)) return items;
  if (items.some((i) => i && i !== "-" && "label" in i && i.label === WHATS_THIS)) return items;
  let run: (() => void) | null = null;
  try {
    run = menuHelp(c);
  } catch (e) {
    console.error("[float] help", e);
  }
  return run ? [...items, "-", { label: WHATS_THIS, run, testId: "whats-this" }] : items;
}

/** Open a menu under an element, or at a point (a context menu). `help: false` leaves out "What's this?". */
export function openMenu(at: FloatAt, items: MenuItem[], opts: { align?: "start" | "end"; label?: string; onClose?: () => void; mark?: Element | null; help?: boolean; target?: Element | null } = {}): void {
  const all = withHelp({ items, at, target: opts.target ?? (at instanceof Element ? at : null), mark: opts.mark ?? null }, opts.help);
  open({ at, items: all, align: opts.align ?? "start", label: opts.label, onClose: opts.onClose, mark: opts.mark });
}

/** For `onContextMenu`: opens at the pointer, or under the element for the keyboard (Menu key, Shift F10). */
export function openContextMenu(e: React.MouseEvent | MouseEvent, items: MenuItem[]): void {
  e.preventDefault();
  e.stopPropagation();
  if (!items.some((i) => i && i !== "-" && !("head" in i))) return;
  const target = e.target as Element;
  const keyboard = e.clientX === 0 && e.clientY === 0;
  const mark = (keyboard ? (document.activeElement ?? target) : target).closest?.("[data-id], [data-key], [data-game], .nx-srow, .nx-pl") ?? null;
  const from = keyboard ? (document.activeElement ?? target) : target;
  if (keyboard) {
    const r = (document.activeElement ?? target).getBoundingClientRect();
    openMenu({ x: r.left + 24, y: r.bottom - 4 }, items, { mark, target: from, help: true });
  } else openMenu({ x: e.clientX, y: e.clientY }, items, { mark, target: from, help: true });
}

/** 8 px from its anchor. One at a time, except that one opened from inside another lies over it. */
export function openPopover(
  at: FloatAt,
  content: (close: () => void) => ReactNode,
  opts: { label: string; width?: number; align?: "start" | "end"; onClose?: () => void },
): void {
  open({ at, content, align: opts.align ?? "end", label: opts.label, width: opts.width ?? 320, onClose: opts.onClose });
}

export function useFloatOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => current !== null,
    () => false,
  );
}

function place(el: HTMLElement, at: FloatAt, align: "start" | "end", gap: number) {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const W = window.innerWidth;
  const H = window.innerHeight;
  let x: number;
  let y: number;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    x = align === "end" ? r.right - w : r.left;
    y = r.bottom + gap;
    if (y + h > H - 8 && r.top - h - gap > 8) y = r.top - h - gap;
    el.style.transformOrigin = `${align === "end" ? "100%" : "0%"} ${y < r.top ? "100%" : "0%"}`;
  } else {
    x = at.x;
    y = at.y;
    if (x + w > W - 8) x = Math.max(8, x - w);
    if (y + h > H - 8) y = Math.max(8, y - h);
    el.style.transformOrigin = "0 0";
  }
  el.style.left = `${Math.round(Math.max(8, Math.min(W - w - 8, x)))}px`;
  el.style.top = `${Math.round(Math.max(8, Math.min(H - h - 8, y)))}px`;
}

// Settings and the other panels have a scope of their own. Only the newest one draws.
let hosts: symbol[] = [];
const hostSubs = new Set<() => void>();
function useNewestHost(): boolean {
  const [me] = useState(() => Symbol("host"));
  useLayoutEffect(() => {
    hosts = [...hosts, me];
    for (const s of hostSubs) s();
    return () => {
      hosts = hosts.filter((h) => h !== me);
      for (const s of hostSubs) s();
    };
  }, [me]);
  return useSyncExternalStore(
    (cb) => {
      hostSubs.add(cb);
      return () => void hostSubs.delete(cb);
    },
    () => hosts[hosts.length - 1] === me,
    () => false,
  );
}

export function FloatHost() {
  const newest = useNewestHost();
  return newest ? <FloatLayer /> : null;
}

function FloatLayer() {
  const f = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => current,
    () => null,
  );
  // A press anywhere else closes it, and does not also act on what is under it
  // when that is the control that opened it.
  useEffect(() => {
    if (!f) return;
    const pop = pushLayer(f.items ? "menu" : "popover", () => closeFloat());
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      const box = holding(t);
      if (box === f) return;
      const opener = chain().find((x) => x.at instanceof Element && x.at.contains(t));
      if (opener) {
        swallowed = opener.at as Element;
        swallowedAt = performance.now();
      }
      if (box) closeOver(box);
      else closeFloat(false);
    };
    const onResize = () => closeFloat(false);
    const onBlur = () => f.items && closeFloat(false, true);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);
    return () => {
      pop();
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
    };
  }, [f]);
  if (!f) return null;
  return (
    <Portal>
      {chain().map((x) => (x.items ? <MenuBox key={x.id} f={x} items={x.items} /> : <PopBox key={x.id} f={x} />))}
    </Portal>
  );
}

/** It is drawn outside the module that opened it: what fails in it stays in it. */
class FloatBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error) {
    console.error("[float]", error);
    recordLastError({ label: "float", message: error.message || String(error) });
    recordBreadcrumb("error", `next [float]: ${error.message || String(error)}`);
  }
  override render() {
    return this.state.failed ? <p className="nx-q" role="alert">This could not be shown. The rest of Helios is fine.</p> : this.props.children;
  }
}

function PopBox({ f }: { f: FloatState }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    // An answer that comes late closes its own box, not one opened since.
    if (!chain().includes(f)) return;
    closeOver(f);
    closeFloat();
  }, [f]);
  useLayoutEffect(() => {
    const el = ref.current!;
    const put = () => place(el, f.at, f.align, 8);
    put();
    const first = el.querySelector<HTMLElement>("[data-autofocus], input:not([disabled])") ?? el;
    first.focus({ preventScroll: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [f]);
  return (
    <div
      ref={ref}
      data-float={f.id}
      // Not role=dialog: the folder history treats any dialog as modal and stops Back.
      role="group"
      aria-label={f.label}
      tabIndex={-1}
      className="nx-floating nx-pop nx-in nx-scroll"
      style={{ width: f.width }}
    >
      <FloatBoundary>{f.content!(close)}</FloatBoundary>
    </div>
  );
}

function clean(items: MenuItem[]): Exclude<MenuItem, null | false | undefined>[] {
  const out: Exclude<MenuItem, null | false | undefined>[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === "-" && (out.length === 0 || out[out.length - 1] === "-")) continue;
    out.push(it);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
}

function MenuBox({ f, items, sub }: { f: { id: number; at: FloatAt; align: "start" | "end"; label?: string; pointer?: boolean }; items: MenuItem[]; sub?: { onBack: () => void; onEnter: () => void } }) {
  const list = clean(items);
  const ref = useRef<HTMLDivElement>(null);
  const [child, setChild] = useState<{ index: number; at: Element } | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const hover = useRef<ReturnType<typeof setTimeout>>();
  /** The last point over the item whose submenu is open. */
  const apex = useRef<Pt | null>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    if (sub && f.at instanceof Element) {
      const r = f.at.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const right = r.right - 2 + w <= window.innerWidth - 8;
      el.style.left = `${right ? r.right - 2 : Math.max(8, r.left - w + 2)}px`;
      el.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top - 5))}px`;
    } else place(el, f.at, f.align, 4);
    // A menu of values starts on the one it has: Enter without an arrow changes nothing.
    const first = el.querySelector<HTMLElement>(":scope > [aria-checked=true]:not([aria-disabled=true])") ?? el.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") ?? el;
    // With the keyboard that item is next; by hand the menu has the keys and no item has the fill.
    if (!sub) {
      (f.pointer ? el : first).focus({ preventScroll: true });
      if (!f.pointer && first !== el) first.scrollIntoView?.({ block: "nearest" });
    }
    // Placed once per open: a menu never moves under the pointer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(hover.current), []);

  const rows = () => [...(ref.current?.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]") ?? [])];
  const run = (it: MenuAction, el: HTMLElement, index: number) => {
    if (it.why) return;
    if (it.items) {
      setChild({ index, at: el });
      requestAnimationFrame(() => (document.querySelector<HTMLElement>(".nx-submenu > [aria-checked=true]:not([aria-disabled=true])") ?? document.querySelector<HTMLElement>(".nx-submenu [role^=menuitem]:not([aria-disabled=true])"))?.focus({ preventScroll: true }));
      return;
    }
    closeFloat();
    it.run?.();
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    const all = rows();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const at = (n: number) => all[(n + all.length) % all.length]?.focus({ preventScroll: true });
    const k = e.key;
    if (k === "ArrowDown") at(i + 1);
    else if (k === "ArrowUp") at(i < 0 ? -1 : i - 1);
    else if (k === "Home") at(0);
    else if (k === "End") at(-1);
    else if (k === "ArrowRight" && all[i]?.hasAttribute("aria-haspopup")) all[i]!.click();
    else if (k === "ArrowLeft" && sub) sub.onBack();
    else if (k === "Escape") closeFloat();
    else if (k === "Tab") closeFloat();
    else if (k === "Enter" || k === " ") all[i]?.click();
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = performance.now();
      typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : "") + k.toLowerCase(), at: now };
      all.find((b) => (b.dataset.label ?? "").startsWith(typed.current.text))?.focus({ preventScroll: true });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      <div ref={ref} data-float={f.id} role="menu" aria-label={f.label} tabIndex={-1} className={cx("nx-floating nx-menu nx-scroll", sub ? "nx-submenu" : f.at instanceof Element && "nx-in")} onKeyDown={onKeyDown} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }} onPointerEnter={sub?.onEnter}>
        {list.map((it, i) => {
          if (it === "-") return <hr key={i} />;
          if ("head" in it) return <div key={i} className="nx-mh">{it.head}</div>;
          return (
            <button
              key={i}
              type="button"
              role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={it.checked}
              aria-disabled={it.why ? true : undefined}
              aria-haspopup={it.items ? "menu" : undefined}
              aria-expanded={it.items ? child?.index === i : undefined}
              data-tip={it.why ?? undefined}
              data-label={it.label.toLowerCase()}
              data-t={it.testId}
              tabIndex={-1}
              onClick={(e) => run(it, e.currentTarget, i)}
              onPointerMove={(e) => {
                const el = e.currentTarget;
                const now = { x: e.clientX, y: e.clientY };
                const take = () => {
                  apex.current = it.items ? now : null;
                  setChild(it.items && !it.why ? { index: i, at: el } : null);
                };
                clearTimeout(hover.current);
                const box = child && child.index !== i && apex.current ? ref.current?.nextElementSibling?.getBoundingClientRect() : undefined;
                // On the way to the open submenu: it stays, unless the pointer comes to rest here.
                if (box && toward(apex.current!, now, box)) {
                  hover.current = setTimeout(() => { el.focus({ preventScroll: true }); take(); }, 300);
                  return;
                }
                if (document.activeElement !== el) el.focus({ preventScroll: true });
                if (child?.index === i) {
                  apex.current = now;
                  return;
                }
                hover.current = setTimeout(take, 140);
              }}
            >
              {it.checked && <span className="nx-tick"><Icon as={IconCheck} size={13} stroke={2} /></span>}
              {it.lead && <span className="nx-mlead">{it.lead}</span>}
              <span className="nx-mlabel">{it.label}</span>
              {it.fact && <span className="nx-k nx-num">{it.fact}</span>}
              {it.keys && <span className="nx-k">{keyText(it.keys)}</span>}
              {it.items && <span className="nx-k"><Icon as={IconChevronRight} size={13} /></span>}
            </button>
          );
        })}
      </div>
      {child && (() => {
        const it = list[child.index];
        if (!it || it === "-" || "head" in it || !it.items) return null;
        return (
          <MenuBox
            key={child.index}
            f={{ id: f.id, at: child.at, align: "start", label: it.label }}
            items={it.items}
            sub={{
              onEnter: () => clearTimeout(hover.current),
              onBack: () => {
                (child.at as HTMLElement).focus({ preventScroll: true });
                setChild(null);
              },
            }}
          />
        );
      })()}
    </>
  );
}
