import { createContext, useContext } from "react";
import type { ShellPlace, ShellServices } from "../../shell/useShellServices";

export interface ShellSlotsEls {
  where: HTMLElement | null;
  how: HTMLElement | null;
  commands: HTMLElement | null;
  inspector: HTMLElement | null;
  places: HTMLElement | null;
}

export interface NextShell {
  /** Auth, gates, presence, updater, prefs: everything the window owns. */
  s: ShellServices;
  /** Go to a module, and to a place in it. No place: where it was. */
  open: (module: ShellPlace, place?: unknown) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
  openSearch: (query?: string) => void;
  /** At its front page, or at one page: a wiki slug or `start marks checkout two plan run buy away my-reports`. */
  openHelp: (page?: string) => void;
  toggleSidebar: () => void;
  sidebarShown: boolean;
}

export const ShellContext = createContext<NextShell | null>(null);
export const SlotsContext = createContext<ShellSlotsEls>({ where: null, how: null, commands: null, inspector: null, places: null });

export function useShell(): NextShell {
  const c = useContext(ShellContext);
  if (!c) throw new Error("useShell outside the next frame");
  return c;
}
