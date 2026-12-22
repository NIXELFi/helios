import { memo, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IconChevronDown, IconChevronUp, IconExternalLink, IconX } from "@tabler/icons-react";
import type { TaskRow } from "@helios/pm-ui";
import { computeCriticalPath } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_ORDER, PRIORITY_WORD, STATUS_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { MAX_ESTIMATE_DAYS } from "@pm/lib/estimateDays";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { isViolated, parentChoices, childChoices, wouldCreateCycle } from "@pm/lib/taskGraph";
import { linkDisplay, normalizeUrl } from "@pm/lib/taskLinks";
import { Button, Command, DateField, Face, Icon, KEYS, NumberField, OS, Section, SubteamGlyph, TaskRing, TextArea, TextField, ToolButton, cx, firstName, openMenu, openPopover, plural, useDraft, useFold } from "../../kit";
import * as act from "../actions";
import { reachedBy } from "../model/people";
import { goodDate, isLate, isOpen, ownerIds, ringState } from "../model/tasks";
import { whyNotCreate, whyNotDelete, whyNotEdit, whyNotSubsystem, type Rights } from "../model/rules";
import { useUi } from "../state";
import { shortDay, spanText, when } from "../text";
import { Due, NoFace, RingButton, statusItems } from "./bits";
import { openField } from "./cellPick";
import { InPlace, Row, Value } from "./fields";
import { openPersonPick, openPick, openSubteamPick, openTaskPick } from "./pickers";
import { TeamGlyph } from "./TeamGlyph";

const P = { where: "pane" } as const;

/** One task. Every field edits in place; what reaches someone opens its line under the fields. */
export const TaskPane = memo(function TaskPane({ task, today, rights, loop, onGo, onStep, at, of, offline, titleRef }: {
  task: TaskRow;
  today: string;
  rights: Rights;
  loop: string[] | null;
  /** Go to another task, keeping the trail in Back. */
  onGo: (id: string) => void;
  onStep: (d: 1 | -1) => void;
  at: number;
  of: number;
  offline: boolean;
  titleRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const tasks = usePmStore((s) => s.tasks);
  const deps = usePmStore((s) => s.dependencies);
  const failed = usePmStore((s) => s.failedWrites[task.id]);
  const clearFailed = usePmStore((s) => s.clearFailedWrite);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const why = whyNotEdit(rights);
  const asks = reachedBy([task], { title: "" }, rights.me).length > 0;
  const [more, setMore] = useFold("pm-more", false);

  const before = useMemo(() => deps.filter((d) => d.successor_id === task.id).map((d) => ({ d, t: byId.get(d.predecessor_id) })).filter((x): x is { d: (typeof deps)[number]; t: TaskRow } => !!x.t), [deps, byId, task.id]);
  const after = useMemo(() => deps.filter((d) => d.predecessor_id === task.id).map((d) => ({ d, t: byId.get(d.successor_id) })).filter((x): x is { d: (typeof deps)[number]; t: TaskRow } => !!x.t), [deps, byId, task.id]);
  const kids = useMemo(() => tasks.filter((t) => t.parent_task_id === task.id), [tasks, task.id]);
  const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
  const holdUp = before.filter((x) => isOpen(x.t));
  const broken = after.filter((x) => isOpen(task) && isViolated(x.d, task, x.t) && isOpen(x.t));

  return (
    <div
      className="nx-pj-pane"
      data-t="task-pane"
      onKeyDown={(e) => {
        // Enter in a list lands here: one letter opens the field it names.
        const f = ({ s: "status", o: "owner", d: "dates", p: "priority", t: "type" } as Record<string, string>)[e.key];
        if (!f || e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target as Element).closest("input, textarea, [contenteditable]")) return;
        const el = e.currentTarget.querySelector<HTMLButtonElement>(`button[data-t="field-${f}"]`);
        if (!el) return;
        e.preventDefault();
        e.stopPropagation();
        el.focus({ preventScroll: true });
        el.click();
      }}
    >
      <div className="nx-pj-panehead">
        <RingButton task={task} where="pane" size={18} />
        <div className="nx-pj-titlebox">
          <InPlace
            key={`t:${task.id}`}
            inputRef={titleRef}
            draftKey={`pm:title:${task.id}`}
            saved={task.title}
            label="Title"
            placeholder="Title"
            big
            required
            why={why}
            asks={asks}
            onCommit={(title, done) => act.setField([task], { title }, { commit: "Rename it", done: `Renamed ${title}.`, sentence: () => <>Rename <b className="nx-b6">{task.title}</b> to {title}.</> }, { ...P, settled: done, cancelled: () => done(false) })}
          />
        </div>
        <span className="nx-pj-step">
          <ToolButton icon={IconChevronUp} size={14} label="Previous" keys="ArrowUp" why={at <= 0 ? "This is the first" : null} onClick={() => onStep(-1)} />
          <ToolButton icon={IconChevronDown} size={14} label="Next" keys="ArrowDown" why={at < 0 || at >= of - 1 ? "This is the last" : null} onClick={() => onStep(1)} />
        </span>
      </div>
      <div className="nx-pj-under2">
        <TeamGlyph code={task.subteam?.code} size={14} />
        <span className="nx-q nx-cut">{task.subteam?.name}{task.subsystem ? `, ${task.subsystem.name}` : ""}</span>
      </div>
      {parent && (
        <div className="nx-pj-under2 nx-q">
          <span className="nx-cut">Part of <button type="button" className="nx-pj-lnk" onClick={() => onGo(parent.id)}>{parent.title}</button></span>
        </div>
      )}
      {why && <p className="nx-q nx-pj-why">{why}</p>}
      {failed && (
        <p className="nx-danger nx-pj-why" role="alert">
          Not saved. {failed} <Command onClick={() => clearFailed(task.id)}>Dismiss</Command>
        </p>
      )}

      {(task.status === "blocked" || holdUp.length > 0) && isOpen(task) && (
        <div className="nx-pj-blocked">
          <div className="nx-b6">{task.status === "blocked" ? "Blocked" : "Waiting"}</div>
          {holdUp.slice(0, 3).map(({ t }) => (
            <div key={t.id} className="nx-pj-hold">
              <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} />
              <div>
                <button type="button" className="nx-pj-lnk" onClick={() => onGo(t.id)}>{t.title}</button>
                <div className="nx-q">
                  {ownerIds(t).length ? act.personName(t.owner_id ?? ownerIds(t)[0]) : "No owner"}, {t.subteam?.name}. {STATUS_WORD[t.status]}
                  {isLate(t, today) ? <>, <b className="nx-b6 nx-pj-ink"><Due task={t} today={today} /></b>.</> : goodDate(t.due_date) ? `, due ${shortDay(t.due_date)}.` : "."}
                </div>
              </div>
            </div>
          ))}
          {holdUp.length > 3 && <div className="nx-q nx-s12">and {holdUp.length - 3} more below</div>}
          {(() => {
            const who = holdUp.find(({ t }) => ownerIds(t).length && !ownerIds(t).includes(rights.me));
            if (!who) return null;
            return <div className="nx-actions"><Button small why={offline ? "Needs the server" : null} testId="task-ask" onClick={() => act.ask(who.t, undefined, "pane")}>Ask {firstName(act.personName(who.t.owner_id ?? ownerIds(who.t)[0]))}...</Button></div>;
          })()}
        </div>
      )}

      <div className="nx-pj-fields">
        <Row label="Status">
          <Value label={`Status, ${STATUS_WORD[task.status]}`} why={why} testId="field-status" onOpen={(e) => openField(e.currentTarget, "status", task, "pane")}>
            <span className="nx-cut">{STATUS_WORD[task.status]}</span>
          </Value>
        </Row>
        <Row label="Owner">
          <Value label="Owner" why={why} testId="field-owner" muted={!task.owner_id} onOpen={(e) => openField(e.currentTarget, "owner", task, "pane")}>
            {task.owner_id ? <Face name={act.personName(task.owner_id)} size={18} /> : <NoFace size={18} alone={false} />}
            <span className="nx-cut">{act.personName(task.owner_id)}</span>
          </Value>
        </Row>
        <Row label="Dates"><Dates task={task} why={why} /></Row>
        <Row label="Priority">
          <Value label={`Priority, ${PRIORITY_WORD[task.priority]}`} why={why} testId="field-priority" onOpen={(e) => openField(e.currentTarget, "priority", task, "pane")}>
            <span className={cx(task.priority === "critical" && "nx-b6")}>{PRIORITY_WORD[task.priority]}</span>
          </Value>
        </Row>
        <Row label="Type">
          <Value label={`Type, ${TYPE_WORD[task.type]}`} why={why} testId="field-type" onOpen={(e) => openField(e.currentTarget, "type", task, "pane")}>
            <span className="nx-cut">{TYPE_WORD[task.type]}</span>
          </Value>
        </Row>
      </div>

      {(broken.length > 0 || (loop && loop.includes(task.id))) && (
        <div className="nx-pj-warn">
          {loop?.includes(task.id) && <p><b className="nx-b6">Waiting runs in a circle:</b> {loop.map((id) => byId.get(id)?.title ?? "a task").join(", then ")}.</p>}
          {broken.slice(0, 3).map(({ t }) => (
            <p key={t.id}>
              <button type="button" className="nx-pj-lnk" onClick={() => onGo(t.id)}>{t.title}</button> is set to start {shortDay(t.start_date!)}, before this ends.
            </p>
          ))}
          {broken.length > 0 && !why && <Command onClick={() => act.tooEarly(task.id)}>See what would move...</Command>}
        </div>
      )}

      <InPlace
        key={`d:${task.id}`}
        draftKey={`pm:text:${task.id}`}
        saved={task.description ?? ""}
        label="Notes"
        placeholder="Notes"
        why={why}
        asks={asks}
        onCommit={(text, done) => act.setField([task], { description: text || null }, { commit: "Save the notes", done: "Notes saved.", sentence: () => <>Save the notes on <b className="nx-b6">{task.title}</b>.</> }, { ...P, settled: done, cancelled: () => done(false) })}
      />

      <Waits title="Waiting on" items={before.map((x) => ({ t: x.t, lag: x.d.lag_days, kind: x.d.dep_type }))} today={today} why={why} onGo={onGo}
        onRemove={(id) => act.removeWaiting(id, task.id)}
        onAdd={(el) => {
          const has = new Set(before.map((x) => x.t.id));
          openTaskPick(el, { label: "Waiting on", tasks: tasks.filter((t) => t.id !== task.id && !has.has(t.id)), nearSubteamId: task.subteam_id, whyOf: (t) => (wouldCreateCycle(deps, t.id, task.id) ? "It would run in a circle." : null), onPick: (id) => id && act.addWaiting(id, task.id) });
        }} />
      <Waits title="Waiting on this" items={after.map((x) => ({ t: x.t, lag: x.d.lag_days, kind: x.d.dep_type }))} today={today} why={why} onGo={onGo}
        onRemove={(id) => act.removeWaiting(task.id, id)}
        onAdd={(el) => {
          const has = new Set(after.map((x) => x.t.id));
          openTaskPick(el, { label: "Waiting on this", tasks: tasks.filter((t) => t.id !== task.id && !has.has(t.id)), nearSubteamId: task.subteam_id, whyOf: (t) => (wouldCreateCycle(deps, task.id, t.id) ? "It would run in a circle." : null), onPick: (id) => id && act.addWaiting(task.id, id) });
        }} />

      <Comments task={task} me={rights.me} />
      <Links task={task} why={why} />

      {(kids.length > 0 || !why) && (
      <Section title="Subtasks" count={kids.length || undefined} command={!why && (
        <Command aria-haspopup="menu" onClick={(e) => { const el = e.currentTarget; openMenu(el, [
          { label: "New subtask...", why: whyNotCreate(rights), run: () => useUi.getState().showSheet({ kind: "newTask", defaults: { parentId: task.id, subteamId: task.subteam_id, subsystemId: task.subsystem_id } }) },
          { label: "Existing task...", run: () => openTaskPick(el, { label: "Subtask", tasks: childChoices(tasks, task.id), nearSubteamId: task.subteam_id, onPick: (id) => { const t = id && byId.get(id); if (t) act.setField([t], { parent_task_id: task.id }, { commit: "Put it under", done: `${t.title} is part of ${task.title}.` }, P); } }) },
        ], { align: "end", label: "Add a subtask" }); }}>Add...</Command>
      )}>
        {kids.map((t) => (
          <div key={t.id} className="nx-pj-waitrow">
            <RingButton task={t} where="pane" size={14} />
            <button type="button" className={cx("nx-pj-lnk nx-pj-plainlnk nx-cut", !isOpen(t) && "nx-pj-donelnk")} onClick={() => onGo(t.id)}>{t.title}</button>
            <span className="nx-pj-right"><Due task={t} today={today} /></span>
          </div>
        ))}
      </Section>
      )}

      <div className="nx-sec">
        <button type="button" className="nx-pj-fold" aria-expanded={more} onClick={() => setMore(!more)}>
          <Icon as={IconChevronDown} size={12} stroke={2} /> <span className="nx-b6">More</span>
        </button>
        {more && <MoreFields task={task} rights={rights} why={why} />}
      </div>
      {more && <History task={task} />}
      <div className="nx-sec nx-pj-foot">
        <Command className="nx-danger" why={whyNotDelete(rights, task)} keys={OS === "win" ? "Delete" : KEYS.trash} onClick={() => act.askDelete([task])}>Delete...</Command>
      </div>
    </div>
  );
});

/* ---------- dates ---------- */

function Dates({ task, why }: { task: TaskRow; why: string | null }) {
  const trial = useUi((s) => (s.trial?.id === task.id ? s.trial : null));
  const start = trial ? trial.start : task.start_date;
  const due = trial ? trial.due : task.due_date;
  const days = start && due && goodDate(start) && goodDate(due) ? Math.round((Date.parse(due.slice(0, 10)) - Date.parse(start.slice(0, 10))) / 86_400_000) + 1 : null;
  const bad = [start, due].find((d) => !!d && !goodDate(d));
  const words = !start && !due ? "No dates" : bad ? `Impossible date, ${bad}` : start && due ? spanText(start, due) : due ? `Due ${shortDay(due)}` : `From ${shortDay(start!)}`;
  return (
    <Value label={`Dates, ${words}`} why={why} muted={!start && !due} testId="field-dates" onOpen={(e) => openField(e.currentTarget, "due", task, "pane")}>
      <span className="nx-num nx-pj-datewords">{words}</span>
      {days !== null && days > 0 && <span className="nx-q nx-cut nx-pj-dayn">{plural(days, "day")}</span>}
    </Value>
  );
}

/* ---------- waiting ---------- */

function Waits({ title, items, today, why, onGo, onAdd, onRemove }: { title: string; items: { t: TaskRow; lag: number; kind: string }[]; today: string; why: string | null; onGo: (id: string) => void; onAdd: (el: Element) => void; onRemove: (id: string) => void }) {
  if (!items.length && why) return null;
  return (
    <Section title={title} count={items.length || undefined} command={!why && <Command aria-haspopup="true" onClick={(e) => onAdd(e.currentTarget)}>Add...</Command>}>
      {items.map(({ t, lag, kind }) => (
        <div key={t.id} className="nx-pj-waitrow">
          <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} />
          <button type="button" className={cx("nx-pj-lnk nx-pj-plainlnk nx-cut", !isOpen(t) && "nx-pj-donelnk")} data-tip={t.title.length > 30 ? t.title : undefined} onClick={() => onGo(t.id)}>{t.title}</button>
          <span className="nx-pj-right nx-q">
            {kind !== "FS" && <span data-tip="Not finish to start. The plan does not read it.">{kind} </span>}
            {lag ? `${lag > 0 ? "plus" : "minus"} ${plural(Math.abs(lag), "day")}, ` : ""}
            <Due task={t} today={today} />
          </span>
          {!why && (
            <button type="button" className="nx-fieldbtn nx-pj-x" aria-label={`Stop waiting on ${t.title}`} data-tip="Remove" onClick={() => onRemove(t.id)}><Icon as={IconX} size={12} /></button>
          )}
        </div>
      ))}
    </Section>
  );
}

/* ---------- comments, links ---------- */

function Comments({ task, me }: { task: TaskRow; me: string }) {
  const all = usePmStore((s) => s.comments);
  const list = useMemo(() => all.filter((c) => c.task_id === task.id).sort((a, b) => a.created_at.localeCompare(b.created_at)), [all, task.id]);
  const [text, setText] = useDraft(`pm:comment:${task.id}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const post = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    const bad = await act.comment(task.id, body);
    setBusy(false);
    if (bad) setError(bad);
    else setText("");
  };
  return (
    <Section title="Comments" count={list.length || undefined}>
      {list.map((c) => {
        const who = act.personName(c.author_id);
        return (
          <div key={c.id} className="nx-pj-comment">
            <Face name={who} size={20} />
            <div>
              <div className="nx-pj-commenthead">
                <span className="nx-b5">{c.author_id ? who : "Someone"}</span> <span className="nx-q nx-s12">{when(c.created_at)}{c.kind === "drawing_review" ? ", drawing review" : ""}</span>
                {c.author_id === me && <button type="button" className="nx-fieldbtn nx-pj-x" aria-label="Remove this comment" data-tip="Remove" onClick={() => act.removeComment(c.id)}><Icon as={IconX} size={12} /></button>}
              </div>
              <div className="nx-seltext nx-pj-words">{c.body}</div>
            </div>
          </div>
        );
      })}
      <TextArea
        label="Comment"
        placeholder="Comment"
        data-t="task-comment"
        rows={1}
        value={text}
        readOnly={busy}
        onChange={setText}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            void post();
          } else if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
      {error && <p className="nx-danger nx-s12" role="alert">{error} Your words are kept.</p>}
      {text.trim() && (
        <div className="nx-pj-postrow">
          <span className="nx-q nx-s12">Posts in the team Slack.</span>
          <Button small busy={busy} keys="Mod+Enter" onClick={() => void post()}>Comment</Button>
        </div>
      )}
    </Section>
  );
}

function Links({ task, why }: { task: TaskRow; why: string | null }) {
  const all = usePmStore((s) => s.links);
  const list = useMemo(() => all.filter((l) => l.task_id === task.id).sort((a, b) => a.created_at.localeCompare(b.created_at)), [all, task.id]);
  const [error, setError] = useState<string | null>(null);
  if (!list.length && why) return null;
  return (
    <Section title="Links" count={list.length || undefined} command={!why && <Command aria-haspopup="true" onClick={(e) => openPopover(e.currentTarget, (close) => <LinkBox taskId={task.id} close={close} />, { label: "Add a link", width: 300 })}>Add...</Command>}>
      {list.map((l) => (
        <div key={l.id} className="nx-pj-waitrow">
          <Icon as={IconExternalLink} size={14} />
          <button type="button" className="nx-pj-lnk nx-pj-plainlnk nx-cut" data-tip={l.url} onClick={() => { setError(null); invoke("open_external_url", { url: l.url }).catch((e: unknown) => setError(`That link did not open. ${e instanceof Error ? e.message : String(e)}`)); }}>
            {l.label?.trim() || linkDisplay(l.url)}
          </button>
          {!why && <button type="button" className="nx-fieldbtn nx-pj-x" aria-label="Remove this link" data-tip="Remove" onClick={() => act.removeLink(l.id)}><Icon as={IconX} size={12} /></button>}
        </div>
      ))}
      {error && <p className="nx-danger nx-s12" role="alert">{error}</p>}
    </Section>
  );
}

function LinkBox({ taskId, close }: { taskId: string; close: () => void }) {
  const [url, setUrl] = useDraft(`pm:link:${taskId}`);
  const [name, setName] = useDraft(`pm:linkname:${taskId}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const u = normalizeUrl(url);
    if (!u) return setError("That is not a web address.");
    setBusy(true);
    const bad = await act.addLink(taskId, u, name.trim() || null);
    setBusy(false);
    if (bad) return setError(bad);
    setUrl("");
    setName("");
    close();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    void go();
  };
  return (
    <div className="nx-pj-datesbox" onKeyDown={onKeyDown}>
      <TextField value={url} onChange={setUrl} placeholder="Address" error={error} data-autofocus="" />
      <TextField value={name} onChange={setName} placeholder="Name, if you want one" />
      <div className="nx-acts"><Button small busy={busy} why={url.trim() ? null : "Paste an address"} onClick={() => void go()}>Add link</Button></div>
    </div>
  );
}

/* ---------- more ---------- */

function MoreFields({ task, rights, why }: { task: TaskRow; rights: Rights; why: string | null }) {
  const tasks = usePmStore((s) => s.tasks);
  const subsystems = usePmStore((s) => s.subsystems);
  const projectId = usePmStore((s) => s.projectId);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const co = ownerIds(task).filter((id) => id !== task.owner_id);
  const teams = (task.subteams ?? []).length ? task.subteams : task.subteam ? [task.subteam] : [];
  const allDeps = usePmStore((x) => x.dependencies);
  // Classic marks a task that is on the critical path.
  const onChain = useMemo(() => computeCriticalPath(tasks, allDeps).has(task.id), [tasks, allDeps, task.id]);
  const choices = useMemo(() => {
    const list = subsystemsForSubteam(subsystems, task.subteam_id, recallSharing(projectId));
    return task.subsystem && !list.some((s) => s.id === task.subsystem_id) ? [task.subsystem, ...list] : list;
  }, [subsystems, task.subteam_id, task.subsystem, task.subsystem_id, projectId]);
  const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
  return (
    <div className="nx-pj-fields nx-pj-morefields">
      <Row label="Also on it" top>
        <div className="nx-pj-chips">
          {co.map((id) => (
            <span key={id} className="nx-token"><Face name={act.personName(id)} size={16} /><span className="nx-cut">{act.personName(id)}</span>{!why && <button type="button" aria-label={`Take ${act.personName(id)} off`} onClick={() => act.removeCoOwner(task, id)}><Icon as={IconX} size={12} /></button>}</span>
          ))}
          {!why && <Command aria-haspopup="true" onClick={(e) => openPersonPick(e.currentTarget, { label: "Also on it", subteamId: task.subteam_id, skip: new Set(ownerIds(task)), onPick: (id) => id && act.addCoOwner(task, id) })}>Add...</Command>}
          {why && !co.length && <span className="nx-q">Nobody else</span>}
        </div>
      </Row>
      <Row label="Subteams" top>
        <div className="nx-pj-chips">
          {teams.map((s) => (
            <span key={s.id} className="nx-token">
              <TeamGlyph code={s.code} size={13} />
              <span className="nx-cut">{s.name}{s.id === task.subteam_id && teams.length > 1 ? <span className="nx-q">, leads</span> : null}</span>
              {!why && (
                <button type="button" aria-label={`${s.name}, options`} aria-haspopup="menu" onClick={(e) => { const el = e.currentTarget; openMenu(el, [
                  s.id !== task.subteam_id && { label: `Let ${s.name} lead...`, run: () => act.leadBy(task, s.id, true) },
                  s.id !== task.subteam_id && { label: "Stop sharing", run: () => act.removeSubteam(task, s.id) },
                  s.id === task.subteam_id && { label: "Move to another subteam...", run: () => openSubteamPick(el, { label: "Subteam", current: task.subteam_id, onPick: (id) => act.leadBy(task, id, false) }) },
                ], { label: s.name }); }}><Icon as={IconChevronDown} size={12} /></button>
              )}
            </span>
          ))}
          {!why && <Command aria-haspopup="true" onClick={(e) => openSubteamPick(e.currentTarget, { label: "Share with", skip: new Set(teams.map((s) => s.id)), onPick: (id) => act.addSubteam(task, id) })}>Share...</Command>}
        </div>
      </Row>
      <Row label="Subsystem">
        <Value label="Subsystem" why={why} muted={!task.subsystem} onOpen={(e) => openPick(e.currentTarget, {
          label: "Subsystem", placeholder: "Find a subsystem", empty: "No subsystem by that name.", width: 260,
          items: [{ id: "-", label: "No subsystem", checked: !task.subsystem_id }, ...choices.map((s) => ({ id: s.id, label: s.name, checked: s.id === task.subsystem_id, note: s.subteam_id !== task.subteam_id ? "shared, on this computer" : undefined }))],
          onPick: (id) => act.setField([task], { subsystem_id: id === "-" ? null : id }, { commit: "Set the subsystem", done: `${task.title}: ${id === "-" ? "no subsystem" : (choices.find((s) => s.id === id)?.name ?? "subsystem set")}.` }, P),
          add: { label: "New subsystem", why: whyNotSubsystem(rights, task.subteam_id), run: (q) => newSubsystem(task, q) },
        })}><span className="nx-cut">{task.subsystem?.name ?? "No subsystem"}</span></Value>
      </Row>
      <Row label="Part of">
        <Value label="Part of" why={why} muted={!parent} onOpen={(e) => openTaskPick(e.currentTarget, { label: "Part of", tasks: parentChoices(tasks, task.id), none: "No task", current: task.parent_task_id, nearSubteamId: task.subteam_id, onPick: (id) => act.setField([task], { parent_task_id: id }, { commit: "Move it under", done: id ? `${task.title} is part of ${byId.get(id)?.title ?? "it"}.` : `${task.title} stands alone.` }, P) })}>
          <span className="nx-cut">{parent?.title ?? "No task"}</span>
        </Value>
      </Row>
      <Row label="Estimate">
        {why ? <span className="nx-pj-val nx-pj-still">{task.estimate_days === null ? "None" : plural(task.estimate_days, "day")}</span> : <NumberField small value={task.estimate_days} label="Estimate" unit="days" min={0} max={MAX_ESTIMATE_DAYS} allowEmpty width={96} placeholder="None" onCommit={(v) => act.setField([task], { estimate_days: v }, { commit: "Set the estimate", done: v === null ? "Estimate cleared." : `Estimated at ${plural(v, "day")}.` }, P)} />}
      </Row>
      {onChain && <Row label="Chain"><span data-t="on-chain">On the critical path</span></Row>}
      <Row label="Readiness">
        <Value label="Manufacturing readiness" why={why} muted={task.mrl === null} onOpen={(e) => openMenu(e.currentTarget, [{ label: "None", checked: task.mrl === null, run: () => act.setField([task], { mrl: null }, { commit: "Clear the readiness", done: "Readiness cleared." }, P) }, "-", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `MRL ${n}`, checked: task.mrl === n, run: () => act.setField([task], { mrl: n }, { commit: `Set MRL ${n}`, done: `${task.title}: MRL ${n}.` }, P) }))], { label: "Readiness" })}>
          <span>{task.mrl === null ? "None" : `MRL ${task.mrl}`}</span>
        </Value>
      </Row>
    </div>
  );
}

function newSubsystem(task: TaskRow, q: string) {
  const name = q.trim();
  if (!name) return useUi.getState().say({ text: "Type the new subsystem's name first, then choose it." });
  const pm = usePmStore.getState();
  useUi.getState().openReach({
    id: `subsystem:${task.id}`,
    where: "pane",
    text: <>Add the subsystem {name} to {task.subteam?.name}. <span className="nx-q">Everyone sees it in their lists.</span></>,
    commit: "Add subsystem",
    run: async () => {
      if (!act.ready()) return "The server cannot be reached. Nothing was added.";
      const s = { id: crypto.randomUUID(), subteam_id: task.subteam_id, parent_subsystem_id: null, name, code: name.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase() || "SUB", color: null };
      if (!(await pm.addSubsystem(s))) return pm.lastWriteError?.message ?? usePmStore.getState().lastWriteError?.message ?? "Not added.";
      act.setField([task], { subsystem_id: s.id }, { commit: "Set the subsystem", done: `${task.title}: ${name}.` }, P);
    },
  });
}

/* ---------- history ---------- */

/** What the server recorded. It records adding, status and done; nothing else is known. */
function History({ task }: { task: TaskRow }) {
  const activity = usePmStore((s) => s.activity);
  const rows = useMemo(() => activity.filter((a) => a.target_type === "task" && a.target_id === task.id && (a.action === "created" || a.action === "status_changed" || a.action === "completed")).slice(0, 20), [activity, task.id]);
  if (!rows.length) return null;
  const word = (v: unknown) => (typeof v === "string" && v in STATUS_WORD ? STATUS_WORD[v as keyof typeof STATUS_WORD] : null);
  return (
    <Section title="History">
      {rows.map((a) => {
        const p = (a.payload ?? {}) as Record<string, unknown>;
        const from = word(p.from);
        const to = word(p.to);
        return (
          <div key={a.id} className="nx-pj-hist">
            <span className="nx-cut">{a.action === "created" ? "Added" : a.action === "completed" ? "Done" : from && to ? `${from} to ${to.toLowerCase()}` : "Status changed"}</span>
            <span className="nx-q nx-s12 nx-pj-right">{a.actor_id ? `${firstName(act.personName(a.actor_id))}, ` : ""}{when(a.created_at)}</span>
          </div>
        );
      })}
    </Section>
  );
}
