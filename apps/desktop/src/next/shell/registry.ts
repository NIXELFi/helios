import type { ComponentType, LazyExoticComponent, ReactNode } from "react";
import type { ShellPlace } from "../../shell/useShellServices";
import type { OverlaySlots, SlotProps } from "../../shell/ShellOverlays";

/**
 * How a new module joins. Put `next/<folder>/module.tsx` with
 * `export const module: NextModule` (default export also works). Nothing in the
 * shell needs an edit: every `module.tsx` is found at build time.
 *
 * Until a folder registers a place, the shipped module is hosted in the inset.
 */
export interface NextModule {
  /** The place this draws. Same ids as the shipped modules, plus `today`. Leave out for slots only. */
  id?: ShellPlace;
  /** `lazy(() => import("./View"))`. Mounted on first visit, kept mounted, hidden when elsewhere. */
  component?: LazyExoticComponent<ComponentType> | ComponentType;
  /**
   * Mounted once, above every module, always in the tree, in this order of
   * `rank` (low is outermost). Must render children immediately and do no work
   * until `enabled` (signed in, has access) and, if it is heavy, `visited`.
   */
  Provider?: ComponentType<ProviderProps>;
  rank?: number;
  /** Dialogs and pages drawn the new way. */
  slots?: NextSlots;
}

export interface ProviderProps {
  /** Signed in and let in. False on sign out: drop everything. */
  enabled: boolean;
  /** Places opened so far in this window. */
  visited: ReadonlySet<ShellPlace>;
  /** The place on screen. */
  active: ShellPlace;
  children: ReactNode;
}

export interface NextSlots extends OverlaySlots {
  /** The waiting page for an account with no role. */
  noAccess?: ComponentType;
  /** Help, opened by F1. */
  help?: ComponentType<SlotProps>;
}

type Loaded = { module?: NextModule; default?: NextModule };

const found = import.meta.glob<Loaded>(["../*/module.tsx", "../*/module.ts"], { eager: true });

export function readModules(files: Record<string, Loaded>): { places: Map<ShellPlace, NextModule>; providers: ComponentType<ProviderProps>[]; slots: NextSlots } {
  const places = new Map<ShellPlace, NextModule>();
  const withProvider: NextModule[] = [];
  let slots: NextSlots = {};
  for (const path of Object.keys(files).sort()) {
    const m = files[path]!.module ?? files[path]!.default;
    if (!m) continue;
    if (m.id && m.component) {
      if (places.has(m.id)) console.error(`next: two modules draw ${m.id}, keeping the first (${path} ignored)`);
      else places.set(m.id, m);
    }
    if (m.Provider) withProvider.push(m);
    if (m.slots) slots = { ...slots, ...m.slots };
  }
  withProvider.sort((a, b) => (a.rank ?? 50) - (b.rank ?? 50));
  return { places, providers: withProvider.map((m) => m.Provider!), slots };
}

export const registry = readModules(found);
