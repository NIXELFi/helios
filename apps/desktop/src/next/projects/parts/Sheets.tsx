import { useMemo, useRef, useState, type ReactNode } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import type { TaskPriority, TaskRow, TaskStatus, TaskType } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_ORDER, PRIORITY_WORD, STATUS_ORDER, STATUS_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { MAX_ESTIMATE_DAYS } from "@pm/lib/estimateDays";
import { buildDeadlineReport, reportToMarkdown, reportToPlainText } from "@pm/lib/deadlineReport";
import { buildNewTask, rememberLastSubteam, recallLastSubteam } from "@pm/lib/newTask";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { wouldCreateCycle } from "@pm/lib/taskGraph";
import { Button, Command, ConfirmDialog, DateField, Face, Icon, NumberField, Popup, Segmented, Sheet, SubteamGlyph, TaskRing, TextArea, TextField, buttonOrder, dueText, handSelection, plural, useDraft } from "../../kit";
import { IconChevronDown, IconSelector, IconX } from "@tabler/icons-react";
import { offlineNow, personName, ready, undoThing } from "../actions";
import { differing } from "../model/follow";
import { Clashes, LOOKED, readForm, useFollowed } from "./ThingPane";
import { ringState } from "../model/tasks";
import { nameList, sees } from "../model/people";
import { whyNotCreate, type Rights } from "../model/rules";
import { useUi, type DeleteSpec, type NewTaskDefaults } from "../state";
import { shortDay } from "../text";
import { NoFace } from "./bits";
import { landOnWork } from "./keys";
import { openPersonPick, openSubteamPick, openTaskPick } from "./pickers";
import { taskSubtree } from "@pm/lib/taskGraph";

const closeSheet = () => useUi.getState().showSheet(null);
const reason = () => {
  const s = usePmStore.getState();
  const m = s.lastWriteError?.message ?? "The server refused it.";
  if (!s.lastWriteError?.needsReload) s.clearWriteError();
  return m;
};

/* ---------- new task ---------- */

/** Title, owner, due, subteam. The rest waits under More. The owner starts as you. */
export function NewTaskSheet({ defaults, rights, mySubteamId }: { defaults: NewTaskDefaults; rights: Rights; mySubteamId: string | null }) {
  const s = usePmStore();
  const [title, setTitle] = useDraft("pm:new:title");
  const [subteamId, setSubteam] = useState(() => {
    const ok = (id: string | null | undefined) => (id && s.subteams.some((x) => x.id === id) ? id : null);
    return ok(defaults.subteamId) ?? ok(mySubteamId) ?? ok(recallLastSubteam()) ?? s.subteams[0]?.id ?? "";
  });
  const [ownerId, setOwner] = useState<string | null>(defaults.ownerId === undefined ? (rights.role === "viewer" ? null : rights.me) : defaults.ownerId);
  const [start, setStart] = useState<string | null>(defaults.start ?? null);
  const [due, setDue] = useState<string | null>(defaults.due ?? null);
  const [status, setStatus] = useState<TaskStatus>(defaults.status ?? "not_started");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [type, setType] = useState<TaskType>("general");
  const [subsystemId, setSubsystem] = useState<string | null>(defaults.subsystemId ?? null);
  const [parentId, setParent] = useState<string | null>(defaults.parentId ?? null);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [mrl, setMrl] = useState<number | null>(null);
  const [notes, setNotes] = useDraft("pm:new:notes");
  const [co, setCo] = useState<string[]>([]);
  const [share, setShare] = useState<string[]>([]);
  const [before, setBefore] = useState<string[]>([]);
  const [after, setAfter] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One id for every try: the first may have landed although its answer was lost.
  const tried = useRef<string | null>(null);

  const subteam = s.subteams.find((x) => x.id === subteamId) ?? null;
  const subs = useMemo(() => subsystemsForSubteam(s.subsystems, subteamId, recallSharing(s.projectId)), [s.subsystems, subteamId, s.projectId]);
  const subsystem = subs.some((x) => x.id === subsystemId) ? subsystemId : null;
  const bad = !title.trim() ? "Give it a title" : !subteam ? "Choose a subteam" : start && due && due < start ? "It is due before it starts" : null;
  const why = whyNotCreate(rights) ?? bad ?? (offlineNow() ? "Needs the server" : null);
  const parent = parentId ? s.tasks.find((t) => t.id === parentId) : null;
  // A task and its own successor cannot both wait on each other.
  const loops = before.some((b) => after.some((a) => a === b || wouldCreateCycle([...s.dependencies, { predecessor_id: b, successor_id: "new" }], "new", a) !== null));
  const told = [...new Set([ownerId, ...co].filter((id): id is string => !!id && id !== rights.me))].map(personName);

  const go = async () => {
    if (why || busy || loops || !ready()) return;
    const task = buildNewTask(
      { title, subteam_id: subteamId, subsystem_id: subsystem, parent_task_id: parentId, owner_id: ownerId, co_owner_ids: co, start_date: start, due_date: due, status, priority, type, estimate_days: estimate, mrl, description: notes },
      { projectId: s.projectId, subteams: s.subteams, subsystems: s.subsystems, users: s.users },
    );
    if (!task) return setError("Choose a subteam.");
    const again = tried.current !== null;
    tried.current = task.id = tried.current ?? task.id;
    setBusy(true);
    setError(null);
    const ok = await s.addTask(task, { extraSubteamIds: share.filter((x) => x !== subteamId), prerequisiteIds: before, dependentIds: after, again });
    setBusy(false);
    if (!ok && !usePmStore.getState().tasks.some((t) => t.id === task.id)) return setError(reason());
    rememberLastSubteam(subteamId);
    setTitle("");
    setNotes("");
    const ui = useUi.getState();
    ui.showSheet(null);
    ui.select(handSelection(task.id));
    useUi.setState({ fresh: task.id });
    ui.say(
      ok
        ? {
            text: `${task.title} added.${told.length ? ` ${nameList(told)} ${told.length === 1 ? "is" : "are"} told.` : ""}`,
            // It can be taken away again only while nobody else has touched it.
            action: {
              label: told.length ? "Delete it..." : "Undo",
              run: () => {
                const now = usePmStore.getState().tasks.find((t) => t.id === task.id);
                if (!now || !ready()) return;
                const same = now.title === task.title && now.status === task.status && now.owner_id === task.owner_id && now.due_date === task.due_date && now.start_date === task.start_date && now.priority === task.priority && (now.description ?? "") === (task.description ?? "") && now.subteam_id === task.subteam_id && !usePmStore.getState().links.some((l) => l.task_id === task.id) && !usePmStore.getState().comments.some((c) => c.task_id === task.id) && !usePmStore.getState().tasks.some((t) => t.parent_task_id === task.id);
                if (told.length || !same) return ui.setDeleting({ ids: [task.id] });
                void usePmStore.getState().deleteTaskTree(task.id).then((gone) => {
                  ui.say(gone ? { text: "Undone." } : { text: `Not undone. ${reason()}`, tone: "error" });
                  if (gone) setTimeout(landOnWork, 0);
                });
              },
            },
          }
        : { text: reason(), tone: "error" },
    );
  };

  return (
    <Sheet
      title="New task"
      width={520}
      onClose={closeSheet}
      actions={
        <>
          {told.length > 0 && <span className="nx-q nx-s12 nx-sp">{sees(told)}</span>}
          {buttonOrder(<Button key="a" busy={busy} why={why ?? (loops ? "It cannot both wait on a task and hold it up" : null)} testId="new-task-add" onClick={() => void go()}>Add task</Button>, <Button key="c" onClick={closeSheet}>Cancel</Button>)}
        </>
      }
    >
      <div
        className="nx-pj-newtask"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (e.target as Element).getAttribute("data-t") === "new-task-title")) {
            e.preventDefault();
            void go();
          }
        }}
      >
        <TextField value={title} onChange={setTitle} placeholder="Title" label="Title" data-autofocus="" data-t="new-task-title" maxLength={200} />
        {parent && <p className="nx-q nx-s12">Part of {parent.title}. <Command onClick={() => setParent(null)}>Not part of it</Command></p>}
        <Two label="Owner">
          <button type="button" className="nx-popup" aria-haspopup="true" onClick={(e) => openPersonPick(e.currentTarget, { label: "Owner", subteamId, current: ownerId, none: "No owner", onPick: setOwner })}>
            {ownerId ? <Face name={personName(ownerId)} size={18} /> : <NoFace size={18} alone={false} />}<span className="nx-cut">{personName(ownerId)}</span><Icon as={IconSelector} size={14} />
          </button>
        </Two>
        <Two label="Due"><DateField value={due} onCommit={setDue} label="Due" min={start} /></Two>
        <Two label="Subteam">
          <button type="button" className="nx-popup" aria-haspopup="true" onClick={(e) => openSubteamPick(e.currentTarget, { label: "Subteam", current: subteamId, onPick: setSubteam })}>
            {subteam && <SubteamGlyph code={subteam.code} size={14} />}<span className="nx-cut">{subteam?.name ?? "Choose"}</span><Icon as={IconSelector} size={14} />
          </button>
        </Two>
        <button type="button" className="nx-pj-fold" aria-expanded={more} onClick={() => setMore(!more)}><Icon as={IconChevronDown} size={12} stroke={2} /> <span className="nx-b6">More</span></button>
        {more && (
          <>
            <Two label="Start"><DateField value={start} onCommit={setStart} label="Start" /></Two>
            <Two label="Status"><Popup label="Status" value={status} options={STATUS_ORDER.map((id) => ({ id, label: STATUS_WORD[id], lead: <TaskRing state={ringState[id]} size={14} /> }))} onChange={setStatus} /></Two>
            <Two label="Priority"><Popup label="Priority" value={priority} options={PRIORITY_ORDER.map((id) => ({ id, label: PRIORITY_WORD[id] }))} onChange={setPriority} /></Two>
            <Two label="Type"><Popup label="Type" value={type} options={TYPE_ORDER.map((id) => ({ id, label: TYPE_WORD[id] }))} onChange={setType} /></Two>
            <Two label="Subsystem"><Popup label="Subsystem" value={subsystem ?? "-"} options={[{ id: "-", label: "No subsystem" }, ...subs.map((x) => ({ id: x.id, label: x.name }))]} onChange={(id) => setSubsystem(id === "-" ? null : id)} /></Two>
            <Two label="Part of"><Pick text={parent?.title ?? "No task"} muted={!parent} onOpen={(el) => openTaskPick(el, { label: "Part of", tasks: s.tasks, none: "No task", current: parentId, nearSubteamId: subteamId, onPick: setParent })} /></Two>
            <Two label="Estimate"><NumberField value={estimate} label="Estimate" unit="days" min={0} max={MAX_ESTIMATE_DAYS} allowEmpty width={110} placeholder="None" onCommit={setEstimate} /></Two>
            <Two label="Readiness"><Popup label="Manufacturing readiness" value={mrl === null ? "-" : String(mrl)} options={[{ id: "-", label: "None" }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: String(n), label: `MRL ${n}` }))]} onChange={(id) => setMrl(id === "-" ? null : Number(id))} /></Two>
            <Two label="Also on it"><Tokens ids={co.filter((id) => id !== ownerId)} name={personName} lead={(id) => <Face name={personName(id)} size={16} />} onRemove={(id) => setCo(co.filter((x) => x !== id))} onAdd={(el) => openPersonPick(el, { label: "Also on it", subteamId, skip: new Set([...co, ...(ownerId ? [ownerId] : [])]), onPick: (id) => id && setCo([...co, id]) })} /></Two>
            <Two label="Shared with"><Tokens ids={share.filter((id) => id !== subteamId)} name={(id) => s.subteams.find((x) => x.id === id)?.name ?? ""} lead={(id) => <SubteamGlyph code={s.subteams.find((x) => x.id === id)?.code} size={13} />} onRemove={(id) => setShare(share.filter((x) => x !== id))} onAdd={(el) => openSubteamPick(el, { label: "Share with", skip: new Set([subteamId, ...share]), onPick: (id) => setShare([...share, id]) })} /></Two>
            <Two label="Waiting on"><TaskTokens ids={before} onChange={setBefore} skip={after} near={subteamId} /></Two>
            <Two label="Holds up"><TaskTokens ids={after} onChange={setAfter} skip={before} near={subteamId} /></Two>
            <TextArea value={notes} onChange={setNotes} placeholder="Notes" rows={2} maxRows={8} />
          </>
        )}
        {error && <p className="nx-danger" role="alert">Not added. {error}</p>}
      </div>
    </Sheet>
  );
}

const Two = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="nx-pj-two"><span className="nx-q">{label}</span><div>{children}</div></div>
);
const Pick = ({ text, muted, onOpen }: { text: string; muted?: boolean; onOpen: (el: Element) => void }) => (
  <button type="button" className="nx-popup" aria-haspopup="true" onClick={(e) => onOpen(e.currentTarget)}><span className={muted ? "nx-q nx-cut" : "nx-cut"}>{text}</span><Icon as={IconSelector} size={14} /></button>
);
function Tokens({ ids, name, lead, onRemove, onAdd }: { ids: readonly string[]; name: (id: string) => string; lead?: (id: string) => ReactNode; onRemove: (id: string) => void; onAdd: (el: Element) => void }) {
  return (
    <div className="nx-pj-chips">
      {ids.map((id) => <span key={id} className="nx-token">{lead?.(id)}<span className="nx-cut">{name(id)}</span><button type="button" aria-label={`Remove ${name(id)}`} onClick={() => onRemove(id)}><Icon as={IconX} size={12} /></button></span>)}
      <Command aria-haspopup="true" onClick={(e) => onAdd(e.currentTarget)}>Add...</Command>
    </div>
  );
}
function TaskTokens({ ids, onChange, skip, near }: { ids: readonly string[]; onChange: (ids: string[]) => void; skip: readonly string[]; near: string }) {
  const tasks = usePmStore((s) => s.tasks);
  const no = new Set([...ids, ...skip]);
  return <Tokens ids={ids} name={(id) => tasks.find((t) => t.id === id)?.title ?? ""} onRemove={(id) => onChange(ids.filter((x) => x !== id))} onAdd={(el) => openTaskPick(el, { label: "Task", tasks: tasks.filter((t) => !no.has(t.id)), nearSubteamId: near, onPick: (id) => id && onChange([...ids, id]) })} />;
}

/* ---------- delete ---------- */

export function DeleteDialog({ spec }: { spec: DeleteSpec }) {
  const tasks = usePmStore((s) => s.tasks);
  const comments = usePmStore((s) => s.comments);
  const links = usePmStore((s) => s.links);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What was asked about, frozen: the list under the question does not change while it is being answered.
  const [frozen] = useState(() => {
    const roots = spec.ids.map((id) => tasks.find((t) => t.id === id)).filter((t): t is TaskRow => !!t);
    const all = new Map<string, TaskRow>();
    for (const r of roots) for (const t of taskSubtree(tasks, r.id)) all.set(t.id, t);
    const rootIds = new Set(roots.map((r) => r.id));
    return { roots, kids: [...all.values()].filter((t) => !rootIds.has(t.id)), ids: new Set(all.keys()) };
  });
  const { roots, kids, ids } = frozen;
  const close = () => useUi.getState().setDeleting(null);
  const run = async (keepChildren: boolean) => {
    if (!ready()) return setError("The server cannot be reached. Nothing was deleted.");
    setBusy(true);
    setError(null);
    let gone = 0;
    for (const r of roots) {
      if (!usePmStore.getState().tasks.some((t) => t.id === r.id)) {
        gone += 1; // went with its parent
        continue;
      }
      if (!(await usePmStore.getState().deleteTaskTree(r.id, { keepChildren }))) break;
      gone += 1;
    }
    setBusy(false);
    if (gone < roots.length) return setError(`${gone ? `Deleted ${gone} of ${roots.length}. ` : "Not deleted. "}${reason()}`);
    close();
    useUi.getState().say({ text: roots.length === 1 ? `${roots[0]!.title} deleted.` : `${plural(roots.length, "task")} deleted.` });
  };
  const c = comments.filter((x) => ids.has(x.task_id)).length;
  const l = links.filter((x) => ids.has(x.task_id)).length;
  const lost = [kids.length ? plural(kids.length, "subtask") : "", c ? plural(c, "comment") : "", l ? plural(l, "link") : ""].filter(Boolean);
  const one = roots.length === 1 ? roots[0]! : null;
  if (!roots.length) return null;
  return (
    <ConfirmDialog
      title={one ? `Delete ${one.title}?` : `Delete ${roots.length} tasks?`}
      confirm={kids.length ? `Delete ${roots.length + kids.length} tasks` : "Delete"}
      destructive
      busy={busy}
      error={error}
      onConfirm={() => void run(false)}
      onClose={close}
      list={[...(one ? [] : roots), ...kids].slice(0, 60).map((t) => (
        <span key={t.id} className="nx-pj-dlgrow"><TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} /><span className="nx-cut">{t.title}</span><span className="nx-q nx-cut">{t.owner?.name ?? "No owner"}</span></span>
      ))}
    >
      {lost.length > 0 ? `${lost.join(", ").replace(/, ([^,]*)$/, " and $1")} ${lost.length > 1 || kids.length > 1 || c > 1 || l > 1 ? "go" : "goes"} with ${one ? "it" : "them"}. ` : ""}
      It posts in the team Slack. This cannot be undone.
      {kids.length > 0 && <span className="nx-pj-keep"><Command why={busy ? "Working" : null} onClick={() => void run(true)}>Keep the {plural(kids.filter((k) => roots.some((r) => r.id === k.parent_task_id)).length, "subtask")} and delete {one ? "only this" : "only these"}</Command></span>}
    </ConfirmDialog>
  );
}

/* ---------- seasons ---------- */

const seasonForm = (p: { name: string; description: string | null }) => ({ name: p.name, description: p.description ?? "" });

export function SeasonSheet({ rename }: { rename: boolean }) {
  const s = usePmStore();
  const cur = s.projects.find((p) => p.id === s.activeProjectId) ?? null;
  const year = new Date().getFullYear() + (new Date().getMonth() >= 5 ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const f = useFollowed(rename && cur ? seasonForm(cur) : null, { name: "", description: "" }, busy);
  const { name, description: text } = f.d;
  const [yr, setYr] = useState<number | null>(year);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const why = !name.trim() ? "Give it a name" : f.clash.length ? "Say which one stays first" : !rename && !code.trim() ? "Give it a car code" : !rename && !yr ? "Give it a year" : offlineNow() ? "Needs the server" : null;
  const go = async () => {
    if (why || busy || !ready()) return;
    setBusy(true);
    setError(null);
    try {
      if (rename && cur) {
        const at = await f.look(readForm("projects", cur.id, seasonForm));
        if (typeof at === "string") return setError(`Not renamed. ${LOOKED[at]}`);
        const row = (x: { name: string; description: string }) => ({ name: x.name.trim(), description: x.description.trim() || null });
        const wrote = differing(row(at.base), row(at.d));
        if (Object.keys(wrote).length) {
          const all = row(at.base) as Record<string, unknown>;
          const was = Object.fromEntries(Object.keys(wrote).map((k) => [k, all[k]]));
          if (!(await s.renameProject(cur.id, wrote))) {
            const m = usePmStore.getState().lastWriteError?.message ?? "The server refused it.";
            usePmStore.getState().clearWriteError();
            return setError(`Not renamed. ${m}`);
          }
          useUi.getState().say({ text: `Renamed ${at.d.name.trim()}.`, action: { label: "Undo", run: () => void undoThing({ table: "projects", id: cur.id, wrote, was, write: (p) => usePmStore.getState().renameProject(cur.id, p) }) } });
        }
      } else {
        await s.createProject(name, yr!, code);
        useUi.getState().say({ text: `${name.trim()} added.` });
      }
      closeSheet();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={rename ? "Rename the season" : "New season"} width={440} onClose={closeSheet} actions={buttonOrder(<Button key="a" busy={busy} why={why} onClick={() => void go()}>{rename ? "Rename for everyone" : "Add for everyone"}</Button>, <Button key="c" onClick={closeSheet}>Cancel</Button>)}>
      <div className="nx-pj-newtask">
        <TextField value={name} onChange={(v) => { f.set({ name: v }); setError(null); }} placeholder="Name" label="Name" data-autofocus="" />
        {rename ? <TextArea value={text} onChange={(description) => f.set({ description })} placeholder="Description" rows={2} /> : (
          <>
            <Two label="Year"><NumberField value={yr} label="Year" min={2000} max={2100} width={96} onCommit={setYr} /></Two>
            <Two label="Car code"><TextField value={code} onChange={(v) => setCode(v.toUpperCase())} placeholder={`SDM${String(year).slice(2)}`} label="Car code" /></Two>
            <p className="nx-q nx-s12">Everyone gets it. The subteams come along; tasks do not.</p>
          </>
        )}
        <Clashes f={f} words={(k, v) => [k === "name" ? "Name" : "Description", v[k]]} />
        {error && <p className="nx-danger" role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}

/* ---------- deadlines ---------- */

/** What is late and what is due in two weeks, of this scope, as text to paste. A snapshot: it does not move while it is read. */
export function DeadlinesSheet({ tasks, title }: { tasks: readonly TaskRow[]; title: string }) {
  const [fmt, setFmt] = useState<"text" | "markdown">("text");
  const [report] = useState(() => buildDeadlineReport(tasks, new Date()));
  const [said, setSaid] = useState<string | null>(null);
  const plain = (x: string) => x.replace(/\s*\u2014\s*/g, ", ").replace(/\u2013/g, " to ").replace(/\u2026/g, "...").replace(/[\u00b7\u2022]/g, "-");
  const text = useMemo(() => plain(fmt === "text" ? reportToPlainText(report) : reportToMarkdown(report)), [report, fmt]);
  const n = report.overdue.length + report.upcoming.length;
  const copy = () => navigator.clipboard.writeText(text).then(() => setSaid("Copied."), () => setSaid("The clipboard refused it. Save a file instead."));
  const file = async () => {
    try {
      const ext = fmt === "text" ? "txt" : "md";
      const path = await save({ defaultPath: `deadlines-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${ext}`, filters: [{ name: fmt === "text" ? "Text" : "Markdown", extensions: [ext] }] });
      if (!path) return;
      await writeTextFile(path, text);
      setSaid("Saved.");
    } catch (e) {
      setSaid(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <Sheet
      title={`Deadlines, ${title}`}
      width={640}
      onClose={closeSheet}
      actions={
        <>
          {said && <span className="nx-q nx-s12 nx-sp" role="status">{said}</span>}
          {buttonOrder(<Button key="copy" why={n ? null : "Nothing is late or due in two weeks"} onClick={() => void copy()}>Copy</Button>, <Button key="c" onClick={closeSheet}>Close</Button>)}
          <Button why={n ? null : "Nothing to save"} onClick={() => void file()}>Save a file...</Button>
        </>
      }
    >
      <div className="nx-pj-report">
        <div className="nx-pj-reporthead">
          <span className="nx-q">{plural(report.overdue.length, "late task")}, {report.upcoming.length} due in {report.windowDays} days</span>
          <Segmented label="Format" items={[{ id: "text", label: "Text" }, { id: "markdown", label: "Markdown" }] as const} value={fmt} onChange={setFmt} />
        </div>
        <div className="nx-pj-reportlist nx-scroll">
          {report.overdue.length > 0 && <div className="nx-b6">Late</div>}
          {report.overdue.map((t) => <ReportRow key={t.id} t={t} />)}
          {report.upcoming.length > 0 && <div className="nx-b6 nx-pj-gaptop">Due by {shortDay(addDays(report.refDate, report.windowDays))}</div>}
          {report.upcoming.map((t) => <ReportRow key={t.id} t={t} />)}
          {n === 0 && <p className="nx-q">Nothing is late, and nothing is due in {report.windowDays} days.</p>}
        </div>
      </div>
    </Sheet>
  );
}
function ReportRow({ t }: { t: ReturnType<typeof buildDeadlineReport>["upcoming"][number] }) {
  return (
    <div className="nx-pj-hist">
      <span className="nx-cut">{t.title}</span>
      <span className="nx-q nx-s12 nx-cut">{t.ownerName ?? "No owner"}, {t.subteamName === "\u2014" ? "no subteam" : t.subteamName}</span>
      <span className={t.daysUntilDue < 0 ? "nx-b6 nx-num nx-pj-right" : "nx-num nx-pj-right"}>{dueText(t.due_date.slice(0, 10))}</span>
    </div>
  );
}
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
