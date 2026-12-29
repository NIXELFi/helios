import { useState } from "react";
import { IconDownload } from "@tabler/icons-react";
import { Btn, Cmd, Empty, Popup, Tag, type Tone } from "../nx/kit";
import { exportFile } from "../lib/exportFile";
import { slug, when } from "../lib/format";
import { findItem, getProject, logOnly, select, useProject } from "../project/store";
import type { BlockKind, ChangeEntry, ChangeKind } from "../project/types";
import { KIND_LABEL } from "../project/types";
import { Frame } from "../shell/Frame";

const KIND_TONE: Record<ChangeKind, Tone> = { create: "accent", add: "ok", import: "ok", edit: "q", delete: "bad", run: "warn", export: "q", save: "q" };
const KIND_WORD: Record<ChangeKind, string> = { create: "Created", add: "Added", import: "Imported", edit: "Edited", delete: "Deleted", run: "Ran", export: "Exported", save: "Saved" };

export function ChangeRows({ entries }: { entries: ChangeEntry[] }) {
  const p = useProject((x) => x);
  if (entries.length === 0) return <p className="nx-q">No changes yet.</p>;
  return (
    <div className="tl-log">
      {entries.map((e) => {
        const live = e.item && e.item.kind !== "project" ? findItem(p, e.item.kind as BlockKind, e.item.id) : null;
        return (
          <div key={e.id} className="tl-logrow">
            <span className="nx-q nx-num tl-small">{when(e.at)}</span>
            <span>
              <Tag tone={KIND_TONE[e.kind]}>{KIND_WORD[e.kind]}</Tag>
            </span>
            <span>
              {e.item && e.item.kind !== "project" && (
                <>
                  <span className="nx-q">{KIND_LABEL[e.item.kind as BlockKind]} </span>
                  {live ? <Cmd onClick={() => select({ kind: e.item!.kind as BlockKind, id: e.item!.id })}>{live.name}</Cmd> : <span className="nx-b5">{e.item.name}</span>}
                  <span className="nx-q"> · </span>
                </>
              )}
              {e.summary}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ChangelogBlock() {
  const log = useProject((p) => p.changelog);
  const [kind, setKind] = useState<"all" | BlockKind | "project">("all");
  const shown = log.filter((e) => kind === "all" || (kind === "project" ? !e.item || e.item.kind === "project" : e.item?.kind === kind)).slice().reverse();

  const exportCsv = async () => {
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = ["time,kind,item_type,item,summary", ...log.map((e) => [new Date(e.at).toISOString(), e.kind, e.item?.kind ?? "project", q(e.item?.name ?? ""), q(e.summary)].join(","))];
    const name = `${slug(getProject().meta.name)}-changelog.csv`;
    if (await exportFile(name, () => rows.join("\n"))) logOnly({ kind: "export", item: null, summary: `Exported the changelog (${name})` });
  };

  return (
    <Frame
      title="Changelog"
      kind={`${log.length} changes, recorded automatically`}
      commands={
        <>
          <Popup
            sm
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: "Everything" },
              { value: "project", label: "Project details" },
              { value: "dataset", label: "Data sets" },
              { value: "collection", label: "Processed data" },
              { value: "model", label: "Models" },
              { value: "fit", label: "Fits" },
              { value: "plot", label: "Plots" },
              { value: "compare", label: "Comparisons" },
            ]}
          />
          <Btn sm icon={IconDownload} onClick={() => void exportCsv()}>
            Export CSV
          </Btn>
        </>
      }
    >
      <div className="tl-pad">{shown.length ? <ChangeRows entries={shown} /> : <Empty title="Nothing here yet" />}</div>
    </Frame>
  );
}
