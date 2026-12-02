import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * One stack of things that can be dismissed. Esc closes the top one only.
 * `kind` tells modules whether the keyboard is theirs: while a `panel`, `sheet`
 * or `dialog` is open, module keys and games are off.
 */
export type LayerKind = "menu" | "popover" | "line" | "panel" | "sheet" | "dialog";
interface Layer {
  id: number;
  kind: LayerKind;
  close: () => void;
}

let stack: Layer[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

export function pushLayer(kind: LayerKind, close: () => void): () => void {
  const layer = { id: nextId++, kind, close };
  stack = [...stack, layer];
  emit();
  return () => {
    stack = stack.filter((l) => l !== layer);
    emit();
  };
}

export const topLayer = (): Layer | undefined => stack[stack.length - 1];
export const closeTopLayer = (): boolean => {
  const t = topLayer();
  if (!t) return false;
  t.close();
  return true;
};
const MODAL: ReadonlySet<LayerKind> = new Set(["menu", "panel", "sheet", "dialog"]);
/** Anything at all is open: a menu, popover, line, panel, sheet or dialog. */
export const anyLayer = (): boolean => stack.length > 0;
/** Something owns the keyboard (menus included). Reach lines and popovers do not. */
export const keyboardTaken = (): boolean => stack.some((l) => MODAL.has(l.kind));

export function useLayer(open: boolean, kind: LayerKind, close: () => void): void {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!open) return;
    return pushLayer(kind, () => ref.current());
  }, [open, kind]);
}

/** True while a panel, sheet, dialog or menu is up. Games pause on it. */
export function useOverlayOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    keyboardTaken,
    () => false,
  );
}

/** Tests only. */
export function __resetLayers() {
  stack = [];
  emit();
}
