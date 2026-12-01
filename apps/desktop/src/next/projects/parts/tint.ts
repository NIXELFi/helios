import type { CSSProperties } from "react";
import type { TaskBorderProperty, TaskColorProperty, TaskPriority, TaskRow, TaskStatus } from "@helios/pm-ui";
import { faceFill, subteamColor } from "../../kit";

/**
 * Colour by a property, in the new look's own palette. The meaning is Classic's
 * (grey not started, blue in progress, amber needs review, red blocked, green
 * done; low to critical the same way), the values are the tokens every other
 * screen uses, so a status reads the same on a pill, a chip, a bar and a chart.
 */
export const STATUS_TONE: Record<TaskStatus, string> = {
  not_started: "var(--nx-glyph)",
  in_progress: "var(--nx-tr-speed)",
  needs_review: "var(--nx-tr-tps)",
  blocked: "var(--nx-red)",
  done: "var(--nx-ok)",
};
export const PRIORITY_TONE: Record<TaskPriority, string> = {
  low: "var(--nx-glyph)",
  medium: "var(--nx-tr-speed)",
  high: "var(--nx-tr-tps)",
  critical: "var(--nx-red)",
};
/** One tone a type, the same as on its pill (the stylesheet holds the same table for `data-type`). */
export const TYPE_TONE: Record<string, string> = {
  part: "var(--nx-tr-speed)", assembly: "var(--nx-tr-tps)", simulation: "var(--nx-ok)", drawing: "var(--nx-tr-damper)", analysis: "var(--nx-loss)",
  test: "var(--nx-tr-brake)", mfg_laser: "var(--nx-tr-lat)", mfg_machine: "var(--nx-tr-oil)", mfg_weld: "var(--nx-tr-rpm)", general: "var(--nx-tr-steer)",
};
/** A person's colour is the one their face has everywhere else. */
export const ownerTone = (name: string | null | undefined): string => (name ? faceFill(name) : "var(--nx-glyph)");

export function toneOf(task: TaskRow, by: TaskColorProperty): string {
  switch (by) {
    case "status":
      return STATUS_TONE[task.status];
    case "priority":
      return PRIORITY_TONE[task.priority];
    case "subteam":
      return subteamColor(task.subteam?.code, "solid");
    case "owner":
      return ownerTone(task.owner?.name ?? null);
  }
}

export interface Tones {
  /** What fills the mark, as a tint of this colour. */
  tone: string;
  /** What outlines it, or nothing. */
  edge: string | null;
}

/**
 * Fill and outline for a task mark (calendar chip, span, Gantt bar, graph box).
 * Classic's two special cases for a done task stay: with fill by status and
 * outline by priority the outline goes, and with fill by priority and outline
 * by status the fill goes neutral, so finished work never shouts.
 */
export function tones(task: TaskRow, body: TaskColorProperty, border: TaskBorderProperty): Tones {
  const done = task.status === "done";
  const edgeBy: TaskBorderProperty = body === "status" && border === "priority" && done ? "none" : border;
  const quiet = body === "priority" && border === "status" && done;
  return { tone: quiet ? "var(--nx-glyph)" : toneOf(task, body), edge: edgeBy === "none" ? null : toneOf(task, edgeBy) };
}

/** The same, as the two custom properties the stylesheet mixes into a tint and an outline. */
export const toneStyle = (t: Tones): CSSProperties => ({ "--tone": t.tone, "--edge": t.edge ?? "transparent" }) as CSSProperties;
