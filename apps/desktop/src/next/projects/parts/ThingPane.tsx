import { useRef, useState } from "react";
import type { CalendarEvent, EventRecurrence, Milestone, MilestoneType } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { MILESTONE_WORD, RECURRENCE_WORD } from "@pm/lib/labels";
import { isPlausibleIsoDate } from "@pm/lib/plausibleDate";
import { Button, Checkbox, Command, ConfirmDialog, DateField, Popup, Section, SubteamGlyph, TextArea, TextField, TokenField, buttonOrder, plural } from "../../kit";
import { offlineNow, readThing, ready, undoThing, type ThingTable } from "../actions";
import { differing, follow } from "../model/follow";
import { whyNotEvent, whyNotMilestone, type Rights } from "../model/rules";
import { useUi } from "../state";
import { shortDay, when } from "../text";
import { Row } from "./fields";
import type { GcalEvent } from "@pm/lib/useGcalEvents";
import { TeamGlyph } from "./TeamGlyph";

const close = () => useUi.getState().showThing(null);
const err = () => {
  const s = usePmStore.getState();
  const m = s.lastWriteError?.message ?? "The server refused it.";
  if (!s.lastWriteError?.needsReload) s.clearWriteError();
  return m;
};

/* ---------- a form beside a row that goes on living ---------- */

/**
 * Follows the row until a field is typed in. `look` is called right before a save:
 * it reads the row once more and answers the patch, or null when something there
 * has to be read by the person first (the clash line says what).
 */
export function useFollowed<T extends object>(live: T | null, start: T, busy: boolean) {
  const [base0, setBase] = useState<T>(live ?? start);
  const [d0, setD] = useState<T>(base0);
  // A newer answer than the one in the store: what the look before a save read.
  const [seen, setSeen] = useState<T | null>(null);
  const [from, setFrom] = useState(live);
  if (JSON.stringify(from) !== JSON.stringify(live)) { setFrom(live); setSeen(null); }
  const now = seen ?? live;
  // While a save is out the store shows it as done; it may still be taken back.
  const f = now && !busy ? follow(base0, d0, now) : { base: base0, d: d0, clash: [] as (keyof T)[], moved: false };
  if (f.moved) { setBase(f.base); setD(f.d); }
  return {
    base: f.base, d: f.d, clash: f.clash, now,
    set: (p: Partial<T>) => setD((x) => ({ ...x, ...p })),
    keep: (k: keyof T) => now && setD((x) => ({ ...x, [k]: now[k] })),
    mine: (k: keyof T) => now && setBase((x) => ({ ...x, [k]: now[k] })),
    look: async (read: () => Promise<T | null>): Promise<{ base: T; d: T } | "gone" | "unread" | "moved"> => {
      let row: T | null;
      try { row = await read(); } catch { return "unread"; }
      if (!row) return "gone";
      const g = follow(f.base, f.d, row);
      if (g.clash.length) { setSeen(row); return "moved"; }
      return { base: g.base, d: g.d };
    },
  };
}
export const LOOKED = { gone: "It is gone.", unread: "Could not look first, so nothing was changed.", moved: "It was changed just now. Look at it again." };
export const readForm = <T,>(table: ThingTable, id: string, form: (row: never) => T) => async (): Promise<T | null> => {
  const row = await readThing(table, id);
  return row ? form(row as never) : null;
};

export function Clashes<T extends object>({ f, words }: { f: ReturnType<typeof useFollowed<T>>; words: (k: keyof T, v: T) => [string, string] }) {
  if (!f.now) return null;
  return (
    <>
      {f.clash.map((k) => (
        <p key={String(k)} className="nx-b5" role="status">
          {words(k, f.now!)[0]} is {words(k, f.now!)[1] || "empty"} now, it was {words(k, f.base)[1] || "empty"}. <Command onClick={() => f.keep(k)}>Keep theirs</Command> <Command onClick={() => f.mine(k)}>Use mine</Command>
        </p>
      ))}
    </>
  );
}
const PICK = "Say which one stays first";
/** One id for every try of the same new thing: the first may have landed although its answer was lost. */
function useNewId(): () => [id: string, again: boolean] {
  const tried = useRef<string | null>(null);
  return () => {
    const again = tried.current !== null;
    return [(tried.current ??= crypto.randomUUID()), again];
  };
}

/* ---------- milestone ---------- */

const pickKeys = (o: object, like: object): Record<string, unknown> => Object.fromEntries(Object.keys(like).map((k) => [k, (o as Record<string, unknown>)[k]]));
const mileForm = (m: Milestone) => ({ name: m.name, target_date: m.target_date.slice(0, 10), type: m.type, description: m.description ?? "" });
const mileRow = (f: ReturnType<typeof mileForm>) => ({ name: f.name.trim(), target_date: f.target_date, type: f.type, description: f.description.trim() || null });

export function MilestonePane({ m, date, rights }: { m: Milestone | null; date?: string; rights: Rights }) {
  const why = whyNotMilestone(rights);
  const projectId = usePmStore((s) => s.projectId);
  const tasks = usePmStore((s) => s.tasks);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const newId = useNewId();
  const f = useFollowed(m ? mileForm(m) : null, { name: "", target_date: date ?? "", type: "gate" as MilestoneType, description: "" }, busy);
  const { name, type, description: text } = f.d;
  const on = f.d.target_date || null;
  const dirty = !m || Object.keys(differing(f.base, f.d)).length > 0;
  const bad = !name.trim() ? "Give it a name" : !on || !isPlausibleIsoDate(on) ? "Give it a date" : null;
  if (why && m) {
    return (
      <div className="nx-pj-pane">
        <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj">{m.name}</div></div>
        <p className="nx-q nx-pj-why">{MILESTONE_WORD[m.type]}, {shortDay(m.target_date)}</p>
        {m.description && <p className="nx-pj-why nx-seltext nx-pj-words">{m.description}</p>}
        <p className="nx-q nx-pj-why">{plural(tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date.slice(0, 10) <= m.target_date.slice(0, 10)).length, "open task")} due by then.</p>
        <p className="nx-q nx-s12 nx-pj-why">{why}</p>
      </div>
    );
  }
  const save = async () => {
    if (bad || busy || !ready()) return;
    if (f.clash.length) return;
    setBusy(true);
    setError(null);
    const s = usePmStore.getState();
    if (m) {
      const at = await f.look(readForm("milestones", m.id, mileForm));
      if (typeof at === "string") { setBusy(false); return setError(LOOKED[at]); }
      const wrote = differing(mileRow(at.base), mileRow(at.d));
      const was = pickKeys(mileRow(at.base), wrote);
      const ok = !Object.keys(wrote).length || (await s.updateMilestone(m.id, wrote));
      setBusy(false);
      if (!ok) return setError(err());
      useUi.getState().say({ text: `${at.d.name.trim()} saved.`, action: { label: "Undo", run: () => void undoThing({ table: "milestones", id: m.id, wrote, was, write: (p) => usePmStore.getState().updateMilestone(m.id, p) }) } });
    } else {
      const row = mileRow(f.d);
      const [id, again] = newId();
      const ok = await s.addMilestone({ id, project_id: projectId, ...row }, again);
      setBusy(false);
      if (!ok) return setError(err());
      useUi.getState().say({ text: `${row.name}, ${shortDay(row.target_date)}, added.` });
      close();
    }
  };
  return (
    <div className="nx-pj-pane">
      <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj">{m ? "Milestone" : "New milestone"}</div></div>
      <div className="nx-pj-form">
        <TextField value={name} onChange={(name) => { f.set({ name }); setError(null); }} placeholder="Name" label="Name" data-autofocus="" autoFocus={!m} />
        <Row label="Date"><DateField value={on} onCommit={(v) => f.set({ target_date: v ?? "" })} label="Date" allowEmpty={false} /></Row>
        <Row label="Kind"><Popup value={type} label="Kind" options={(Object.keys(MILESTONE_WORD) as MilestoneType[]).map((id) => ({ id, label: MILESTONE_WORD[id] }))} onChange={(type) => f.set({ type })} /></Row>
        <TextArea value={text} onChange={(description) => f.set({ description })} placeholder="Notes" rows={2} />
        {m && on && m.target_date.slice(0, 10) !== on && <p className="nx-q nx-s12">Everyone's plan groups by this date.</p>}
        <Clashes f={f} words={(k, v) => k === "target_date" ? ["Date", v.target_date && shortDay(v.target_date)] : k === "type" ? ["Kind", MILESTONE_WORD[v.type]] : [k === "name" ? "Name" : "Notes", v[k]]} />
        {error && <p className="nx-danger" role="alert">Not saved. {error}</p>}
        <div className="nx-acts">{buttonOrder(
          <Button key="s" busy={busy} why={why ?? bad ?? (f.clash.length ? PICK : null) ?? (dirty ? null : "Nothing changed") ?? (offlineNow() ? "Needs the server" : null)} onClick={() => void save()}>{m ? "Save for everyone" : "Add for everyone"}</Button>,
          <Button key="c" onClick={close}>Cancel</Button>,
        )}</div>
      </div>
      {m && <div className="nx-sec nx-pj-foot"><Command className="nx-danger" why={why} onClick={() => setAsking(true)}>Delete...</Command></div>}
      {asking && m && (
        <ConfirmDialog title={`Delete ${m.name}?`} confirm="Delete" destructive busy={busy} error={error} onClose={() => setAsking(false)} onConfirm={async () => {
          setBusy(true);
          const ok = await usePmStore.getState().deleteMilestone(m.id);
          setBusy(false);
          if (!ok) return setError(err());
          setAsking(false);
          useUi.getState().say({ text: `${m.name} deleted.` });
          close();
        }}>It leaves everyone's plan. No task is deleted. This cannot be undone.</ConfirmDialog>
      )}
    </div>
  );
}

/* ---------- event ---------- */

const eventForm = (e: CalendarEvent) => ({ title: e.title, date: e.date.slice(0, 10), all_subteams: e.all_subteams, subteam_ids: e.subteam_ids ?? [], type_tags: (e.type_tags ?? []).join(", "), description: e.description ?? "", recurrence: e.recurrence, recurrence_end: e.recurrence_end ?? null });
type EventForm = ReturnType<typeof eventForm>;
const eventRow = (f: EventForm) => ({ title: f.title.trim(), date: f.date, all_subteams: f.all_subteams, subteam_ids: f.all_subteams ? [] : f.subteam_ids, type_tags: f.type_tags.split(",").map((t) => t.trim()).filter(Boolean), description: f.description.trim() || null, recurrence: f.recurrence, recurrence_end: f.recurrence !== "none" ? f.recurrence_end : null });
const PAIRS = [["all_subteams", "subteam_ids"], ["recurrence", "recurrence_end"]] as const;
const EVENT_WORDS: Record<keyof EventForm, (v: EventForm, team: (id: string) => string) => [string, string]> = {
  title: (v) => ["Name", v.title], date: (v) => ["Date", v.date && shortDay(v.date)], all_subteams: (v) => ["Who it is for", v.all_subteams ? "everyone" : "some subteams"], subteam_ids: (v, team) => ["Subteams", v.subteam_ids.map(team).join(", ")],
  type_tags: (v) => ["Tags", v.type_tags], description: (v) => ["Notes", v.description], recurrence: (v) => ["Repeats", RECURRENCE_WORD[v.recurrence].toLowerCase()], recurrence_end: (v) => ["Until", v.recurrence_end ? shortDay(v.recurrence_end) : ""],
};

export function EventPane({ e, date, rights, defaultSubteamId }: { e: CalendarEvent | null; date?: string; rights: Rights; defaultSubteamId: string | null }) {
  const why = whyNotEvent(rights);
  const projectId = usePmStore((s) => s.projectId);
  const subteams = usePmStore((s) => s.subteams);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const newId = useNewId();
  const f = useFollowed(e ? eventForm(e) : null, { title: "", date: date ?? "", all_subteams: !defaultSubteamId, subteam_ids: defaultSubteamId ? [defaultSubteamId] : [], type_tags: "", description: "", recurrence: "none" as EventRecurrence, recurrence_end: null as string | null }, busy);
  const { title, all_subteams: all, subteam_ids: teams, type_tags: tags, description: text, recurrence: rec, recurrence_end: until } = f.d;
  const on = f.d.date || null;
  const dirty = !e || Object.keys(differing(eventRow(f.base), eventRow(f.d))).length > 0;
  const series = rec !== "none";
  const bad = !title.trim() ? "Give it a name" : !on || !isPlausibleIsoDate(on) ? "Give it a date" : !all && teams.length === 0 ? "Choose a subteam" : series && until && on && until < on ? "It ends before it starts" : null;
  if (why && e) {
    return (
      <div className="nx-pj-pane">
        <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj">{e.title}</div></div>
        <p className="nx-q nx-pj-why">{shortDay(e.date)}{e.recurrence !== "none" ? `, ${RECURRENCE_WORD[e.recurrence].toLowerCase()}${e.recurrence_end ? ` until ${shortDay(e.recurrence_end)}` : ""}` : ""}</p>
        <p className="nx-q nx-pj-why">{e.all_subteams ? "Everyone" : e.subteam_ids.map((id) => subteams.find((s) => s.id === id)?.name).filter(Boolean).join(", ")}</p>
        {e.description && <p className="nx-pj-why nx-seltext nx-pj-words">{e.description}</p>}
        <p className="nx-q nx-s12 nx-pj-why">{why}</p>
      </div>
    );
  }
  const save = async () => {
    if (bad || busy || !ready()) return;
    if (f.clash.length) return;
    setBusy(true);
    setError(null);
    const s = usePmStore.getState();
    if (e) {
      const at = await f.look(readForm("calendar_events", e.id, eventForm));
      if (typeof at === "string") { setBusy(false); return setError(LOOKED[at]); }
      const wrote = differing(eventRow(at.base), eventRow(at.d));
      const was = pickKeys(eventRow(at.base), wrote);
      const ok = !Object.keys(wrote).length || (await s.updateEvent(e.id, wrote));
      setBusy(false);
      if (!ok) return setError(err());
      useUi.getState().say({ text: `${at.d.title.trim()} saved.`, action: { label: "Undo", run: () => void undoThing({ table: "calendar_events", id: e.id, wrote, was, pairs: PAIRS, write: (p) => usePmStore.getState().updateEvent(e.id, p) }) } });
    } else {
      const row = eventRow(f.d);
      const [id, again] = newId();
      const ok = await s.addEvent({ id, project_id: projectId, ...row }, again);
      setBusy(false);
      if (!ok) return setError(err());
      useUi.getState().say({ text: `${row.title}, ${shortDay(row.date)}, added.` });
      close();
    }
  };
  return (
    <div className="nx-pj-pane">
      <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj">{e ? "Event" : "New event"}</div></div>
      <div className="nx-pj-form">
        <TextField value={title} onChange={(title) => { f.set({ title }); setError(null); }} placeholder="Name" label="Name" autoFocus={!e} />
        <Row label="Date"><DateField value={on} onCommit={(v) => f.set({ date: v ?? "" })} label="Date" allowEmpty={false} /></Row>
        <Row label="Repeats"><Popup value={rec} label="Repeats" options={(Object.keys(RECURRENCE_WORD) as EventRecurrence[]).map((id) => ({ id, label: RECURRENCE_WORD[id] }))} onChange={(recurrence) => f.set({ recurrence })} /></Row>
        {series && <Row label="Until"><DateField value={until} onCommit={(v) => f.set({ recurrence_end: v })} label="Until" min={on} /></Row>}
        {series && e && <p className="nx-q nx-s12">Changes every one of them, past and coming.</p>}
        <Checkbox checked={all} onChange={(v) => f.set({ all_subteams: v })}>Everyone</Checkbox>
        {!all && <TokenField label="Subteams" placeholder="Subteams" value={teams} onChange={(v) => f.set({ subteam_ids: v })} options={subteams.map((s) => ({ id: s.id, label: s.name, lead: <TeamGlyph code={s.code} size={14} /> }))} />}
        <Row label="Tags"><TextField value={tags} onChange={(v) => f.set({ type_tags: v })} placeholder="With commas" label="Tags" /></Row>
        <TextArea value={text} onChange={(description) => f.set({ description })} placeholder="Notes" rows={2} />
        <Clashes f={f} words={(k, v) => EVENT_WORDS[k](v, (id) => subteams.find((s) => s.id === id)?.name ?? "a subteam")} />
        {error && <p className="nx-danger" role="alert">Not saved. {error}</p>}
        <div className="nx-acts">{buttonOrder(
          <Button key="s" busy={busy} why={why ?? bad ?? (f.clash.length ? PICK : null) ?? (dirty ? null : "Nothing changed") ?? (offlineNow() ? "Needs the server" : null)} onClick={() => void save()}>{all ? (e ? "Save for everyone" : "Add for everyone") : e ? "Save" : "Add"}</Button>,
          <Button key="c" onClick={close}>Cancel</Button>,
        )}</div>
      </div>
      {e && <div className="nx-sec nx-pj-foot"><Command className="nx-danger" why={why} onClick={() => setAsking(true)}>Delete...</Command></div>}
      {asking && e && (
        <ConfirmDialog title={`Delete ${e.title}?`} confirm="Delete" destructive busy={busy} error={error} onClose={() => setAsking(false)} onConfirm={async () => {
          setBusy(true);
          const ok = await usePmStore.getState().deleteEvent(e.id);
          setBusy(false);
          if (!ok) return setError(err());
          setAsking(false);
          useUi.getState().say({ text: `${e.title} deleted.` });
          close();
        }}>{e.recurrence !== "none" ? `It repeats ${RECURRENCE_WORD[e.recurrence].toLowerCase()}. All of them leave everyone's calendar. ` : "It leaves everyone's calendar. "}This cannot be undone.</ConfirmDialog>
      )}
    </div>
  );
}

export function GcalPane({ g }: { g: GcalEvent }) {
  return (
    <div className="nx-pj-pane">
      <div className="nx-pj-panehead nx-pj-plainhead"><div className="nx-h-obj">{g.title}</div></div>
      <p className="nx-q nx-pj-why">{g.allDay ? shortDay(isoOf(g.startsAt)) : when(g.startsAt.toISOString())}{g.location ? `, ${g.location}` : ""}</p>
      {g.description && <Section><p className="nx-seltext nx-pj-words">{g.description}</p></Section>}
      <p className="nx-q nx-s12 nx-pj-why">From the team's Google Calendar. It is changed there.</p>
    </div>
  );
}
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
