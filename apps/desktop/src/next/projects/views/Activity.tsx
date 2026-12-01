import { memo, useMemo, useRef, useState } from "react";
import { IconArrowRight, IconCircleCheck, IconLink, IconLinkOff, IconPencil, IconPlus, IconSparkles, IconTrash, type TablerIcon } from "@tabler/icons-react";
import type { Activity as Row, ActivityAction, Subteam } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { ACTION_LABEL, EMPTY_ACTIVITY_FILTERS, FILTERABLE_ACTIONS, activityFiltersActive, activityMatchesFilters, describePayload, type ActivityFilters } from "@pm/lib/activityFilters";
import { Command, DataList, Empty, Face, Icon, NO_SELECTION, ageText, plural, type Column, type MenuItem, type Selection } from "../../kit";
import { useUi } from "../state";
import { Bar, LiveTicks, Pick, PickMany, manyWord } from "../parts/Bar";
import { TeamGlyph } from "../parts/TeamGlyph";

const ICON: Record<ActivityAction, TablerIcon> = { created: IconPlus, updated: IconPencil, deleted: IconTrash, status_changed: IconArrowRight, linked: IconLink, unlinked: IconLinkOff, completed: IconCircleCheck, reviewed: IconSparkles };
const CHIP: Record<(typeof FILTERABLE_ACTIONS)[number], string> = { created: "Created", status_changed: "Status changed", completed: "Completed", deleted: "Deleted" };
const toggle = <T,>(list: readonly T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

/** Classic's Activity: what happened, newest first. Search, actor, action and subteam filters. */
export const Activity = memo(function Activity({ subteam, title, onTask }: { subteam: Subteam | null; title: string; onTask: (id: string) => void }) {
  const activity = usePmStore((s) => s.activity);
  const subteams = usePmStore((s) => s.subteams);
  const users = usePmStore((s) => s.users);
  const tasks = usePmStore((s) => s.tasks);
  const [rest, setF] = useState<ActivityFilters>(EMPTY_ACTIVITY_FILTERS);
  // The words to look for are in the toolbar's filter field, as in every other module.
  const search = useUi((s) => s.activityQ);
  const setSearch = useUi((s) => s.setActivityQ);
  const f = useMemo<ActivityFilters>(() => ({ ...rest, search }), [rest, search]);
  const now = useRef(f);
  now.current = f;
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const patch = (p: Partial<ActivityFilters>) => setF((x) => ({ ...x, ...p }));
  const teamById = useMemo(() => new Map(subteams.map((s) => [s.id, s])), [subteams]);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const taskIds = useMemo(() => new Set(tasks.map((t) => t.id)), [tasks]);
  const scoped = useMemo(() => (subteam ? activity.filter((a) => a.subteam_ids.includes(subteam.id)) : activity), [activity, subteam]);
  const rows = useMemo(() => scoped.filter((a) => activityMatchesFilters(a, f)), [scoped, f]);
  const on = activityFiltersActive(f);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const columns = useMemo<Column<Row>[]>(() => [
    { id: "action", head: "What", width: 140, winWidth: 152, cell: (r) => <><Icon as={ICON[r.action]} size={14} /><span className="nx-cut">{ACTION_LABEL[r.action]}</span></> },
    { id: "target", head: "Task", width: "flex", grow: 2, min: 180, cell: (r) => <span className="nx-cut">{r.target_name ?? r.target_type}</span> },
    { id: "detail", head: "Detail", width: "flex", grow: 2, min: 140, hideBelow: 900, cell: (r) => <span className="nx-q nx-cut">{r.payload ? describePayload(r).replace(/_/g, " ") : ""}</span> },
    { id: "actor", head: "By", width: 150, winWidth: 164, hideBelow: 700, cell: (r) => r.actor_id && userById.get(r.actor_id) ? <><Face name={userById.get(r.actor_id)!} size={18} /><span className="nx-cut">{userById.get(r.actor_id)}</span></> : <span className="nx-q nx-cut">System</span> },
    { id: "teams", head: "Subteams", width: 120, hideBelow: 1000, cell: (r) => <span className="nx-pj-glyphs">{r.subteam_ids.map((id) => teamById.get(id)).filter((t): t is Subteam => !!t).map((t) => <span key={t.id} data-tip={t.name}><TeamGlyph code={t.code} size={14} /></span>)}</span> },
    { id: "when", head: "When", width: 96, winWidth: 108, align: "end", cell: (r) => <span className="nx-q nx-num">{(() => { try { return ageText(r.created_at); } catch { return r.created_at; } })()}</span> },
  ], [teamById, userById]);

  return (
    <div className="nx-pj-activity">
      <Bar
        label="Filters"
        testId="activity-bar"
        right={
          <>
            <span className="nx-q nx-num" role="status">{on ? `${rows.length} of ${plural(scoped.length, "event")}` : plural(rows.length, "event")}</span>
            {on && <Command testId="show-all" onClick={() => { setF(EMPTY_ACTIVITY_FILTERS); setSearch(""); }}>Show all</Command>}
          </>
        }
      >
        <Pick
          name="By" testId="filter-actor" on={f.actorId !== null} value={f.actorId ? (userById.get(f.actorId) ?? "Someone who left") : "Anyone"}
          items={() => [{ label: "Anyone", checked: f.actorId === null, run: () => patch({ actorId: null }) }, "-", ...users.slice(0, 300).map((u): MenuItem => ({ label: u.name, lead: <Face name={u.name} size={16} />, checked: f.actorId === u.id, run: () => patch({ actorId: u.id }) }))]}
        />
        <PickMany
          name="What" testId="filter-action" on={f.actions.length > 0}
          value={manyWord(f.actions, "Anything", (a) => CHIP[a as keyof typeof CHIP] ?? a, "kinds")}
          list={() => <LiveTicks name="What happened" none="Anything" get={() => now.current.actions} ticks={FILTERABLE_ACTIONS.map((a) => ({ id: a, label: CHIP[a], lead: <Icon as={ICON[a]} size={14} /> }))} onToggle={(id) => setF((x) => ({ ...x, actions: toggle(x.actions, id as (typeof FILTERABLE_ACTIONS)[number]) }))} onNone={() => patch({ actions: [] })} />}
        />
        {!subteam && (
          <PickMany
            name="Subteam" testId="filter-subteam" on={f.subteamIds.length > 0} width={272}
            value={manyWord(f.subteamIds, "Every subteam", (id) => teamById.get(id)?.name ?? "A subteam", "subteams")}
            list={() => <LiveTicks name="Subteam" none="Every subteam" get={() => now.current.subteamIds} ticks={subteams.map((x) => ({ id: x.id, label: x.name, lead: <TeamGlyph code={x.code} size={14} /> }))} onToggle={(id) => setF((x) => ({ ...x, subteamIds: toggle(x.subteamIds, id) }))} onNone={() => patch({ subteamIds: [] })} />}
          />
        )}
      </Bar>
      <div className="nx-pj-activitylist">
        <DataList
          label={`Activity, ${title}`}
          groups={[{ id: "all", items: rows }]}
          getId={(r) => r.id}
          getLabel={(r) => r.target_name ?? r.target_type}
          describe={(r) => `${ACTION_LABEL[r.action]}${r.payload ? `, ${describePayload(r)}` : ""}`}
          columns={columns}
          selection={sel}
          onSelect={setSel}
          multi={false}
          onOpen={(r) => { const id = byId.get(r.id)?.target_id; if (id && taskIds.has(id)) onTask(id); }}
          persist="pm-activity"
          rowTestId="activity-row"
          empty={<Empty action={on ? <Command onClick={() => { setF(EMPTY_ACTIVITY_FILTERS); setSearch(""); }}>Show all</Command> : undefined}>{on ? "Nothing here passes the filters." : "Nothing has happened yet. Add, change or move a task and it is listed here."}</Empty>}
        />
      </div>
    </div>
  );
});
