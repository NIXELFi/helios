import { memo, useMemo, type ReactNode } from "react";
import type { TaskStatus } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { PRIORITY_ORDER, PRIORITY_WORD, STATUS_ORDER, STATUS_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { Command, DateField, Face, Segmented, TaskRing, closeFloat, openPopover, type MenuItem } from "../../kit";
import { rankedPeople, type Work } from "../data";
import { inSubteam, isOpen, ownerIds, passesOnly, ringState, type Only } from "../model/tasks";
import type { Scope } from "../place";
import { useUi } from "../state";
import { shortDay } from "../text";
import { Bar, Pick, PickMany, Ticks, manyWord, type Tick } from "./Bar";
import { NoFace } from "./bits";
import { TeamGlyph } from "./TeamGlyph";

const toggle = (list: readonly string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
/** The three `only` filters that are about the due date. The others have a home of their own: Status and Owner. */
const DUE_ONLY: readonly Only[] = ["late", "week", "undated"];
const DUE_WORD: Record<string, string> = { late: "Late", week: "Next 7 days", undated: "No date" };

/** Dim or hide what the subteam and type ticks leave out: Classic's choice, under the ticks that need it. */
function Others() {
  const dim = useUi((s) => s.filter.dim);
  const set = useUi((s) => s.pickFilter);
  return (
    <div className="nx-pj-tickfoot">
      <Segmented label="Other tasks" items={[{ id: "dim", label: "Dim others" }, { id: "hide", label: "Hide others" }] as const} value={dim ? "dim" : "hide"} onChange={(v) => set({ dim: v === "dim" })} />
    </div>
  );
}

/** A list of ticks bound to one array of the filter. It reads the store itself, so it stays right while it is open. */
function FilterTicks({ field, name, none, ticks, others }: { field: "status" | "priority" | "type" | "team" | "subsystem"; name: string; none: string; ticks: readonly Tick[]; others?: boolean }) {
  const picked = useUi((s) => s.filter[field]);
  const set = useUi((s) => s.pickFilter);
  return <Ticks name={name} none={none} ticks={ticks} picked={picked} onToggle={(id) => set({ [field]: toggle(picked, id) })} onNone={() => set({ [field]: [] })} foot={others && picked.length > 0 ? <Others /> : undefined} />;
}

export function DueRange() {
  const from = useUi((s) => s.filter.from);
  const to = useUi((s) => s.filter.to);
  const set = useUi((s) => s.pickFilter);
  return (
    <div className="nx-pj-ticks" role="group" aria-label="Due between two days">
      <div className="nx-pj-tickhead"><span className="nx-b6">Due between</span>{(from || to) && <Command onClick={() => set({ from: null, to: null })}>Any due date</Command>}</div>
      <label className="nx-pj-two"><span className="nx-q">From</span><DateField small value={from} label="Due from" onCommit={(v) => set({ from: v, only: null })} /></label>
      <label className="nx-pj-two"><span className="nx-q">To</span><DateField small value={to} label="Due to" min={from} onCommit={(v) => set({ to: v, only: null })} /></label>
      <div className="nx-acts"><Command onClick={() => closeFloat()}>Done</Command></div>
    </div>
  );
}

/**
 * Classic's filters, in one calm row: status, owner, subteam, type, subsystem,
 * due and priority, each a word that opens its choices and turns to ink when it
 * is set. Search is the filter field in the toolbar, as in every other module.
 * What a view arranges (grouping, order, columns) follows in the same row.
 */
export const FilterBar = memo(function FilterBar({ work, scope, held, onRelease, extra }: { work: Work; scope: Scope; held?: number; onRelease?: () => void; extra?: ReactNode }) {
  const f = useUi((s) => s.filter);
  const set = useUi((s) => s.pickFilter);
  const clear = useUi((s) => s.pickClear);
  const subteams = usePmStore((s) => s.subteams);
  const subsystems = usePmStore((s) => s.subsystems);
  const projectId = usePmStore((s) => s.projectId);
  const me = usePmStore((s) => s.currentUserId);
  const users = usePmStore((s) => s.users);
  const [primary, setPrimary] = usePrimaryOnly();
  const teamId = scope.kind === "subteam" ? scope.id : null;
  const team = subteams.find((s) => s.id === teamId);
  const subs = teamId ? subsystemsForSubteam(subsystems, teamId, recallSharing(projectId)) : [];
  const { base, today, longest } = work;

  // How many of the scope each choice holds, so a count is read before it is pressed.
  const n = useMemo(() => {
    const status = new Map<string, number>();
    const priority = new Map<string, number>();
    const type = new Map<string, number>();
    const teamN = new Map<string, number>();
    const sub = new Map<string, number>();
    const who = new Map<string, number>();
    const due: Record<string, number> = { late: 0, week: 0, undated: 0 };
    let unowned = 0;
    const up = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (const t of base) {
      up(status, t.status);
      up(type, t.type);
      if (!isOpen(t)) continue;
      up(priority, t.priority);
      up(sub, t.subsystem_id ?? "-");
      for (const s of subteams) if (inSubteam(t, s.id)) up(teamN, s.id);
      const ids = ownerIds(t);
      if (!ids.length) unowned += 1;
      for (const id of ids) up(who, id);
      for (const o of DUE_ONLY) if (passesOnly(t, o, today, longest)) due[o]! += 1;
    }
    return { status, priority, type, team: teamN, sub, who, due, unowned };
  }, [base, subteams, today, longest]);

  const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? "Someone who left";
  const ownerItems = (): MenuItem[] => {
    const row = (id: string, label: string, name: string): MenuItem => ({ label, lead: <Face name={name} size={16} />, fact: n.who.get(id) ? String(n.who.get(id)) : undefined, checked: f.who === id, run: () => set({ who: id }) });
    // Who carries the open work here, the most first; everybody else is one step further.
    const people = rankedPeople(teamId).filter((p) => p.user.id !== me);
    const busy = people.filter((p) => n.who.has(p.user.id)).sort((a, b) => (n.who.get(b.user.id) ?? 0) - (n.who.get(a.user.id) ?? 0) || a.user.name.localeCompare(b.user.name));
    const idle = people.filter((p) => !n.who.has(p.user.id));
    return [
      { label: "Any owner", checked: f.who === null, run: () => set({ who: null }) },
      { label: "No owner", lead: <NoFace size={16} alone={false} />, fact: n.unowned ? String(n.unowned) : undefined, checked: f.who === "-", run: () => set({ who: "-" }) },
      "-",
      me ? row(me, `${nameOf(me)}, you`, nameOf(me)) : null,
      ...busy.slice(0, 60).map((p) => row(p.user.id, p.user.name, p.user.name)),
      idle.length > 0 && "-",
      idle.length > 0 && { label: busy.length ? "With no open task here" : "Everyone", items: idle.slice(0, 200).map((p) => row(p.user.id, p.user.name, p.user.name)) },
    ];
  };
  const dueOn = (f.only !== null && DUE_ONLY.includes(f.only)) || !!f.from || !!f.to;
  const dueValue = f.only && DUE_ONLY.includes(f.only) ? DUE_WORD[f.only]! : f.from && f.to ? `Due ${shortDay(f.from)} to ${shortDay(f.to)}` : f.from ? `Due from ${shortDay(f.from)}` : f.to ? `Due by ${shortDay(f.to)}` : "Any due date";
  const dueItems = (): MenuItem[] => [
    { label: "Any due date", checked: !dueOn, run: () => set({ only: f.only && DUE_ONLY.includes(f.only) ? null : f.only, from: null, to: null }) },
    ...DUE_ONLY.filter((o) => !(o === "late" && scope.kind === "late")).map((o): MenuItem => ({ label: DUE_WORD[o]!, fact: String(n.due[o] ?? 0), checked: f.only === o, run: () => set({ only: o, from: null, to: null }) })),
    "-",
    { label: "Between two days...", checked: !!f.from || !!f.to, run: () => { const el = document.querySelector('[data-t="filter-due"]'); if (el) setTimeout(() => openPopover(el, () => <DueRange />, { label: "Due between two days", width: 260, align: "start" }), 0); } },
  ];
  // Blocked, needs review and no owner were quick chips of their own once; they are Status and Owner choices, with their counts.
  const status = f.status;
  const showValue = !f.done ? "Open tasks only" : f.only === "longest" ? "Longest chain" : "All tasks";

  return (
    <Bar
      label="Filters"
      testId="filter-bar"
      right={
        <>
          {held ? <Command onClick={onRelease} data-tip="The list changed while you were in it">{held === 1 ? "1 change, show" : `${held} changes, show`}</Command> : null}
          {work.filtering && <span className="nx-q nx-num" role="status" data-tip={work.dimmed.size ? "The others are dimmed, not hidden" : undefined}>{work.shown.length - work.dimmed.size} of {base.length}</span>}
          {work.filtering && <Command testId="show-all" onClick={clear}>Show all</Command>}
        </>
      }
    >
      <PickMany
        name="Status" testId="filter-status" on={status.length > 0}
        value={manyWord(status, "Any status", (s) => STATUS_WORD[s as TaskStatus], "statuses")}
        list={() => <FilterTicks field="status" name="Status" none="Any status" ticks={STATUS_ORDER.map((s) => ({ id: s, label: STATUS_WORD[s], lead: <TaskRing state={ringState[s]} size={14} />, n: n.status.get(s) ?? 0 }))} />}
      />
      <Pick name="Owner" testId="filter-owner" on={f.who !== null} value={f.who === "-" ? "No owner" : f.who ? (f.who === me ? "Mine" : nameOf(f.who)) : "Any owner"} items={ownerItems} />
      {team ? (
        <Pick name="Shared tasks" testId="filter-led" on={primary} value={primary ? `Led by ${team.name}` : "Led or shared"} items={() => [
          { label: `Every task ${team.name} is on`, checked: !primary, run: () => setPrimary(false) },
          { label: `Only tasks led by ${team.name}`, checked: primary, run: () => setPrimary(true) },
        ]} />
      ) : (
        <PickMany
          name="Subteam" testId="filter-subteam" on={f.team.length > 0} width={272}
          value={manyWord(f.team, "Every subteam", (id) => subteams.find((s) => s.id === id)?.name ?? "A subteam", "subteams")}
          list={() => <FilterTicks field="team" name="Subteam" none="Every subteam" others ticks={subteams.map((s) => ({ id: s.id, label: s.name, lead: <TeamGlyph code={s.code} size={14} />, n: n.team.get(s.id) ?? 0 }))} />}
        />
      )}
      <PickMany
        name="Type" testId="filter-type" on={f.type.length > 0}
        value={manyWord(f.type, "Any type", (t) => TYPE_WORD[t as keyof typeof TYPE_WORD] ?? t, "types")}
        list={() => <FilterTicks field="type" name="Type" none="Any type" others ticks={TYPE_ORDER.map((t) => ({ id: t, label: TYPE_WORD[t], lead: <i className="nx-pj-dot" data-type={t} />, n: n.type.get(t) ?? 0 }))} />}
      />
      {subs.length > 0 && (
        <PickMany
          name="Subsystem" testId="filter-subsystem" on={f.subsystem.length > 0}
          value={manyWord(f.subsystem, "Any subsystem", (id) => (id === "-" ? "No subsystem" : (subs.find((x) => x.id === id)?.name ?? "A subsystem")), "subsystems")}
          list={() => <FilterTicks field="subsystem" name="Subsystem" none="Any subsystem" ticks={[...subs.map((x) => ({ id: x.id, label: x.name, n: n.sub.get(x.id) ?? 0 })), { id: "-", label: "No subsystem", n: n.sub.get("-") ?? 0 }]} />}
        />
      )}
      <Pick name="Due" testId="filter-due" on={dueOn} value={dueValue} items={dueItems} />
      <PickMany
        name="Priority" testId="filter-priority" on={f.priority.length > 0}
        value={manyWord(f.priority, "Any priority", (p) => `${PRIORITY_WORD[p as keyof typeof PRIORITY_WORD]} priority`, "priorities")}
        list={() => <FilterTicks field="priority" name="Priority" none="Any priority" ticks={PRIORITY_ORDER.map((p) => ({ id: p, label: PRIORITY_WORD[p], lead: <i className="nx-pj-dot" data-pr={p} />, n: n.priority.get(p) ?? 0 }))} />}
      />
      <Pick name="Show" testId="filter-show" on={!f.done || f.only === "longest"} value={showValue} items={() => [
        { label: "All tasks", checked: f.done, run: () => set({ done: true }) },
        { label: "Open tasks only", checked: !f.done, run: () => set({ done: false }) },
        "-",
        { label: "Only the longest chain", checked: f.only === "longest", run: () => set({ only: f.only === "longest" ? null : "longest" }) },
      ]} />
      {extra}
    </Bar>
  );
});
