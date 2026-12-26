// The top of every block's inspector: name, notes, dates, and what the item
// uses / is used by (each a link to that item).

import { useState, type ReactNode } from "react";
import { deleteItem, renameItem, setNotes, usedBy, uses } from "../project/actions";
import { select, useProject, type ItemRef } from "../project/store";
import type { BlockKind, ItemBase } from "../project/types";
import { KIND_LABEL } from "../project/types";
import { Btn, Cmd, Confirm, Facts, Sec, TextField } from "../nx/kit";
import { when } from "../lib/format";

export function ItemInspector({ kind, item, children }: { kind: BlockKind; item: ItemBase; children?: ReactNode }) {
  const p = useProject((x) => x);
  const out = uses(p, kind, item.id);
  const inn = usedBy(p, kind, item.id);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      {children}
      <Sec title="Details" fold="details" summary={[item.notes ? "has notes" : "", `changed ${when(item.modified)}`].filter(Boolean).join(" · ")}>
        <div className="tl-block">
          <TextField value={item.name} onCommit={(v) => renameItem(kind, item.id, v)} />
          <TextField value={item.notes} onCommit={(v) => setNotes(kind, item.id, v)} placeholder="Notes" area rows={3} />
          <Facts
            rows={[
              ["Created", when(item.created)],
              ["Changed", when(item.modified)],
              ...(out.length ? [["Uses", <Links refs={out} />] as [string, ReactNode]] : []),
              ...(inn.length ? [["Used by", <Links refs={inn} />] as [string, ReactNode]] : []),
            ]}
          />
          <div>
            <Btn sm danger onClick={() => setConfirm(true)}>
              Delete {KIND_LABEL[kind].toLowerCase()}
            </Btn>
          </div>
        </div>
      </Sec>
      {confirm && (
        <Confirm
          title={`Delete “${item.name}”?`}
          body={
            inn.length ? (
              <p>
                It is used by {inn.map((r) => r.name).join(", ")}. They will lose their link to it. The changelog keeps a record.
              </p>
            ) : (
              <p>You can undo this until you close Tire Lab.</p>
            )
          }
          confirm="Delete"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            deleteItem(kind, item.id);
          }}
        />
      )}
    </>
  );
}

export function Links({ refs }: { refs: ItemRef[] }) {
  return (
    <span className="tl-row tl-tight">
      {refs.map((r) => (
        <Cmd key={r.id} onClick={() => select({ kind: r.kind as BlockKind, id: r.id })}>
          {r.name}
        </Cmd>
      ))}
    </span>
  );
}
