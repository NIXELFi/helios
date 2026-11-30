import { forwardRef, type ReactNode, type Ref } from "react";
import { cx } from "./cx";

/**
 * The thing above. Full bleed in its pane, the one gradient in the app, behind a
 * lit object only (`flat` when there is none). Words that a state needs go in
 * `title`, never in a banner over the picture.
 */
export const Stage = forwardRef(function Stage(
  { picture, title, tools, height, flat, className, children, label }: {
    /** An image (or canvas) already anchored; it is never cropped. */
    picture?: ReactNode;
    title?: ReactNode;
    /** Turn, Fit, Full window. Shown on hover and focus. */
    tools?: ReactNode;
    height?: number | string;
    flat?: boolean;
    className?: string;
    children?: ReactNode;
    label?: string;
  },
  ref: Ref<HTMLElement>,
) {
  return (
    <section ref={ref} aria-label={label} className={cx("nx-stage nx-onstage", flat && "nx-flat", className)} style={height !== undefined ? { height } : undefined}>
      {picture && <div className="nx-stagepic">{picture}</div>}
      {title && <div className="nx-stagetitle">{title}</div>}
      {tools && <div className="nx-stagetools">{tools}</div>}
      {children}
    </section>
  );
});

/** Title, fact line and buttons as the stage and inspector write them. */
export function ObjectHead({ name, big, facts, mark, actions, children }: { name: ReactNode; big?: boolean; facts?: ReactNode; mark?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="nx-objhead">
      <h2 className={big ? "nx-h-big" : "nx-h-obj nx-seltext"}>
        {mark}
        {name}
      </h2>
      {facts && <div className="nx-q nx-seltext">{facts}</div>}
      {actions && <div className="nx-actions">{actions}</div>}
      {children}
    </div>
  );
}
