import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * The ten file states and their helpers, 14 px, each a different shape so they
 * survive greyscale. Words go beside them; the mark alone is never the message.
 */
export type MarkName =
  | "cloud" | "newer" | "loose" | "gold" | "pencil" | "unsaved" | "fork" | "draft" | "nostore" | "ask" | "check" | "blocked" | "late" | "leftout";

/** What each mark is called where it has no words of its own. */
export const MARK_TITLE: Readonly<Record<MarkName, string>> = {
  cloud: "Not on this computer",
  newer: "Newer in the vault",
  loose: "Edited, not checked out",
  gold: "You have it checked out",
  pencil: "Edited",
  unsaved: "Unsaved in SolidWorks",
  fork: "Two versions",
  draft: "Only on this computer",
  nostore: "The vault does not store this",
  ask: "Asking the server",
  check: "Done",
  blocked: "Blocked",
  late: "Late",
  leftout: "Not synced",
};

const BODY: Record<MarkName, ReactNode> = {
  cloud: <path d="M4.2 11.2h5.9a2.4 2.4 0 0 0 .3-4.8a3.6 3.6 0 0 0-6.9-.6a2.8 2.8 0 0 0 .7 5.4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />,
  leftout: (
    <>
      <path d="M4.6 3.6a3.6 3.6 0 0 1 5.8 2.8a2.4 2.4 0 0 1 1 4.3M9.4 11.2H4.2a2.8 2.8 0 0 1-.8-5.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M1.8 1.8l10.4 10.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </>
  ),
  newer: (
    <>
      <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 3.9v5.7M4.7 7.4L7 9.8l2.3-2.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  loose: (
    <>
      <path d="M7 .9l6.3 11.4a.7.7 0 0 1-.6 1H1.3a.7.7 0 0 1-.6-1z" fill="currentColor" />
      <path d="M7 5v3.6" stroke="var(--nx-mkcut,var(--nx-content))" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="7" cy="10.9" r=".95" fill="var(--nx-mkcut,var(--nx-content))" />
    </>
  ),
  gold: (
    <>
      <circle cx="7" cy="7" r="6.5" fill="var(--nx-gold)" stroke="var(--nx-gold-edge)" strokeWidth="1" />
      <rect x="4.3" y="6.3" width="5.4" height="4" rx=".9" fill="var(--nx-gold-ink)" />
      <path d="M5.3 6.4V5.2a1.7 1.7 0 0 1 3.4 0v1.2" fill="none" stroke="var(--nx-gold-ink)" strokeWidth="1.2" />
    </>
  ),
  pencil: (
    <>
      <path d="M2.2 11.8l.6-2.7l6.5-6.5a1.2 1.2 0 0 1 1.7 0l.4.4a1.2 1.2 0 0 1 0 1.7l-6.5 6.5z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      <path d="M8 3.9l2.1 2.1" stroke="currentColor" strokeWidth="1.2" />
    </>
  ),
  unsaved: (
    <>
      <path d="M3 9.6l.5-2.2l5.2-5.2a1.1 1.1 0 0 1 1.5 0l.3.3a1.1 1.1 0 0 1 0 1.5l-5.2 5.2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M1.2 12.7h11.6" stroke="currentColor" strokeWidth="1.4" strokeDasharray="1.6 1.7" />
    </>
  ),
  fork: (
    <>
      <path d="M7 13V8.6M7 8.6C7 6 3 6.6 3 3.6M7 8.6C7 6 11 6.6 11 3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M1.2 4.4L3 2l1.8 2.4zM9.2 4.4L11 2l1.8 2.4z" fill="currentColor" />
    </>
  ),
  draft: <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.3 2.1" />,
  nostore: (
    <>
      <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3.1 10.9l7.8-7.8" stroke="currentColor" strokeWidth="1.5" />
    </>
  ),
  ask: (
    <>
      <circle cx="7" cy="7" r="5.4" fill="none" stroke="var(--nx-line2)" strokeWidth="1.8" />
      <path d="M7 1.6a5.4 5.4 0 0 1 5.4 5.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </>
  ),
  check: <path d="M2.5 7.4l3 3l6-6.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  blocked: (
    <path d="M4.6 7V3.4a.8.8 0 0 1 1.6 0V6.6V2.4a.8.8 0 0 1 1.6 0v4.2V3.2a.8.8 0 0 1 1.6 0V8.4c0 2.8-1.4 4.4-3.7 4.4c-1.9 0-2.8-1-3.6-2.6L1.5 7.9a.8.8 0 0 1 1.3-.9l1.8 1.9" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  ),
  late: (
    <>
      <circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 3.9V7l2.2 1.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
};

const TONE: Partial<Record<MarkName, string>> = { loose: "nx-danger", fork: "nx-danger", cloud: "nx-dim", draft: "nx-dim", nostore: "nx-dim", check: "nx-okc", leftout: "nx-dim" };

export function Mark({ name, title, className }: { name: MarkName; title?: string; className?: string }) {
  const t = title ?? MARK_TITLE[name];
  return (
    <svg className={cx("nx-mk", TONE[name], name === "ask" && "nx-arc", className)} width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={t} data-mark={name}>
      <title>{t}</title>
      {BODY[name]}
    </svg>
  );
}

/** Determinate transfer. Pass `null` when the app does not know: it draws the arc, never a made up percent. */
export function Pie({ value, label }: { value: number | null; label?: string }) {
  if (value === null) return <Mark name="ask" title={label ?? "Moving"} />;
  const a = Math.max(0.02, Math.min(0.999, value)) * 2 * Math.PI;
  const x = 7 + 4 * Math.sin(a);
  const y = 7 - 4 * Math.cos(a);
  const t = label ?? `${Math.round(value * 100)} percent`;
  return (
    <svg className="nx-mk" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={t}>
      <title>{t}</title>
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d={`M7 7V3A4 4 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}z`} fill="currentColor" />
    </svg>
  );
}

/** Mark plus words, the form used in list cells. */
export function MarkText({ name, children, title }: { name: MarkName; children: ReactNode; title?: string }) {
  return (
    <span className={cx("nx-mkt", TONE[name] === "nx-danger" && "nx-danger nx-b5")}>
      <Mark name={name} title={title} />
      <span className="nx-cut">{children}</span>
    </span>
  );
}
