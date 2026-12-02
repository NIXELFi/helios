/* Who drives what, on which course, against whom. Helios owns the run; the simulator owns the rig. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconPlayerPlayFilled } from "@tabler/icons-react";
import { invoke } from "@tauri-apps/api/core";
import { GENERATED_EVENTS, PLATFORM_NAMES, PROFILES, TRACKS, VEHICLE_MODELS, deviceClass, hasTelemetry, normaliseSeed, parseGeneratedId, randomSeed, simSetExePath, thisPlatform, type SimBuild, type VehicleModel } from "../../modules/sim/api";
import { courseFor, generatedChoice, generatedEventOf, useAvailableBuild, useFeedPlatforms, useInstaller, useLaunchForm, writePrefs, readLaunchPrefs, type CourseChoice } from "../../modules/sim/state/launchForm";
import { installedVersion } from "../../modules/sim/components/useSimAutoUpdate";
import { plainError, Button, Checkbox, Command, Face, Inspector, OS, RadioList, Section, TextField, cx, openPopover, Popup, plural, sizeText, useStored } from "../kit";
import { ModuleBar } from "../shell";
import { useHub, best } from "./hub";
import { Frame, useStripDropped } from "./parts/Frame";
import { CoursePic } from "./parts/CoursePic";
import { RigScreen } from "./parts/RigScreen";
import { SyncFoot } from "./Sync";
import { boardFor, courseLabel, modelName } from "./model/boards";
import { time, who } from "./words";
import rigLight from "./art/rig-light.webp";
import rigDark from "./art/rig-dark.webp";

type Against = "record" | "you" | "nobody";

/** The launcher remembers the course it was last left on; a place can name another. */
export function courseLaunch(track: string): void {
  const p = readLaunchPrefs();
  const g = parseGeneratedId(track);
  if (g) writePrefs({ ...p, track: generatedChoice(g.event), seed: g.seed });
  else if (TRACKS.some((t) => t.id === track)) writePrefs({ ...p, track: track as CourseChoice });
}

export function LaunchScreen() {
  const hub = useHub();
  const want = hub.place.at === "launch" ? hub.place.track : undefined;
  // The form reads its settings when it mounts, so the course is set before it does.
  const set = useRef<string | undefined>(undefined);
  if (want && set.current !== want) {
    set.current = want;
    courseLaunch(want);
  }
  return <Form key={want ?? ""} />;
}

const DETAIL: Record<string, string> = { autocross: "685 m, one timed run", endurance: "2.12 km, lapped", skidpad: "Figure of eight", accel: "75 m from the line", mis: "No timed lap" };
const CAR: Record<number, string> = { 2: "Validated", 3: "Beta" };

function Form() {
  const hub = useHub();
  const { c, driver } = hub;
  const { status, update } = c;
  const form = useLaunchForm({ driver, onStatusChange: c.setStatus, onLaunched: (what) => c.setRunning(what.replace(" · ", ", ").replace(" β", "")) });
  const { prefs, set } = form;
  const [against, setAgainst] = useStored<Against>("helios.next.sim.against", "nobody");
  const track = courseFor(prefs);
  const cls = deviceClass({ profile: prefs.profile, detectedInput: undefined } as never);
  const b = useMemo(() => boardFor(c.allRuns, track, { device: cls, model: prefs.vehicleModel, era: null }), [c.allRuns, track, cls, prefs.vehicleModel]);
  // Times count only on the very board this drive would go on.
  const mine = b.device === cls && b.model === prefs.vehicleModel;
  const entries = mine ? (b.board?.entries ?? []) : [];
  const rec = entries[0] ? (hub.byId.get(entries[0].runId) ?? null) : null;
  const own = driver ? entries.find((e) => e.driverId === driver.id) : undefined;
  const ownRun = own ? (hub.byId.get(own.runId) ?? null) : null;
  const refRun = against === "record" ? rec : against === "you" ? ownRun : null;
  const refOk = !!refRun && hasTelemetry(refRun);
  const ready = !!status?.exePath;
  const here = useAvailableBuild(!!status && !ready);
  const inst = useInstaller(c.setStatus, here.setFeedError);
  const aids = [prefs.traction && "traction control", prefs.abs && "ABS", prefs.autoShift && "the automatic gearbox"].filter(Boolean) as string[];
  const busyWhy = !driver ? "Sign in to drive" : !status ? "Looking for the simulator" : !ready ? "The simulator is not on this computer" : update.installing ? "The simulator is being updated. It launches when that is done." : c.fetching ? "A lap is being fetched" : null;
  const go = async () => {
    const was = c.running;
    if (refOk) c.chase(refRun!);
    else await form.launch();
    if (was) hub.note.show({ text: "Sent to the simulator that is open." });
  };
  const installing = update.installing || inst.installing;
  const dropped = useStripDropped();
  const setCourse = (v: CourseChoice) => { set("track", v); if (generatedEventOf(v) && !normaliseSeed(prefs.seed)) set("seed", randomSeed()); };
  const setSeed = (s: string) => set("seed", s);

  const head = c.running ? "In the simulator" : courseLabel(track);
  const facts = c.running ? c.running : [parseGeneratedId(track) ? "A new course from a seed" : DETAIL[track], rec ? `record ${time(best(rec))}, ${who(rec, hub.isMe)}` : b.runs.length ? null : "nobody has driven it"].filter(Boolean).join(". ").replace(/\. record/, ". Record").replace(/\. nobody/, ". Nobody");

  return (
    <>
      <ModuleBar title="Launch" sub={courseLabel(track)} inspector={{ shown: true, onChange: hub.setInspector, why: "The run is set up here, so it stays" }} />
      <Frame
        className="nx-sm-launch"
        keep
        body={
          <section className="nx-stage nx-sm-rig" aria-label="Launch">
            <div className="nx-sm-rigart"><img className="nx-sm-lightart" src={rigLight} alt="" draggable={false} /><img className="nx-sm-darkart" src={rigDark} alt="" draggable={false} /><RigScreen /></div>
            <div className="nx-sm-launchhead">
              <h1 className="nx-h-big">{head}</h1>
              <p className="nx-q">{facts}{c.running ? "." : /[.]$/.test(facts) ? "" : "."}</p>
              {!c.running && ownRun && rec?.runId !== ownRun.runId && <p className="nx-q nx-num">Your best {time(best(ownRun))}.</p>}
              {!driver ? <Button kind="filled" onClick={hub.signIn}>Sign in to drive</Button> : !status ? <Button kind="filled" why="Looking for the simulator">Launch</Button> : ready || installing ? (
                <div className="nx-actions"><Button kind="filled" icon={IconPlayerPlayFilled} why={busyWhy} busy={form.busy || (!!c.pending && c.pending.action === "chase")} onClick={() => void go()}>{c.running ? "Send to the simulator" : "Launch"}</Button></div>
              ) : here.build ? (
                <div className="nx-actions"><Button kind="filled" onClick={() => void inst.install(here.build!)}>Install the simulator</Button><Button onClick={() => void form.pickExe()}>Choose it...</Button></div>
              ) : <div className="nx-actions"><Button kind="filled" onClick={() => void form.pickExe()}>Choose the simulator...</Button></div>}
              {!driver && <p className="nx-q nx-s12">A time is a claim about a person, so the driver is your account.</p>}
              {installing && <Progress label={`${update.installing ? "Updating" : "Installing"} the simulator${(update.build ?? here.build) ? ` to ${(update.build ?? here.build)!.version}` : ""}`} pct={update.installing ? pctOf(update.build, update.got) : inst.pct(here.build)} note={update.installing ? "Launching waits for it." : undefined} />}
              {!ready && !installing && status && <Missing here={here} />}
              {update.error && update.build && !installing && <p className="nx-danger nx-s12 nx-seltext">It could not be updated to {update.build.version}. {plainError(update.error) ?? update.error} <Command onClick={update.retry}>Try again</Command></p>}
              {update.installed && installedVersion(status) === update.installed && !installing && <p className="nx-q nx-s12">Simulator {update.installed} was installed just now.</p>}
              {form.error && <p className="nx-danger nx-s12 nx-seltext" role="alert">It did not start. {plainError(form.error) ?? form.error}</p>}
              {prefs.track === "mis" && <p className="nx-s12 nx-sm-say">Free roam has no timed lap, so nothing is filed. Choose Autocross or Endurance for a time.</p>}
              {!prefs.record && <p className="nx-s12 nx-sm-say">Recording is off. This drive leaves no log and no time.</p>}
              {prefs.record && aids.length > 0 && <p className="nx-s12 nx-sm-say">Not ranked: {aids.join(", ").replace(/, ([^,]*)$/, " and $1")} {aids.length > 1 ? "are" : "is"} on.</p>}
              {against !== "nobody" && !refOk && <p className="nx-s12 nx-q">{refRun ? "That lap is not kept, only its time, so it drives alone." : "There is no time to drive against on this board yet."}</p>}
            </div>
          </section>
        }
        side={
          <Inspector className="nx-sm-form" label="The run">
            {c.running && <p className="nx-sm-plate nx-s12">Changes here apply to the next run.</p>}
            {dropped && (
              <Section level={2} title="Course">
                <Popup<CourseChoice> label="Course" width="100%" value={prefs.track} options={COURSES.map((t) => ({ id: t.id, label: t.name }))} onChange={setCourse} />
                {generatedEventOf(prefs.track) && <Seed seed={prefs.seed} onSeed={setSeed} />}
              </Section>
            )}
            <Section level={2} title="Driver">
              {driver ? <div className="nx-sm-who"><Face name={driver.name} size={24} /><span className="nx-cut">{driver.name}</span></div> : <p className="nx-q">Nobody is signed in.</p>}
              <TextField label="Session" value={prefs.session} onChange={(v) => set("session", v)} placeholder="Session, such as rear bar stiff" maxLength={96} />
            </Section>
            <Section level={2} title="Controls"><RadioList label="Controls" value={prefs.profile} options={PROFILES.map((p) => ({ id: p.id, label: p.name }))} onChange={(v) => set("profile", v)} /></Section>
            <Section level={2} title="Car"><RadioList label="Car" value={String(prefs.vehicleModel)} options={VEHICLE_MODELS.map((m) => ({ id: String(m.id), label: modelName(m.id), note: CAR[m.id] }))} onChange={(v) => set("vehicleModel", (v === "3" ? 3 : 2) as VehicleModel)} /></Section>
            <Section level={2} title="Drive against">
              <RadioList<Against> label="Drive against" value={against} onChange={setAgainst} options={[
                { id: "record", label: rec && driver && rec.driverId === driver.id ? "The record, yours" : "The record", note: time(best(rec)) || "none" },
                { id: "you", label: "Your best", note: ownRun ? time(best(ownRun)) : "none" },
                { id: "nobody", label: "Nobody" },
              ]} />
            </Section>
            <Section level={2} title="Driver aids">
              <Checkbox checked={prefs.traction} onChange={(v) => set("traction", v)}>Traction control</Checkbox>
              <Checkbox checked={prefs.abs} onChange={(v) => set("abs", v)}>ABS</Checkbox>
              <Checkbox checked={prefs.autoShift} onChange={(v) => set("autoShift", v)}>Automatic gearbox</Checkbox>
              <p className="nx-q nx-s12">The real car has none. A time with any of them on is not ranked.</p>
            </Section>
            <Section level={2} title="Run">
              <Checkbox checked={prefs.record} onChange={(v) => set("record", v)}>Record the run</Checkbox>
              <Checkbox checked={prefs.autostart} onChange={(v) => set("autostart", v)}>Go straight to the grid</Checkbox>
              <Checkbox checked={prefs.windowed} onChange={(v) => set("windowed", v)}>In a window, 1600 x 900</Checkbox>
            </Section>
            <Simulator pick={() => void form.pickExe()} />
          </Inspector>
        }
        strip={<Courses choice={prefs.track} seed={prefs.seed} onChoice={setCourse} onSeed={setSeed} />}
        foot={<SyncFoot />}
      />
    </>
  );
}
const pctOf = (b: SimBuild | null, got: number) => (b?.bytes ? Math.min(100, (got / b.bytes) * 100) : null);

function Progress({ label, pct, note }: { label: string; pct: number | null; note?: string }) {
  return (
    <div className="nx-sm-inst" role="status">
      <span className="nx-s12">{label}{pct !== null ? <span className="nx-q nx-num">, {pct.toFixed(0)} %</span> : ""}</span>
      <span className="nx-sm-bar" role="progressbar" aria-label={label} aria-valuenow={pct === null ? undefined : Math.round(pct)}><i style={{ transform: `scaleX(${(pct ?? 8) / 100})` }} /></span>
      {note && <span className="nx-q nx-s12">{note}</span>}
    </div>
  );
}

function Missing({ here }: { here: ReturnType<typeof useAvailableBuild> }) {
  const hub = useHub();
  const [paths, setPaths] = useState(false);
  const offered = useFeedPlatforms(!here.checking && !here.feedError && here.build == null);
  const me = PLATFORM_NAMES[thisPlatform()] ?? thisPlatform();
  const searched = hub.c.status?.searched ?? [];
  return (
    <div className="nx-sm-missing">
      <p className="nx-s12 nx-q">The simulator does not come with Helios. Runs already recorded can still be read and compared.</p>
      {here.checking && <p className="nx-s12 nx-q">Looking for a build.</p>}
      {here.build && <p className="nx-s12 nx-q">Version {here.build.version}{here.build.bytes ? `, ${sizeText(here.build.bytes)}` : ""}. It is checked before it is installed.{here.build.notes ? ` ${here.build.notes}` : ""}</p>}
      {!here.build && !here.checking && !here.feedError && offered && <p className="nx-s12">{offered.length ? `There is no ${me} build yet, only ${offered.map((p) => PLATFORM_NAMES[p] ?? p).join(" and ")}. Whoever publishes the simulator can add one.` : "Nothing has been published for any computer yet."}</p>}
      {here.feedError && <p className="nx-s12 nx-danger nx-seltext">The list of builds could not be read. {here.feedError}</p>}
      {searched.length > 0 && <Command onClick={() => setPaths(!paths)}>{paths ? "Hide where it looked" : "Where it looked"}</Command>}
      {paths && <ul className="nx-sm-paths nx-scroll nx-seltext">{searched.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}

function Simulator({ pick }: { pick: () => void }) {
  const hub = useHub();
  const s = hub.c.status;
  const [error, setError] = useState<string | null>(null);
  const reveal = (path: string) => void invoke("reveal_in_explorer", { path }).then(() => setError(null)).catch((e) => setError(`The folder did not open. ${e instanceof Error ? e.message : String(e)}`));
  if (!s) return <Section level={2} title="Simulator"><p className="nx-q">Reading</p></Section>;
  const u = hub.c.update;
  const have = installedVersion(s);
  return (
    <Section level={2} title="Simulator">
      <p className="nx-q nx-s12">{s.exePath ? `${have ?? s.version ?? "Version unknown"}${u.build && have === u.build.version ? ", current" : ""}. ` : "Not on this computer. "}{plural(s.runCount, "run")} on this computer.{u.feedError ? " The list of builds cannot be reached." : ""}</p>
      {s.exePath && <p className="nx-q nx-s12 nx-seltext nx-cf-path">{s.exePath}{s.exeConfigured ? ", chosen by you" : ""}</p>}
      <div className="nx-sm-cmds">
        <Command onClick={() => reveal(s.runsDir)}>{OS === "win" ? "Runs in Explorer" : "Runs in Finder"}</Command>
        <Command onClick={pick}>Choose another...</Command>
        {s.exeConfigured && <Command onClick={() => { simSetExePath(null).then((n) => { hub.c.setStatus(n); setError(null); }).catch((e) => setError(`It was not forgotten. ${e instanceof Error ? e.message : String(e)}`)); }}>Search again</Command>}
        <Command why={u.installing ? "It is installing" : null} onClick={u.retry}>Look for an update</Command>
        <Command aria-haspopup="dialog" onClick={(e) => openPopover(e.currentTarget, () => <RigRule />, { label: "Rig settings" })}>Rig settings</Command>
      </div>
      {error && <p className="nx-danger nx-s12 nx-seltext">{error}</p>}
    </Section>
  );
}
function RigRule(): ReactNode {
  return (
    <div className="nx-sm-rule">
      <p>Helios decides what a run is: who, which course, which aids.</p>
      <p>How the rig feels is set in the simulator, on its Controls and Car pages, and stays with that rig: mapping and rotation, force feedback, pedals, the throttle map, the camera.</p>
      <p className="nx-q">What you choose here is for this run. It is not written over the rig's own settings, so the next person does not drive under your name.</p>
    </div>
  );
}

interface CourseItem { id: CourseChoice; name: string; detail: string; track: string }
const COURSES: readonly CourseItem[] = [
  ...TRACKS.map((t) => ({ id: t.id as CourseChoice, name: courseLabel(t.id), detail: DETAIL[t.id] ?? t.detail, track: t.id as string })),
  ...GENERATED_EVENTS.map((g) => ({ id: generatedChoice(g.event), name: `Generated ${g.name.toLowerCase()}`, detail: g.event === "autocross" ? "0.8 km from a seed" : "Lapped, from a seed", track: `gen:${g.event}` })),
];

function Seed({ seed, onSeed }: { seed: string; onSeed: (s: string) => void }) {
  return <span className="nx-sm-seed"><TextField label="Seed" small value={seed} onChange={onSeed} onBlur={() => onSeed(normaliseSeed(seed) || randomSeed())} maxLength={12} spellCheck={false} placeholder="K7Q2" /><Command onClick={() => onSeed(randomSeed())}>New seed</Command></span>;
}

function Courses({ choice, seed, onChoice, onSeed }: { choice: CourseChoice; seed: string; onChoice: (c: CourseChoice) => void; onSeed: (s: string) => void }) {
  const items = COURSES;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [choice]);
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d || (e.target as HTMLElement).tagName === "INPUT") return;
    e.preventDefault();
    const i = items.findIndex((x) => x.id === choice);
    const n = items[(i + d + items.length) % items.length]!;
    onChoice(n.id);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-key="${n.id}"]`)?.focus());
  };
  return (
    <div ref={ref} className="nx-sm-courses nx-scroll" role="radiogroup" aria-label="Course" onKeyDown={key}>
      {items.map((t) => {
        const on = t.id === choice;
        return (
          <div key={t.id} className="nx-sm-course">
            <button type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-key={t.id} className={cx("nx-sm-cbtn", on && "nx-sel")} onClick={() => onChoice(t.id)}>
              <span className="nx-sm-cframe"><CoursePic track={t.track} w={136} h={74} stroke={2} /></span>
              <b className="nx-cut">{t.name}</b>
              {!(on && generatedEventOf(t.id)) && <span className="nx-q nx-s12 nx-cut">{t.detail}</span>}
            </button>
            {on && generatedEventOf(t.id) && <Seed seed={seed} onSeed={onSeed} />}
          </div>
        );
      })}
    </div>
  );
}
