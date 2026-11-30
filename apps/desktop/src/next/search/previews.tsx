import { useEffect, useState, type ReactNode } from "react";
import type { TaskComment, TaskRow, User } from "@helios/pm-ui";
import { Face, PartPicture, Picture, KindTile, SubteamGlyph, TaskRing, cx, dateText, dueText, firstName, plural, rangeText } from "../kit";
import { useVersions } from "../../modules/vault/data/useVersions";
import { humanNote, type TodayFile } from "../today/model/files";
import { ringState, statusWords, waitsOn } from "../today/model/tasks";

export function Side({ picture, children }: { picture?: ReactNode; children: ReactNode }) {
  return (
    <>
      {picture && <div className="nx-sp-stage">{picture}</div>}
      <div className="nx-sp-text nx-seltext">{children}</div>
    </>
  );
}

/** Its time, as ticks. Asked for only once the hit has rested. */
function Versions({ file }: { file: TodayFile }) {
  const [rest, setRest] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setRest(file.id), 350);
    return () => clearTimeout(t);
  }, [file.id]);
  const q = useVersions(rest === file.id ? file.id : undefined);
  const v = rest === file.id ? q.data : null;
  if (!v || v.length === 0) return null;
  const list = [...v].sort((a, b) => a.version_num - b.version_num);
  const shown = list.slice(-18);
  const a = list[0]!;
  const z = list[list.length - 1]!;
  return (
    <div className="nx-sp-ticks">
      {shown.map((x, i) => <i key={x.id} className={cx(x.revision !== null && "nx-square", humanNote(x.comment) === null && x.revision === null && "nx-open", i === shown.length - 1 && "nx-on")} />)}
      <span>{plural(list.length, "version")}, {list.length > 1 ? `${dateText(a.created_at, { column: true })} to ${dateText(z.created_at, { column: true })}` : dateText(z.created_at)}</span>
    </div>
  );
}

export function FilePreview({ file, words, extra }: { file: TodayFile; words: string; extra?: string | null }) {
  return (
    <Side picture={<PartPicture path={file.local?.path ?? null} sha={file.local?.sha ?? file.latestSha} name={file.name} size="full" />}>
      <h3>{file.name}</h3>
      <p className="nx-q">{words}</p>
      {file.where && <p className="nx-q">{file.where}</p>}
      {extra && <p>{extra}</p>}
      {file.note && (
        <div className="nx-sp-note">
          {file.by && <Face name={file.by} size={18} />}
          <span>{file.note}</span>
        </div>
      )}
      {file.state !== "draft" && <Versions file={file} />}
    </Side>
  );
}

export function TaskPreview({ task, before, comments, uid, names }: { task: TaskRow; before: readonly TaskRow[]; comments: readonly TaskComment[]; uid: string; names: (id: string | null) => string | null }) {
  const now = new Date();
  const who = waitsOn(before, uid);
  const last = comments[0];
  return (
    <Side>
      <div style={{ display: "flex", gap: 10, alignItems: "center", paddingTop: 6 }}>
        <TaskRing state={ringState(task.status)} code={task.subteam?.code} size={20} />
        <h3>{task.title}</h3>
      </div>
      <dl className="nx-sp-facts">
        <dt>Status</dt><dd>{statusWords[task.status]}</dd>
        <dt>Subteam</dt><dd style={{ display: "flex", gap: 6, alignItems: "center" }}><SubteamGlyph code={task.subteam?.code} />{task.subteam?.name}</dd>
        <dt>Owner</dt><dd style={{ display: "flex", gap: 6, alignItems: "center" }}>{task.owner ? <><Face name={task.owner.name} size={18} />{task.owner.name}</> : "No owner"}</dd>
        {task.due_date && <><dt>Due</dt><dd>{task.start_date ? rangeText(task.start_date, task.due_date, now) : dateText(task.due_date, { column: true })}{dueText(task.due_date, now).includes("late") ? <b className="nx-b6">, {dueText(task.due_date, now)}</b> : null}</dd></>}
        {who && <><dt>Waiting on</dt><dd>{before.filter((b) => b.status !== "done").slice(0, 2).map((b) => b.title).join(", ")}</dd></>}
      </dl>
      {task.description && <p className="nx-q" style={{ marginTop: 8, display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{task.description}</p>}
      {last && (
        <div className="nx-sp-note" style={{ marginTop: 10 }}>
          <Face name={names(last.author_id) ?? "Unknown member"} size={18} />
          <span>{last.body}<span className="nx-q nx-s12 nx-block">{firstName(names(last.author_id) ?? "Unknown member")}, {dateText(last.created_at, { time: true })}</span></span>
        </div>
      )}
    </Side>
  );
}

export function PersonPreview({ user, teams, tasks, held, onTask, onFile, where }: { user: User; teams: readonly { name: string; code: string }[]; tasks: readonly TaskRow[]; held: readonly TodayFile[]; onTask: (id: string) => void; onFile: (f: TodayFile) => void; where: string | null }) {
  const now = new Date();
  return (
    <>
      <div className="nx-sp-head">
        <Face name={user.name} size={44} />
        <div>
          <h3 className="nx-h-pane nx-cut">{user.name}</h3>
          <span className="nx-q nx-cut">{[teams.map((t) => t.name).join(", "), where].filter(Boolean).join(". ") || "No subteam set"}</span>
        </div>
      </div>
      <div className="nx-sp-text nx-seltext">
        {user.email && <p className="nx-q nx-cut">{user.email}</p>}
        <div className="nx-sp-list">
          {tasks.length === 0 && <p className="nx-q">No open tasks.</p>}
          {tasks.slice(0, 5).map((t) => (
            <button key={t.id} type="button" tabIndex={-1} onClick={() => onTask(t.id)}>
              <TaskRing state={ringState(t.status)} code={t.subteam?.code} />
              <span className="nx-cut">{t.title}</span>
              <span className="nx-q">{t.due_date ? dueText(t.due_date, now) : ""}</span>
            </button>
          ))}
          {tasks.length > 5 && <p className="nx-q">{tasks.length - 5} more</p>}
        </div>
        {held.length > 0 && (
          <div className="nx-sp-list">
            <h3>Has checked out</h3>
            {held.slice(0, 4).map((f) => (
              <button key={f.id} type="button" tabIndex={-1} onClick={() => onFile(f)}>
                <span className="nx-hitpic"><PartPicture path={f.local?.path ?? null} sha={f.local?.sha ?? f.latestSha} name={f.name} mini /></span>
                <span className="nx-cut">{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export function PlainPreview({ icon, title, lines, children }: { icon?: React.ComponentProps<typeof KindTile>["icon"]; title: string; lines?: readonly (string | null | undefined)[]; children?: ReactNode }) {
  return (
    <Side picture={icon ? <Picture tile={<KindTile icon={icon} />} /> : undefined}>
      <h3>{title}</h3>
      {lines?.filter(Boolean).map((l, i) => <p key={i} className="nx-q">{l}</p>)}
      {children}
    </Side>
  );
}
