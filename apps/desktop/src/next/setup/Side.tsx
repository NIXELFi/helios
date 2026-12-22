/* What a setup is, beside its numbers: its state, where it ran and what the drivers said. */
import { KPI_TEN_AXES, isExample, makeSetupComment, type Setup, type SetupComment } from "@helios/setup";
import { useData } from "@helios/paddock";
import { useShell } from "../shell";
import { Checkbox, Command, Facts, Inspector, NumberField, RowButton, Section, cx, dateText, plural } from "../kit";
import { Line, NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { nameOf, useHub, type Hub } from "./hub";
import { changeList } from "./rows";


export function SetupSide({ s, brief }: { s: Setup; brief?: boolean }) {
  const hub = useHub();
  const { open } = useShell();
  const paddock = useData();
  const set = (p: Partial<Setup>) => hub.edit("setups", s.id, p);
  const ref = hub.refOf(s);
  const changed = changeList(s, ref);
  const days = (paddock?.sessions ?? []).filter((d) => d.setup_id === s.id).sort((a, b) => b.date.localeCompare(a.date));
  const sim = hub.links.filter((l) => l.setup_id === s.id).length;
  const comments = hub.comments.filter((c) => c.setup_id === s.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <Inspector>
      <div className="nx-bn-ohead"><h2 className="nx-h-obj">{nameOf(s)}</h2><p className="nx-q">Version {s.version}, {dateText(s.created_at)}</p></div>
      <Section><div className="nx-bn-form">
        <TextLine label="Name" value={s.label} placeholder={`Version ${s.version}`} onCommit={(label) => set({ label })} />
        <PickLine<"dry" | "wet"> label="For" value={s.dry ? "dry" : "wet"} options={[{ id: "dry", label: "Dry" }, { id: "wet", label: "Wet" }]} onChange={(v) => set({ dry: v === "dry" })} />
        <PickLine label="Course" value={s.track_map_id || null} placeholder="Any" options={[...hub.maps.map((m) => ({ id: m.id, label: m.name || "No name" })), ...(hub.maps.length ? ["-" as const] : []), { id: "any", label: "Any" }]} onChange={(v) => set({ track_map_id: v === "any" ? "" : v })} />
        <Line label=""><Checkbox checked={s.ready} onChange={(ready) => set({ ready })}>Ready to run</Checkbox></Line>
      </div></Section>
      {hub.car && isExample(hub.car) && <Section title="Examples"><p className="nx-q">This car, its drivers and its lap times are made up. An earlier version of Helios added them.</p><Command onClick={() => deleteCar(hub, "The examples are deleted.")}>Delete the examples</Command></Section>}
      {ref && <Section title={`Changed from ${nameOf(ref)}`} count={changed.length || undefined}>
        {changed.length ? <Facts rows={changed.slice(0, brief ? 12 : 40).map((p) => [p.label, <span key="v"><span className="nx-b5">{p.now}</span> <span className="nx-q">was {p.was}</span></span>])} /> : <p className="nx-q">Nothing yet.</p>}
      </Section>}
      {(days.length > 0 || sim > 0) && <Section title="Ran at">
        <div className="nx-su-ran">{days.map((d) => <button key={d.id} type="button" onClick={() => open("paddock", { at: "day", id: d.id })}>{d.name}<span className="nx-q">{dateText(d.date)}</span></button>)}</div>
        {sim > 0 && <p className="nx-q">{plural(sim, "simulator run")}</p>}
        {days.length > 0 && <p className="nx-q nx-s12">To keep what it ran with, change a new version instead.</p>}
      </Section>}
      <Section title="Notes"><Words label="Notes" value={s.notes} placeholder="Why these changes" onCommit={(notes) => set({ notes })} /></Section>
      <Section title="Driver feedback" count={comments.length || undefined} command={<Command onClick={() => void hub.put("setup_comments", [makeSetupComment(s.id, "")])}>Add</Command>}>
        {comments.length ? comments.map((c) => <Feedback key={c.id} c={c} />) : <p className="nx-q">None yet.</p>}
      </Section>
    </Inspector>
  );
}
export function deleteCar(hub: Hub, say: string) {
  const ids = new Set(hub.mine.map((s) => s.id));
  const of = (rows: { id: string; setup_id: string }[]) => rows.filter((r) => ids.has(r.setup_id)).map((r) => r.id);
  void hub.remove({ vehicles: [hub.car!.id], setups: [...ids], setup_comments: of(hub.comments), setup_track_notes: of(hub.notes), sim_run_links: of(hub.links), rideroll_configs: hub.configs.filter((c) => c.vehicle_id === hub.car!.id).map((c) => c.id) }, say);
}

const PHASES = ["entry", "mid", "exit"] as const;
function Feedback({ c }: { c: SetupComment }) {
  const hub = useHub();
  const set = (p: Record<string, unknown>) => hub.edit("setup_comments", c.id, p);
  const rate = (key: (typeof KPI_TEN_AXES)[number]["key"], label: string) => <NumberField small allowEmpty label={label} min={0} max={10} value={c.kpis[key]} onCommit={(v) => set({ [`kpis.${key}`]: v })} />;
  return (
    <div className="nx-su-said">
      <div className="nx-bn-form">
        <TextLine label="Driver" value={c.driver} placeholder="Who drove" onCommit={(driver) => set({ driver })} />
        <NumLine label="Best lap" unit="s" digits={3} value={c.lap_time_s} onCommit={(lap_time_s) => set({ lap_time_s })} />
        <NumLine label="Balance" min={-5} max={5} step={1} digits={0} value={c.balance} onCommit={(balance) => set({ balance })} note="−5 pushes, 5 is loose" />
      </div>
      <div className="nx-su-rate">
        <span className="nx-q nx-s12">Out of 10</span>{PHASES.map((p) => <span key={p} className="nx-q nx-s12">{p === "mid" ? "Middle" : p === "entry" ? "Entry" : "Exit"}</span>)}
        <span className="nx-q">Control</span>{PHASES.map((p) => <span key={p}>{rate(`control_${p}`, `Control, ${p}`)}</span>)}
        <span className="nx-q">Stability</span>{PHASES.map((p) => <span key={p}>{rate(`stability_${p}`, `Stability, ${p}`)}</span>)}
        <span className="nx-q">Grip</span><span>{rate("grip_overall", "Grip overall")}</span>
      </div>
      <Words label="What the car did" value={c.comment} placeholder="What the car did, and where" onCommit={(comment) => set({ comment })} />
      <p className={cx("nx-q nx-s12 nx-su-when")}><span>{dateText(c.created_at)}</span><RowButton onClick={() => void hub.remove({ setup_comments: [c.id] }, "Feedback deleted.")}>Delete</RowButton></p>
    </div>
  );
}
