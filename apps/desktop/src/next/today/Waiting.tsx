import type { ReactNode } from "react";
import { Command, Mark, RowButton, TaskRing, cx, openContextMenu, type MarkName, type MenuItem, type TaskState } from "../kit";
import type { Fact } from "./model/tasks";

export interface WaitRow {
  key: string;
  lead?: ReactNode;
  ring?: { state: TaskState; code: string | null; label: string; done: boolean; why?: string | null; toggle: () => void };
  title: string;
  facts: readonly Fact[];
  /** The facts take a second line before they are cut. */
  wrap?: boolean;
  mark?: MarkName;
  danger?: boolean;
  describe?: string;
  open: () => void;
  menu?: () => MenuItem[];
  button?: { label: string; run: (e: React.MouseEvent) => void; why?: string | null; testId?: string };
  undo?: () => void;
  error?: string | null;
  /** Cents, right aligned. */
  money?: string;
  /** The line that reaches someone, under its row. */
  line?: ReactNode;
  testId?: string;
}
export interface WaitSection {
  id: string;
  title: string;
  rows: readonly WaitRow[];
  more?: { label: string; run: () => void } | null;
  foot?: ReactNode;
  /** Instead of rows: loading, an error. */
  body?: ReactNode;
}

const RB = 76;

export function Waiting({ sections, children }: { sections: readonly WaitSection[]; children?: ReactNode }) {
  return (
    <aside className="nx-td-right" data-band data-pane tabIndex={-1} aria-label="Waiting">
      <div className="nx-td-rscroll nx-scroll">
        {sections.map((s) => (
          <section key={s.id} aria-label={s.title}>
            <div className="nx-td-sh">
              <h2 className="nx-h-pane">{s.title}</h2>
              {s.more && <Command onClick={s.more.run}>{s.more.label}</Command>}
            </div>
            {s.body}
            {s.rows.map((r) => <Row key={r.key} r={r} />)}
            {s.foot && <p className="nx-td-foot">{s.foot}</p>}
          </section>
        ))}
        {children}
      </div>
    </aside>
  );
}

function Row({ r }: { r: WaitRow }) {
  return (
    <>
      <div className={cx("nx-td-row", r.ring?.done && "nx-done")} onContextMenu={r.menu ? (e) => openContextMenu(e, r.menu!()) : undefined}>
        {r.ring ? (
          <button
            type="button"
            className="nx-td-ring"
            data-t="task-status"
            role="checkbox"
            aria-checked={r.ring.done}
            aria-label={`${r.ring.done ? "Not done" : "Mark done"}: ${r.title}`}
            aria-disabled={r.ring.why ? true : undefined}
            data-tip={r.ring.why ?? (r.ring.done ? "Not done" : `${r.ring.label}. Mark done`)}
            onClick={() => !r.ring!.why && r.ring!.toggle()}
          >
            <TaskRing state={r.ring.done ? "done" : r.ring.state} code={r.ring.code} />
          </button>
        ) : (
          <span className="nx-td-lead">{r.lead}</span>
        )}
        <button type="button" className="nx-td-rt" data-t={r.testId} aria-label={r.describe} data-tip={r.title.length > 60 ? r.title : r.wrap ? r.facts.map((f) => f.text).join(", ") : undefined} onClick={r.open}>
          <span className="nx-td-tt">{r.title}</span>
          {r.error ? (
            <span className="nx-td-rf nx-err nx-danger nx-b5"><span>{r.error}</span></span>
          ) : (
            <span className={cx("nx-td-rf", r.wrap && "nx-wrap", r.danger && "nx-danger nx-b5")}>
              {r.mark && <Mark name={r.mark} />}
              <span>{r.facts.map((f, i) => <span key={i}>{i > 0 && ", "}{f.strong ? <b>{f.text}</b> : f.text}</span>)}</span>
            </span>
          )}
        </button>
        {r.money && <span className="nx-num nx-td-money">{r.money}</span>}
        {r.undo ? <Command testId="undo" onClick={r.undo}>Undo</Command> : r.button ? <RowButton width={RB} why={r.button.why} testId={r.button.testId} onClick={r.button.run}>{r.button.label}</RowButton> : null}
      </div>
      {r.line}
    </>
  );
}
