/* What a testing folder holds, before any of it is added. */
import { useMemo, useState } from "react";
import { countRuns, saveDrafts, totals, type Draft, type Run, type Session } from "@helios/paddock";
import { ModuleBar } from "../shell";
import { Button, Checkbox, DateField, DraftField, Empty, Facts, Inspector, Section, cx, errorText, plural } from "../kit";
import { Frame } from "./Frame";
import { useHub, type Found } from "./hub";
import { TextLine } from "../bench/Form";
import { hours } from "./words";

export function ImportScreen() {
  const hub = useHub();
  if (!hub.found) return <><ModuleBar title="Testing folder" /><Frame body={<Empty action={<Button kind="filled" busy={hub.reading} onClick={() => void hub.read()}>Read a testing folder</Button>}>No folder has been read.</Empty>} /></>;
  return <Review key={hub.found.scan.root} found={hub.found} />;
}
function Review({ found }: { found: Found }) {
  const hub = useHub();
  const { data, dist } = hub;
  const [drafts, setDrafts] = useState(found.drafts);
  const [car, setCar] = useState(found.drafts.find((d) => d.existing)?.existing?.car ?? (hub.car || hub.cars[0] || (/SDM\d\d/i.exec(found.scan.root.split(/[\\/]/).pop() ?? "")?.[0].toUpperCase() ?? "")));
  const [saving, setSaving] = useState(false);
  const edit = (key: string, p: Partial<Draft>) => setDrafts((all) => all.map((d) => (d.key === key ? { ...d, ...p } : d)));
  // What the totals would be with these in: the same rule the rest of Paddock uses.
  const sums = useMemo(() => {
    const on = drafts.filter((d) => d.include);
    const replaced = new Set(on.flatMap((d) => (d.existing ? [d.existing.id] : [])));
    const sessions = [...data.sessions.filter((s) => !replaced.has(s.id)), ...on.map((d) => ({ ...(d.existing ?? {}), id: d.key || "root", car: d.existing?.car ?? car, date: d.date, created_at: d.existing?.created_at ?? "9" }) as Session)];
    const runs = [...data.runs.filter((r) => !replaced.has(r.session_id)), ...on.flatMap((d) => d.runs.map((r, i) => ({ id: `${d.key}/${i}`, session_id: d.key || "root", name: r.name, fingerprint: r.fingerprint, excluded: false, distance_override_m: null, metrics: r.metrics }) as Run))];
    const rows = countRuns(sessions, runs);
    return new Map(on.map((d) => { const r = rows.filter((x) => x.session.id === (d.key || "root")); return [d.key, { ...totals(r), copies: r.filter((x) => x.copyOf).length }]; }));
  }, [drafts, data, car]);
  const on = drafts.filter((d) => d.include);
  const add = (k: "km" | "engine_h" | "copies" | "runs") => [...sums.values()].reduce((a, p) => a + p[k], 0);
  // A day that is already here keeps its car.
  const fresh = drafts.some((d) => d.include && !d.existing), here = drafts.some((d) => d.include && d.existing);
  const why = !on.length ? "Pick at least one test day" : on.some((d) => !d.date) ? "A test day needs its date" : fresh && !car.trim() ? "Say which car it was" : null;
  const known = on.filter((d) => d.existing).length;
  const verb = known === 0 ? "Add" : known === on.length ? "Update" : "Save";
  const done = () => { hub.setFound(null); hub.go({ at: "season" }, { replace: true }); };
  const save = async () => {
    setSaving(true);
    try {
      const gone = await saveDrafts(drafts, car.trim());
      const did = verb === "Add" ? "added" : verb === "Update" ? "updated" : "saved";
      hub.note.show({ text: gone ? `${plural(on.length - gone, "test day")} ${did}. ${plural(gone, "test day")} ${gone === 1 ? "was deleted meanwhile and stays" : "were deleted meanwhile and stay"} deleted.` : `${plural(on.length, "test day")} ${did}, ${dist(add("km"))}.` });
      done();
    } catch (e) { hub.note.show({ tone: "error", text: `Nothing was added. ${errorText(String(e)) ?? ""}` }); setSaving(false); }
  };
  const folder = found.scan.root.split(/[\\/]/).filter(Boolean).pop() ?? found.scan.root;
  return (
    <>
      <ModuleBar title={folder} sub={`${plural(drafts.length, "test day")} found`} inspector={{ shown: true, onChange: () => {}, why: "They are part of this page" }} />
      <Frame
        stageHeight={156}
        stage={
          <section className="nx-stage nx-onstage nx-bn-stage" aria-label="What will be added">
            <div className="nx-bn-hero nx-bn-broad">
              <h1 className="nx-bn-huge nx-num">{dist(add("km"))}</h1>
              <p>{plural(on.length, "test day")}, {plural(add("runs"), "run")}, {hours(add("engine_h"))} of engine</p>
            </div>
            <div className="nx-bn-acts"><Button kind="filled" busy={saving} why={why} onClick={() => void save()}>{on.length === 1 ? `${verb} this test day` : `${verb} ${on.length || ""} test days`.replace("  ", " ")}</Button><Button onClick={done}>Cancel</Button></div>
          </section>
        }
        body={<div className="nx-pk-review nx-scroll" role="table" aria-label="Test days found">
          {drafts.map((d) => {
            const p = sums.get(d.key);
            return (
              <div key={d.key} role="row" className={cx(!d.include && "nx-pk-out")}>
                <Checkbox label={`Add ${d.name}`} checked={d.include} onChange={(include) => edit(d.key, { include })} />
                <DraftField small label="Test day" value={d.name} onCommit={(name) => edit(d.key, { name })} />
                <DateField small label={`Date of ${d.name}`} value={d.date || null} onCommit={(date) => edit(d.key, { date: date ?? "", guessed: false })} />
                <span className="nx-num nx-b5 nx-pk-num">{p ? dist(p.km) : ""}</span>
                <span className="nx-q nx-s12">{!d.include ? "" : !d.date ? <span className="nx-danger">Needs a date</span> : [d.guessed && <span key="y" className="nx-danger">Check the year. </span>, d.existing && "Updates the one here. ", !!p?.copies && `${plural(p.copies, "copy", "copies")} counted once.`]}</span>
              </div>
            );
          })}
        </div>}
        side={
          <Inspector>
            <Section level={2} title="Folder">{fresh && <div className="nx-bn-form"><TextLine label="Car" value={car} placeholder="SDM26" onCommit={setCar} />{here && <p className="nx-q nx-s12">Days that are already here keep their car.</p>}</div>}<Facts rows={[["Folder", found.scan.root], ["Logs", plural(found.scan.runs.length, "log")]]} /></Section>
            {add("copies") > 0 && <Section title="Copies"><p className="nx-q">{plural(add("copies"), "log")} in here also {add("copies") === 1 ? "is" : "are"} in an earlier test day. Each counts once, on the earlier date.</p></Section>}
            {found.scan.unconverted.length > 0 && <Section title="Not converted" count={found.scan.unconverted.length}><p className="nx-q">Raw logger files with no .ld or .csv beside them. They only count if another test day has them converted.</p><ul className="nx-pk-files nx-s12">{found.scan.unconverted.map((f) => <li key={f} className="nx-seltext">{f}</li>)}</ul></Section>}
            {found.scan.errors.length > 0 && <Section title="Could not be read" count={found.scan.errors.length}><ul className="nx-pk-files nx-s12">{found.scan.errors.map((f) => <li key={f.path} className="nx-seltext">{f.path}. {f.message}</li>)}</ul></Section>}
          </Inspector>
        }
      />
    </>
  );
}
