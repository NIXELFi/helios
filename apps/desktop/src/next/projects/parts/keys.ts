import type { KeyboardEvent as RKeyboardEvent } from "react";
import { OS, click, contextClick, jump, move, openMenu, selectAll, type MenuItem, type Selection } from "../../kit";

export interface ListKeys {
  order: readonly string[];
  labels: readonly string[];
  selection: Selection;
  select: (s: Selection) => void;
  reveal?: (id: string) => void;
  onEnter?: (id: string) => void;
  onSpace?: (id: string) => void;
  menu?: (ids: ReadonlySet<string>) => MenuItem[];
  /** How far Down goes, for things laid out in columns. Return the id, or null for the default. */
  step?: (key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight", id: string | null) => string | null;
  page?: number;
}

const typed = { text: "", at: 0 };

/** Arrows, ranges, type to jump, Enter, Space and the menu key, the same in every view. True when used. */
export function listKey(e: RKeyboardEvent<HTMLElement>, k: ListKeys): boolean {
  const mod = OS === "mac" ? e.metaKey : e.ctrlKey;
  const mods = { shift: e.shiftKey, mod };
  const put = (s: Selection) => {
    k.select(s);
    if (s.lead) k.reveal?.(s.lead);
  };
  const lead = k.selection.lead;
  const at = lead !== null && k.order.includes(lead) ? lead : null;
  const key = e.key;
  if (e.altKey && key.startsWith("Arrow")) return false;
  if (k.step && !mod && (key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight")) {
    const to = k.step(key, at);
    if (to) put(e.shiftKey ? click(k.selection, k.order, to, { shift: true }) : click(k.selection, k.order, to, {}));
  } else if (key === "ArrowDown" || key === "ArrowUp") put(move(k.selection, k.order, key === "ArrowDown" ? 1 : -1, mods));
  else if (key === "Home" || key === "End") put(move(k.selection, k.order, key === "Home" ? "home" : "end", mods));
  else if (key === "PageDown" || key === "PageUp") put(move(k.selection, k.order, (key === "PageDown" ? 1 : -1) * (k.page ?? 12), mods));
  else if (mod && key.toLowerCase() === "a") k.select(selectAll(k.selection, k.order));
  else if (key === "Enter" && at && !mod && !e.shiftKey && !e.altKey) k.onEnter?.(at);
  else if (key === " " && at) {
    if (mod) put(click(k.selection, k.order, at, { mod: true }));
    else k.onSpace?.(at);
  } else if ((key === "F10" && e.shiftKey) || key === "ContextMenu") {
    if (!k.menu || !at) return false;
    const el = e.currentTarget.querySelector(`[data-id="${CSS.escape(at)}"]`) ?? e.currentTarget;
    const r = el.getBoundingClientRect();
    const s = contextClick(k.selection, at);
    k.select(s);
    openMenu({ x: r.left + 48, y: r.bottom - 2 }, k.menu(s.ids));
  } else if (key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && key !== " ") {
    const now = performance.now();
    typed.text = (now - typed.at < 700 ? typed.text : "") + key;
    typed.at = now;
    const i = jump(k.labels, at ? k.order.indexOf(at) : -1, typed.text);
    if (i < 0) return false;
    put(click(k.selection, k.order, k.order[i]!, {}));
  } else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}

/** The keyboard goes to the grid on screen, else to the pane. */
export function landOnWork(): void {
  const main = document.querySelector<HTMLElement>('[data-scene="pm"] .nx-pj-main');
  (main?.querySelector<HTMLElement>('[role="grid"][tabindex="0"], [data-pane][tabindex="0"]') ?? main?.querySelector<HTMLElement>("[data-pane][tabindex]"))?.focus({ preventScroll: true });
}
