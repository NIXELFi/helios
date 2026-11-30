import { forwardRef, memo, useCallback, useMemo } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_WORD, STATUS_WORD, TYPE_WORD } from "@pm/lib/labels";
import { DataList, SubteamGlyph, cx, plural, type Column, type DataListHandle, type ListGroup, type TreeShape } from "../../kit";
import { personName } from "../actions";
import type { Work } from "../data";
import { ownerIds, type SortId, type TaskGroup } from "../model/tasks";
import { useUi } from "../state";
import { spanText, shortDay } from "../text";
import { Due, FailedMark, NoFace, Owner, RingButton } from "../parts/bits";
import { CellPick } from "../parts/cellPick";
import { taskMenu } from "../parts/menu";

interface Item {
  id: string;
  t: TaskRow | undefined;
  level: number;
  open: boolean | undefined;
  outside: boolean;
  failed: string | null;
  struck: boolean;
  wide: boolean;
}

export const LIST_COLUMNS: readonly { id: string; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "priority", label: "Priority" },
  { id: "type", label: "Type" },
  { id: "subsystem", label: "Subsystem" },
  { id: "start", label: "Start" },
  { id: "estimate", label: "Estimate" },
];

/** Every column a table person wants, the same groups as the plan, subtasks folded under their task. */
export const List = memo(forwardRef<DataListHandle, { work: Work; groups: readonly TaskGroup[]; onOpenTask: (t: TaskRow) => void; onGoTo: (t: TaskRow) => void }>(function List({ work, groups, onOpenTask, onGoTo }, ref) {
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const prefs = useUi((s) => s.prefs);
  const setPrefs = useUi((s) => s.setPrefs);
  const keep = useUi((s) => s.keepDone);
  const failed = usePmStore((s) => s.failedWrites);
  const tasks = usePmStore((s) => s.tasks);
  const { byId, today } = work;
  const wide = work.scope.kind === "car" || work.scope.kind === "late" || work.scope.kind === "mine";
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
          return { id: t.id, t: byId.get(t.id), level, open: kids.length ? !!prefs.kids[t.id] : undefined, outside: g.outside.has(t.id), failed: failed[t.id] ?? null, struck: t.status === "done" && keep.has(t.id), wide: wide || (work.scope.kind === "subteam" && t.subteam_id !== work.scope.id) };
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
          collapsed: !!prefs.shut[g.id],
          items,
        };
      }),
    [groups, kidsOf, byId, prefs.kids, prefs.shut, failed, keep, wide, work.scope],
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

  const columns = useMemo<Column<Item>[]>(() => {
    const on = new Set(prefs.columns);
    const c: (Column<Item> | false)[] = [
      { id: "ring", head: "", width: hasTree ? 44 : 24, cell: (i) => i.t && <RingButton task={i.t} /> },
      {
        id: "name", head: "Task", width: "flex", grow: 2, min: 180, sortable: true,
        cell: (i) => i.t ? (
          <>
            {(i.outside || i.wide) && <span className="nx-pj-glyph" data-tip={i.t.subteam?.name}><SubteamGlyph code={i.t.subteam?.code} size={14} /></span>}
            <span className={cx("nx-cut", i.outside && "nx-q", i.struck && "nx-pj-strike")} data-tip={i.t.title.length > 40 ? i.t.title : undefined}>{i.t.title}</span>
            {i.failed && <FailedMark text={i.failed} />}
          </>
        ) : <span className="nx-q nx-cut nx-pj-strike">Deleted by someone else</span>,
      },
      on.has("status") && { id: "status", head: "Status", width: 96, winWidth: 108, sortable: true, resizable: true, hideBelow: 620, cell: (i, r) => i.t && <CellPick field="status" task={i.t} row={r}><span className={cx("nx-cut", i.t.status === "blocked" ? "nx-b6" : "nx-q")}>{STATUS_WORD[i.t.status]}</span></CellPick> },
      on.has("owner") && {
        id: "owner", head: "Owner", width: 150, winWidth: 164, sortable: true, resizable: true, hideBelow: 520,
        cell: (i, r) => {
          if (!i.t) return null;
          const ids = ownerIds(i.t);
          return (
            <CellPick field="owner" task={i.t} row={r}>
              {ids.length ? <><Owner task={i.t} size={20} /><span className="nx-cut">{personName(i.t.owner_id ?? ids[0])}</span></> : <><NoFace size={20} alone={false} /><span className="nx-q nx-cut">No owner</span></>}
            </CellPick>
          );
        },
      },
      !on.has("owner") && { id: "face", head: "", width: 28, cell: (i) => i.t && <Owner task={i.t} size={18} /> },
      on.has("priority") && { id: "priority", head: "Priority", width: 72, winWidth: 80, sortable: true, resizable: true, hideBelow: 760, cell: (i, r) => i.t && <CellPick field="priority" task={i.t} row={r}><span className={cx("nx-cut", i.t.priority === "critical" ? "nx-b6" : "nx-q")}>{i.t.priority === "medium" && !r.selected ? "" : PRIORITY_WORD[i.t.priority]}</span></CellPick> },
      on.has("type") && { id: "type", head: "Type", width: 92, winWidth: 104, resizable: true, hideBelow: 860, cell: (i, r) => i.t && <CellPick field="type" task={i.t} row={r}><span className="nx-q nx-cut">{TYPE_WORD[i.t.type]}</span></CellPick> },
      on.has("subsystem") && { id: "subsystem", head: "Subsystem", width: 116, winWidth: 128, resizable: true, hideBelow: 920, cell: (i) => i.t && <span className="nx-q nx-cut">{i.t.subsystem?.name}</span> },
      on.has("start") && { id: "start", head: "Start", width: 60, winWidth: 68, align: "end", sortable: true, hideBelow: 700, cell: (i) => i.t?.start_date && <span className="nx-q nx-num">{shortDay(i.t.start_date)}</span> },
      on.has("estimate") && { id: "estimate", head: "Estimate", width: 64, winWidth: 72, align: "end", hideBelow: 960, cell: (i) => i.t && i.t.estimate_days !== null && <span className="nx-q nx-num">{plural(i.t.estimate_days, "day")}</span> },
      { id: "due", head: "Due", width: 88, winWidth: 100, align: "end", sortable: true, cell: (i, r) => i.t && <CellPick field="due" task={i.t} row={r}>{i.t.due_date ? <Due task={i.t} today={today} /> : r.selected ? <span className="nx-q">No date</span> : null}</CellPick> },
    ];
    return c.filter((x): x is Column<Item> => !!x);
  }, [prefs.columns, today, hasTree]);

  const menu = useCallback((i: Item, ids: ReadonlySet<string>) => {
    const s = usePmStore.getState().tasks.filter((t) => ids.has(t.id));
    return taskMenu(s.length ? s : i.t ? [i.t] : [], { open: onOpenTask, goTo: wide ? onGoTo : undefined });
  }, [onOpenTask, onGoTo, wide]);

  return (
    <DataList
      ref={ref}
      label="Tasks"
      groups={list}
      getId={(i) => i.id}
      getLabel={(i) => i.t?.title ?? ""}
      describe={(i) => (i.t ? `${STATUS_WORD[i.t.status]}, ${ownerIds(i.t).length ? personName(i.t.owner_id ?? ownerIds(i.t)[0]) : "no owner"}, ${spanText(i.t.start_date, i.t.due_date)}` : "deleted")}
      columns={columns}
      selection={selection}
      onSelect={select}
      onOpen={(i) => i.t && onOpenTask(i.t)}
      menu={menu}
      onToggleGroup={(id, c) => {
        const shut = { ...useUi.getState().prefs.shut };
        if (c) shut[id] = true;
        else delete shut[id];
        setPrefs({ shut });
      }}
      tree={tree}
      sort={prefs.sort === "manual" ? null : { id: prefs.sort, dir: prefs.dir }}
      onSort={(id) => setPrefs({ sort: id as SortId, dir: prefs.sort === id && prefs.dir === "asc" ? "desc" : "asc" })}
      persist="pm-list"
      rowTestId="task-row"
    />
  );
}));
