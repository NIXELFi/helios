import { useMemo } from "react";
import type { Milestone, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { Command, Face, Section, SubteamGlyph, plural, subteamColor } from "../../kit";
import type { Work } from "../data";
import { ahead, goodDate, isLate, isOpen, ownerIds } from "../model/tasks";
import { whyNotMilestone, type Rights } from "../model/rules";
import { useUi } from "../state";
import { shortDay } from "../text";
import { NoFace } from "./bits";
import { TeamGlyph } from "./TeamGlyph";

/** Nothing selected: what is ahead of this scope, and who carries it. */
export function ScopePane({ work, title, rights, onMilestone, onTeam, onWho }: { work: Work; title: string; rights: Rights; onMilestone: (m: Milestone) => void; onTeam: (id: string) => void; onWho: (id: string) => void }) {
  const milestones = usePmStore((s) => s.milestones);
  const open = useMemo(() => work.base.filter(isOpen), [work.base]);
  const late = open.filter((t) => isLate(t, work.today)).length;
  const plan = useMemo(() => {
    const next = ahead(milestones, work.today);
    const n = new Map<string, number>();
    let after = 0;
    for (const t of open) {
      if (!goodDate(t.due_date) || isLate(t, work.today)) continue;
      const m = next.find((x) => t.due_date!.slice(0, 10) <= x.target_date.slice(0, 10));
      if (m) n.set(m.id, (n.get(m.id) ?? 0) + 1);
      else after += 1;
    }
    return { rows: next.map((m) => ({ m, n: n.get(m.id) ?? 0 })), after };
  }, [open, milestones, work.today]);
  const none = open.filter((t) => !t.due_date).length;
  const most = Math.max(1, late, none, plan.after, ...plan.rows.map((r) => r.n));
  const byTeam = useMemo(() => {
    const m = new Map<string, { name: string; code: string; n: number }>();
    for (const t of open) if (isLate(t, work.today) && t.subteam) m.set(t.subteam_id, { name: t.subteam.name, code: t.subteam.code, n: (m.get(t.subteam_id)?.n ?? 0) + 1 });
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  }, [open, work.today]);
  const topTeam = Math.max(1, ...byTeam.map(([, v]) => v.n));
  const topLoad = Math.max(1, ...work.load.map((l) => l.open));
  const unowned = open.filter((t) => ownerIds(t).length === 0).length;
  const wide = work.scope.kind === "car" || work.scope.kind === "late";
  return (
    <div className="nx-pj-pane" data-t="scope-pane">
      <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj nx-cut">{title}</div></div>
      <p className="nx-q nx-pj-why">{plural(open.length, "open task")}{late ? `, ${late} late` : ""}{unowned ? `, ${unowned} without an owner` : ""}</p>

      <Section title="Ahead" command={<Command why={whyNotMilestone(rights)} onClick={() => useUi.getState().showThing({ kind: "newMilestone", date: work.today })}>New milestone...</Command>}>
        <div className="nx-pj-meters">
          {late > 0 && <Meter label={<b className="nx-b6">Late</b>} n={late} of={most} />}
          {plan.rows.map(({ m, n }) => <Meter key={m.id} label={m.name} sub={shortDay(m.target_date)} n={n} of={most} onClick={() => onMilestone(m)} />)}
          {plan.after > 0 && <Meter label={plan.rows.length ? `After ${plan.rows[plan.rows.length - 1]!.m.name}` : "Dated"} n={plan.after} of={most} />}
          {none > 0 && <Meter label="No date" n={none} of={most} />}
        </div>
        {plan.rows.length === 0 && <p className="nx-q">No milestone ahead.</p>}
      </Section>

      {work.load.length > 0 && (
        <Section title="People">
          <div className="nx-pj-meters">
            {work.load.map((l) => <Meter key={l.user.id} lead={<Face name={l.user.name} size={18} />} label={l.user.name} n={l.open} of={topLoad} note={l.late ? `${l.late} late` : undefined} onClick={() => onWho(l.user.id)} />)}
            {unowned > 0 && <Meter lead={<NoFace size={18} alone={false} />} label="No owner" n={unowned} of={topLoad} onClick={() => onWho("-")} />}
          </div>
        </Section>
      )}
      {wide && byTeam.length > 0 && (
        <Section title="Late by subteam">
          <div className="nx-pj-meters">
            {byTeam.map(([id, v]) => <Meter key={id} lead={<TeamGlyph code={v.code} />} label={v.name} n={v.n} of={topTeam} color={subteamColor(v.code, "solid")} onClick={() => onTeam(id)} />)}
          </div>
        </Section>
      )}
    </div>
  );
}

function Meter({ lead, label, sub, n, of, color, note, onClick }: { lead?: React.ReactNode; label: React.ReactNode; sub?: string; n: number; of: number; color?: string; note?: string; onClick?: () => void }) {
  const inner = (
    <>
      {lead}
      <span className="nx-cut nx-pj-mlabel">{label}</span>
      {sub && <span className="nx-q nx-s12 nx-pj-msub">{sub}</span>}
      <span className="nx-pj-track" aria-hidden>{n > 0 && <i style={{ width: `${(n / of) * 100}%`, background: color ?? "var(--nx-glyph)" }} />}</span>
      <span className="nx-num nx-pj-mnum" data-tip={note}>{n}</span>
    </>
  );
  return onClick ? <button type="button" className="nx-pj-meter" onClick={onClick}>{inner}</button> : <div className="nx-pj-meter">{inner}</div>;
}

export const lateOf = (list: readonly TaskRow[], today: string): number => list.filter((t) => isLate(t, today)).length;
