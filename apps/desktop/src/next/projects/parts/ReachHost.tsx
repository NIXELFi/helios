import { useState } from "react";
import { ReachLine, writeDraft } from "../../kit";
import { useUi } from "../state";

/** Draws the open line where it was asked for: at the foot of the work, or in the details. */
export function ReachHost({ where, only }: { where: "foot" | "pane"; only?: boolean }) {
  const reach = useUi((s) => s.reach);
  if (!reach || (!only && reach.where !== where)) return null;
  return <Line key={reach.id} id={reach.id} />;
}

function Line({ id }: { id: string }) {
  const reach = useUi((s) => s.reach)!;
  const closeReach = useUi((s) => s.closeReach);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ReachLine
      commit={reach.commit}
      commitEmpty={reach.commitEmpty}
      field={reach.field}
      extra={reach.extra}
      status={reach.status}
      error={error}
      busy={busy}
      testId="reach-commit"
      onClose={closeReach}
      onCommit={(text) => {
        setError(null);
        const done = (bad: void | string) => {
          setBusy(false);
          if (bad) return setError(bad);
          if (reach.field) writeDraft(reach.field.draftKey, "");
          // Running it may have opened the next line; only this one closes.
          if (useUi.getState().reach?.id === id) useUi.setState({ reach: null });
        };
        const r = reach.run(text);
        if (r instanceof Promise) {
          setBusy(true);
          r.then(done, (e: unknown) => done(e instanceof Error ? e.message : String(e)));
        } else done(r);
      }}
    >
      {reach.text}
    </ReachLine>
  );
}

