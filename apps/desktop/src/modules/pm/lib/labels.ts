import type { MilestoneType, TaskPriority, TaskStatus, TaskType } from "@helios/pm-ui";

// The words for what the schema stores. One place (the classic views carry eight
// copies of some of these; they keep theirs until they go).

export const STATUS_WORD: Record<TaskStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  needs_review: "Needs review",
  blocked: "Blocked",
  done: "Done",
};
export const PRIORITY_WORD: Record<TaskPriority, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
/** Most urgent first. */
export const PRIORITY_ORDER: readonly TaskPriority[] = ["critical", "high", "medium", "low"];
export const STATUS_ORDER: readonly TaskStatus[] = ["not_started", "in_progress", "needs_review", "blocked", "done"];
export const TYPE_WORD: Record<TaskType, string> = {
  part: "Part",
  drawing: "Drawing",
  simulation: "Simulation",
  assembly: "Assembly",
  analysis: "Analysis",
  test: "Test",
  general: "General",
  mfg_laser: "Laser cutting",
  mfg_machine: "Machining",
  mfg_weld: "Welding",
};
export const TYPE_ORDER: readonly TaskType[] = ["part", "drawing", "simulation", "assembly", "analysis", "test", "general", "mfg_laser", "mfg_machine", "mfg_weld"];
export const MILESTONE_WORD: Record<MilestoneType, string> = {
  design_review: "Design review",
  integration: "Integration",
  validation: "Validation",
  gate: "Gate",
  comp_event: "Competition",
};
export const RECURRENCE_WORD = { none: "Once", daily: "Every day", weekly: "Every week", monthly: "Every month" } as const;
