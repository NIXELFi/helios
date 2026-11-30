export type ViewId = "timeline" | "list" | "board" | "calendar" | "progress" | "team" | "graph";
export type ScopeKind = "mine" | "subteam" | "car" | "late";

/** Where Projects is. Plain JSON: it is a Back entry and is restored across launches. */
export interface PmPlace {
  scope?: ScopeKind;
  /** With `scope: "subteam"`. */
  subteamId?: string;
  view?: ViewId;
  /** The selected task. */
  task?: string | null;
  /** Asked for by another module: opens the New task sheet, then is dropped. */
  create?: { title?: string; subteamId?: string; due?: string } | null;
}

export type Scope = { kind: "mine" } | { kind: "late" } | { kind: "car" } | { kind: "subteam"; id: string };
export const scopeKeyOf = (s: Scope): string => (s.kind === "subteam" ? `subteam:${s.id}` : s.kind);

export const WORK_VIEWS = ["timeline", "list", "board", "calendar"] as const;
export const isWorkView = (v: ViewId): v is (typeof WORK_VIEWS)[number] => (WORK_VIEWS as readonly string[]).includes(v);
