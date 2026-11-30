import { useEffect } from "react";
import { useDocumentVisible } from "../../shell/module-activity";
import { PmWorkspaceRuntime } from "@pm/lib/usePmWorkspace";
import { usePmStore } from "@pm/lib/pmStore";
import { useBusy } from "../shell";
import { resetProjectsUi } from "./state";

/** Mounted only while someone is signed in. Leaving drops the data, the undo history and the selection. */
export default function Runtime({ onScreen }: { onScreen: boolean }) {
  const visible = useDocumentVisible();
  const sending = usePmStore((s) => s.inFlightWrites > 0);
  useBusy("pm:writes", sending ? "A task is being saved" : null);
  useEffect(
    () => () => {
      usePmStore.getState().clearWorkspace();
      resetProjectsUi();
    },
    [],
  );
  return <PmWorkspaceRuntime live={onScreen && visible} />;
}
