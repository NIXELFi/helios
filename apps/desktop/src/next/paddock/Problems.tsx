/* What broke, why, and what fixed it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
import { SEVERITY_LABEL, SYSTEMS, reliability, today, type Issue, type Severity } from "@helios/paddock";
import { ModuleBar } from "../shell";
import { Button, DataList, Empty, Inspector, Section, ToolButton, coldSelection, cx, dateText, only, plural, useSize, type Column, type DataListHandle, type Selection } from "../kit";
import { Frame } from "./Frame";
import { useHub } from "./hub";
import { newProblem } from "./new";
import { DateLine, Line, NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { useSteps } from "./parts/SeasonStrip";

export function ProblemsScreen({ id: asked }: { id?: string | null }) {
  const hub = useHub();
  const { issues, dist, total } = hub;
  const [sel, setSel] = useState<Selection>(coldSelection(asked ?? null));
  const [q, setQ] = useState("");
  const list = useRef<DataListHandle>(null);
  const here = issues.some((i) => i.id === asked);
  useEffect(() => { if (asked && here) setSel(coldSelection(asked)); }, [asked, here]);
  const x = issues.find((i) => i.id === only(sel)) ?? null;
  const f = q.trim().toLowerCase();
  const shown = [...issues].filter((i) => !f || `${i.title} ${i.system} ${i.cause} ${i.fix}`.toLowerCase().includes(f)).sort((a, b) => b.date.localeCompare(a.date));
  const open = shown.filter((i) => !i.fixed_on), fixed = shown.filter((i) => i.fixed_on);
  const r = reliability(issues, total.km);
  const columns = useMemo((): Column<Issue>[] => [
    { id: "d", head: "Date", width: 92, winWidth: 98, cell: (i) => <span className="nx-num">{dateText(i.date, { column: true })}</span> },
    { id: "t", head: "Problem", width: "flex", min: 160, grow: 1.4, cell: (i) => <span className="nx-cut">{i.title}</span> },
    { id: "s", head: "System", width: 116, hideBelow: 560, cell: (i) => <span className="nx-q nx-cut">{i.system}</span> },
    { id: "v", head: "How bad", width: 116, hideBelow: 460, cell: (i) => <span className={cx("nx-cut", i.severity === "stopped" ? "nx-danger" : i.severity === "minor" && "nx-q")}>{SEVERITY_LABEL[i.severity]}</span> },
    { id: "f", head: "Fix", width: "flex", min: 130, hideBelow: 760, cell: (i) => <span className="nx-q nx-cut">{i.fix}</span> },
  ], []);
  const set = (p: Partial<Issue>) => x && hub.edit("issues", x.id, p);
  return (
    <>
      <ModuleBar title="Problems" sub={issues.length ? `${r.open} open, ${issues.length - r.open} fixed` : "None logged"} commands={<ToolButton icon={IconPlus} label="Log a problem" onClick={() => void newProblem(hub)} />}
        filter={{ value: q, onChange: setQ, placeholder: "Filter problems", onLeave: () => list.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        body={<DataList ref={list} label="Problems" head pad={8} columns={columns} groups={[{ id: "open", title: "Open", count: open.length, items: open }, { id: "fixed", title: "Fixed", count: fixed.length, items: fixed }].filter((g) => g.items.length)}
          getId={(i) => i.id} getLabel={(i) => i.title} describe={(i) => `${i.system}, ${SEVERITY_LABEL[i.severity]}, ${i.fixed_on ? "fixed" : "open"}`} selection={sel} onSelect={setSel} multi={false} persist="paddock.problems"
          menu={(i) => [{ label: i.fixed_on ? "Open it again" : "Fixed today", run: () => hub.edit("issues", i.id, { fixed_on: i.fixed_on ? "" : today() }) }, "-", { label: "Delete", run: () => void hub.remove({ issues: [i.id] }, `${i.title} deleted.`) }]}
          empty={<Empty note={issues.length ? undefined : "Log what broke and what fixed it. Helios works out how far the car goes between failures."} action={issues.length ? <Button onClick={() => setQ("")}>Show all</Button> : <Button kind="filled" icon={IconPlus} onClick={() => void newProblem(hub)}>Log a problem</Button>}>{issues.length ? "Nothing matches." : "No problems logged."}</Empty>} />}
        side={x ? (
          <Inspector>
            <Section level={2}><div className="nx-bn-form">
              <TextLine label="Problem" value={x.title} validate={(v) => (v.trim() ? null : "Say what happened")} onCommit={(title) => set({ title })} />
              <PickLine<Severity> label="How bad" value={x.severity} options={(Object.keys(SEVERITY_LABEL) as Severity[]).map((s) => ({ id: s, label: SEVERITY_LABEL[s] }))} onChange={(severity) => set({ severity })} />
              <PickLine label="System" value={x.system} options={SYSTEMS.map((s) => ({ id: s as string, label: s }))} onChange={(system) => set({ system })} />
              <PickLine label="Test day" value={x.session_id || null} placeholder="Not at a test" options={[...hub.sessions.map((s) => ({ id: s.session.id, label: `${dateText(s.session.date)}, ${s.session.name}` })), "-" as const, { id: "none", label: "Not at a test" }]} onChange={(v) => { const s = hub.sessions.find((y) => y.session.id === v); set({ session_id: s ? v : "", ...(s ? { date: s.session.date } : {}) }); }} />
              <DateLine label="Date" value={x.date} onCommit={(date) => set({ date })} />
              {hub.parts.length > 0 && <PickLine label="Part" value={x.part_id || null} placeholder="Not a tracked part" options={[...hub.parts.map((p) => ({ id: p.part.id, label: p.part.name })), "-" as const, { id: "none", label: "Not a tracked part" }]} onChange={(v) => set({ part_id: v === "none" ? "" : v })} />}
              <NumLine label="Time lost" unit="min" digits={0} value={x.downtime_min} onCommit={(downtime_min) => set({ downtime_min })} />
            </div></Section>
            <Section title="What happened"><Words label="What happened" value={x.description} onCommit={(description) => set({ description })} /></Section>
            <Section title="Cause"><Words label="Cause" value={x.cause} onCommit={(cause) => set({ cause })} /></Section>
            <Section title="Fix"><Words label="Fix" value={x.fix} onCommit={(fix) => set({ fix })} />
              <div className="nx-bn-form nx-bn-gap">{x.fixed_on ? <DateLine allowEmpty label="Fixed on" value={x.fixed_on} onCommit={(fixed_on) => set({ fixed_on })} /> : <Line label=""><Button onClick={() => set({ fixed_on: today() })}>Fixed today</Button></Line>}</div>
            </Section>
          </Inspector>
        ) : undefined}
        strip={issues.length && total.km > 0 ? <FailureStrip issues={issues} value={x?.id ?? null} onPick={(id) => setSel(coldSelection(id))} head={r.km_per_failure != null ? `${dist(r.km_per_failure)} between failures, ${plural(r.failures, "failure")}` : "No failures, only minor problems"} /> : undefined}
      />
    </>
  );
}
/** Problems along the distance the car had gone. */
function FailureStrip({ issues, value, onPick, head }: { issues: Issue[]; value: string | null; onPick: (id: string) => void; head: string }) {
  const { total, dist } = useHub();
  const steps = useSteps();
  const [box, { w }] = useSize<HTMLDivElement>();
  const at = (i: Issue) => { let km = 0; for (const s of steps) { if (s.s.session.id === i.session_id) return s.from + s.s.km / 2; if (s.s.session.date <= i.date) km = s.to; } return km; };
  const x = (km: number) => 24 + (km / total.km) * Math.max(1, w - 48);
  const seen = new Map<number, number>();
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><span className="nx-b6">Along the distance</span><span className="nx-q nx-num">{head}</span></div>
      <div ref={box} className="nx-bn-plot" style={{ height: 84 }}>
        {w > 0 && <svg width={w} height={84} aria-hidden><line x1={24} x2={w - 24} y1={56} y2={56} stroke="var(--nx-line2)" strokeWidth={2} />{[0, 0.5, 1].map((k) => <text key={k} x={x(total.km * k)} y={78} textAnchor={k === 0 ? "start" : k === 1 ? "end" : "middle"} className="nx-bn-ax">{dist(total.km * k, 0)}</text>)}</svg>}
        {w > 0 && [...issues].sort((a, b) => a.date.localeCompare(b.date)).map((i) => {
          const px = x(at(i)), slot = Math.round(px / 14), n = seen.get(slot) ?? 0;
          seen.set(slot, n + 1);
          return <button key={i.id} type="button" className={cx("nx-pk-fail", i.severity !== "minor" && "nx-bad", i.fixed_on && "nx-done")} aria-pressed={value === i.id} style={{ left: px, top: 56 - n * 14 }} data-tip={`${i.title}, ${dateText(i.date)}`} aria-label={`${i.title}, ${dateText(i.date)}`} onClick={() => onPick(i.id)} />;
        })}
      </div>
    </div>
  );
}
