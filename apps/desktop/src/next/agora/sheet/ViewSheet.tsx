import { useState } from "react";
import { Button, Checkbox, Sheet, TextField, buttonOrder } from "../../kit";
import { STATUSES, STATUS_LABEL, type Priority, type Status } from "../../../modules/purchasing/lib/api";
import { PART_COLUMNS } from "../../../modules/purchasing/lib/partCells";
import { GROUP_LABEL, SORT_LABEL, type ViewConfig } from "../../../modules/purchasing/lib/views";

export interface ViewDraft { id: string | null; name: string; config: ViewConfig; shared: boolean }

/** A saved way of looking at the parts. It never changes a part. */
export function ViewSheet({ initial, onSave, onClose, onDelete }: { initial: ViewDraft; onSave: (v: ViewDraft) => Promise<string | null>; onClose: () => void; onDelete?: () => Promise<string | null> }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = v.config;
  const set = (p: Partial<ViewConfig>) => setV({ ...v, config: { ...c, ...p } });
  const flip = <T,>(xs: T[] | undefined, x: T): T[] => (xs?.includes(x) ? xs.filter((y) => y !== x) : [...(xs ?? []), x]);
  const run = async (what: "save" | "delete", f: () => Promise<string | null>) => { setBusy(what); setError(null); const e = await f(); setBusy(null); if (e) setError(e); };
  const ok = <Button key="s" kind="filled" busy={busy === "save"} why={v.name.trim() ? null : "Name the view"} onClick={() => void run("save", () => onSave({ ...v, name: v.name.trim() }))}>Save</Button>;
  return (
    <Sheet title={initial.id ? "Change view" : "New view"} onClose={onClose} width={560} actions={<>
      {onDelete && <Button className="nx-danger nx-sp" busy={busy === "delete"} onClick={() => (sure ? void run("delete", onDelete) : setSure(true))}>{sure ? (initial.shared ? "Delete it for everyone" : "Delete it") : "Delete..."}</Button>}
      {buttonOrder(ok, <Button key="c" onClick={onClose}>Cancel</Button>)}
    </>}>
      <div className="nx-ag-vs">
        <TextField data-autofocus="" value={v.name} maxLength={60} onChange={(name) => setV({ ...v, name })} placeholder="Name" label="Name of the view" />
        {error && <p className="nx-danger" role="alert">{error}</p>}
        <h3 className="nx-b6">Status</h3>
        <div className="nx-ag-vsg">{STATUSES.map((s: Status) => <Checkbox key={s} checked={!!c.statuses?.includes(s)} onChange={() => set({ statuses: flip(c.statuses, s) })}>{STATUS_LABEL[s]}</Checkbox>)}</div>
        <h3 className="nx-b6">Priority</h3>
        <div className="nx-ag-vsg">{(["HIGH", "Medium", "Low"] as Priority[]).map((p) => <Checkbox key={p} checked={!!c.priorities?.includes(p)} onChange={() => set({ priorities: flip(c.priorities, p) })}>{p === "HIGH" ? "High" : p}</Checkbox>)}</div>
        <h3 className="nx-b6">Only</h3>
        <div className="nx-ag-vsg"><Checkbox checked={!!c.mine} onChange={(mine) => set({ mine })}>Asked by whoever looks</Checkbox><Checkbox checked={!!c.missing} onChange={(missing) => set({ missing })}>Missing a price, vendor or link</Checkbox></div>
        <h3 className="nx-b6">Columns</h3>
        <div className="nx-ag-vsg">{PART_COLUMNS.filter((x) => x.key !== "title").map((x) => <Checkbox key={x.key} checked={!c.hidden?.includes(x.key)} onChange={() => set({ hidden: flip(c.hidden, x.key) })}>{x.label}</Checkbox>)}</div>
        <p className="nx-q">{GROUP_LABEL[c.groupBy ?? "none"]}, {SORT_LABEL[c.sortBy ?? "sheet"].toLowerCase()}.</p>
        <Checkbox checked={v.shared} onChange={(shared) => setV({ ...v, shared })}>Everyone on the team sees this view</Checkbox>
      </div>
    </Sheet>
  );
}
