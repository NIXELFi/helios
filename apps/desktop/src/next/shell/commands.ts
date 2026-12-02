import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { TablerIcon } from "@tabler/icons-react";
import type { ShellPlace } from "../../shell/useShellServices";

/** Something Search can do. A command that reaches people opens its line at the object; it never acts in the panel. */
export interface Command {
  id: string;
  title: string;
  /** Other words people type. */
  also?: string;
  keys?: string;
  icon?: TablerIcon;
  /** Small fact after the title: the file it would act on. */
  fact?: string;
  why?: string | null;
  run: () => void;
  /** Where it belongs. Commands of the module on screen come first. */
  module?: ShellPlace;
  /** Found by its name only: not offered before something was typed. */
  quiet?: boolean;
}

export interface SearchHit {
  id: string;
  /** `file`, `task`, `person`, `note`, `purchase`, `run`, `place`, `help`... Groups show only past one kind. */
  kind: string;
  title: string;
  /** One ink 2 fact. */
  fact?: string;
  /** 28 by 22. */
  picture?: ReactNode;
  /** Drawn at the right, 320 wide, when this hit has the keyboard. */
  preview?: () => ReactNode;
  open: () => void;
  /** A file that can be dragged out of Helios. */
  drag?: { draggable?: true; onDragStart?: (e: import("react").DragEvent) => void };
  /** Bigger is better. Use `matchScore`. */
  score: number;
}

export interface SearchSource {
  id: string;
  /** Group heading, such as `Files`. */
  label: string;
  /** Runs on every keystroke (80 ms after the last). Must stay under 30 ms or be async and honor `signal`. */
  search: (query: string, signal: AbortSignal) => SearchHit[] | Promise<SearchHit[]>;
  /** Says what it covered, such as `On this computer only`. */
  scope?: string;
  /** What is not there yet, in a list's words: `tasks and people`. The panel says so, and asks again when it is. */
  reading?: string | null;
}

function makeRegistry<T extends { id: string }>() {
  let list: readonly T[] = [];
  const subs = new Set<() => void>();
  return {
    put(items: readonly T[]) {
      list = [...list, ...items];
      for (const s of subs) s();
      return () => {
        list = list.filter((x) => !items.includes(x));
        for (const s of subs) s();
      };
    },
    get: () => list,
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
  };
}

const commands = makeRegistry<Command>();
const sources = makeRegistry<SearchSource>();

const EMPTY: readonly never[] = [];
export const useCommandList = () => useSyncExternalStore(commands.subscribe, commands.get, () => EMPTY as readonly Command[]);
export const useSearchSources = () => useSyncExternalStore(sources.subscribe, sources.get, () => EMPTY as readonly SearchSource[]);

/** Register while mounted. `deps` is what titles, reasons and presence depend on; `run` is always the latest. */
export function useCommands(make: () => readonly (Command | null | false | undefined)[], deps: readonly unknown[]): void {
  const latest = useRef(make);
  latest.current = make;
  useEffect(() => {
    const items = make().filter((c): c is Command => !!c);
    return commands.put(items.map((c) => ({ ...c, run: () => (latest.current().find((x): x is Command => !!x && x.id === c.id) ?? c).run() })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function useSearchSource(source: SearchSource | null): void {
  const latest = useRef(source);
  latest.current = source;
  const id = source?.id;
  const reading = source?.reading ?? null;
  useEffect(() => {
    if (!id) return;
    return sources.put([{
      id,
      reading,
      get label() { return latest.current?.label ?? ""; },
      get scope() { return latest.current?.scope; },
      search: (q, signal) => latest.current?.search(q, signal) ?? [],
    }]);
  }, [id, reading]);
}

const norm = (s: string) => s.toLowerCase().replace(/[_\-./\\]+/g, " ");

/**
 * Every word of the query must start a word of the text (or be inside it, for
 * less). 0 is no match. `caliper front` finds `caliper_bracket_front.SLDPRT`.
 */
export function matchScore(query: string, text: string): number {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const t = norm(text);
  if (t === words.join(" ")) return 1000;
  let score = t.startsWith(words.join(" ")) ? 200 : 0;
  let last = -1;
  for (const w of words) {
    let i = t.startsWith(w) ? 0 : t.indexOf(" " + w);
    if (i >= 0) {
      score += 60;
      if (i > 0) i += 1;
    } else {
      i = t.indexOf(w);
      if (i < 0 || w.length < 2) return 0;
      score += 20;
    }
    if (i > last) score += 5;
    last = i;
  }
  return score + Math.max(0, 40 - t.length / 4);
}
