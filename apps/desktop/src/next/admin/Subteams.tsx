import { useEffect, useMemo, useRef, useState } from "react";
import { IconBolt, IconDots, IconEngine } from "@tabler/icons-react";
import {
  Button, Checkbox, ConfirmDialog, DataList, DraftField, Empty, ErrorBlock, Face, FaceStack, Icon, Inspector, LoadingRows, Mark, NO_SELECTION, NoteBar, Popup, RadioList, ReachLine, Section, SubteamGlyph, TextField, ToolButton,
  coldSelection, cx, handSelection, only, openContextMenu, openMenu, plural, useIsDark, type Column, type DataListHandle, type ListGroup, type MenuItem,
} from "../kit";
import { useShell } from "../shell";
import type { Project, Subteam } from "../../modules/org/data/useOrgData";
import { useAdmin, useOffline } from "./data";
import { PersonRows } from "./parts";
import { PROGRAM, leadsOf, say, wall, type AdminPerson, type Step } from "./model";
import { afterGrant, putFieldsBack, putRolesBack, sameField, type RoleUndo, type UndoEnd } from "./undo";
import { notMoved } from "./GrantLine";
import carDark from "../art/car-dark.webp";
import carLight from "../art/car-light.webp";
import frameDark from "../system/art/team-CHA-dark.webp";
import frameLight from "../system/art/team-CHA-light.webp";

/** Who is in each subteam, once. */
function useTeams() {
  const a = useAdmin();
  return useMemo(() => {
    const w = wall(a.people ?? [], a.subteams, a.roles ?? []);
    return new Map(w.map((t) => [t.id, t.people]));
  }, [a.people, a.subteams, a.roles]);
}

export interface SubteamsProps {
  filter: string;
  selected: string | null;
  cold: boolean;
  onSelect: (id: string) => void;
  onOpen: () => void;
  adding: boolean;
  setAdding: (v: boolean) => void;
  focusRef: React.MutableRefObject<(() => void) | null>;
  onClear: () => void;
}

export function Subteams(p: SubteamsProps) {
  const a = useAdmin();
  const offline = useOffline();
  const teams = useTeams();
  const list = useRef<DataListHandle>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    p.focusRef.current = () => list.current?.focus();
  }, [p.focusRef]);
  const editable = a.can("org.manage_structure");
  const whyNot = offline ?? (editable ? null : "Only someone who manages the structure changes this.");

  const toggle = async (proj: Project, s: Subteam) => {
    if (whyNot || busy) return;
    const k = `${proj.id}:${s.id}`;
    const now = a.mapKeys.has(k);
    setBusy(k);
    const r = await a.mut.setProjectSubteam(proj.id, s.id, !now);
    setBusy(null);
    if (!r.ok) return a.note.show({ text: `Not changed. ${say(r.error)}`, tone: "error" });
    a.mapQ.refetch();
    a.sayUndo(`${s.name} ${now ? "no longer builds" : "builds"} ${proj.name}.`, () => buildsBack(a, s.id, { [proj.id]: !now }, { [proj.id]: now }));
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  const q = p.filter.trim().toLowerCase();
  const shown = useMemo(() => a.subteams.filter((s) => !q || `${s.name} ${s.code}`.toLowerCase().includes(q)), [a.subteams, q]);
  const groups = useMemo<ListGroup<Subteam>[]>(() => [{ id: "all", items: shown }], [shown]);
  const knowsMap = a.mapQ.loaded && a.projectsQ.loaded;
  const columns = useMemo<Column<Subteam>[]>(() => [
    { id: "name", head: "Subteam", width: "flex", grow: 1.2, min: 150, cell: (s) => <><SubteamGlyph code={s.code} /><span className="nx-cut" data-tip={s.name}>{s.name}</span></> },
    ...(a.people ? [
      { id: "lead", head: "Lead", width: "flex" as const, grow: 1, min: 100, hideBelow: 520, cell: (s: Subteam) => { const l = leadsOf(a.people!, s.id); return l.length ? <span className="nx-cut">{l.map((x) => x.name + carOf(x, s.id)).join(", ")}</span> : <span className="nx-q">No lead</span>; } },
      { id: "people", head: "People", width: 132, hideBelow: 640, cell: (s: Subteam) => <><FaceStack names={(teams.get(s.id) ?? []).map((x) => x.name)} size={20} max={4} /><span className="nx-q">{(teams.get(s.id) ?? []).length}</span></> },
    ] : []),
    ...a.projects.map((proj): Column<Subteam> => ({
      id: `p${proj.id}`, head: proj.name, headTip: proj.program ? `The ${PROGRAM[proj.program]}` : "No kind chosen", width: 96, winWidth: 108, align: "center",
      cell: (s) => {
        const k = `${proj.id}:${s.id}`;
        // Not loaded is not unchecked.
        if (!knowsMap) return <span className="nx-q" data-tip="Not loaded">?</span>;
        if (busy === k) return <Mark name="ask" title="Saving" />;
        const on = a.mapKeys.has(k);
        return (
          <span role="checkbox" aria-checked={on} aria-disabled={whyNot ? true : undefined} aria-label={`${s.name} builds ${proj.name}`} data-tip={whyNot ?? undefined} className={cx("nx-ad-box", whyNot && "nx-ad-still")}
            onClick={(e) => { e.stopPropagation(); void toggleRef.current(proj, s); }} onPointerDown={(e) => e.stopPropagation()}>
            <span className="nx-check" aria-hidden>{on && <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.2 6.3l2.5 2.5l5-5.6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
          </span>
        );
      },
    })),
  ], [a.people, a.projects, a.mapKeys, knowsMap, teams, busy, whyNot]);

  const rowMenu = (s: Subteam): MenuItem[] => [
    ...a.projects.map((proj) => ({ label: proj.name, checked: a.mapKeys.has(`${proj.id}:${s.id}`), why: whyNot ?? (knowsMap ? null : "Not loaded yet."), run: () => void toggle(proj, s) })),
  ];

  if (!a.subteamsQ.loaded) return <div className="nx-ad-main">{a.subteamsQ.error ? <ErrorBlock page detail={say(a.subteamsQ.error)} onRetry={a.refresh}>The subteams did not load.</ErrorBlock> : <LoadingRows rows={14} label="Reading the subteams" />}</div>;
  const selection = p.selected && shown.some((s) => s.id === p.selected) ? (p.cold ? coldSelection(p.selected) : handSelection(p.selected)) : NO_SELECTION;
  return (
    <div className="nx-ad-main">
      <Cars teams={teams} whyNot={whyNot} />
      {(a.mapQ.error || a.projectsQ.error) && (
        <div className="nx-ad-line nx-ad-bad" role="alert"><span className="nx-cut">{knowsMap ? "Reading it again failed; what is shown may be old." : `Which subteam builds which car did not load. ${say(a.mapQ.error ?? a.projectsQ.error)}`}</span><Button small onClick={a.refresh}>Try again</Button></div>
      )}
      {q && <div className="nx-ad-line" role="status"><span className="nx-q nx-cut">{shown.length} of {a.subteams.length}, filtered by {p.filter.trim()}</span><Button small onClick={p.onClear}>Show all</Button></div>}
      <div className="nx-ad-fill">
        <DataList<Subteam>
          ref={list} label="Subteams" groups={groups} columns={columns} getId={(s) => s.id} getLabel={(s) => s.name} rowHeight={32} persist="admin.subteams"
          describe={(s) => a.projects.map((pr) => `${a.mapKeys.has(`${pr.id}:${s.id}`) ? "builds" : "not on"} ${pr.name}`).join(", ")}
          selection={selection} onSelect={(s) => { const id = only(s); if (id) p.onSelect(id); }} onOpen={p.onOpen} menu={rowMenu}
          onKey={(e, s) => { const n = Number(e.key); const proj = a.projects[n - 1]; if (!s || !n || !proj || e.metaKey || e.ctrlKey || e.altKey) return false; void toggle(proj, s); return true; }}
          empty={q ? <Empty action={<Button onClick={p.onClear}>Show all</Button>}>No subteam is called that.</Empty> : <Empty>There are no subteams yet.</Empty>}
        />
      </div>
      {p.adding && <AddLine onClose={() => p.setAdding(false)} onAdded={p.onSelect} />}
    </div>
  );
}

/** Which cars a subteam builds, put back where this window's marks still stand. */
const buildsBack = (a: ReturnType<typeof useAdmin>, subteamId: string, wrote: Record<string, boolean>, was: Record<string, boolean>): Promise<UndoEnd> =>
  putFieldsBack<Record<string, boolean>>(
    async () => {
      if (!(await a.fresh.subteam(subteamId))) return null;
      const now = await a.fresh.builds(subteamId);
      return Object.fromEntries(Object.keys(wrote).map((id) => [id, now.has(id)]));
    },
    wrote, was,
    async (patch) => {
      for (const [id, on] of Object.entries(patch)) {
        const u = await a.mut.setProjectSubteam(id, subteamId, on!);
        if (!u.ok) return say(u.error);
      }
      return null;
    },
    (id) => a.projects.find((x) => x.id === id)?.name ?? "car",
  );

const carOf = (p: AdminPerson, subteamId: string): string => {
  const r = p.roles.find((x) => x.role === "lead" && x.subteam_id === subteamId);
  return r?.program ? ` (${r.program === "ic" ? "combustion" : "electric"})` : "";
};

/** The cars as the thing above; what kind each is can be set here. */
function Cars({ teams, whyNot }: { teams: ReadonlyMap<string, AdminPerson[]>; whyNot: string | null }) {
  const a = useAdmin();
  const dark = useIsDark();
  const [busy, setBusy] = useState<string | null>(null);
  if (!a.projectsQ.loaded || a.projects.length === 0) return null;
  const knows = a.mapQ.loaded;
  const set = async (pr: Project, program: "ic" | "ev" | null) => {
    setBusy(pr.id);
    const before = pr.program;
    const r = await a.mut.setProjectProgram(pr.id, program);
    setBusy(null);
    if (!r.ok) return a.note.show({ text: `Not changed. ${say(r.error)}`, tone: "error" });
    a.projectsQ.refetch();
    a.sayUndo(`${pr.name} is ${program ? `the ${PROGRAM[program]}` : "not given a kind"}.`, () => putFieldsBack<{ program: "ic" | "ev" | null }>(() => a.fresh.project(pr.id) as Promise<Record<string, unknown> | null>, { program }, { program: before }, async () => {
      const u = await a.mut.setProjectProgram(pr.id, before);
      return u.ok ? null : say(u.error);
    }));
  };
  const few = a.projects.length <= 3;
  return (
    <div className={cx("nx-stage nx-ad-cars", !few && "nx-ad-many nx-scroll")}>
      {a.projects.map((pr) => {
        const subs = a.subteams.filter((s) => a.mapKeys.has(`${pr.id}:${s.id}`));
        const ppl = new Set(subs.flatMap((s) => (teams.get(s.id) ?? []).map((x) => x.user_id))).size;
        const art = pr.program === "ic" ? (dark ? carDark : carLight) : pr.program === "ev" ? (dark ? frameDark : frameLight) : null;
        return (
          <figure key={pr.id}>
            {art && <img src={art} alt="" draggable={false} />}
            <figcaption>
              <h2 className="nx-h-obj nx-cut" data-tip={pr.name}>{pr.name}</h2>
              <span className="nx-ad-kind">
                {busy === pr.id ? <Mark name="ask" title="Saving" /> : (
                  <Popup small label={`${pr.name} is`} value={pr.program ?? "none"} why={whyNot}
                    options={[{ id: "ic", label: "Combustion", lead: <Icon as={IconEngine} /> }, { id: "ev", label: "Electric", lead: <Icon as={IconBolt} /> }, { id: "none", label: "No kind" }]}
                    onChange={(v) => void set(pr, v === "none" ? null : (v as "ic" | "ev"))} />
                )}
              </span>
              {knows && <span className="nx-q">{plural(subs.length, "subteam")}{a.people ? `\n${plural(ppl, "person", "people")}` : ""}</span>}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

function AddLine({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const a = useAdmin();
  const offline = useOffline();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [car, setCar] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const before = useRef(new Set(a.subteams.map((s) => s.id)));
  const added = useRef<string | null>(null);
  const clash = a.subteams.find((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
  useEffect(() => {
    if (!added.current) return;
    const s = a.subteams.find((x) => !before.current.has(x.id) && x.name === added.current);
    if (!s) return;
    added.current = null;
    onAdded(s.id);
    onClose();
  }, [a.subteams, onAdded, onClose]);
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await a.mut.createSubteam(name.trim(), code.trim(), "", car);
    setBusy(false);
    if (!r.ok) return setError(say(r.error));
    a.note.show({ text: `${name.trim()} is added.` });
    added.current = name.trim();
    a.refresh();
  };
  const box = useRef<HTMLDivElement>(null);
  // The line gives the keyboard to its button; a name is typed first.
  useEffect(() => {
    const t = setTimeout(() => box.current?.querySelector("input")?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && name.trim() && !clash && !busy && !offline) {
      e.preventDefault();
      void go();
    }
  };
  return (
    <ReachLine commit="Add it" busy={busy} error={error} why={offline ?? (clash ? `There is a subteam called ${clash.name}.` : name.trim() ? null : "Give it a name.")} status={clash ? `There is a subteam called ${clash.name}.` : undefined} onCommit={() => void go()} onClose={onClose}
      extra={
        <div ref={box} className="nx-ad-addform" onKeyDown={onEnter}>
          <TextField label="Name" placeholder="Name" value={name} onChange={setName} />
          <TextField label="Code" placeholder="Code, or leave empty" value={code} onChange={setCode} style={{ width: 168 }} maxLength={8} />
          <Popup label="Car" placeholder="No car yet" value={car} options={[{ id: "", label: "No car yet" }, ...a.projects.map((x) => ({ id: x.id, label: x.name }))]} onChange={(v) => setCar(v || null)} />
        </div>
      }>
      A new subteam. It appears in Projects and when people sign up.
    </ReachLine>
  );
}

/* ---------- one subteam ---------- */

export function SubteamPane({ s, onPerson, onGone, foot }: { s: Subteam; onPerson: (id: string) => void; onGone: () => void; foot?: boolean }) {
  const a = useAdmin();
  const { open } = useShell();
  const offline = useOffline();
  const teams = useTeams();
  const people = teams.get(s.id) ?? [];
  const leads = a.people ? leadsOf(a.people, s.id) : [];
  const holders = a.people ? a.people.filter((p) => p.teamIds.includes(s.id)) : null;
  const [lead, setLead] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = a.can("org.manage_structure");
  const whyNot = offline ?? (editable ? null : "Only someone who manages the structure changes this.");
  const leadRole = a.roles?.find((r) => r.key === "lead") ?? null;
  const mayLead = leadRole && a.grants.subteamsFor(leadRole).some((x) => x.id === s.id);
  const knows = a.mapQ.loaded && a.projectsQ.loaded;

  /** One call writes the name and the color: the color goes as the server has it now. */
  const look = () => a.fresh.subteam(s.id) as Promise<Record<string, unknown> | null>;
  const rename = async (name: string) => {
    const shown = s.name;
    let now: Record<string, unknown> | null;
    try { now = await look(); } catch { return a.note.show({ text: "Not saved. Could not look first.", tone: "error" }); }
    if (!now) return a.note.show({ text: "Not saved. The subteam is gone.", tone: "error" });
    if (!sameField(now.name, shown)) {
      a.subteamsQ.refetch();
      return a.note.show({ text: `Not saved. It was renamed ${String(now.name)} just now. Look again.`, tone: "error" });
    }
    const r = await a.mut.updateSubteam(s.id, name, String(now.color ?? ""));
    if (!r.ok) return a.note.show({ text: `Not saved. ${say(r.error)}`, tone: "error" });
    a.subteamsQ.refetch();
    a.sayUndo(`Saved. Everyone sees ${name}.`, () => putFieldsBack(look, { name }, { name: shown }, async (_, row) => {
      const u = await a.mut.updateSubteam(s.id, shown, String(row.color ?? ""));
      return u.ok ? null : say(u.error);
    }));
  };
  const setBuilds = async (ids: string[]) => {
    const before = a.projects.filter((p) => a.mapKeys.has(`${p.id}:${s.id}`)).map((p) => p.id);
    const wrote: Record<string, boolean> = {};
    const put = async (): Promise<string | null> => {
      for (const p of a.projects) {
        const on = ids.includes(p.id);
        if (on === before.includes(p.id)) continue;
        const r = await a.mut.setProjectSubteam(p.id, s.id, on);
        if (!r.ok) return say(r.error);
        wrote[p.id] = on;
      }
      return null;
    };
    setBusy(true);
    const err = await put();
    setBusy(false);
    a.mapQ.refetch();
    if (err) return a.note.show({ text: `Not all of it was changed. ${err}`, tone: "error" });
    a.sayUndo(`${s.name} builds ${a.projects.filter((p) => ids.includes(p.id)).map((p) => p.name).join(" and ") || "no car"}.`, () => buildsBack(a, s.id, wrote, Object.fromEntries(Object.keys(wrote).map((id) => [id, before.includes(id)]))));
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    const r = await a.mut.deleteSubteam(s.id);
    setBusy(false);
    if (!r.ok) return setError(say(r.error));
    setDeleting(false);
    a.note.show({ text: `${s.name} is gone.` });
    a.refresh();
    onGone();
  };
  const noDelete = whyNot ?? (holders && holders.length ? `${plural(holders.length, "person holds", "people hold")} a role here. Move them first.` : null);
  const menu = (): MenuItem[] => [
    { label: "Show in Projects", run: () => open("pm", { scope: "subteam", subteamId: s.id }) },
    { label: "Copy name", run: () => void navigator.clipboard?.writeText(s.name).catch(() => {}) },
    "-",
    { label: "Delete subteam...", why: noDelete, run: () => setDeleting(true) },
  ];
  // Two cars read best as one choice; any other number as boxes.
  const two = a.projects.length === 2;
  const on = a.projects.filter((p) => a.mapKeys.has(`${p.id}:${s.id}`));
  return (
    <Inspector label={s.name} foot={
      <>
        {lead && <LeadLine s={s} people={people} leads={leads} onClose={() => setLead(false)} />}
        {foot && <NoteBar note={a.note.note} onClear={a.note.clear} />}
      </>
    }>
      <div className="nx-stage nx-ad-stage nx-ad-short"><span className="nx-ad-stageglyph" aria-hidden><SubteamGlyph code={s.code} size={72} /></span></div>
      <div className="nx-sec nx-ad-who" onContextMenu={(e) => openContextMenu(e, menu())}>
        <div className="nx-ad-nm">
          <h2 className="nx-h-obj nx-cut nx-seltext" data-tip={s.name}>{s.name}</h2>
          <span className="nx-q">{[s.code, a.people ? plural(people.length, "person", "people") : ""].filter(Boolean).join(", ")}</span>
        </div>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, menu(), { align: "end", label: "More" })} />
      </div>
      <Section title="Builds">
        {!knows ? <p className="nx-q">{a.mapQ.error || a.projectsQ.error ? "Not loaded." : "Reading it."}</p>
          : a.projects.length === 0 ? <p className="nx-q">There are no cars yet.</p>
          : two ? (
            <RadioList label="Builds" value={busy ? null : on.length === 2 ? "both" : on.length === 1 ? on[0]!.id : "none"}
              options={[{ id: a.projects[0]!.id, label: a.projects[0]!.name, why: whyNot }, { id: "both", label: "Both cars", why: whyNot }, { id: a.projects[1]!.id, label: a.projects[1]!.name, why: whyNot }, ...(on.length === 0 ? [{ id: "none", label: "No car", why: whyNot }] : [])]}
              onChange={(v) => void setBuilds(v === "both" ? a.projects.map((p) => p.id) : v === "none" ? [] : [v])} />
          ) : <p>{on.map((p) => p.name).join(", ") || "No car."}</p>}
      </Section>
      {a.people && (
        <Section title={leads.length > 1 ? "Leads" : "Lead"} command={<Button small why={offline ?? (mayLead ? null : `Only an admin or a lead of ${s.name} gives this.`)} onClick={() => setLead(true)}>{leads.length ? "Hand over..." : "Choose a lead..."}</Button>}>
          {leads.length ? leads.map((l) => (
            <button key={l.user_id} type="button" className="nx-prow" onClick={() => onPerson(l.user_id)}><Face name={l.name} size={24} /><span className="nx-cut">{l.name}</span><span className="nx-q">{carOf(l, s.id).replace(/[()]/g, "").trim()}</span></button>
          )) : <p className="nx-q">Nobody leads {s.name}.</p>}
        </Section>
      )}
      <Section title="Name">
        {editable ? <DraftField key={s.id} label="Subteam name" value={s.name} validate={(v) => (v.trim() ? null : "It needs a name.")} onCommit={(v) => void rename(v.trim())} disabled={!!offline} /> : <p>{s.name}</p>}
        {whyNot && <p className="nx-q nx-s12 nx-ad-whyline">{whyNot}</p>}
      </Section>
      {a.people && people.length > 0 && (
        <Section title="People" count={people.length}>
          <PersonRows people={people} onOpen={(p) => onPerson(p.user_id)} fact={(p) => p.roles.find((r) => r.subteam_id === s.id)?.label ?? p.roles[0]?.label ?? "Signed up here"} />
        </Section>
      )}
      {deleting && (
        <ConfirmDialog title={`Delete ${s.name}`} confirm="Delete subteam" destructive busy={busy} error={error} onConfirm={() => void remove()} onClose={() => setDeleting(false)}>
          <p>It disappears from Projects, from sign up and from every car. The server refuses while it still has tasks or systems. A subteam made again with this name is a new one.</p>
        </ConfirmDialog>
      )}
    </Inspector>
  );
}

function LeadLine({ s, people, leads, onClose }: { s: Subteam; people: AdminPerson[]; leads: AdminPerson[]; onClose: () => void }) {
  const a = useAdmin();
  const offline = useOffline();
  const able = people.filter((p) => !leads.includes(p));
  const [who, setWho] = useState<string | null>(null);
  const [step, setStep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const person = able.find((p) => p.user_id === who) ?? null;
  const old = leads.length === 1 ? leads[0]! : null;
  const eng = a.roles?.find((r) => r.key === "engineer" && r.scope === "subteam") ?? null;
  const mayStep = !!old && !!eng && a.grants.inScope(eng, s.id);
  const replaced = person?.roles.find((r) => r.subteam_id === s.id) ?? null;
  const go = async () => {
    if (!person) return;
    setBusy(true);
    setError(null);
    const steps = mayStep && step && old;
    const err = (await notMoved(a, person, [s.id])) ?? (steps ? await notMoved(a, old, [s.id]) : null) ?? (await a.runSteps(person.user_id, [{ do: "grant", role: "lead", subteamId: s.id }]));
    if (err) {
      setBusy(false);
      return setError(err);
    }
    const oldRank = old?.roles.find((r) => r.role === "lead" && r.subteam_id === s.id);
    let stepped: string | null = null;
    if (steps) stepped = await a.runSteps(old.user_id, [{ do: "grant", role: "engineer", subteamId: s.id }]);
    setBusy(false);
    a.refresh();
    if (stepped) a.note.show({ text: `${person.name} leads ${s.name}. ${old!.name} still does too: ${stepped}`, tone: "error" });
    else
      a.sayUndo(`${person.name} leads ${s.name}.`, () => {
        const give = (r: { role: string; program?: "ic" | "ev" | null }): Step[] => [{ do: "grant", role: r.role, subteamId: s.id }, ...(r.program ? [{ do: "program" as const, role: r.role, subteamId: s.id, program: r.program }] : [])];
        const jobs: RoleUndo[] = [];
        if (steps && oldRank) jobs.push({ userId: old.user_id, name: old.name, stood: [{ subteamId: s.id, roles: afterGrant(old, "engineer", s.id) }], steps: give(oldRank) });
        jobs.push({ userId: person.user_id, name: person.name, stood: [{ subteamId: s.id, roles: afterGrant(person, "lead", s.id) }], steps: replaced ? give(replaced) : [{ do: "revoke", role: "lead", subteamId: s.id }] });
        return putRolesBack(a.io, jobs);
      });
    onClose();
  };
  return (
    <ReachLine commit="Make lead" busy={busy} error={error} why={offline ?? (person ? null : able.length ? "Choose someone." : "Nobody else is in this subteam.")} status={able.length ? undefined : "Nobody else is in this subteam."} onCommit={() => void go()} onClose={onClose}
      extra={
        <>
          <Popup label="Person" placeholder="Choose someone" value={who} onChange={setWho} options={able.map((p) => ({ id: p.user_id, label: p.name, lead: <Face name={p.name} size={18} /> }))} />
          {replaced && <p className="nx-q nx-s12">Replaces {replaced.label} in {s.name}.</p>}
          {old && mayStep && <Checkbox checked={step} onChange={setStep}>{old.name} becomes Engineer</Checkbox>}
        </>
      }>
      {person ? <><b className="nx-b6">{person.name}</b> leads {s.name}.</> : <>Choose who leads {s.name}.</>}
    </ReachLine>
  );
}
