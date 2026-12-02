import { useEffect, useMemo, useState } from "react";
import { Command, DateField, Popup, ReachLine, TextField, cx, dateText, longDate, openContextMenu, type MenuItem, type NoteSpec } from "../kit";
import { usePmStore } from "../../modules/pm/lib/pmStore";
import { useCountdown } from "./data/countdown";
import { useCountdownProject } from "./data/useCountdownProject";
import { LABEL_MAX, countdownProblem, countdownWords, whyNotCountdown, type Countdown } from "./model/countdown";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The date, and under it the car's countdown: `42 days to Competition`, quiet day below.
 * One per car, the same for everyone. Admins of the car set it from the right-click
 * menu, or from Add a countdown... that shows only under the pointer.
 */
export function TodayHead({ now, active = true, say }: { now: Date; active?: boolean; say?: (n: NoteSpec) => void }) {
  const car = useCountdownProject();
  const { supported, countdown, book } = useCountdown(car.id, active);
  const [editing, setEditing] = useState<"set" | "remove" | null>(null);
  const words = countdownWords(countdown, now);
  // A countdown whose day has passed is none: not shown, not changed, set anew.
  const live = words ? countdown : null;
  const has = live !== null;
  // Another admin removed it (or its day passed) while this line was open: the line goes.
  useEffect(() => {
    if (!has) setEditing(null);
  }, [has]);
  const why = whyNotCountdown(car.role, car.ready);
  const usable = supported === true && !!car.id;

  const menu = (): MenuItem[] => {
    if (!usable) return [];
    return live
      ? [
          { label: "Change countdown...", why, run: () => setEditing("set") },
          { label: "Remove countdown...", why, run: () => setEditing("remove") },
        ]
      : [{ label: "Set countdown...", why, run: () => setEditing("set") }];
  };

  return (
    <div className={cx("nx-td-head", editing && "nx-td-editing")} onContextMenu={usable ? (e) => openContextMenu(e, menu()) : undefined} data-t="today-head">
      <h1 className="nx-h-big nx-td-date">{longDate(now)}</h1>
      {editing === "set" && car.id ? (
        <CountdownForm projectId={car.id} carName={car.name} now={now} current={live} put={(l, d) => book.put(car.id!, l, d)} onClose={() => setEditing(null)} />
      ) : editing === "remove" && car.id && live ? (
        <RemoveLine countdown={live} carName={car.name} book={book} say={say} onClose={() => setEditing(null)} />
      ) : words ? (
        <p className="nx-td-count" data-t="today-countdown" aria-label={`${words.line}, ${words.day}`}>
          <span className="nx-td-countline nx-seltext">{words.line}</span>
          <span className="nx-td-countday">{words.day}</span>
        </p>
      ) : usable && !why ? (
        <Command className="nx-td-countadd" onClick={() => setEditing("set")} testId="today-countdown-add">Add a countdown...</Command>
      ) : null}
    </div>
  );
}

function CountdownForm({ projectId, carName, now, current, put, onClose }: {
  projectId: string;
  carName: string | null;
  now: Date;
  current: Countdown | null;
  put: (label: string, date: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(current?.label ?? "");
  const [date, setDate] = useState<string | null>(current?.date ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = iso(now);
  const allMilestones = usePmStore((s) => s.milestones);
  const milestones = useMemo(
    () => allMilestones.filter((m) => m.project_id === projectId && m.target_date.slice(0, 10) >= today).sort((a, b) => a.target_date.localeCompare(b.target_date)),
    [allMilestones, projectId, today],
  );
  const pick = milestones.find((m) => m.name.trim() === label.trim() && m.target_date.slice(0, 10) === date)?.id ?? null;
  const problem = countdownProblem(label, date, now);
  const verb = current ? "Change countdown" : "Set countdown";
  const commit = async () => {
    if (problem || !date) return;
    setBusy(true);
    setError(null);
    const bad = await put(label, date);
    setBusy(false);
    if (bad) return setError(bad);
    onClose();
  };
  return (
    <ReachLine
      commit={verb}
      why={problem}
      busy={busy}
      error={error}
      onCommit={() => void commit()}
      onClose={onClose}
      testId="today-countdown-save"
      extra={
        <div className="nx-td-countform">
          <TextField data-autofocus="" label="Counts to" placeholder="Counts to, such as Competition" value={label} maxLength={LABEL_MAX} onChange={setLabel} small />
          <DateField label="Day" value={date} min={today} allowEmpty={false} onCommit={setDate} small />
          {milestones.length > 0 && (
            <Popup
              label="Milestone"
              placeholder="From a milestone"
              small
              value={pick}
              options={milestones.map((m) => ({ id: m.id, label: `${m.name}, ${dateText(m.target_date.slice(0, 10), { now })}` }))}
              onChange={(id) => {
                const m = milestones.find((x) => x.id === id);
                if (!m) return;
                setLabel(m.name);
                setDate(m.target_date.slice(0, 10));
              }}
            />
          )}
        </div>
      }
    >
      Everyone on {carName ?? "this car"} sees it under the date on Today.
    </ReachLine>
  );
}

function RemoveLine({ countdown, carName, book, say, onClose }: { say?: (n: NoteSpec) => void; countdown: Countdown; carName: string | null; book: { remove: (p: string) => Promise<string | null>; put: (p: string, l: string, d: string) => Promise<string | null> }; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const bad = await book.remove(countdown.projectId);
    setBusy(false);
    if (bad) return setError(bad);
    onClose();
    const { label, date, projectId } = countdown;
    say?.({ text: `Countdown to ${label} removed.`, action: { label: "Undo", run: () => void book.put(projectId, label, date).then((e) => e && say?.({ text: e, tone: "error" })) } });
  };
  return (
    <ReachLine commit="Remove countdown" safe busy={busy} error={error} onCommit={() => void go()} onClose={onClose} testId="today-countdown-remove">
      The countdown to {countdown.label} goes from Today for everyone on {carName ?? "this car"}.
    </ReachLine>
  );
}
