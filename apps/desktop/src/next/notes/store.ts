import { useSyncExternalStore } from "react";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import type { SearchIndex } from "../../modules/amethyst/data/searchIndex";
import { layIslands, type Islands } from "./graphLayout";
import { teamOf } from "./words";
import { NO_SUBTEAM, buildGraph, graphSpacing, stepGraph, type GraphModel } from "../../modules/amethyst/data/graph";
import { readStored, writeStored } from "../kit";

/** The one reading of the notes folder, for the reader and for Search. */
export interface NotesState {
  root: string | null;
  vault: KbVault | null;
  index: SearchIndex | null;
  loading: boolean;
  error: string | null;
  readAt: Date | null;
  reload: () => void;
  pick: () => Promise<string | null>;
  clear: () => void;
}
const EMPTY: NotesState = { root: null, vault: null, index: null, loading: true, error: null, readAt: null, reload: () => {}, pick: async () => null, clear: () => {} };
let state: NotesState = EMPTY;
const subs = new Set<() => void>();
export function publishNotes(next: NotesState): void {
  state = next;
  for (const s of subs) s();
}
export const notesState = (): NotesState => state;
export const useNotes = (): NotesState =>
  useSyncExternalStore((cb) => {
    subs.add(cb);
    return () => void subs.delete(cb);
  }, notesState, notesState);

/* ---------- read lately, pinned: this computer's own memory, by folder ---------- */

const RECENT = "helios.next.notes.recent";
const PINS = "helios.next.notes.pins";
type ByRoot = Record<string, string[]>;
let tick = 0;
const memSubs = new Set<() => void>();
const bump = () => {
  tick++;
  for (const s of memSubs) s();
};
const read = (key: string, root: string | null): string[] => (root ? (readStored<ByRoot>(key, {})[root] ?? []) : []);
const write = (key: string, root: string | null, ids: string[]) => {
  if (!root) return;
  writeStored(key, { ...readStored<ByRoot>(key, {}), [root]: ids });
  bump();
};
export function rememberRead(root: string | null, id: string): void {
  const was = read(RECENT, root);
  if (was[0] === id) return;
  write(RECENT, root, [id, ...was.filter((x) => x !== id)].slice(0, 24));
}
export function togglePin(root: string | null, id: string): void {
  const was = read(PINS, root);
  write(PINS, root, was.includes(id) ? was.filter((x) => x !== id) : [...was, id]);
}
export function useMemory(root: string | null): { recent: string[]; pins: string[] } {
  useSyncExternalStore((cb) => {
    memSubs.add(cb);
    return () => void memSubs.delete(cb);
  }, () => tick, () => 0);
  return { recent: read(RECENT, root), pins: read(PINS, root) };
}

/* ---------- the graph, settled once per reading ---------- */

export interface Settled {
  model: GraphModel;
  /** 1 fresh, below .05 at rest. */
  alpha: number;
  at?: (readonly [number, number] | null)[];
  /** Many notes: laid out as islands at once, and never moved. */
  islands?: Islands;
}
/** Up to this many, every note is shown by name and every link is drawn. */
export const FEW = 40;
/** The subteam a note is for; failing that the folder it is in. */
const islandOf = (n: KbNote): string => teamOf(n) ?? (n.dir.split("/")[0] || "Loose notes");
let settled: { notes: readonly KbNote[]; s: Settled } | null = null;
export function graphOf(vault: KbVault): Settled {
  if (settled?.notes !== vault.notes) {
    const model = buildGraph(vault.notes);
    // A re-read after an edit keeps every note where it was.
    const old = settled?.s;
    let kept = 0;
    if (old) {
      for (const n of model.nodes) {
        const i = old.model.index.get(n.id);
        if (i === undefined) continue;
        n.x = old.model.nodes[i]!.x;
        n.y = old.model.nodes[i]!.y;
        kept++;
      }
    }
    if (model.nodes.length > FEW) {
      const islands = layIslands(model, (i) => islandOf(vault.notes[i]!));
      if (islands.list.length > 2) {
        settled = { notes: vault.notes, s: { model, alpha: 0, islands } };
        return settled.s;
      }
    }
    settled = { notes: vault.notes, s: { model, alpha: kept > model.nodes.length * 0.9 ? Math.min(0.2, old!.alpha + 0.12) : 1 } };
  }
  return settled.s;
}
/** Subteams stand around a ring, each with its own notes; what belongs to no one sits in the middle. */
function anchors(s: Settled): (readonly [number, number] | null)[] {
  if (s.at) return s.at;
  const { nodes } = s.model;
  const teams = [...new Set(nodes.map((n) => n.subteam).filter((t) => t !== NO_SUBTEAM))].sort();
  const R = graphSpacing(nodes.length) * Math.sqrt(nodes.length) * 0.74;
  const ring = new Map(teams.map((t, i) => [t, [Math.cos((i / teams.length) * Math.PI * 2 - Math.PI / 2) * R, Math.sin((i / teams.length) * Math.PI * 2 - Math.PI / 2) * R * 0.86] as const]));
  s.at = nodes.map((n) => (teams.length > 2 ? (ring.get(n.subteam) ?? ([0, 0] as const)) : null));
  if (s.alpha === 1)
    nodes.forEach((n, i) => {
      const t = s.at![i];
      if (!t) return;
      n.x = t[0] + n.x * 0.16;
      n.y = t[1] + n.y * 0.16;
    });
  return s.at;
}
/** Work on the layout for at most `ms`. True when it is at rest. */
export function settle(s: Settled, ms: number): boolean {
  if (s.alpha <= 0.05) return true;
  const k = graphSpacing(s.model.nodes.length) * 0.5;
  const at = anchors(s);
  const end = performance.now() + ms;
  while (s.alpha > 0.05 && performance.now() < end) {
    stepGraph(s.model, k, s.alpha);
    s.model.nodes.forEach((n, i) => {
      const t = at[i];
      if (!t) return;
      const pull = n.subteam === NO_SUBTEAM ? 0.03 : 0.1;
      n.x += (t[0] - n.x) * pull * s.alpha;
      n.y += (t[1] - n.y) * pull * s.alpha;
    });
    s.alpha *= 0.985;
  }
  return s.alpha <= 0.05;
}
