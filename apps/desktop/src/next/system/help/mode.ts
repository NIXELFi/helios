/**
 * "What's this?" for anything on screen: Shift F1 turns the pointer into a
 * question, the next press explains what is under it, Esc stops. The DOM is
 * only read: nothing that is pressed in this mode acts.
 */
import { useSyncExternalStore } from "react";
import type { HelpModule } from "./model";

let on = false;
const subs = new Set<() => void>();
const emit = () => {
  for (const s of subs) s();
};
export function setWhatsThis(v: boolean): void {
  if (on === v) return;
  on = v;
  emit();
}
export const toggleWhatsThis = (): void => setWhatsThis(!on);
export const whatsThisOn = (): boolean => on;
export const useWhatsThis = (): boolean => useSyncExternalStore((cb) => { subs.add(cb); return () => void subs.delete(cb); }, () => on, () => false);

const MODULES: ReadonlySet<string> = new Set(["today", "pm", "agora", "logs", "vault", "cfd", "paddock", "setup", "sim", "amethyst", "games", "marketplace", "org"]);

/** The frame's own controls: the fixed places, the tools, the account, the caption buttons. */
const FRAME = "[data-t=nav], [data-tool], .nx-acct, [data-t=account], .nx-caps";

/**
 * The place an element belongs to: its scene, Search, or the frame. A module's
 * bar and sidebar places are drawn outside its scene: they belong to the one on screen.
 */
export function moduleOf(el: Element | null | undefined, active?: HelpModule | null): HelpModule {
  const scene = el?.closest?.("[data-scene]")?.getAttribute("data-scene");
  if (scene && MODULES.has(scene)) return scene as HelpModule;
  if (el?.closest?.(".nx-searchpanel")) return "search";
  if (el?.closest?.(FRAME)) return "shell";
  return active && MODULES.has(active) ? active : "shell";
}

/** The marks shown on a row: their names and the words they carry there. */
export function marksIn(el: Element | null | undefined): { name: string; title: string }[] {
  if (!el) return [];
  const own = el.matches?.("[data-mark]") ? [el] : [];
  return [...own, ...el.querySelectorAll("[data-mark]")].map((m) => ({ name: m.getAttribute("data-mark") ?? "", title: m.getAttribute("aria-label") ?? "" })).filter((m) => m.name);
}

const CONTROL = "button, a[href], [role=menuitem], [role=menuitemcheckbox], [role=tab], [role=option], [role=switch], [role=checkbox], [role=radio], [role=button]";

export interface Pointed {
  module: HelpModule;
  /** `data-help` on it or above it. */
  helpId: string | null;
  /** The words of the control pressed, when it is one. */
  label: string | null;
  /** Why the control is dimmed, when it says. */
  why: string | null;
  marks: { name: string; title: string }[];
  /** What to anchor the answer to. */
  anchor: Element;
}

/** The words of an element, without the titles inside its pictures and keys. */
function textOf(el: Element): string {
  let out = "";
  const walk = (n: Node) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) out += c.textContent ?? "";
      else if (c instanceof Element && !c.closest("svg, kbd, .nx-k")) walk(c);
    }
  };
  walk(el);
  return out;
}

/** Words a control is known by: what a screen reader would say first. */
export function labelOf(el: Element): string | null {
  const own = el.getAttribute("aria-label") ?? el.querySelector(".nx-mlabel")?.textContent ?? textOf(el);
  const s = own.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, 120) : null;
}

/** What was pressed, read from the page. */
export function pointedAt(target: Element, active?: HelpModule | null): Pointed {
  const module = moduleOf(target, active);
  const helpEl = target.closest("[data-help]");
  const mark = target.closest("[data-mark]");
  const control = target.closest(CONTROL);
  const anchor = control ?? mark ?? helpEl ?? target;
  return {
    module,
    helpId: helpEl?.getAttribute("data-help") ?? null,
    label: control ? labelOf(control) : null,
    why: control?.getAttribute("data-tip") && (control.getAttribute("aria-disabled") === "true" || control.hasAttribute("disabled")) ? control.getAttribute("data-tip") : null,
    marks: mark ? marksIn(mark) : control ? marksIn(control) : [],
    anchor,
  };
}
