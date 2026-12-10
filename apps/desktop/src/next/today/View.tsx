import "./today.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TaskRow, User } from "@helios/pm-ui";
import { IconChartLine, IconShoppingBag } from "@tabler/icons-react";
import { errorText,
  Button, Command, ErrorBlock, Face, Icon, KEYS, KindTile, LoadingRows, Mark, NoteBar, PartPicture, Picture, ReachLine, SubteamGlyph, WORDS, isExpired,
  ageText, cx, dateText, firstName, moneyText, openContextMenu, openMenu, plural, sizeText, staleText, timeText, useGrow, useLate, useMedia, useNote, writeDraft,
  type MenuItem,
  pressUndo,
} from "../kit";
import { ModuleBar, useModuleActive, useModuleKeys, useModulePlace, useShell } from "../shell";
import { revealInExplorer } from "../../modules/vault/data/reveal";
import { selectCanEditTask, usePmStore } from "../../modules/pm/lib/pmStore";
import { useMyCapabilities } from "../../modules/org/data/useOrgData";
import { CarPicture, FileStage, Hero } from "./Hero";
import { TodayHead } from "./Countdown";
import { Film, type FilmItem } from "./Film";
import { Plan } from "./Plan";
import { Since, type SinceCard } from "./Since";
import { Waiting, type WaitRow, type WaitSection } from "./Waiting";
import { arriving, askedSince, budgetLeft, mineMoved, toOrder, toVote } from "./data/agora";
import { useLastLog, useOpened, usePrevDay } from "./data/local";
import { comment, personName, remember } from "../projects/actions";
import { reachedBy, sees } from "../projects/model/people";
import { shiftDates } from "../projects/model/tasks";
import { shortDay } from "../projects/text";
import { STATUS_ORDER, STATUS_WORD } from "../../modules/pm/lib/labels";
import { settled } from "./data/pmWrites";
import { useNow, useOnline } from "./data/useNow";
import { useSavedAt } from "./data/useSavedAt";
import { useTodayAgora } from "./data/useAgora";
import { useTodayPm } from "./data/usePm";
import { useTodayVault } from "./data/useVault";
import { cornerMarks, danger, filmWords, heldFromMe, newer, newerLine, shortName, since, sinceRange, stageWords, yours, type TodayFile } from "./model/files";
import { planBars, type Bar } from "./model/plan";
import { factText, idle, idleLine, iWaitOn, lateByTeam, lateTotal, membersOf, nobodyHas, openBefore, openCount, ownerWords, ringState, startWords, statusWords, taskFacts, toReview, waitingOnMe, type Fact } from "./model/tasks";

/** Which thing is on the stage. Not restored as a selection: it arms nothing but showing a file in its folder. */
export interface TodayPlace { on: string | null }

type Thing =
  | { id: string; run: string; kind: "file"; file: TodayFile }
  | { id: string; run: string; kind: "log"; path: string; name: string }
  | { id: string; run: string; kind: "car"; file: TodayFile | null };

type Line =
  | { kind: "ask"; row: string; task: TaskRow; who: string }
  | { kind: "askFile"; row: string; file: TodayFile }
  | { kind: "give"; row: string; task: TaskRow; to: User }
  | { kind: "take"; row: string; task: TaskRow }
  | { kind: "done"; row: string; task: TaskRow; ids: string[] };

const UNDO_MS = 4000;

const sayWhy = (e: string | null | undefined): string | null => errorText(e);

export function View() {
  const shell = useShell();
  const { s, open } = shell;
  const active = useModuleActive();
  const now = useNow();
  const pm = useTodayPm(active);
  const vault = useTodayVault(active);
  const agora = useTodayAgora();
  const caps = useMyCapabilities();
  const uid = s.user?.id ?? "";
  const [place, go] = useModulePlace<TodayPlace>("today", { on: null });
  const note = useNote();
  const prevDay = usePrevDay(uid || null, now);
  const opened = useOpened(uid || null);
  const log = useLastLog(active);

  const isLead = useMemo(() => caps.caps.some((c) => c.capability_key === "pm.grant_subteam_roles" && c.subteam_id !== null && pm.teams.has(c.subteam_id)), [pm.teams, caps.caps]);
  const canVote = caps.can("purchasing.approve");
  const canOrder = caps.can("purchasing.order");
  /** Answers for the whole car and leads no subteam. */
  const whole = canVote && !isLead;
  const teamLabel = pm.teamNames.join(" and ") || s.userSubteamLabel || null;

  /* ---------- what can be on the stage ---------- */
  const mine = useMemo(() => yours(vault.files), [vault.files]);
  const authors = useMemo(() => (pm.teams.size ? new Set(membersOf(pm.users, pm.teams).map((u) => u.id)) : null), [pm.users, pm.teams]);
  const reading = useLate(vault.status === "loading" || (vault.status === "ready" && !vault.known), 1200);
  const tooLong = useLate(vault.status === "loading", 8000);
  const things = useMemo<Thing[]>(() => {
    const out: Thing[] = [];
    if (vault.status === "loading" && !tooLong) return out;
    const used = new Set<string>();
    const put = (run: string, f: TodayFile) => {
      if (used.has(f.id)) return;
      used.add(f.id);
      out.push({ id: f.id, run, kind: "file", file: f });
    };
    for (const f of mine.slice(0, 8)) put("Yours", f);
    const spot = vault.spotlightId ? (vault.byId.get(vault.spotlightId) ?? null) : null;
    // While the vault is being read nobody knows yet what is open: no car that would jump away.
    if (mine.length === 0 && vault.status !== "loading" && (vault.known || vault.status !== "ready" || vault.noFolder || vault.rootMissing)) out.push({ id: "car", run: "The car", kind: "car", file: spot });
    for (const id of opened) {
      const f = vault.byId.get(id);
      if (f && out.filter((t) => t.run === "Open last").length < 3) put("Open last", f);
    }
    if (log) out.push({ id: `log:${log.path}`, run: "Open last", kind: "log", path: log.path, name: log.name });
    if (out.length < 5) {
      const own = vault.files.filter((f) => f.byId === uid && f.at && f.state !== "draft").sort((a, b) => b.at!.localeCompare(a.at!));
      for (const f of own.slice(0, 4)) put("You checked in", f);
    }
    if (mine.length === 0 && out.length < 6 && (whole || (authors && teamLabel))) {
      const team = vault.files.filter((f) => f.byId && f.byId !== uid && (whole || authors!.has(f.byId)) && f.at && /\.(sldasm|sldprt)$/i.test(f.name)).sort((a, b) => b.at!.localeCompare(a.at!));
      for (const f of team.slice(0, 6 - out.length)) put(whole ? "Latest check-ins" : `${teamLabel}, latest`, f);
    }
    return out;
  }, [mine, vault.status, vault.known, vault.noFolder, vault.rootMissing, vault.files, vault.byId, vault.spotlightId, opened, log, uid, authors, teamLabel, whole, tooLong]);

  const cur = things.find((t) => t.id === place.on) ?? things[0] ?? null;
  const grow = useGrow<HTMLDivElement>();
  useLayoutEffect(() => grow.play(), [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const file = cur?.kind === "file" ? cur.file : null;
  const savedAt = useSavedAt(file && (file.holder?.me || file.state === "loose" || file.state === "fork" || file.state === "draft") ? file.local?.path : null, file?.local?.sha);

  /* ---------- going places ---------- */
  const showFile = useCallback((f: TodayFile, then?: "checkin" | "checkout") => open("vault", { kind: "file", fileId: f.id, ...(then ? { then } : {}) }), [open]);
  const reveal = useCallback(async (f: TodayFile) => {
    if (!f.local) return;
    if (!(await revealInExplorer(f.local.path))) note.show({ text: `Could not show ${f.name}. It may have moved.`, tone: "error" });
  }, [note]);
  const openTask = useCallback((id: string) => open("pm", { task: id }), [open]);
  const vaultGet = vault.get;
  // What it was about before is over when this begins: the old note would look like the answer.
  const getFiles = useCallback((ids: string[]) => {
    if (!vaultGet) return;
    note.clear();
    void vaultGet(ids).then((r) => r && note.show(r));
  }, [vaultGet, note]);
  const openLog = useCallback((path: string) => open("logs", { path }), [open]);
  const openThing = useCallback((t: Thing) => {
    if (t.kind === "file") showFile(t.file);
    else if (t.kind === "log") openLog(t.path);
    else if (t.file) showFile(t.file);
    else open("vault");
  }, [showFile, openLog, open]);

  const fileMenu = useCallback((f: TodayFile): MenuItem[] => [
    { label: "Show in Vault", keys: "Enter", run: () => showFile(f) },
    f.local ? { label: WORDS.show, run: () => void reveal(f) } : null,
    f.state === "behind" || f.state === "notHere" ? { label: f.version ? `Get v${f.version}` : "Get it", why: vaultGet ? null : vault.getWhy, run: () => getFiles([f.id]) } : null,
    "-",
    f.holder?.me || f.state === "draft" ? { label: "Check in...", run: () => showFile(f, "checkin") } : f.state === "current" || f.state === "behind" || f.state === "notHere" ? { label: "Check out...", keys: "Mod+E", run: () => showFile(f, "checkout") } : null,
    "-",
    { label: "Copy name", run: () => void navigator.clipboard?.writeText(f.name) },
    { label: "Copy path", run: () => void navigator.clipboard?.writeText(f.local?.path ?? [f.where.replace(/ \/ /g, "/"), f.name].filter(Boolean).join("/")) },
  ], [showFile, reveal, vaultGet, vault.getWhy, getFiles]);

  /* ---------- tasks: what happened to the ones I touched here ---------- */
  const [finished, setFinished] = useState<ReadonlyMap<string, TaskRow>>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  const undoOf = useRef(new Map<string, () => Promise<string | null>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const t = timers.current;
    return () => t.forEach(clearTimeout);
  }, []);
  const drop = useCallback((id: string) => setFinished((m) => {
    if (!m.has(id)) return m;
    const n = new Map(m);
    n.delete(id);
    return n;
  }), []);
  const setFail = useCallback((id: string, text: string | null) => setFailed((m) => {
    if (!text && !m.has(id)) return m;
    const n = new Map(m);
    if (text) n.set(id, text);
    else n.delete(id);
    return n;
  }), []);
  const canEdit = useCallback((t: TaskRow) => selectCanEditTask(usePmStore.getState(), t), []);
  const online = useOnline();
  const offlineWhy = !online || vault.offlineSince ? "Needs the server" : null;

  const finish = useCallback((t: TaskRow) => {
    setFail(t.id, null);
    setFinished((m) => new Map(m).set(t.id, t));
    const keep = timers.current.get(t.id);
    if (keep) clearTimeout(keep);
    const back = remember([{ id: t.id, patch: { status: "done" } }]);
    undoOf.current.set(t.id, back.undo);
    const going = settled(() => usePmStore.getState().updateTask(t.id, { status: "done" }), t.id);
    back.wrote();
    going
      .then(() => {
        note.show({ text: `${t.title} is done. Saved.`, action: { label: "Undo", run: () => unfinish(t) } });
        timers.current.set(t.id, setTimeout(() => drop(t.id), UNDO_MS));
      })
      .catch((e: Error) => {
        drop(t.id);
        setFail(t.id, `Not saved. ${errorText(e.message) ?? "The server had a problem."}`);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, drop, setFail]);
  const unfinish = useCallback((t: TaskRow) => {
    const keep = timers.current.get(t.id);
    if (keep) clearTimeout(keep);
    drop(t.id);
    note.clear();
    // Only if it is still what this wrote: somebody may have moved it on since.
    const undo = undoOf.current.get(t.id);
    undoOf.current.delete(t.id);
    void (undo ? undo() : Promise.resolve("Changed since, so it was left alone.")).then((no) => note.show(no ? { text: `${t.title}. ${no}`, tone: "error" } : { text: `${t.title} is ${statusWords[t.status].toLowerCase()} again.` }));
  }, [drop, note]);

  const tasks = useMemo(() => (finished.size ? pm.tasks.map((t) => (t.status === "done" ? (finished.get(t.id) ?? t) : t)) : pm.tasks), [pm.tasks, finished]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  /* ---------- the line that reaches someone ---------- */
  const [line, setLine] = useState<Line | null>(null);
  const [sending, setSending] = useState(false);
  const [lineError, setLineError] = useState<string | null>(null);
  const startLine = useCallback((l: Line) => {
    setLineError(null);
    setLine(l);
  }, []);
  const closeLine = useCallback(() => setLine(null), []);
  /** A task that is also somebody else's: the line under its row names them first, as in Projects. */
  const doneOrAsk = useCallback((t: TaskRow, row: string) => {
    const ids = reachedBy([t], { status: "done" }, uid);
    if (ids.length) startLine({ kind: "done", row, task: t, ids });
    else finish(t);
  }, [uid, finish, startLine]);
  /** Answered: whose it is now, not whose it was when the line opened. */
  const commitDone = (l: Extract<Line, { kind: "done" }>) => {
    const t = usePmStore.getState().tasks.find((x) => x.id === l.task.id);
    if (!t || t.status === "done") return setLineError(t ? "It is done already." : "It is gone.");
    const ids = reachedBy([t], { status: "done" }, uid);
    if (ids.length !== l.ids.length || ids.some((id) => !l.ids.includes(id))) {
      startLine({ ...l, task: t, ids });
      return setLineError("Whose this is changed while this was open. Look at the names again.");
    }
    closeLine();
    finish(t);
  };
  /** A status or dates change from the menu, saved at once with Undo, as handing a task over is. */
  const quick = useCallback((t: TaskRow, patch: Partial<TaskRow>, done: string) => {
    // Just ticked done here (its row still shows, with Undo): that hand-off ends, as Undo would.
    const keep = timers.current.get(t.id);
    if (keep) clearTimeout(keep);
    if (undoOf.current.has(t.id)) {
      undoOf.current.delete(t.id);
      drop(t.id);
    }
    const back = remember([{ id: t.id, patch }]);
    const going = settled(() => void usePmStore.getState().updateTask(t.id, patch), t.id);
    back.wrote();
    void going.then(
      () => note.show({ text: done, action: { label: "Undo", run: () => void back.undo().then((no) => note.show(no ? { text: `${t.title}. ${no}`, tone: "error" } : { text: `${t.title} is as it was.` })) } }),
      (e: unknown) => note.show({ text: `${t.title}. Not saved. ${errorText(e instanceof Error ? e.message : String(e)) ?? "The server had a problem."}`, tone: "error" }),
    );
  }, [note, drop]);
  /** Without a row there is no line to ask in: a task of others is finished in Projects. */
  const taskMenu = useCallback((t: TaskRow, row?: string): MenuItem[] => {
    const can = canEdit(t);
    const asks = reachedBy([t], { status: "done" }, uid).length > 0;
    const why = can.allowed ? offlineWhy : can.reason;
    // A row just ticked done still shows as it was: the status is the saved one.
    const now = usePmStore.getState().tasks.find((x) => x.id === t.id)?.status ?? t.status;
    // A change that reaches someone else asks them first, and Today has no line for that: Projects does it.
    const theirs = (patch: Partial<TaskRow>) => (reachedBy([t], patch, uid).length > 0 ? "Also someone else's: change it in Projects." : null);
    const moves = [1, 7, -1, -7].map((n) => {
      const patch = shiftDates(t, n);
      return {
        label: `${Math.abs(n) === 7 ? "One week" : "One day"} ${n > 0 ? "later" : "earlier"}`,
        why: why ?? (patch ? theirs(patch) : "It has no dates."),
        run: () => patch && quick(t, patch, `${t.title}: due ${patch.due_date ? shortDay(patch.due_date) : "unchanged"}.`),
      };
    });
    return [
      { label: "Open in Projects", run: () => openTask(t.id) },
      now === "done" || (asks && !row) ? null : { label: asks ? "Mark done..." : "Mark done", why, run: () => doneOrAsk(t, row ?? t.id) },
      {
        label: "Status",
        items: STATUS_ORDER.map((s) => ({
          label: STATUS_WORD[s],
          checked: now === s,
          why: now === s ? null : why ?? (s === "done" ? (asks && !row ? theirs({ status: s }) : null) : theirs({ status: s })),
          run: () => {
            if (now === s) return;
            if (s === "done") doneOrAsk(t, row ?? t.id);
            else quick(t, { status: s }, `${t.title}: ${STATUS_WORD[s].toLowerCase()}.`);
          },
        })),
      },
      { label: "Move dates", items: moves },
      "-",
      { label: "Copy title", run: () => void navigator.clipboard?.writeText(t.title) },
    ];
  }, [canEdit, openTask, doneOrAsk, offlineWhy, uid, quick]);
  const myComments = usePmStore((st) => st.comments);
  /** My comment is the last word on it: that is an ask with no answer yet. */
  const asked = useMemo(() => {
    const last = new Map<string, { author: string | null; at: string }>();
    for (const c of myComments) {
      const p = last.get(c.task_id);
      if (!p || c.created_at > p.at) last.set(c.task_id, { author: c.author_id, at: c.created_at });
    }
    const out = new Map<string, string>();
    for (const [id, c] of last) if (c.author === uid) out.set(id, c.at);
    return out;
  }, [myComments, uid]);

  const send = useCallback(async (l: Exclude<Line, { kind: "done" }>, text: string) => {
    setSending(true);
    setLineError(null);
    try {
      const st = usePmStore.getState();
      if (l.kind === "ask") {
        // The same post as in Projects: a try that got no answer keeps its id, so posting again cannot make a second one.
        const bad = await comment(l.task.id, text);
        if (bad) throw new Error(bad);
        note.show({ text: `Added to ${l.task.title}, ${timeText(new Date())}.` });
      } else if (l.kind === "give" || l.kind === "take") {
        const to = l.kind === "give" ? l.to : pm.users.find((u) => u.id === uid);
        if (!to) throw new Error("Your account is not in the directory yet.");
        const back = remember([{ id: l.task.id, patch: { owner_id: to.id } }]);
        const going = settled(() => st.updateTask(l.task.id, { owner_id: to.id }), l.task.id);
        back.wrote();
        await going;
        const t = l.task;
        note.show({
          text: to.id === uid ? `${t.title} is yours. Saved.` : `${t.title} is ${firstName(to.name)}'s. Saved.`,
          action: { label: "Undo", run: () => void back.undo().then((no) => note.show(no ? { text: `${t.title}. ${no}`, tone: "error" } : { text: `${t.title} is as it was.` })) },
        });
      } else {
        await navigator.clipboard.writeText(text);
        note.show({ text: `Copied a message for ${firstName(l.file.holder?.name ?? "them")}.` });
      }
      setLine(null);
      return true;
    } catch (e) {
      setLineError(errorText(e instanceof Error ? e.message : String(e)) ?? "The server had a problem. Nothing was sent.");
      return false;
    } finally {
      setSending(false);
    }
  }, [uid, note, pm.users]);

  const lineFor = (row: string): ReactNode => {
    if (!line || line.row !== row) return null;
    const shared = { busy: sending, error: lineError, onClose: closeLine, why: line.kind === "askFile" ? null : offlineWhy, status: sending ? "Sending" : undefined };
    switch (line.kind) {
      case "ask":
        return (
          <ReachLine {...shared} commit={`Ask ${firstName(line.who)}`} field={{ label: `Message to ${firstName(line.who)}`, draftKey: `ask:${line.task.id}`, required: "Write what you need." }} onCommit={(t) => void sendAndClear(line, t)}>
            Adds a comment on <b className="nx-b6">{line.task.title}</b>. Helios posts it in the team Slack.
          </ReachLine>
        );
      case "askFile":
        return (
          <ReachLine {...shared} commit="Copy message" field={{ label: "Message", draftKey: `askfile:${line.file.id}`, required: "Write what you need." }} onCommit={(t) => void sendAndClear(line, `${line.file.name} (${line.file.where}): ${t}`)}>
            Helios cannot message people about a file yet. This copies words for {line.file.holder?.name ?? "the holder"} with the name of <b className="nx-b6">{line.file.name}</b>.
          </ReachLine>
        );
      case "give":
        return (
          <ReachLine {...shared} commit={`Give to ${firstName(line.to.name)}`} onCommit={() => void send(line, "")}>
            Give <b className="nx-b6">{line.task.title}</b> to {line.to.name}. Helios posts it in the team Slack and tags {firstName(line.to.name)}.
          </ReachLine>
        );
      case "take":
        return (
          <ReachLine {...shared} commit="Take it" onCommit={() => void send(line, "")}>
            Take <b className="nx-b6">{line.task.title}</b>. Helios posts it in the team Slack.
          </ReachLine>
        );
      case "done":
        return (
          <ReachLine {...shared} commit="Mark done" onCommit={() => commitDone(line)}>
            Mark done: <b className="nx-b6">{line.task.title}</b>. {line.ids.length ? sees(line.ids.map(personName)) : "Nobody else is told now."}
          </ReachLine>
        );
    }
  };
  const sendAndClear = async (l: Exclude<Line, { kind: "done" }>, text: string) => {
    if (await send(l, text)) writeDraft(l.kind === "ask" ? `ask:${l.task.id}` : l.kind === "askFile" ? `askfile:${l.file.id}` : "_", "");
  };

  const giveMenu = (e: React.MouseEvent, row: string, t: TaskRow) => {
    const people = membersOf(pm.users, new Set([t.subteam_id])).map((u) => ({ u, n: openCount(pm.tasks, u.id) })).sort((a, b) => a.n - b.n || a.u.name.localeCompare(b.u.name));
    openMenu(e.currentTarget, [
      { head: `Give to, ${t.subteam?.name ?? "subteam"}` },
      ...people.map(({ u, n }): MenuItem => ({ label: `${u.id === uid ? "You" : u.name}, ${n ? `${n} open` : "no tasks"}`, lead: <Face name={u.name} size={18} />, run: () => startLine(u.id === uid ? { kind: "take", row, task: t } : { kind: "give", row, task: t, to: u }) })),
      people.length === 0 && { label: "Nobody is in this subteam", why: "The directory lists nobody here.", run: () => {} },
      "-",
      { label: "Someone else...", run: () => openTask(t.id) },
    ], { label: "Give to" });
  };

  /* ---------- rows ---------- */
  const taskRow = (t: TaskRow, facts: readonly Fact[], button?: WaitRow["button"], row = t.id): WaitRow => {
    const can = canEdit(t);
    const isDone = finished.has(t.id);
    return {
      key: row,
      ring: { state: ringState(t.status), code: t.subteam?.code ?? null, label: statusWords[t.status], done: isDone, why: can.allowed ? offlineWhy : can.reason, toggle: () => (isDone ? unfinish(t) : doneOrAsk(t, row)) },
      title: t.title,
      facts: isDone ? [{ text: "Done" }] : facts,
      error: failed.get(t.id) ?? null,
      describe: `${t.title}. ${isDone ? "Done" : factText(facts)}. ${t.subteam?.name ?? ""}`,
      open: () => openTask(t.id),
      menu: () => taskMenu(t, row),
      button: isDone ? undefined : button,
      undo: isDone ? () => unfinish(t) : undefined,
      line: lineFor(row),
      testId: "task-row",
    };
  };
  const mini = (f: TodayFile) => <PartPicture path={f.local?.path ?? null} sha={f.local?.sha ?? f.latestSha} name={f.name} mini />;
  const fileRow = (f: TodayFile, facts: readonly Fact[], o: Partial<WaitRow> = {}): WaitRow => ({
    key: `f:${f.id}`, lead: mini(f), title: f.name, facts, describe: `${f.name}. ${factText(facts)}`, open: () => showFile(f), menu: () => fileMenu(f), line: lineFor(`f:${f.id}`), testId: "file-row", ...o,
  });

  const sections: WaitSection[] = [];
  const bad = useMemo(() => danger(vault.files), [vault.files]);
  const behind = useMemo(() => newer(vault.files), [vault.files]);
  const wait = useMemo(() => waitingOnMe(tasks, uid, now), [tasks, uid, now]);
  const review = useMemo(() => (isLead ? toReview(tasks, pm.teams, uid) : []), [isLead, tasks, pm.teams, uid]);
  const waitOn = useMemo(() => iWaitOn(tasks, pm.deps, uid, now), [tasks, pm.deps, uid, now]);
  const held = useMemo(() => heldFromMe(vault.files, uid, now), [vault.files, uid, now]);
  const none = useMemo(() => nobodyHas(tasks, pm.teams), [tasks, pm.teams]);
  const idleWords = useMemo(() => (isLead ? idleLine(idle(pm.users, pm.tasks, pm.teams)) : null), [isLead, pm.users, pm.tasks, pm.teams]);

  const pmLoading = !pm.ready && pm.ws.phase === "loading";
  const pmFailed = !pm.ready && pm.ws.phase === "error";
  const pmOffline = pmLoading && !online;

  /* waiting on you */
  const youRows: WaitRow[] = bad.slice(0, 4).map((f) => fileRow(f, [{ text: f.state === "fork" ? "Two versions" : "Not checked out" }], { mark: f.state === "fork" ? "fork" : "loose", danger: true }));
  if (pm.ready) for (const t of wait.rows) youRows.push(taskRow(t, taskFacts(t, openBefore(t, pm.deps, byId), uid, now)));
  if (agora) for (const r of mineMoved(agora.data, uid, now).slice(0, 4)) youRows.push({ key: `a:${r.id}`, lead: <Icon as={IconShoppingBag} size={18} />, title: r.title, facts: r.facts, open: () => open("agora", { item: r.id }) });
  for (const t of review) youRows.push(taskRow(t, [{ text: t.owner ? firstName(t.owner.name) : "No owner" }, { text: "in review" }], undefined, `r:${t.id}`));
  if (behind.length) {
    const l = newerLine(behind);
    youRows.push({
      key: "newer", lead: mini(behind[0]!), title: l.title, facts: vault.getError ? [{ text: vault.getError }] : vault.getting ? [{ text: `Getting ${vault.getting.done} of ${vault.getting.total}` }] : [{ text: l.fact }],
      danger: false, wrap: !vault.getError && !vault.getting, open: () => open("vault", { kind: "newer" }), describe: `${l.title}. ${l.fact}`,
      button: { label: `Get ${behind.length}`, why: vault.getting ? "Getting them now" : vault.get ? null : vault.getWhy, run: () => getFiles(behind.map((f) => f.id)), testId: "get-newer" },
    });
  }
  const badMore = bad.length > 4 ? { label: `All ${bad.length}`, run: () => open("vault", { kind: "differs" }) } : wait.more > 0 ? { label: `All ${openCount(tasks, uid)}`, run: () => open("pm", { scope: "mine" }) } : null;
  const you: WaitSection = {
    id: "you", title: "Waiting on you", rows: youRows, more: badMore,
    body: pmOffline ? <ErrorBlock onRetry={pm.ws.refresh}>The plan was not read yet. Needs the server.</ErrorBlock> : pmLoading ? <LoadingRows rows={5} rowHeight={44} label="Reading the plan" /> : pmFailed ? <ErrorBlock detail={pm.ws.error} onRetry={pm.ws.refresh}>Could not read the plan.</ErrorBlock> : undefined,
    foot: youRows.length === 0 && !pmLoading && !pmFailed ? ["Nothing is waiting on you.", none.rows.length ? null : idleWords].filter(Boolean).join(" ") : pm.elsewhere.length ? pm.elsewhere.map((p) => <Command key={p.id} onClick={() => { usePmStore.getState().setActiveProject(p.id); open("pm", { scope: "mine" }); }}>{plural(p.n, "task")} of yours in {p.name}</Command>) : undefined,
  };

  const votes = canVote && agora ? toVote(agora.data, uid, now) : [];
  const orders = canOrder && agora ? toOrder(agora.data, now) : [];
  const code = (id: string | null) => pm.subteams.find((t) => t.id === id)?.code ?? null;
  const agoraRow = (r: { id: string; title: string; facts: Fact[]; cents: number | null; teamId: string | null }): WaitRow => ({
    key: `a:${r.id}`, lead: <SubteamGlyph code={code(r.teamId)} />, title: r.title, facts: r.facts, money: r.cents === null ? undefined : moneyText(r.cents), open: () => open("agora", { item: r.id }),
  });
  const shop: WaitSection[] = [];
  const few = whole ? 5 : 3;
  if (votes.length) shop.push({ id: "votes", title: "Votes", rows: votes.slice(0, few).map(agoraRow), more: votes.length > few ? { label: `All ${votes.length}`, run: () => open("agora", { place: "votes" }) } : null });
  if (orders.length) shop.push({ id: "orders", title: "To order", rows: orders.slice(0, few).map(agoraRow), more: orders.length > few ? { label: `All ${orders.length}`, run: () => open("agora", { place: "order" }) } : null });
  // Work that could be lost comes first for everybody. After that: who answers for the car votes first, who leads a subteam leads it first.
  if (whole && bad.length === 0) sections.push(...shop, you);
  else if (whole) sections.push(you, ...shop);
  else sections.push(you);

  const onRows: WaitRow[] = [];
  for (const { task: t, for: mineTask } of waitOn) {
    const who = t.owner?.name ?? t.owners?.[0]?.name ?? null;
    const at = asked.get(t.id);
    const row = `w:${t.id}`;
    onRows.push({
      ...taskRow(t, at && who ? [{ text: firstName(who) }, { text: `you wrote ${lowerDate(at, now)}` }] : ownerWords(t, now), who ? { label: at ? "Ask again..." : "Ask...", why: offlineWhy, run: () => startLine({ kind: "ask", row, task: t, who }), testId: "task-ask" } : undefined, row),
      // Someone else's work: opening it is the act, not finishing it.
      ring: undefined, lead: who ? <Face name={who} size={24} /> : <SubteamGlyph code={t.subteam?.code ?? null} />, describe: `${t.title}. ${factText(ownerWords(t, now))}. Needed for ${mineTask.title}.`,
    });
  }
  for (const f of held) onRows.push(fileRow(f, [{ text: f.holder!.name }, { text: ageText(f.holder!.since, now) }], { button: { label: "Ask...", run: () => startLine({ kind: "askFile", row: `f:${f.id}`, file: f }), testId: "file-ask" } }));
  if (onRows.length) sections.push({ id: "on", title: "You are waiting on", rows: onRows });

  if (pm.ready && none.rows.length) {
    const refused = canEdit(none.rows[0]!);
    sections.push({
      id: "none", title: isLead || whole ? "Nobody has these" : "No owner yet", foot: refused.allowed ? idleWords : refused.reason,
      more: none.more ? { label: `All ${none.rows.length + none.more}`, run: () => open("pm", { scope: "subteam", subteamId: [...pm.teams][0] }) } : null,
      rows: none.rows.map((t) => {
        const can = canEdit(t);
        const row = `n:${t.id}`;
        const why = can.allowed ? offlineWhy : can.reason;
        return taskRow(t, startWords(t, now), isLead || whole ? { label: "Give...", why, run: (e) => giveMenu(e, row, t) } : { label: "Take it...", why, run: () => startLine({ kind: "take", row, task: t }) }, row);
      }),
    });
  }
  if (pm.ready && !pm.teams.size && !votes.length) sections.push({ id: "noteam", title: "Your subteam", rows: [], foot: "No subteam set. A lead or an admin can set it." });

  if (!whole) sections.push(...shop);

  const late = useMemo(() => (whole ? lateByTeam(tasks, now) : []), [whole, tasks, now]);
  if (late.length) sections.push({ id: "late", title: "Late work", rows: late.slice(0, 7).map((r) => ({ key: r.id, lead: <SubteamGlyph code={r.code} />, title: r.name, facts: [{ text: `${r.late} late`, strong: true }, { text: `${r.open} open` }], open: () => open("pm", { scope: "subteam", subteamId: r.id }) })) });

  if (agora && caps.canAnywhere("purchasing.request") && !votes.length && youRows.length < 4) {
    const left = budgetLeft(agora.data, pm.teams, pm.project?.id ?? null);
    sections.push({ id: "need", title: "Need a part?", rows: [{ key: "need", lead: <Icon as={IconShoppingBag} size={18} />, title: "Ask for a purchase", facts: [{ text: left ?? "Agora" }], open: () => open("agora", { new: true }), button: { label: "Request...", run: () => open("agora", { new: true }), testId: "request-new" } }] });
  }

  /* ---------- the stage ---------- */
  const stage = (() => {
    const base = { now, ref: grow.target, head: <TodayHead now={now} active={active} say={note.show} /> };
    if (!cur) {
      if (vault.status === "noRole") return <Hero {...base} car picture={<CarPicture />} title="" fact="The vault is not open to this account. A lead or an admin can open it." />;
      if (vault.status === "error") return <Hero {...base} car picture={<CarPicture />} title="" fact="Could not read the vault." why={sayWhy(vault.error)} actions={<Button onClick={vault.retry}>Try again</Button>} />;
      return <Hero {...base} picture={null} title="" why={reading ? "Reading the vault" : null} />;
    }
    if (cur.kind === "car") {
      const f = cur.file;
      const real = f && f.local ? f : null;
      const fact = vault.status === "noRole" ? "The vault is not open to this account. A lead or an admin can open it."
        : vault.status === "error" ? "Could not read the vault."
        : vault.noFolder ? "No Helios folder on this computer yet."
        : vault.rootMissing ? "The Helios folder is not reachable. Is the drive connected?"
        : vault.known || vault.status === "noVault" ? "Nothing checked out." : "";
      const second = whole && pm.ready ? ` ${lateTotal(tasks, now)}` : "";
      const lastThing = things.find((t) => t.run === "Open last");
      return (
        <Hero {...base} car={!real} picture={real ? <FileStage file={real} live={active} /> : <CarPicture />} title={real ? real.name : (vault.vaultName ?? pm.project?.name ?? "")}
          fact={(fact + second).trim() || undefined} why={vault.status === "error" ? sayWhy(vault.error) : null}
          actions={vault.status === "error" ? <Button onClick={vault.retry}>Try again</Button>
            : vault.noFolder || vault.rootMissing ? <Button onClick={() => s.setSettingsTab("data")}>Choose the folder...</Button>
            : lastThing ? <Button onClick={() => openThing(lastThing)}>{lastThing.kind === "log" ? "Open last log" : "Show last file"}</Button>
            : <Button onClick={() => open("vault")}>Open the Vault</Button>} />
      );
    }
    if (cur.kind === "log") {
      return <Hero {...base} picture={<Picture name={cur.path} tile={<KindTile name={cur.path} icon={IconChartLine} />} />} title={cur.name} fact="The log last opened on this computer." actions={<Button kind="filled" onClick={() => openLog(cur.path)}>Open in Logs</Button>} />;
    }
    const f = cur.file;
    const red = f.state === "loose" || f.state === "fork";
    return (
      <Hero {...base} picture={<FileStage file={f} live={active} />} title={f.name} gold={!!f.holder?.me && f.state !== "draft"} fact={f.asking ? "Asking the server." : stageWords(f, { savedAt, now })}
        mark={red ? <Mark name={f.state === "fork" ? "fork" : "loose"} /> : undefined} danger={red} why={vault.noFolder ? "No Helios folder on this computer yet." : vault.rootMissing ? "The Helios folder is not reachable. Is the drive connected?" : null} onContextMenu={(e) => openContextMenu(e, fileMenu(f))}
        actions={
          <>
            {vault.noFolder || vault.rootMissing ? <Button onClick={() => s.setSettingsTab("data")}>Choose the folder...</Button> : null}
            {f.state === "behind" && <Button kind="filled" busy={!!vault.getting} why={vault.get ? null : vault.getWhy} testId="file-get" onClick={() => getFiles([f.id])}>{f.version ? `Get v${f.version}` : "Get"}</Button>}
            {f.local ? <Button testId="file-open" onClick={() => void reveal(f)}>{WORDS.show}</Button>
              : f.state === "notHere" ? <Button kind="filled" busy={!!vault.getting} why={vault.get ? null : vault.getWhy} onClick={() => getFiles([f.id])}>{f.size ? `Get, ${sizeText(f.size)}` : "Get"}</Button> : null}
            {f.holder?.me || f.state === "draft"
              ? (f.state === "mine" || f.state === "held" ? <Button onClick={() => showFile(f)}>Show in Vault</Button> : <Button testId="file-checkin" onClick={() => showFile(f, "checkin")}>Check in...</Button>)
              : f.state === "current" || f.state === "behind" || f.state === "notHere"
                ? <Button testId="file-checkout" keys="Mod+E" why={vault.canEdit ? null : "Viewers cannot check out."} onClick={() => showFile(f, "checkout")}>Check out...</Button>
                : null}
            {!(f.holder?.me || f.state === "draft" || f.state === "current" || f.state === "behind" || f.state === "notHere") && <Button onClick={() => showFile(f)}>Show in Vault</Button>}
          </>
        } />
    );
  })();

  /* ---------- the film ---------- */
  const film: FilmItem[] = things.map((t) => {
    if (t.kind === "file") {
      const f = t.file;
      const m = cornerMarks(f);
      return {
        id: t.id, run: t.run, name: shortName(f.name), fact: f.asking ? "Asking" : filmWords(f), danger: f.state === "loose" || f.state === "fork",
        picture: <PartPicture path={f.local?.path ?? null} sha={f.local?.sha ?? f.latestSha} name={f.name} dashed={f.state === "draft"} here={f.asking ? <Mark name="ask" /> : m.here ? <Mark name={m.here} /> : undefined} withWho={m.gold ? <Mark name="gold" className="nx-td-gold" /> : m.face ? <Face name={m.face} size={18} /> : undefined} />,
        describe: `${f.name}. ${filmWords(f)}`, open: () => showFile(f), menu: (e) => openContextMenu(e, fileMenu(f)),
      };
    }
    if (t.kind === "log") return { id: t.id, run: t.run, name: t.name, fact: "Log", picture: <Picture name={t.path} tile={<KindTile icon={IconChartLine} label="Log" />} />, describe: `${t.name}, log`, open: () => openLog(t.path), menu: (e) => openContextMenu(e, [{ label: "Open in Logs", run: () => openLog(t.path) }]) };
    const real = t.file && t.file.local ? t.file : null;
    return { id: t.id, run: t.run, name: real ? shortName(real.name) : (vault.vaultName ?? pm.project?.name ?? "The car"), fact: real ? filmWords(real) : "", picture: real ? <PartPicture path={real.local!.path} sha={real.local!.sha} name={real.name} /> : <CarTile />, describe: "The car", open: () => openThing(t), menu: (e) => openContextMenu(e, real ? fileMenu(real) : [{ label: "Open the Vault", run: () => open("vault") }]) };
  });

  /* ---------- plan and since ---------- */
  const ships = useMemo(() => (agora ? arriving(agora.data, uid, pm.teams, now).map((x) => ({ ...x, open: () => open("agora", { item: x.id }) })) : []), [agora, uid, pm.teams, now, open]);
  const bars = useMemo(() => planBars({ tasks: pm.tasks, deps: pm.deps, uid, teams: pm.teams, now, ships }), [pm.tasks, pm.deps, uid, pm.teams, now, ships]);
  const short = useMedia("(max-height: 799px)");
  const narrow = useMedia("(max-width: 1099px)");
  const tall = useMedia("(min-height: 1000px) and (min-width: 1800px)");
  const barMenu = (b: Bar): MenuItem[] => (b.task ? taskMenu(b.task) : b.open ? [{ label: "Open in Agora", run: b.open }] : []);

  const range = useMemo(() => sinceRange(prevDay, now), [prevDay, now]);
  // Both are asked every time: a hook behind the other's answer broke the page when the window was resized.
  const slim = useMedia("(max-width: 1400px)");
  const broad = useMedia("(min-width: 1800px)");
  const cardMax = slim ? 6 : broad ? 9 : 7;
  const everyone = pm.teams.size === 0 || whole;
  const news = useMemo(() => since(vault.files, range, { uid, authors: everyone ? null : authors, max: cardMax }), [vault.files, range, uid, authors, everyone, cardMax]);
  const wants = useMemo(() => (agora ? askedSince(agora.data, uid, everyone ? null : pm.teams, range.from) : []), [agora, uid, everyone, pm.teams, range]);
  const cards: SinceCard[] = news.files.slice(0, cardMax - Math.min(1, wants.length)).map((f) => ({
    id: f.id, picture: <PartPicture path={f.local?.path ?? null} sha={f.local?.sha ?? f.latestSha} name={f.name} />, text: f.note ?? shortName(f.name), quiet: false, person: f.by,
    fact: f.note ? shortName(f.name) : `v${f.version ?? 1}, ${f.by ? firstName(f.by) : ""}`, describe: `${f.name}, ${f.by ?? "Unknown member"}, ${dateText(f.at, { now })}. ${f.note ?? "No note"}`,
    open: () => showFile(f), menu: (e) => openContextMenu(e, fileMenu(f)),
  }));
  if (wants[0]) cards.push({ id: `a:${wants[0].id}`, picture: <Picture tile={<KindTile icon={IconShoppingBag} label="" />} />, text: wants[0].title + (wants[0].cents ? `, ${moneyText(wants[0].cents)}` : ""), person: wants[0].who, fact: `${firstName(wants[0].who)}, request`, describe: `${wants[0].who} asked for ${wants[0].title}`, open: () => open("agora", { item: wants[0]!.id }), menu: (e) => openContextMenu(e, [{ label: "Open in Agora", run: () => open("agora", { item: wants[0]!.id }) }]) });

  /* ---------- keys and the bar ---------- */
  useModuleKeys({
    "Mod+E": file ? () => showFile(file, file.holder?.me ? undefined : "checkout") : null,
    // Only what this screen just did and still names. The rest is undone in
    // Projects, where a change to other people's work asks first.
    [KEYS.undo]: () => {
      return pressUndo(note.note, note.clear, /^Undo$/);
    },
    [KEYS.refresh]: () => {
      pm.ws.refresh();
      vault.retry();
    },
  });

  const offline = !online || vault.offlineSince;
  const stale = vault.staleAt ? (offline ? "" : staleText(vault.staleAt)) : pm.ws.source === "cache" && pm.ws.cachedAt && pm.ready ? staleText(new Date(pm.ws.cachedAt)) : "";
  const sub = [offline ? `Offline${vault.offlineSince ? ` since ${timeText(vault.offlineSince)}` : ""}` : null, stale || null, teamLabel, pm.elsewhere.length > 0 || pm.many ? pm.project?.name : null].filter(Boolean).join(", ");

  const writeError = usePmStore((st) => st.lastWriteError);
  const partial = writeError?.needsReload ? writeError : null;

  return (
    <>
      <ModuleBar title="Today" sub={sub || undefined} />
      <div className={cx("nx-td", narrow && "nx-scroll")}>
        <div className="nx-td-main">
          <div className={cx("nx-td-scroll", !narrow && "nx-scroll")}>
            {stage}
            {film.length === 0 ? <FilmLoading /> : <Film items={film} value={cur?.id ?? null} onChange={(id) => go({ on: id }, { replace: true })} onGrow={grow.remember} />}
            <Plan bars={bars} milestones={pm.milestones} now={now} lanes={short ? 3 : tall ? 8 : 5} loading={pmLoading && !pmOffline}
              empty={pmOffline ? "The plan was not read." : pmFailed ? "Could not read the plan." : pm.teams.size || openCount(pm.tasks, uid) ? "Nothing with a date in these ten days." : "No subteam set, so there is no plan to draw here."}
              onOpenTask={openTask} onOpenPlan={() => open("pm", { scope: "mine" })} menu={barMenu} />
            {vault.status !== "noRole" && (
              <Since title={range.title} cards={cards} columns={cardMax}
                command={news.count > 0 ? <Command onClick={() => open("vault", { kind: "recent" })}>{plural(news.count, "file")} checked in{everyone || !teamLabel ? "" : ` by ${teamLabel}`}</Command> : null}
                empty={vault.status === "loading" ? <CardsLoading n={cardMax} /> : vault.status === "error" ? "Could not read the vault." : `Nobody${news.own ? " else" : ""}${everyone || !teamLabel ? "" : ` in ${teamLabel}`} checked anything in.`} />
            )}
          </div>
          {partial && <NoteBar note={{ text: partial.message, tone: "error", action: { label: partial.reload === "pending" ? "Reloading" : "Reload", busy: partial.reload === "pending", keep: true, run: () => usePmStore.getState().retryWriteErrorReload() } }} onClear={() => usePmStore.getState().clearWriteError()} />}
          {!partial && <NoteBar note={note.note} onClear={note.clear} />}
        </div>
        <Waiting sections={sections} />
      </div>
    </>
  );
}

function FilmLoading() {
  const on = useLate(true);
  return (
    <div className="nx-strip nx-td-film" role="status" aria-label="Loading">
      <div className="nx-td-ghosts" style={{ padding: "32px 24px 0" }}>{on && Array.from({ length: 5 }, (_, i) => <i key={i} className="nx-td-ghost" style={{ width: 132, height: 74 }} />)}</div>
    </div>
  );
}
function CardsLoading({ n }: { n: number }) {
  const on = useLate(true);
  return <div className="nx-td-cards" role="status" aria-label="Loading">{on && Array.from({ length: n }, (_, i) => <i key={i} className="nx-td-ghost" style={{ height: 76 }} />)}</div>;
}
function CarTile() {
  return <span className="nx-pic"><CarPicture /></span>;
}
const lowerDate = (at: string, now: Date): string => {
  const t = dateText(at, { now });
  return /^\d/.test(t) ? `at ${t}` : t;
};
