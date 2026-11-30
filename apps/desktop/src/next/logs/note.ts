/* One line at the foot of the traces: what happened, and Undo where it can go back. */
import { useSyncExternalStore } from "react";
import { did } from "./model";
import { announce } from "../kit/scope";

export interface LogsNote { text: string; tone: "plain" | "error"; path?: string }
let cur: LogsNote | null = null;
const subs = new Set<() => void>();
const put = (n: LogsNote | null) => {
  cur = n;
  if (n) announce(n.text);
  // Nothing to undo, nothing to show and nothing wrong: it leaves by itself, as everywhere.
  if (n && n.tone === "plain" && !n.path) setTimeout(() => cur === n && put(null), 9000);
  for (const s of [...subs]) s();
};
export const notes = {
  say: (text: string, path?: string) => put({ text, tone: "plain", path }),
  error: (text: string) => put({ text, tone: "error" }),
  undo: (text: string, undo: () => void) => {
    put(null);
    did(text, undo);
  },
  clear: () => put(null),
};
export const useLogsNote = (): LogsNote | null => useSyncExternalStore((cb) => {
  subs.add(cb);
  return () => void subs.delete(cb);
}, () => cur, () => null);
