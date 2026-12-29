// What every block renders: the toolbar row and the main pane (body, an
// optional inspector on the right, the note bar under the body).

import { useState, type ReactNode } from "react";
import { IconArrowBackUp, IconArrowForwardUp, IconDatabaseImport, IconDeviceFloppy, IconDots, IconFilePlus, IconFolderOpen, IconX } from "@tabler/icons-react";
import { Btn, Confirm, cx, Icon, Tb } from "../nx/kit";
import { missingData } from "../project/file";
import { loadMissingData, newProject, openProject, saveCopyWithoutData, saveProject } from "../project/persist";
import { setNote, useUi } from "../project/store";
import { useRunState } from "../fit/runState";
import { keyName, stepHistory } from "./undoKeys";
import { MenuButton } from "./Menu";

export function Frame({ title, kind, center, commands, inspector, children }: { title: string; kind?: string; center?: ReactNode; commands?: ReactNode; inspector?: ReactNode; children: ReactNode }) {
  const dirty = useUi((s) => s.dirty);
  const fileName = useUi((s) => s.fileName);
  const note = useUi((s) => s.note);
  const undoing = useUi((s) => s.past[s.past.length - 1]?.label);
  const redoing = useUi((s) => s.future[s.future.length - 1]?.label);
  const running = !!useRunState();
  const missing = useUi((s) => missingData(s.project));
  const [asking, setAsking] = useState(false);
  const save = () => (missing ? setAsking(true) : void saveProject());
  return (
    <>
      <header className="nx-bar">
        <div className="nx-title" style={{ maxWidth: 420 }}>
          <span className="nx-h-pane nx-cut">{title}</span>
          {kind && <span className="nx-s12 nx-q nx-cut">{kind}</span>}
        </div>
        <div className="nx-how">{center}</div>
        <div className="tl-row" style={{ flexWrap: "nowrap", gap: 6, marginLeft: "auto" }}>
          {commands}
          <Tb icon={IconArrowBackUp} label={undoing ? `Undo: ${undoing} (${keyName("Z")})` : "Nothing to undo"} disabled={!undoing || running} onClick={() => stepHistory("undo")} />
          <Tb icon={IconArrowForwardUp} label={redoing ? `Redo: ${redoing} (${keyName("Y")})` : "Nothing to redo"} disabled={!redoing || running} onClick={() => stepHistory("redo")} />
          <span className="nx-s12 nx-q nx-cut" style={{ maxWidth: 180 }} title={fileName ?? "Not saved to a file yet"}>
            {fileName ?? "Not saved"}
            {dirty ? " · edited" : ""}
          </span>
          <button type="button" className="nx-tb" aria-label="Save project" title="Save project (.tirlab)" onClick={save}>
            <Icon as={IconDeviceFloppy} />
            {dirty && <span className="nx-dot" />}
          </button>
          <MenuButton
            label="Project file"
            right
            trigger={<Icon as={IconDots} />}
            items={[
              { label: "Save project…", icon: IconDeviceFloppy, onClick: save },
              ...(missing ? [{ label: "Load missing data…", icon: IconDatabaseImport, onClick: () => void loadMissingData() }] : []),
              { label: "Open project…", icon: IconFolderOpen, onClick: () => void openProject() },
              "sep",
              { label: "New project", icon: IconFilePlus, onClick: newProject },
            ]}
          />
        </div>
      </header>
      <main className="nx-main">
        <div className={cx("tl-view", !inspector && "tl-noinsp")}>
          <div className="tl-body">
            <div className="nx-scroll" data-pane tabIndex={-1}>
              {children}
            </div>
            {note && (
              <div className="nx-note" role="status">
                <span className={cx("nx-notetext", note.tone === "error" && "nx-danger", note.tone === "warn" && "tl-warnc")}>{note.text}</span>
                <button type="button" className="nx-tb nx-notex" aria-label="Dismiss" onClick={() => setNote(null)}>
                  <Icon as={IconX} />
                </button>
              </div>
            )}
          </div>
          {inspector && <aside className="nx-insp tl-insp nx-scroll">{inspector}</aside>}
        </div>
      </main>
      {asking && (
        <Confirm
          title="Some test data isn't loaded"
          body="It was too big to keep between sessions. Load it from the project's file or import the test files again before you save, or save a copy without it. Your edits are kept."
          confirm="Load data…"
          extra={
            <Btn
              onClick={() => {
                setAsking(false);
                void saveCopyWithoutData();
              }}
            >
              Save a copy…
            </Btn>
          }
          onConfirm={() => {
            setAsking(false);
            void loadMissingData();
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  );
}
