"use client";

import type {
  Milestone,
  MilestoneType,
  Subteam,
  TaskColorProperty,
  TaskRow,
} from "@helios/pm-ui";
import {
  TASK_COLOR_PROPERTY_LABEL,
  TASK_TYPE_SHORT,
  colorForTask,
  computeCriticalPath,
  hexToRgba,
  resolveMarkerColors,
} from "@helios/pm-ui";
import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  format,
  isFirstDayOfMonth,
  parseISO,
  startOfDay,
} from "date-fns";
import {
  IconChevronDown,
  IconChevronUp,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconMinus,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ViewHeader } from "@pm/components/ViewHeader";
import { PrimaryOnlyToggle } from "@pm/components/PrimaryOnlyToggle";
import { askBefore } from "@pm/lib/ask";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { CreateTaskDialog } from "@pm/components/CreateTaskDialog";
import { GanttLegend } from "@pm/components/GanttLegend";
import { MilestoneDialog } from "@pm/components/MilestoneDialog";
import { TaskPeekCard } from "@pm/components/TaskPeekCard";
import { Select } from "@pm/components/ui/Select";
import { isManufacturingType } from "@pm/lib/filters";
import {
  SORT_LABEL,
  moveInGroup,
  recallManualOrder,
  rememberManualOrder,
  taskComparator,
  type GanttSort,
} from "@pm/lib/ganttOrder";
import {
  recallGanttSettings,
  rememberGanttSettings,
} from "@pm/lib/ganttSettings";
import {
  scopeTasksToSubteam,
  usePmStore,
  type CrossTeamRelation,
} from "@pm/lib/pmStore";
import { useCanEditMilestones } from "@pm/lib/useCanEditMilestones";
import { hasScrollMemory, useScrollMemory } from "@pm/lib/useScrollMemory";
import { isPlausibleIsoDate } from "@pm/lib/plausibleDate";

import { tc } from "@helios/ui";
// ~10 years of days. The timeline is one DOM node per day (header + weekend
// shading), so this bounds the view no matter what the data says.
const MAX_TIMELINE_DAYS = 3660;

/** "N hidden with an invalid date (Title: 0202-08-18; ...) · ", or "". */
function invalidDateNote(tasks: TaskRow[]): string {
  if (tasks.length === 0) return "";
  const named = tasks
    .slice(0, 3)
    .map((t) => {
      const bad = [t.start_date, t.due_date].filter((d) => d && !isPlausibleIsoDate(d));
      return `${t.title}: ${bad.join(", ")}`;
    })
    .join("; ");
  const more = tasks.length > 3 ? `; +${tasks.length - 3} more` : "";
  return `${tasks.length} hidden with an invalid date (${named}${more}) · `;
}

const MILESTONE_TYPE_LABEL: Record<MilestoneType, string> = {
  design_review: "Design review",
  integration: "Integration",
  validation: "Validation",
  gate: "Gate",
  comp_event: "Competition",
};

// Frozen task-name column width; also offsets the first-open scroll to today.
const LABEL_COLUMN_WIDTH = 224;

// Default zoom levels — overridden by component state at runtime.
const DEFAULT_DAY_WIDTH = 14;
const DEFAULT_ROW_HEIGHT = 32;
const DAY_BOUNDS = { min: 4, max: 48 } as const;
const ROW_BOUNDS = { min: 20, max: 60 } as const;
const SUBSYSTEM_HEADER_HEIGHT = 24;

// Default bars read as translucent "glass": the resolved property color is laid
// down at this alpha behind a backdrop blur, with the light text color on top.
// Raised from 0.18 so the status/property color reads clearly while keeping the
// glass feel.
const GLASS_ALPHA = 0.4;

// The four task properties a bar's background / outline can be colored by.
const COLOR_PROPERTY_OPTIONS: Array<{ value: TaskColorProperty; label: string }> = (
  ["status", "priority", "subteam", "owner"] as TaskColorProperty[]
).map((p) => ({ value: p, label: TASK_COLOR_PROPERTY_LABEL[p] }));

// Bar/label font scales with row height so text stays proportional as rows grow
// or shrink; clamped to stay legible at the minimum row height.
function barFontPx(rowHeight: number): number {
  return Math.min(16, Math.max(9, Math.round(rowHeight * 0.34)));
}

// Canvas-backed text metrics so Gantt card sizing matches real word-wrapping:
// words wrap only at spaces (NEVER mid-word). A single word that's wider than the
// card would otherwise overflow/clip, so we also measure the widest word and let
// the card grow wide enough to fit it.
let measureCtx: CanvasRenderingContext2D | null = null;
let measureFontFamily = "";
let measureReady = false;
function ensureMeasure(fontSizePx: number): CanvasRenderingContext2D | null {
  if (!measureReady && typeof document !== "undefined") {
    measureReady = true;
    measureCtx = document.createElement("canvas").getContext("2d");
    try {
      measureFontFamily = getComputedStyle(document.body).fontFamily || "sans-serif";
    } catch {
      measureFontFamily = "sans-serif";
    }
  }
  if (measureCtx) measureCtx.font = `500 ${fontSizePx}px ${measureFontFamily}`;
  return measureCtx;
}
// Widest single word in px (the minimum line width needed to avoid a mid-word clip).
function widestWordPx(text: string, fontSizePx: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const ctx = ensureMeasure(fontSizePx);
  if (!ctx) {
    let chars = 0;
    for (const w of words) chars = Math.max(chars, w.length);
    return chars * fontSizePx * 0.6;
  }
  let max = 0;
  for (const w of words) max = Math.max(max, ctx.measureText(w).width);
  return max;
}
// How many lines `text` wraps to in a `maxWidth`-px line at this font size.
function wrappedLineCount(text: string, maxWidth: number, fontSizePx: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  if (maxWidth <= 0) return words.length;
  const ctx = ensureMeasure(fontSizePx);
  if (!ctx) {
    const perLine = Math.max(1, Math.floor(maxWidth / (fontSizePx * 0.58)));
    return Math.max(1, Math.ceil(text.length / perLine));
  }
  let lines = 1;
  let cur = "";
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (cur === "" || ctx.measureText(test).width <= maxWidth) {
      cur = test;
    } else {
      lines++;
      cur = w;
    }
  }
  return lines;
}

interface BarLayout {
  task: TaskRow;
  relation: CrossTeamRelation;
  rowIndex: number;
  startDayIndex: number;
  widthDays: number;
}

export interface GanttViewClientProps {
  teamSlug?: string | null;
  manufacturingOnly?: boolean;
}

export function GanttViewClient({ teamSlug = null, manufacturingOnly = false }: GanttViewClientProps) {
  const scrollKey = `gantt${manufacturingOnly ? "-mfg" : ""}:${teamSlug ?? "__project__"}`;
  const scrollMemRef = useScrollMemory(scrollKey);
  const scrollNodeRef = useRef<HTMLDivElement | null>(null);
  // Scope key we've already placed the first-open position for (one-shot per scope).
  const initialScrollFor = useRef<string | null>(null);
  const tasks = usePmStore((s) => s.tasks);
  const subteams = usePmStore((s) => s.subteams);
  const milestones = usePmStore((s) => s.milestones);
  const deps = usePmStore((s) => s.dependencies);
  const subsystems = usePmStore((s) => s.subsystems);
  const users = usePmStore((s) => s.users);
  const projectId = usePmStore((s) => s.projectId);
  const selectTask = usePmStore((s) => s.selectTask);
  const addTask = usePmStore((s) => s.addTask);
  const addMilestone = usePmStore((s) => s.addMilestone);
  const updateMilestone = usePmStore((s) => s.updateMilestone);
  const deleteMilestone = usePmStore((s) => s.deleteMilestone);
  const canEditMilestones = useCanEditMilestones();

  const currentTeam = teamSlug ? subteams.find((s) => s.slug === teamSlug) ?? null : null;
  const [primaryOnly, setPrimaryOnly] = usePrimaryOnly();

  const scopedRows = useMemo(() => {
    if (!currentTeam) {
      return tasks.map((task) => ({
        task,
        relation: "owned" as CrossTeamRelation,
        bridgeTaskIds: [] as string[],
      }));
    }
    return scopeTasksToSubteam(tasks, deps, currentTeam.id, primaryOnly);
  }, [tasks, deps, currentTeam, primaryOnly]);

  const relationByTaskId = useMemo(() => {
    const m = new Map<string, CrossTeamRelation>();
    for (const r of scopedRows) m.set(r.task.id, r.relation);
    return m;
  }, [scopedRows]);

  const visibleTasks = useMemo(() => {
    const rows = scopedRows.map((r) => r.task);
    return manufacturingOnly ? rows.filter((t) => isManufacturingType(t.type)) : rows;
  }, [scopedRows, manufacturingOnly]);

  const [showCriticalOnly, setShowCriticalOnly] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [hiddenCursors, setHiddenCursors] = useState<Set<string>>(new Set());
  const [cursorMenuOpen, setCursorMenuOpen] = useState(false);
  // Milestone create/edit dialog (leads and admins). `null` milestone = create mode.
  const [milestoneDialogOpen, setMilestoneDialogOpen] = useState(false);
  const [editingMilestone, setEditingMilestone] = useState<Milestone | null>(null);
  const [dayWidth, setDayWidth] = useState(DEFAULT_DAY_WIDTH);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const barHeight = Math.max(10, rowHeight - 14);
  const barFont = barFontPx(rowHeight);
  const critical = useMemo(() => computeCriticalPath(tasks, deps), [tasks, deps]);

  // Task-detail peek popup (same pattern as CalendarViewClient): clicking a bar
  // opens a TaskPeekCard anchored at the click; "Open editor" escalates to the
  // full editor via selectTask.
  const [peek, setPeek] = useState<{ taskId: string; x: number; y: number } | null>(null);
  const peekTask = useMemo(
    () => (peek ? tasks.find((t) => t.id === peek.taskId) ?? null : null),
    [peek, tasks],
  );

  // Color-by-property settings, persisted per-scope (see ganttSettings.ts).
  const [colorSettings, setColorSettings] = useState(() => recallGanttSettings(teamSlug));
  const { bgProperty, outlineProperty, showDependencies, sort } = colorSettings;
  useEffect(() => {
    rememberGanttSettings(teamSlug, colorSettings);
  }, [teamSlug, colorSettings]);

  // The user's own row order for "Manual" sort, per project + scope (see
  // ganttOrder.ts). Only written on an explicit move, so switching project
  // never copies it over.
  const [manualOrder, setManualOrder] = useState(() => recallManualOrder(projectId, teamSlug));
  useEffect(() => {
    setManualOrder(recallManualOrder(projectId, teamSlug));
  }, [projectId, teamSlug]);
  const moveTask = useCallback(
    (groupIds: readonly string[], taskId: string, delta: -1 | 1) => {
      setManualOrder((prev) => {
        // Drop ids of tasks that no longer exist so the list can't grow forever.
        const live = new Set(tasks.map((t) => t.id));
        const next = moveInGroup(prev, groupIds, taskId, delta).filter((id) => live.has(id));
        rememberManualOrder(projectId, teamSlug, next);
        return next;
      });
    },
    [tasks, projectId, teamSlug],
  );

  function toggleCursor(id: string) {
    setHiddenCursors((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function bumpDayWidth(delta: number) {
    setDayWidth((v) => Math.min(DAY_BOUNDS.max, Math.max(DAY_BOUNDS.min, v + delta)));
  }
  function bumpRowHeight(delta: number) {
    setRowHeight((v) => Math.min(ROW_BOUNDS.max, Math.max(ROW_BOUNDS.min, v + delta)));
  }

  // ctrl+wheel / trackpad-pinch zoom. React's onWheel is registered passive, so
  // preventDefault() there is ignored and the browser zooms the whole webview
  // instead. Attach a NON-passive native listener via a callback ref so pinch
  // actually zooms the chart (day width; +shift = row height).
  const wheelCleanup = useRef<(() => void) | null>(null);
  const scrollRef = useCallback((node: HTMLDivElement | null) => {
    wheelCleanup.current?.();
    wheelCleanup.current = null;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return; // without ctrl, let normal scroll/pan happen
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1; // up/zoom-in
      if (e.shiftKey) setRowHeight((v) => Math.min(ROW_BOUNDS.max, Math.max(ROW_BOUNDS.min, v + dir * 2)));
      else setDayWidth((v) => Math.min(DAY_BOUNDS.max, Math.max(DAY_BOUNDS.min, v + dir * 2)));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    wheelCleanup.current = () => node.removeEventListener("wheel", onWheel);
  }, []);

  // The timeline renders DOM per day, so one typo'd year (0202-08-18) would
  // stretch it across centuries -- 666k header cells and 3+ GB of renderer
  // memory in the field. Chart only plausible dates; report the rest, even
  // when nothing else is left to chart.
  const invalidDateTasks = useMemo(
    () =>
      visibleTasks.filter(
        (t) =>
          (t.start_date != null && !isPlausibleIsoDate(t.start_date)) ||
          (t.due_date != null && !isPlausibleIsoDate(t.due_date)),
      ),
    [visibleTasks],
  );

  const layout = useMemo(() => {
    const invalidIds = new Set(invalidDateTasks.map((t) => t.id));
    const dates: Date[] = [];
    for (const t of visibleTasks) {
      if (invalidIds.has(t.id)) continue;
      if (t.start_date) dates.push(parseISO(t.start_date));
      if (t.due_date) dates.push(parseISO(t.due_date));
    }
    for (const m of milestones) {
      if (isPlausibleIsoDate(m.target_date)) dates.push(parseISO(m.target_date));
    }
    if (dates.length === 0) {
      return null;
    }
    let min = dates[0]!;
    let max = dates[0]!;
    for (const d of dates) {
      if (d < min) min = d;
      if (d > max) max = d;
    }
    const rangeStart = startOfDay(addDays(min, -2));
    let rangeEnd = startOfDay(addDays(max, 2));
    // Backstop: even plausible dates can span decades. Cap the per-day DOM.
    if (differenceInCalendarDays(rangeEnd, rangeStart) > MAX_TIMELINE_DAYS) {
      rangeEnd = addDays(rangeStart, MAX_TIMELINE_DAYS);
    }
    const days = eachDayOfInterval({ start: rangeStart, end: rangeEnd });

    // Group by subteam (in current scope), preserving the global subteam order.
    const teamOrder = subteams.map((s) => s.id);
    const groups = new Map<string, TaskRow[]>();
    for (const id of teamOrder) groups.set(id, []);
    for (const t of visibleTasks) {
      if (!t.start_date || !t.due_date || invalidIds.has(t.id)) continue;
      const arr = groups.get(t.subteam_id) ?? [];
      arr.push(t);
      groups.set(t.subteam_id, arr);
    }

    const compare = taskComparator(sort, critical, subsystems, manualOrder);
    const groupOrder = [...subteams];
    if (sort === "subteam_asc") groupOrder.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "subteam_desc") groupOrder.sort((a, b) => b.name.localeCompare(a.name));

    const orderedGroups: Array<{ subteam: Subteam; tasks: TaskRow[] }> = [];
    for (const s of groupOrder) {
      const ts = groups.get(s.id) ?? [];
      if (ts.length > 0) orderedGroups.push({ subteam: s, tasks: [...ts].sort(compare) });
    }

    const bars: BarLayout[] = [];
    let rowIndex = 0;
    const groupSpans: Array<{
      subteam: Subteam;
      headerRow: number;
      taskRows: number;
      taskIds: string[];
    }> = [];

    for (const g of orderedGroups) {
      groupSpans.push({
        subteam: g.subteam,
        headerRow: rowIndex,
        taskRows: g.tasks.length,
        taskIds: g.tasks.map((t) => t.id),
      });
      rowIndex += 1;
      for (const t of g.tasks) {
        const start = parseISO(t.start_date!);
        const end = parseISO(t.due_date!);
        const startDayIndex = differenceInCalendarDays(start, rangeStart);
        const widthDays = Math.max(1, differenceInCalendarDays(end, start) + 1);
        const relation = relationByTaskId.get(t.id) ?? "owned";
        bars.push({ task: t, relation, rowIndex, startDayIndex, widthDays });
        rowIndex += 1;
      }
    }
    const totalRows = rowIndex;

    return { days, totalDays: days.length, totalRows, bars, groupSpans, rangeStart };
  }, [
    visibleTasks,
    invalidDateTasks,
    milestones,
    subteams,
    relationByTaskId,
    sort,
    critical,
    subsystems,
    manualOrder,
  ]);

  // First open of a scope lands on TODAY, not the start of the range (report
  // 2026-09-24, Daniel Germaine: the chart opened at the project's first date and
  // you had to scroll weeks to find now). A scope visited earlier this session
  // keeps its remembered position instead (useScrollMemory restores it). Today
  // sits a quarter of the way in so a little recent history stays visible.
  useEffect(() => {
    const node = scrollNodeRef.current;
    if (!node || !layout || initialScrollFor.current === scrollKey) return;
    initialScrollFor.current = scrollKey;
    if (hasScrollMemory(scrollKey)) return;
    const tx = differenceInCalendarDays(startOfDay(new Date()), layout.rangeStart) * dayWidth;
    const timelineViewport = node.clientWidth - LABEL_COLUMN_WIDTH;
    node.scrollLeft = Math.max(0, tx - timelineViewport * 0.25);
  }, [layout, scrollKey, dayWidth]);

  if (!layout) {
    return (
      <>
        <ViewHeader
          title={currentTeam ? `${currentTeam.name} · Gantt` : "Gantt"}
          description={invalidDateNote(invalidDateTasks) + "No dated tasks to chart in this scope."}
          // Keep the toggle reachable here too: with "Primary only" on, a subteam
          // whose only dated tasks are secondary-membership ones lands on this
          // empty state — without the toggle the user couldn't switch it back off.
          actions={
            currentTeam ? (
              <PrimaryOnlyToggle value={primaryOnly} onChange={setPrimaryOnly} />
            ) : undefined
          }
        />
      </>
    );
  }

  const { days, totalDays, totalRows, bars, groupSpans, rangeStart } = layout;
  const timelineWidth = totalDays * dayWidth;
  const headerHeight = 36;

  // ---- Per-row geometry --------------------------------------------------
  // One height per rowIndex, covering both subteam-header rows and task rows,
  // so the left labels, grid stripes, bars, and arrow midpoints all share a
  // single source of truth. Long task titles wrap and grow only their own card
  // (taller row); everything below shifts down to match. The line count is a
  // width-based estimate biased slightly tall so text doesn't clip.
  const lineH = Math.round(barFont * 1.35);
  const MAX_TITLE_LINES = 8;
  const barHeights = new Map<string, number>();
  const barWidths = new Map<string, number>();
  const rowHeights: number[] = new Array(totalRows).fill(rowHeight);
  for (const g of groupSpans) rowHeights[g.headerRow] = SUBSYSTEM_HEADER_HEIGHT;
  for (const b of bars) {
    const durationW = b.widthDays * dayWidth - 2; // width from the task's dates
    const small = Math.max(7, Math.round(barFont * 0.78));
    // Type chip (shrink-0) + the px-1.5 gutter (12) + a couple px of safety.
    const chipW = TASK_TYPE_SHORT[b.task.type].length * small * 0.62 + 12;
    const wordMax = widestWordPx(b.task.title, barFont);
    // The card must be at least wide enough that its widest word fits on one line
    // (so we never have to break a word or clip it). Grow rightward past the
    // duration only when needed.
    const finalW = Math.max(durationW, Math.ceil(wordMax + chipW + 14));
    const showType = finalW >= 46;
    const usable = finalW - 12 - (showType ? chipW : 0) - 2;
    const lines = Math.min(MAX_TITLE_LINES, wrappedLineCount(b.task.title, usable, barFont));
    const barH = Math.max(barHeight, lines * lineH + 8);
    barWidths.set(b.task.id, finalW);
    barHeights.set(b.task.id, barH);
    rowHeights[b.rowIndex] = barH + 14;
  }
  const rowTops: number[] = new Array(totalRows).fill(0);
  for (let i = 1; i < totalRows; i++) {
    rowTops[i] = (rowTops[i - 1] ?? 0) + (rowHeights[i - 1] ?? rowHeight);
  }
  const contentHeight =
    totalRows > 0 ? (rowTops[totalRows - 1] ?? 0) + (rowHeights[totalRows - 1] ?? rowHeight) : 0;
  const rowTopAt = (i: number) => rowTops[i] ?? 0;
  const rowHeightAt = (i: number) => rowHeights[i] ?? rowHeight;
  const clamp = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v));
  // Pixel rect of a bar, derived from the shared row geometry.
  const barRect = (b: BarLayout) => {
    const h = barHeights.get(b.task.id) ?? barHeight;
    const top = rowTopAt(b.rowIndex) + (rowHeightAt(b.rowIndex) - h) / 2;
    const left = b.startDayIndex * dayWidth;
    const right = left + (barWidths.get(b.task.id) ?? b.widthDays * dayWidth - 2);
    return { left, right, top, bottom: top + h, cy: rowTopAt(b.rowIndex) + rowHeightAt(b.rowIndex) / 2 };
  };
  const barByTaskId = new Map<string, BarLayout>(bars.map((b) => [b.task.id, b]));

  return (
    <>
      <ViewHeader
        title={
          manufacturingOnly
            ? "Build · Gantt"
            : currentTeam
              ? `${currentTeam.name} · Gantt`
              : "Gantt"
        }
        description={
          `${bars.length} bars · ${groupSpans.length} subteam${groupSpans.length === 1 ? "" : "s"} · ` +
          invalidDateNote(invalidDateTasks) +
          "ctrl + scroll to zoom time · ctrl + shift + scroll to zoom rows"
        }
        actions={
          // Wrap on narrow screens — this toolbar packs 8 controls, and a single
          // non-wrapping row clipped the "New task" button on smaller windows.
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
            {currentTeam ? (
              <PrimaryOnlyToggle value={primaryOnly} onChange={setPrimaryOnly} />
            ) : null}
            <label className="inline-flex items-center gap-1.5 text-xs font-normal text-helios-dim">
              Sort
              <Select
                size="sm"
                value={sort}
                ariaLabel="Sort"
                className="min-w-[130px]"
                onChange={(v) => setColorSettings((s) => ({ ...s, sort: v as GanttSort }))}
                options={(Object.keys(SORT_LABEL) as GanttSort[]).map((k) => ({
                  value: k,
                  label: SORT_LABEL[k],
                }))}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-normal text-helios-dim">
              Background
              <Select
                size="sm"
                value={bgProperty}
                ariaLabel="Color bars by"
                className="min-w-[110px]"
                onChange={(v) =>
                  setColorSettings((s) => ({ ...s, bgProperty: v as TaskColorProperty }))
                }
                options={COLOR_PROPERTY_OPTIONS}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-normal text-helios-dim">
              Outline
              <Select
                size="sm"
                value={outlineProperty}
                ariaLabel="Outline bars by"
                className="min-w-[110px]"
                onChange={(v) =>
                  setColorSettings((s) => ({ ...s, outlineProperty: v as TaskColorProperty }))
                }
                options={COLOR_PROPERTY_OPTIONS}
              />
            </label>
            <ZoomGroup
              label="Time"
              value={dayWidth}
              suffix="px/day"
              onMinus={() => bumpDayWidth(-2)}
              onPlus={() => bumpDayWidth(2)}
              minusDisabled={dayWidth <= DAY_BOUNDS.min}
              plusDisabled={dayWidth >= DAY_BOUNDS.max}
            />
            <ZoomGroup
              label="Rows"
              value={rowHeight}
              suffix="px"
              onMinus={() => bumpRowHeight(-2)}
              onPlus={() => bumpRowHeight(2)}
              minusDisabled={rowHeight <= ROW_BOUNDS.min}
              plusDisabled={rowHeight >= ROW_BOUNDS.max}
            />
            <label className="inline-flex items-center gap-2 text-xs font-normal text-helios-dim">
              <input
                type="checkbox"
                checked={showDependencies}
                onChange={(e) =>
                  setColorSettings((s) => ({ ...s, showDependencies: e.target.checked }))
                }
                className="size-3 accent-asu-gold"
              />
              Dependencies
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-normal text-helios-dim">
              <input
                type="checkbox"
                checked={showCriticalOnly}
                onChange={(e) => setShowCriticalOnly(e.target.checked)}
                className="size-3 accent-asu-gold"
              />
              Dim non-critical
            </label>
            <CursorMenu
              open={cursorMenuOpen}
              onToggleOpen={() => setCursorMenuOpen((v) => !v)}
              milestones={milestones}
              hidden={hiddenCursors}
              onToggle={toggleCursor}
              canEdit={canEditMilestones}
              onEditMilestone={(m) => {
                setEditingMilestone(m);
                setMilestoneDialogOpen(true);
                setCursorMenuOpen(false);
              }}
              onDeleteMilestone={async (m) => {
                if (await askBefore(`Delete milestone "${m.name}"? This cannot be undone.`)) {
                  deleteMilestone(m.id);
                }
              }}
              onNewMilestone={() => {
                setEditingMilestone(null);
                setMilestoneDialogOpen(true);
                setCursorMenuOpen(false);
              }}
            />
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="inline-flex items-center gap-1.5 rounded bg-asu-gold px-3 py-1.5 text-sm font-medium text-helios-on-gold hover:bg-asu-gold/90"
            >
              <IconPlus size={16} strokeWidth={1.5} />
              New task
            </button>
          </div>
        }
      />

      <div className="flex items-center gap-4 border-b border-helios-line bg-helios-panel/40 px-4 py-1.5">
        <GanttLegend
          bgProperty={bgProperty}
          outlineProperty={outlineProperty}
          subteams={subteams}
          users={users}
        />
        <span className="inline-flex items-center gap-1.5 text-[11px] text-helios-dim">
          <span aria-hidden className="inline-block h-3 w-0.5 bg-asu-maroon" />
          Today
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-helios-dim">
          <span aria-hidden className="inline-block h-3 w-0.5 bg-asu-gold/60" />
          Milestone
        </span>
      </div>

      <div
        // Compose the wheel-zoom listener ref with scroll-position memory.
        ref={(node) => {
          scrollRef(node);
          scrollMemRef(node);
          scrollNodeRef.current = node;
        }}
        className="min-h-0 flex-1 overflow-auto"
      >
        {/* w-max: the row must be as wide as its content. A plain block is only
            viewport-wide, and a sticky child can't stick past its parent's edge —
            so the "frozen" task column slid off-screen once you scrolled more
            than one viewport right (report 2026-09-24). */}
        <div className="flex w-max min-w-full">
          <div
            className="sticky left-0 z-30 shrink-0 border-r border-helios-line bg-helios-panel"
            style={{ width: LABEL_COLUMN_WIDTH }}
          >
            <div
              className="border-b border-helios-line px-3 text-[10px] font-medium uppercase tracking-widest text-helios-dim"
              style={{ height: headerHeight, lineHeight: `${headerHeight}px` }}
            >
              Subteam · Task
            </div>
            {groupSpans.map((g) => (
              <div key={g.subteam.id}>
                <div
                  className="flex items-center gap-2 border-b border-helios-line bg-helios-base/40 px-3 text-xs font-medium text-helios-text"
                  style={{ height: SUBSYSTEM_HEADER_HEIGHT }}
                >
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ backgroundColor: g.subteam.color ?? tc("dim") }}
                  />
                  {g.subteam.name}
                </div>
                {Array.from({ length: g.taskRows }).map((_, i) => {
                  const bar = bars.find((b) => b.rowIndex === g.headerRow + 1 + i);
                  const ext = bar && bar.relation !== "owned";
                  const rh = rowHeightAt(g.headerRow + 1 + i);
                  const taskId = bar?.task.id;
                  return (
                    <div
                      key={i}
                      className={
                        "flex items-center border-b border-helios-line/60 pl-6 pr-1 font-normal " +
                        (ext ? "italic text-helios-text/70" : "text-helios-text")
                      }
                      style={{ height: rh, lineHeight: `${rh}px`, fontSize: barFont }}
                      title={bar?.task.title}
                    >
                      <span className="min-w-0 flex-1 truncate">{bar?.task.title}</span>
                      {sort === "manual" && taskId ? (
                        // Personal reorder, only in Manual sort. Always shown (not
                        // hover-only) so picking "Manual" makes the arrows obvious.
                        <span className="flex shrink-0 items-center not-italic">
                          <button
                            type="button"
                            aria-label={`Move ${bar.task.title} up`}
                            title="Move up"
                            disabled={i === 0}
                            onClick={() => moveTask(g.taskIds, taskId, -1)}
                            className="rounded-sm p-0.5 text-helios-dim hover:bg-helios-base hover:text-helios-text disabled:pointer-events-none disabled:opacity-30"
                          >
                            <IconChevronUp size={14} stroke={1.75} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${bar.task.title} down`}
                            title="Move down"
                            disabled={i === g.taskRows - 1}
                            onClick={() => moveTask(g.taskIds, taskId, 1)}
                            className="rounded-sm p-0.5 text-helios-dim hover:bg-helios-base hover:text-helios-text disabled:pointer-events-none disabled:opacity-30"
                          >
                            <IconChevronDown size={14} stroke={1.75} />
                          </button>
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div
            className="relative bg-helios-panel/40"
            style={{ width: timelineWidth, minHeight: contentHeight + headerHeight }}
          >
            <div
              className="sticky top-0 z-10 flex border-b border-helios-line bg-helios-panel"
              style={{ height: headerHeight }}
            >
              {days.map((d, i) => {
                const isMonthStart = isFirstDayOfMonth(d) || i === 0;
                return (
                  <div
                    key={i}
                    className="relative shrink-0 border-r border-helios-line/40"
                    style={{ width: dayWidth, height: headerHeight }}
                  >
                    {isMonthStart ? (
                      <span className="absolute left-1 top-1 whitespace-nowrap text-[10px] font-medium uppercase tracking-widest text-helios-dim">
                        {format(d, "MMM")}
                      </span>
                    ) : null}
                    <span
                      className={
                        "absolute bottom-1 left-0 right-0 text-center text-[9px] tabular-nums " +
                        (d.getDay() === 0 || d.getDay() === 6 ? "text-helios-dim/40" : "text-helios-dim")
                      }
                    >
                      {format(d, "d")}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="absolute left-0 right-0" style={{ top: headerHeight }}>
              {groupSpans.map((g) => (
                <div key={g.subteam.id}>
                  <div
                    className="border-b border-helios-line bg-helios-base/40"
                    style={{ height: SUBSYSTEM_HEADER_HEIGHT }}
                  />
                  {Array.from({ length: g.taskRows }).map((_, i) => (
                    <div
                      key={i}
                      className="border-b border-helios-line/40"
                      style={{ height: rowHeightAt(g.headerRow + 1 + i) }}
                    />
                  ))}
                </div>
              ))}
            </div>

            {/* Weekend shading */}
            <div className="pointer-events-none absolute inset-0" style={{ top: headerHeight }}>
              {days.map((d, i) => {
                if (d.getDay() !== 0 && d.getDay() !== 6) return null;
                return (
                  <div
                    key={i}
                    className="absolute top-0 bottom-0 bg-helios-base/20"
                    style={{ left: i * dayWidth, width: dayWidth }}
                  />
                );
              })}
            </div>

            {/* Today + milestone cursors. Offset to start BELOW the sticky dates
                header so no cursor line/label paints up into the header band
                (the header is opaque + z-10 and would otherwise occlude them).
                z-20 keeps the lines/labels above the bars; the sticky left task
                column is z-30 so it still occludes cursors on horizontal scroll. */}
            <div
              className="pointer-events-none absolute left-0 right-0 z-20"
              style={{ top: headerHeight, bottom: 0 }}
            >
              {(() => {
                const today = startOfDay(new Date());
                const tx = differenceInCalendarDays(today, rangeStart) * dayWidth;
                if (tx < 0 || tx > timelineWidth) return null;
                return (
                  <div
                    className="absolute top-0 bottom-0 border-l-2 border-asu-maroon"
                    style={{ left: tx }}
                    title={`Today · ${format(today, "MMM d, yyyy")}`}
                  >
                    <span className="absolute top-1 left-1 z-20 whitespace-nowrap rounded bg-asu-maroon/20 px-1 py-0.5 text-[10px] font-medium text-asu-maroon">
                      Today
                    </span>
                  </div>
                );
              })()}
              {milestones.map((m) => {
                if (hiddenCursors.has(m.id)) return null;
                const day = parseISO(m.target_date);
                const x = differenceInCalendarDays(day, rangeStart) * dayWidth;
                if (x < 0 || x > timelineWidth) return null;
                const days = differenceInCalendarDays(startOfDay(day), startOfDay(new Date()));
                const countdown =
                  days === 0 ? "today" : days > 0 ? `${days}d out` : `${Math.abs(days)}d ago`;
                // Admins can click the on-chart label chip to edit the milestone
                // (the cursor container is pointer-events-none, so the button
                // re-enables pointer events for itself). Non-admins get the same
                // chip as a static, non-interactive label.
                const chipBody = (
                  <>
                    <span>{m.name}</span>
                    <span className="font-normal text-asu-gold/70">
                      {MILESTONE_TYPE_LABEL[m.type]} · {countdown}
                    </span>
                  </>
                );
                return (
                  <div
                    key={m.id}
                    className="absolute top-0 bottom-0 border-l border-asu-gold/60"
                    style={{ left: x }}
                    title={`${MILESTONE_TYPE_LABEL[m.type]}: ${m.name} · ${format(day, "MMM d, yyyy")} · ${countdown}`}
                  >
                    {canEditMilestones ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMilestone(m);
                          setMilestoneDialogOpen(true);
                        }}
                        title={`Edit milestone "${m.name}"`}
                        className="pointer-events-auto absolute top-1 left-1 z-20 flex cursor-pointer flex-col whitespace-nowrap rounded bg-asu-gold/15 px-1 py-0.5 text-left text-[10px] font-medium text-asu-gold transition-colors hover:bg-asu-gold/30 hover:ring-1 hover:ring-asu-gold/50"
                      >
                        {chipBody}
                      </button>
                    ) : (
                      <span className="absolute top-1 left-1 z-20 flex flex-col whitespace-nowrap rounded bg-asu-gold/15 px-1 py-0.5 text-[10px] font-medium text-asu-gold">
                        {chipBody}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="absolute inset-0" style={{ top: headerHeight }}>
              {bars.map((b) => {
                const isCritical = critical.has(b.task.id);
                const isExternal = b.relation !== "owned";
                const dim = showCriticalOnly && !isCritical;
                const barH = barHeights.get(b.task.id) ?? barHeight;
                const top = rowTopAt(b.rowIndex) + (rowHeightAt(b.rowIndex) - barH) / 2;
                // Card width grows past the task's duration when needed so the
                // widest word always fits without breaking or clipping.
                const widthPx = barWidths.get(b.task.id) ?? b.widthDays * dayWidth - 2;
                const showType = widthPx >= 46;
                // Glass background + outline resolved through the shared marker
                // rules (#23): body=status + border=priority hides the priority
                // border; body=priority + border=status on a Done task → dark
                // glass. The critical-path / cross-team signal is a subtle
                // non-outline cue below (corner glyph + title suffix).
                const marker = resolveMarkerColors(b.task, bgProperty, outlineProperty, GLASS_ALPHA);
                const bgColor = marker.background;
                const border = marker.borderColor ? `2px solid ${marker.borderColor}` : "none";
                const titleSuffix =
                  (isCritical ? " · critical path" : "") +
                  (isExternal ? " · cross-team" : "");
                return (
                  <button
                    key={b.task.id}
                    type="button"
                    onClick={(e) =>
                      setPeek({ taskId: b.task.id, x: e.clientX, y: e.clientY })
                    }
                    onDoubleClick={() => {
                      // Double-click escalates straight to the full editor; close
                      // any peek opened by the preceding single click.
                      setPeek(null);
                      selectTask(b.task.id);
                    }}
                    className={
                      "absolute flex cursor-pointer flex-col justify-center overflow-hidden rounded text-left font-medium text-helios-text shadow-sm backdrop-blur-sm hover:brightness-110 focus:outline-none focus:ring-1 focus:ring-asu-gold " +
                      (dim ? "opacity-25" : isExternal ? "opacity-55" : "opacity-100")
                    }
                    style={{
                      left: b.startDayIndex * dayWidth,
                      width: widthPx,
                      top,
                      height: barH,
                      fontSize: barFont,
                      backgroundColor: bgColor,
                      border,
                    }}
                    title={`${b.task.title} · ${b.task.start_date} → ${b.task.due_date}${titleSuffix}`}
                  >
                    <span
                      className="flex items-center gap-1 px-1.5"
                      style={{ lineHeight: `${lineH}px` }}
                    >
                      {showType ? (
                        <span
                          aria-hidden
                          className="shrink-0 self-start rounded-sm bg-black/30 px-1 font-semibold uppercase tracking-wide text-helios-text/90"
                          style={{ fontSize: Math.max(7, Math.round(barFont * 0.78)) }}
                        >
                          {TASK_TYPE_SHORT[b.task.type]}
                        </span>
                      ) : null}
                      {/* Wrap at spaces only (never mid-word); the row geometry
                          measured this exact wrapping and reserved the height. */}
                      <span className="min-w-0 whitespace-normal break-normal">{b.task.title}</span>
                    </span>
                    {isCritical ? (
                      <span
                        aria-hidden
                        title="On critical path"
                        className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-asu-gold shadow-sm"
                      />
                    ) : isExternal ? (
                      <span
                        aria-hidden
                        title="Cross-team dependency"
                        className="absolute right-0.5 top-0 leading-none text-asu-gold/80"
                        style={{ fontSize: Math.max(8, Math.round(barFont * 0.7)) }}
                      >
                        ↗
                      </span>
                    ) : null}
                  </button>
                );
              })}

              <svg
                className="pointer-events-none absolute inset-0"
                width={timelineWidth}
                height={contentHeight}
              >
                <defs>
                  <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill={tc("dim")} />
                  </marker>
                </defs>
                {showDependencies && deps.map((d) => {
                  const pred = barByTaskId.get(d.predecessor_id);
                  const succ = barByTaskId.get(d.successor_id);
                  if (!pred || !succ) return null;
                  const P = barRect(pred);
                  const S = barRect(succ);
                  let path: string;
                  if (pred.rowIndex === succ.rowIndex) {
                    // Same row: a straight hop edge-to-edge.
                    path = `M ${P.right} ${P.cy} L ${S.left} ${S.cy}`;
                  } else {
                    // Different rows: leave the predecessor from its TOP or BOTTOM
                    // edge (toward the successor), drop into the row gap just beside
                    // the successor, slide horizontally in that gap, then enter the
                    // successor's near edge — so the line routes around boxes rather
                    // than cutting through their centers.
                    const gap = 7;
                    const down = S.cy >= P.cy;
                    const exitY = down ? P.bottom : P.top;
                    const enterY = down ? S.top : S.bottom;
                    const channelY = down ? S.top - gap : S.bottom + gap;
                    // Exit near the predecessor edge that faces the successor.
                    const exitX =
                      S.left >= P.left
                        ? clamp(P.right - 4, P.left + 2, P.right - 2)
                        : clamp(P.left + 4, P.left + 2, P.right - 2);
                    // Enter near the successor edge that faces the predecessor.
                    const enterX =
                      P.right <= S.right
                        ? clamp(S.left + 4, S.left + 2, S.right - 2)
                        : clamp(S.right - 4, S.left + 2, S.right - 2);
                    path = `M ${exitX} ${exitY} L ${exitX} ${channelY} L ${enterX} ${channelY} L ${enterX} ${enterY}`;
                  }
                  return (
                    <path
                      key={`${d.predecessor_id}-${d.successor_id}`}
                      d={path}
                      stroke={tc("dim")}
                      strokeWidth={1}
                      fill="none"
                      markerEnd="url(#arrow)"
                      opacity={0.5}
                    />
                  );
                })}
              </svg>
            </div>
          </div>
        </div>
      </div>

      {peek && peekTask ? (
        <TaskPeekCard
          task={peekTask}
          x={peek.x}
          y={peek.y}
          onClose={() => setPeek(null)}
          onOpenEditor={() => {
            selectTask(peekTask.id);
            setPeek(null);
          }}
        />
      ) : null}

      <CreateTaskDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreate={(task, extra) => {
          const reHomed = !!(currentTeam && task.subteam_id !== currentTeam.id);
          const teamPatched =
            currentTeam && reHomed
              ? { ...task, subteam_id: currentTeam.id, subteam: currentTeam, subsystem_id: null, subsystem: null }
              : task;
          // Drop the scoped team from staged extras when re-homing the primary
          // to it, so it isn't also added as a stray secondary membership.
          const scopedExtra =
            reHomed && currentTeam && extra
              ? { ...extra, extraSubteamIds: (extra.extraSubteamIds ?? []).filter((id) => id !== currentTeam.id) }
              : extra;
          addTask(teamPatched, scopedExtra);
        }}
        projectId={projectId}
        subteams={subteams}
        subsystems={subsystems}
        users={users}
        defaultSubteamId={currentTeam?.id ?? null}
      />

      {canEditMilestones ? (
        <MilestoneDialog
          open={milestoneDialogOpen}
          onClose={() => {
            setMilestoneDialogOpen(false);
            setEditingMilestone(null);
          }}
          onSave={(m) => {
            if (editingMilestone) updateMilestone(m.id, m);
            else addMilestone(m);
          }}
          onDelete={(m) => {
            deleteMilestone(m.id);
            setMilestoneDialogOpen(false);
            setEditingMilestone(null);
          }}
          projectId={projectId}
          milestone={editingMilestone}
        />
      ) : null}
    </>
  );
}

function CursorMenu({
  open,
  onToggleOpen,
  milestones,
  hidden,
  onToggle,
  canEdit,
  onEditMilestone,
  onDeleteMilestone,
  onNewMilestone,
}: {
  open: boolean;
  onToggleOpen: () => void;
  milestones: ReadonlyArray<Milestone>;
  hidden: Set<string>;
  onToggle: (id: string) => void;
  canEdit: boolean;
  onEditMilestone: (m: Milestone) => void;
  onDeleteMilestone: (m: Milestone) => void;
  onNewMilestone: () => void;
}) {
  const shown = milestones.length - hidden.size;
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggleOpen}
        className="inline-flex items-center gap-1.5 rounded border border-helios-line bg-helios-panel px-2 py-1 text-xs font-normal text-helios-dim hover:bg-helios-base hover:text-helios-text"
      >
        <IconEye size={12} strokeWidth={1.5} />
        Cursors
        <span className="tabular-nums text-helios-dim/70">
          {shown}/{milestones.length}
        </span>
      </button>
      {open ? (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-helios-line bg-helios-panel p-1 shadow-lg">
          {milestones.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-helios-dim">No milestones.</p>
          ) : (
            milestones.map((m) => {
              const isHidden = hidden.has(m.id);
              const days = differenceInCalendarDays(
                startOfDay(parseISO(m.target_date)),
                startOfDay(new Date()),
              );
              const countdown =
                days === 0 ? "today" : days > 0 ? `${days}d out` : `${Math.abs(days)}d ago`;
              return (
                <div
                  key={m.id}
                  className="group flex w-full items-center gap-1 rounded pr-1 hover:bg-helios-base"
                >
                  <button
                    type="button"
                    onClick={() => onToggle(m.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left"
                    title={isHidden ? "Show cursor" : "Hide cursor"}
                  >
                    {isHidden ? (
                      <IconEyeOff size={14} strokeWidth={1.5} className="shrink-0 text-helios-dim" />
                    ) : (
                      <IconEye size={14} strokeWidth={1.5} className="shrink-0 text-asu-gold" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span
                        className={
                          "block truncate text-xs font-normal " +
                          (isHidden ? "text-helios-dim" : "text-helios-text")
                        }
                      >
                        {m.name}
                      </span>
                      <span className="block truncate text-[10px] text-helios-dim">
                        {MILESTONE_TYPE_LABEL[m.type]} · {format(parseISO(m.target_date), "MMM d")} · {countdown}
                      </span>
                    </span>
                  </button>
                  {canEdit ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => onEditMilestone(m)}
                        aria-label={`Edit ${m.name}`}
                        title="Edit milestone"
                        className="rounded p-1 text-helios-dim hover:bg-helios-panel hover:text-helios-text"
                      >
                        <IconEdit size={13} strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMilestone(m)}
                        aria-label={`Delete ${m.name}`}
                        title="Delete milestone"
                        className="rounded p-1 text-helios-dim hover:bg-helios-panel hover:text-red-400"
                      >
                        <IconTrash size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
          {canEdit ? (
            <button
              type="button"
              onClick={onNewMilestone}
              className="mt-1 flex w-full items-center gap-1.5 rounded border-t border-helios-line px-2 py-1.5 text-left text-xs font-normal text-asu-gold hover:bg-helios-base"
            >
              <IconPlus size={13} strokeWidth={1.5} />
              New milestone
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ZoomGroup({
  label,
  value,
  suffix,
  onMinus,
  onPlus,
  minusDisabled,
  plusDisabled,
}: {
  label: string;
  value: number;
  suffix: string;
  onMinus: () => void;
  onPlus: () => void;
  minusDisabled: boolean;
  plusDisabled: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-helios-line bg-helios-panel p-0.5 text-[11px]">
      <span className="px-1 text-helios-dim">{label}</span>
      <button
        type="button"
        onClick={onMinus}
        disabled={minusDisabled}
        className="rounded p-0.5 text-helios-dim hover:bg-helios-base hover:text-helios-text disabled:opacity-40"
        aria-label={`${label} smaller`}
      >
        <IconMinus size={12} strokeWidth={1.5} />
      </button>
      <span className="min-w-[2.5rem] text-center text-helios-text tabular-nums">
        {value}
        <span className="text-helios-dim"> {suffix}</span>
      </span>
      <button
        type="button"
        onClick={onPlus}
        disabled={plusDisabled}
        className="rounded p-0.5 text-helios-dim hover:bg-helios-base hover:text-helios-text disabled:opacity-40"
        aria-label={`${label} larger`}
      >
        <IconPlus size={12} strokeWidth={1.5} />
      </button>
    </div>
  );
}
