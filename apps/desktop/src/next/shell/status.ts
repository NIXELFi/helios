import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import type { TablerIcon } from "@tabler/icons-react";

function makeStore<T>(initial: T) {
  let v = initial;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(next: T) {
      if (Object.is(next, v)) return;
      v = next;
      for (const s of subs) s();
    },
    use: (): T =>
      useSyncExternalStore(
        (cb) => {
          subs.add(cb);
          return () => void subs.delete(cb);
        },
        () => v,
        () => v,
      ),
  };
}

/* ---------- sync: the Vault owner publishes, the toolbar draws ---------- */

export type SyncState =
  | { kind: "idle"; at: Date | null }
  | { kind: "moving"; done: number; total: number; text?: string }
  | { kind: "paused"; reason: string }
  | { kind: "offline"; since: Date | null }
  | { kind: "asking" }
  | { kind: "problem"; text: string };

export interface SyncStatus {
  state: SyncState;
  /** The popover's body: the transfer, Pause, Cancel, the mode, notices. */
  panel?: (close: () => void) => ReactNode;
  /** Draw a dot: something in the panel needs the person. */
  attention?: boolean;
}

const sync = makeStore<SyncStatus | null>(null);
export const useSyncStatus = sync.use;
/** Publish while mounted. Null hides the button: the app does not know. */
export function usePublishSync(status: SyncStatus | null): void {
  useEffect(() => {
    sync.set(status);
  }, [status]);
  useEffect(() => () => sync.set(null), []);
}

/* ---------- notices: the bell ---------- */

export interface Notice {
  id: string;
  text: string;
  detail?: string;
  at?: Date | null;
  person?: string | null;
  picture?: ReactNode;
  unread: boolean;
  open?: () => void;
  /** Marks this one read, when its source can do one alone. Opening it does. */
  read?: () => void;
  action?: { label: string; run: () => void };
}
export interface NoticeSource {
  id: string;
  label: string;
  notices: readonly Notice[];
  /** Known but not listed here (Agora counts, for example). */
  more?: { text: string; open: () => void } | null;
  markRead?: () => void;
  /** `On this computer`. */
  scope?: string;
}

const notices = makeStore<readonly NoticeSource[]>([]);
export const useNoticeSources = notices.use;
export function usePublishNotices(source: NoticeSource | null): void {
  useEffect(() => {
    if (!source) return;
    notices.set([...notices.get().filter((s) => s.id !== source.id), source]);
  }, [source]);
  const id = source?.id;
  useEffect(() => {
    if (!id) return;
    return () => notices.set(notices.get().filter((s) => s.id !== id));
  }, [id]);
}

/* ---------- rows under Tools ---------- */

export interface ToolRow {
  id: string;
  label: string;
  icon?: TablerIcon;
  /** A dot: an update is ready. */
  dot?: boolean;
  current?: boolean;
  /** Dragged above Tools by the person. */
  pinned?: boolean;
  open: () => void;
  menu?: () => import("../kit/float").MenuItem[];
}
const tools = makeStore<readonly ToolRow[]>([]);
export const useToolRows = tools.use;
export function usePublishTools(rows: readonly ToolRow[]): void {
  useEffect(() => {
    tools.set(rows);
  }, [rows]);
  useEffect(() => () => tools.set([]), []);
}

/* ---------- files opened from outside ---------- */

let queue: string[] = [];
const openers = new Set<(paths: string[]) => void>();
export function pushOpenFiles(paths: string[]): void {
  if (!paths.length) return;
  if (openers.size) for (const o of openers) o(paths);
  else queue.push(...paths);
}
/** Logs drains this on mount and listens after. */
export function useOpenFiles(onPaths: (paths: string[]) => void): void {
  useEffect(() => {
    openers.add(onPaths);
    if (queue.length) {
      const q = queue;
      queue = [];
      onPaths(q);
    }
    return () => void openers.delete(onPaths);
  }, [onPaths]);
}

/* ---------- sidebar ---------- */

const sidebarAsk = makeStore<ReadonlySet<string>>(new Set());
export const useSidebarAsk = sidebarAsk.use;
/** Logs at 1280 x 720 wants the width. The person can still bring the sidebar back. */
export function useWantsWidth(key: string, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    sidebarAsk.set(new Set([...sidebarAsk.get(), key]));
    return () => {
      const n = new Set(sidebarAsk.get());
      n.delete(key);
      sidebarAsk.set(n);
    };
  }, [key, on]);
}
