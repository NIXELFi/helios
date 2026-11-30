import { useCallback, useSyncExternalStore } from "react";
import type { ShellPlace } from "../../shell/useShellServices";
import { readStored, writeStored } from "../kit/store";

/**
 * Back and Forward for the whole window. An entry is a module and where in it:
 * a plain JSON value the module defines (a folder and a file, a view and a task).
 */
export interface NavEntry {
  module: ShellPlace;
  place: unknown;
}

const LIMIT = 100;
const KEY = "helios.next.place.";

export interface NavState {
  entries: readonly NavEntry[];
  at: number;
}

export function createNav(load: (m: ShellPlace) => unknown = (m) => readStored<unknown>(KEY + m, null), save: (m: ShellPlace, p: unknown) => void = (m, p) => writeStored(KEY + m, p)) {
  let state: NavState = { entries: [], at: -1 };
  const last = new Map<ShellPlace, unknown>();
  /** Modules whose place came from storage and was not touched yet this session. */
  const cold = new Set<ShellPlace>();
  const subs = new Set<() => void>();
  const emit = () => {
    for (const s of subs) s();
  };
  const placeOf = (m: ShellPlace): unknown => {
    if (!last.has(m)) {
      const p = load(m);
      last.set(m, p);
      if (p !== null && p !== undefined) cold.add(m);
    }
    return last.get(m) ?? null;
  };
  const remember = (m: ShellPlace, p: unknown) => {
    last.set(m, p);
    cold.delete(m);
    save(m, p);
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  return {
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    get: () => state,
    current: (): NavEntry | undefined => state.entries[state.at],
    placeOf,
    isCold: (m: ShellPlace) => cold.has(m),
    /** A module that is not on screen changes its own place. The window does not move. */
    settle(module: ShellPlace, place: unknown) {
      remember(module, place);
      emit();
    },
    /** Go there. No place: the module's last one. */
    go(module: ShellPlace, place?: unknown, opts: { replace?: boolean } = {}) {
      const p = place === undefined ? placeOf(module) : place;
      if (place !== undefined) remember(module, place);
      const cur = state.entries[state.at];
      if (cur && cur.module === module && same(cur.place, p)) {
        if (place !== undefined) emit();
        return;
      }
      const head = state.entries.slice(0, opts.replace && cur ? state.at : state.at + 1);
      const entries = [...head, { module, place: p }].slice(-LIMIT);
      state = { entries, at: entries.length - 1 };
      emit();
    },
    back(): NavEntry | null {
      if (state.at <= 0) return null;
      state = { ...state, at: state.at - 1 };
      const e = state.entries[state.at]!;
      remember(e.module, e.place);
      emit();
      return e;
    },
    forward(): NavEntry | null {
      if (state.at >= state.entries.length - 1) return null;
      state = { ...state, at: state.at + 1 };
      const e = state.entries[state.at]!;
      remember(e.module, e.place);
      emit();
      return e;
    },
  };
}
export type Nav = ReturnType<typeof createNav>;

export const nav = createNav();

export const useNavState = (): NavState => useSyncExternalStore(nav.subscribe, nav.get, nav.get);

/**
 * Where this module is. Restored across launches; `cold` until the person goes
 * somewhere by hand (a restored selection arms nothing).
 */
export function useModulePlace<P>(module: ShellPlace, initial: P): [place: P, go: (next: P, opts?: { replace?: boolean }) => void, cold: boolean] {
  const p = useSyncExternalStore(nav.subscribe, () => nav.placeOf(module), () => null) as P | null;
  const go = useCallback(
    (next: P, opts?: { replace?: boolean }) => {
      // A hidden module may settle its own place without moving the window.
      if (nav.current()?.module !== module) return nav.settle(module, next);
      nav.go(module, next, opts);
    },
    [module],
  );
  return [p ?? initial, go, nav.isCold(module)];
}
