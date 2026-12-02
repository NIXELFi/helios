import { forwardRef, memo, useCallback, useMemo } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_WORD, STATUS_WORD, TYPE_WORD } from "@pm/lib/labels";
import { dayNumber } from "@pm/lib/taskGraph";
import { DataList, cx, dueText, plural, type Column, type DataListHandle, type ListGroup, type TreeShape } from "../../kit";
import { personName } from "../actions";
import type { Work } from "../data";
import { goodDate, isLate, ownerIds, type SortId, type TaskGroup } from "../model/tasks";
import { groupShut, useUi, type TableColumn } from "../state";
import { shortDay, spanText } from "../text";
import { FailedMark, NoFace, Owner, RingButton, RowTick } from "../parts/bits";
import { CellPick } from "../parts/cellPick";
import { taskMenu } from "../parts/menu";
import { TeamGlyph } from "../parts/TeamGlyph";

interface Item {
  id: string;
  t: TaskRow | undefined;
  level: number;
  open: boolean | undefined;
  outside: boolean;
  dim: boolean;
  failed: string | null;
  struck: boolean;
  wide: boolean;
  longest: boolean;
}

/** The columns a person may turn off, with Classic's names. Title is always there. */
export const TABLE_COLUMN_WORD: Record<TableColumn, string> = { type: "Type", subteam: "Subteam", subsystem: "Subsystem", owner: "Owner", status: "Status", priority: "Priority", start: "Start", due: "Due", days: "Days", estimate: "Estimate" };

const SORT_OF: Partial<Record<string, SortId>> = { name: "name", type: "type", subteam: "subteam", subsystem: "subsystem", owner: "owner", status: "status", priority: "priority", start: "start", due: "due" };

/** Days to the due date, as Classic's Days column: 3, 0, -2. Done and undated tasks have none. */
export function daysLeft(t: Pick<TaskRow, "due_date" | "status">, today: string): number | null {
  if (t.status === "done" || !goodDate(t.due_date)) return null;
  return dayNumber(t.due_date) - dayNumber(today);
}

/** The Days column in words: `46 late`, `today`, `3`. */
export const daysWord = (n: number): string => (n < 0 ? `${-n} late` : n === 0 ? "today" : String(n));

function dueCell(t: TaskRow, today: string, relative: boolean) {
  if (!t.due_date) return <span className="nx-q">No date</span>;
  if (!goodDate(t.due_date)) return <span className="nx-b6" data-tip={`Due reads ${t.due_date}`}>Impossible date</span>;
  if (relative && t.status !== "done") return <span className={cx("nx-num", isLate(t, today) && "nx-b6")}>{dueText(t.due_date.slice(0, 10), today)}</span>;
  return <span className={cx("nx-num", t.status === "done" && "nx-q")}>{shortDay(t.due_date)}</span>;
}

/**
 * Classic's Table: every task of the scope in one flat list, subtasks folded
 * under their task, a column for each field, and each of those cells changes
 * on a click. Rows are windowed by the list, so 245 or 2,000 cost the same.
 */
export const Table = memo(forwardRef<DataListHandle, { work: Work; groups: readonly TaskGroup[]; onOpenTask: (t: TaskRow) => void; onGoTo: (t: TaskRow) => void }>(function Table({ work, groups, onOpenTask, onGoTo }, ref) {
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const prefs = useUi((s) => s.prefs);
  const setPrefs = useUi((s) => s.setPrefs);
  const keep = useUi((s) => s.keepDone);
  const failed = usePmStore((s) => s.failedWrites);
  const tasks = usePmStore((s) => s.tasks);
  const { byId, today, dimmed, longest } = work;
  const wide = work.scope.kind !== "subteam";
  const kidsOf = useMemo(() => {
    const m = new Map<string, TaskRow[]>();
    for (const t of tasks) if (t.parent_task_id) m.set(t.parent_task_id, [...(m.get(t.parent_task_id) ?? []), t]);
    return m;
  }, [tasks]);

  const list = useMemo<ListGroup<Item>[]>(
    () =>
      groups.map((g) => {
        const here = new Set(g.tasks.map((t) => t.id));
        const item = (t: TaskRow, level: number): Item => {
          const kids = kidsOf.get(t.id)?.filter((k) => here.has(k.id)) ?? [];
          return { id: t.id, t: byId.get(t.id), level, open: kids.length ? !!prefs.kids[t.id] : undefined, outside: g.outside.has(t.id), dim: dimmed.has(t.id), failed: failed[t.id] ?? null, struck: t.status === "done" && keep.has(t.id), wide: wide || (work.scope.kind === "subteam" && t.subteam_id !== work.scope.id), longest: longest.has(t.id) };
        };
        const items: Item[] = [];
        const put = (t: TaskRow, level: number) => {
          const i = item(t, level);
          items.push(i);
          if (i.open && level < 8) for (const k of g.tasks.filter((x) => x.parent_task_id === t.id)) put(k, level + 1);
        };
        for (const t of g.tasks) if (!t.parent_task_id || !here.has(t.parent_task_id)) put(t, 0);
        return {
          id: g.id,
          title: g.title ? <>{g.title}{g.sub && <span className="nx-q nx-pj-sub"> {g.sub}</span>}</> : undefined,
          count: g.tasks.length,
          collapsed: groupShut(g, prefs),
          items,
        };
      }),
    [groups, kidsOf, byId, prefs.kids, prefs.shut, prefs.doneOpen, failed, keep, wide, work.scope, dimmed, longest],
  );
  const hasTree = list.some((g) => g.items.some((i) => i.open !== undefined || i.level > 0));
  const tree = useMemo<TreeShape<Item> | undefined>(
    () => hasTree ? ({
      level: (i) => i.level,
      expanded: (i) => i.open,
      onToggle: (i, open) => {
        const kids = { ...useUi.getState().prefs.kids };
        if (open) kids[i.id] = true;
        else delete kids[i.id];
        setPrefs({ kids });
      },
    }) : undefined,
    [hasTree, setPrefs],
  );

  // A tick adds a row to the picked ones or takes it away, the others stay: how Classic's check column works.
  const toggleOne = useCallback((id: string) => {
    const { selection: cur, select: put } = useUi.getState();
    const ids = new Set(cur.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    put({ ids, anchor: id, lead: id, hand: true });
  }, []);
  const columns = useMemo<Column<Item>[]>(() => {
    const on = new Set<string>(prefs.tableColumns);
    const c: (Column<Item> | false)[] = [
      { id: "pick", head: "", width: 26, cell: (i, r) => i.t && <RowTick checked={r.selected} label={`Select ${i.t.title}`} onChange={() => toggleOne(i.id)} /> },
      { id: "ring", head: "", width: hasTree ? 44 : 24, cell: (i) => i.t && <RingButton task={i.t} /> },
      {
        id: "name", head: "Title", width: "flex", grow: 3, min: 200, sortable: true,
        cell: (i) => i.t ? (
          <>
            <span className={cx("nx-cut", i.outside && "nx-q", i.struck && "nx-pj-strike")} data-tip={i.t.title.length > 48 ? i.t.title : undefined}>{i.t.title}</span>
            {i.longest && <span className="nx-pj-crit" data-tip="On the longest chain">chain</span>}
            {i.failed && <FailedMark text={i.failed} />}
          </>
        ) : <span className="nx-q nx-cut nx-pj-strike">Deleted by someone else</span>,
      },
      on.has("type") && { id: "type", head: "Type", width: 104, winWidth: 116, sortable: true, resizable: true, hideBelow: 640, cell: (i, r) => i.t && <CellPick direct field="type" task={i.t} row={r}><span className="nx-pj-pill" data-type={i.t.type}>{TYPE_WORD[i.t.type]}</span></CellPick> },
      on.has("subteam") && {
        id: "subteam", head: "Subteam", width: 118, winWidth: 132, sortable: true, resizable: true, hideBelow: 1000,
        cell: (i, r) => i.t && <CellPick direct field="subteam" task={i.t} row={r}><TeamGlyph code={i.t.subteam?.code} size={14} /><span className="nx-cut">{i.t.subteam?.name}</span></CellPick>,
      },
      on.has("subsystem") && { id: "subsystem", head: "Subsystem", width: 124, winWidth: 136, sortable: true, resizable: true, hideBelow: 1180, cell: (i, r) => i.t && <CellPick direct field="subsystem" task={i.t} row={r}>{i.t.subsystem ? <span className="nx-cut">{i.t.subsystem.name}</span> : <span className="nx-q nx-cut">None</span>}</CellPick> },
      on.has("owner") && {
        id: "owner", head: "Owner", width: 150, winWidth: 164, sortable: true, resizable: true, hideBelow: 760,
        cell: (i, r) => {
          if (!i.t) return null;
          const ids = ownerIds(i.t);
          return (
            <CellPick direct field="owner" task={i.t} row={r}>
              {ids.length ? <><Owner task={i.t} size={20} /><span className="nx-cut">{personName(i.t.owner_id ?? ids[0])}</span></> : <><NoFace size={20} alone={false} /><span className="nx-q nx-cut">No owner</span></>}
            </CellPick>
          );
        },
      },
      on.has("status") && { id: "status", head: "Status", width: 118, winWidth: 128, sortable: true, resizable: true, hideBelow: 560, cell: (i, r) => i.t && <CellPick direct field="status" task={i.t} row={r}><span className="nx-pj-pill" data-st={i.t.status}><i />{STATUS_WORD[i.t.status]}</span></CellPick> },
      on.has("priority") && { id: "priority", head: "Priority", width: 88, winWidth: 96, sortable: true, resizable: true, hideBelow: 700, cell: (i, r) => i.t && <CellPick direct field="priority" task={i.t} row={r}><span className="nx-pj-pill" data-pr={i.t.priority}>{PRIORITY_WORD[i.t.priority]}</span></CellPick> },
      on.has("start") && { id: "start", head: "Start", width: 64, winWidth: 72, align: "end", sortable: true, hideBelow: 700, cell: (i) => i.t?.start_date && <span className="nx-q nx-num">{shortDay(i.t.start_date)}</span> },
      // The day in Due, how far away in Days: lateness is said once. With Days turned off, Due says it.
      on.has("due") && { id: "due", head: "Due", width: on.has("days") ? 72 : 96, winWidth: on.has("days") ? 80 : 108, align: "end", sortable: true, cell: (i, r) => i.t && <CellPick direct field="due" task={i.t} row={r}>{dueCell(i.t, today, !on.has("days"))}</CellPick> },
      on.has("days") && { id: "days", head: "Days", headTip: "Days until it is due", width: 60, winWidth: 68, align: "end", cell: (i) => { const n = i.t ? daysLeft(i.t, today) : null; return n === null ? null : <span className={cx("nx-num", n <= 0 ? "nx-b6" : "nx-q")}>{daysWord(n)}</span>; } },
      on.has("estimate") && { id: "estimate", head: "Estimate", width: 68, winWidth: 76, align: "end", hideBelow: 960, cell: (i) => i.t && i.t.estimate_days !== null && <span className="nx-q nx-num">{plural(i.t.estimate_days, "day")}</span> },
    ];
    return c.filter((x): x is Column<Item> => !!x);
  }, [prefs.tableColumns, today, hasTree, toggleOne]);

  const menu = useCallback((i: Item, ids: ReadonlySet<string>) => {
    const s = usePmStore.getState().tasks.filter((t) => ids.has(t.id));
    return taskMenu(s.length ? s : i.t ? [i.t] : [], { open: onOpenTask, goTo: wide ? onGoTo : undefined });
  }, [onOpenTask, onGoTo, wide]);

  return (
    <DataList help="pm.task"
      ref={ref}
      label="Tasks"
      groups={list}
      getId={(i) => i.id}
      getLabel={(i) => i.t?.title ?? ""}
      describe={(i) => (i.t ? `${STATUS_WORD[i.t.status]}, ${ownerIds(i.t).length ? personName(i.t.owner_id ?? ownerIds(i.t)[0]) : "no owner"}, ${spanText(i.t.start_date, i.t.due_date)}${isLate(i.t, today) ? ", late" : ""}${i.t.estimate_days ? `, ${plural(i.t.estimate_days, "day")}` : ""}` : "deleted")}
      columns={columns}
      selection={selection}
      onSelect={select}
      onOpen={(i) => i.t && onOpenTask(i.t)}
      menu={menu}
      onToggleGroup={(id, c) => {
        if (groups.find((g) => g.id === id)?.fold) return setPrefs({ doneOpen: !c });
        const shut = { ...useUi.getState().prefs.shut };
        if (c) shut[id] = true;
        else delete shut[id];
        setPrefs({ shut });
      }}
      tree={tree}
      rowProps={(i) => ({ "data-dim": i.dim ? "1" : undefined })}
      sort={prefs.sort === "manual" ? null : { id: Object.entries(SORT_OF).find(([, v]) => v === prefs.sort)?.[0] ?? "due", dir: prefs.dir }}
      onSort={(id) => { const s = SORT_OF[id]; if (s) setPrefs({ sort: s, dir: prefs.sort === s && prefs.dir === "asc" ? "desc" : "asc" }); }}
      persist="pm-table"
      rowTestId="task-row"
      empty={<p className="nx-q nx-pj-noresult">No tasks match the filters.</p>}
    />
  );
}));
