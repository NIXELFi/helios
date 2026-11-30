import { usePmStore } from "@pm/lib/pmStore";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { PRIORITY_ORDER, PRIORITY_WORD, STATUS_ORDER, STATUS_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { Checkbox, Command, Popup, TokenField, SubteamGlyph, Face } from "../../kit";
import { rankedPeople } from "../data";
import { ONLY_WORD, isFiltering, type Only } from "../model/tasks";
import type { Scope } from "../place";
import { useUi } from "../state";

const toggle = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** Everything that can hide a task, in one place. Nothing here survives a relaunch except what is drawn. */
export function FilterBox({ scope }: { scope: Scope }) {
  const f = useUi((s) => s.filter);
  const set = useUi((s) => s.setFilter);
  const clear = useUi((s) => s.clearFilter);
  const subsystems = usePmStore((s) => s.subsystems);
  const subteams = usePmStore((s) => s.subteams);
  const projectId = usePmStore((s) => s.projectId);
  const [primary, setPrimary] = usePrimaryOnly();
  const gcal = useUi((s) => s.gcal);
  const setGcal = useUi((s) => s.setGcal);
  const teamId = scope.kind === "subteam" ? scope.id : null;
  const team = subteams.find((s) => s.id === teamId);
  const subs = teamId ? subsystemsForSubteam(subsystems, teamId, recallSharing(projectId)) : [];
  const people = rankedPeople(teamId);
  return (
    <div className="nx-pj-filter">
      <div className="nx-pj-filterhead">
        <span className="nx-b6">Filter</span>
        {isFiltering(f) && <Command onClick={clear}>Show all</Command>}
      </div>
      <Group label="Person">
        <Popup
          small
          width="100%"
          label="Person"
          value={f.who ?? "*"}
          options={[{ id: "*", label: "Anyone" }, { id: "-", label: "No owner" }, "-", ...people.slice(0, 120).map((p) => ({ id: p.user.id, label: p.user.name, lead: <Face name={p.user.name} size={16} /> }))]}
          onChange={(id) => set({ who: id === "*" ? null : id })}
        />
      </Group>
      <Group label="Only">
        <Popup small width="100%" label="Only" value={f.only ?? "*"} options={[{ id: "*", label: "Everything" }, "-", ...(Object.keys(ONLY_WORD) as Only[]).map((id) => ({ id, label: ONLY_WORD[id] }))]} onChange={(id) => set({ only: id === "*" ? null : (id as Only) })} />
      </Group>
      <Group label="Status" grid>{STATUS_ORDER.map((s) => <Checkbox key={s} checked={f.status.includes(s)} onChange={() => set({ status: toggle(f.status, s) })}>{STATUS_WORD[s]}</Checkbox>)}</Group>
      <Group label="Priority" grid>{PRIORITY_ORDER.map((p) => <Checkbox key={p} checked={f.priority.includes(p)} onChange={() => set({ priority: toggle(f.priority, p) })}>{PRIORITY_WORD[p]}</Checkbox>)}</Group>
      <Group label="Type" grid>{TYPE_ORDER.map((t) => <Checkbox key={t} checked={f.type.includes(t)} onChange={() => set({ type: toggle(f.type, t) })}>{TYPE_WORD[t]}</Checkbox>)}</Group>
      {subs.length > 0 && (
        <Group label="Subsystem" grid>
          {subs.map((s) => <Checkbox key={s.id} checked={f.subsystem.includes(s.id)} onChange={() => set({ subsystem: toggle(f.subsystem, s.id) })}>{s.name}</Checkbox>)}
          <Checkbox checked={f.subsystem.includes("-")} onChange={() => set({ subsystem: toggle(f.subsystem, "-") })}>None</Checkbox>
        </Group>
      )}
      {!teamId && (
        <Group label="Subteam">
          <TokenField label="Subteam" placeholder="Any subteam" value={f.team} options={subteams.map((s) => ({ id: s.id, label: s.name, lead: <SubteamGlyph code={s.code} size={14} /> }))} onChange={(team) => set({ team })} />
        </Group>
      )}
      <div className="nx-pj-filtersw">
        <Checkbox checked={f.done} onChange={(done) => set({ done })}>Show done tasks</Checkbox>
        {team && <Checkbox checked={primary} onChange={setPrimary}>Only tasks led by {team.name}</Checkbox>}
        <Checkbox checked={gcal} onChange={setGcal}>Google Calendar in Calendar</Checkbox>
      </div>
      {f.only === "longest" && <p className="nx-q nx-s12">The longest chain of waiting tasks by estimate. Lag and dates are not counted.</p>}
    </div>
  );
}

function Group({ label, children, grid }: { label: string; children: React.ReactNode; grid?: boolean }) {
  return (
    <div className="nx-pj-filtergroup" role="group" aria-label={label}>
      <span className="nx-q nx-s12">{label}</span>
      <div className={grid ? "nx-pj-filtergrid" : undefined}>{children}</div>
    </div>
  );
}
