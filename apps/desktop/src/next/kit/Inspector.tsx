import type { ReactNode } from "react";
import { cx } from "./cx";

/** The right pane. Scrolls by itself; a ReachLine or note can sit in `foot`. */
export function Inspector({ children, foot, label = "Details", className }: { children: ReactNode; foot?: ReactNode; label?: string; className?: string }) {
  return (
    <aside className={cx("nx-insp", className)} aria-label={label} data-pane>
      <div className="nx-inspbody nx-scroll">{children}</div>
      {foot}
    </aside>
  );
}

export function Section({ title, count, command, children, className, level = 3 }: { /** 2 where no object heads the pane. */ level?: 2 | 3; title?: ReactNode; count?: number; command?: ReactNode; children: ReactNode; className?: string }) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <section className={cx("nx-sec", className)}>
      {title && (
        <div className="nx-sechead">
          <H className="nx-b6">{title}</H>
          {count !== undefined && <span className="nx-q">{count.toLocaleString("en-US")}</span>}
          {command && <span className="nx-gcmd">{command}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Label and value. A row with nothing in it is not drawn: never show a dash for data the app lacks. */
export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode] | null | false | undefined)[] }) {
  const live = rows.filter((r): r is readonly [string, ReactNode] => !!r && r[1] !== null && r[1] !== undefined && r[1] !== "" && r[1] !== false);
  if (!live.length) return null;
  return (
    <dl className="nx-facts">
      {live.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className="nx-seltext">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A note in someone's own words, with their face. */
export function Quote({ face, text, who, when }: { face: ReactNode; text: ReactNode; who: string; when: string }) {
  return (
    <div className="nx-quote">
      {face}
      <div>
        <div className="nx-seltext">{text}</div>
        <div className="nx-q nx-s12">{who}, {when}</div>
      </div>
    </div>
  );
}
