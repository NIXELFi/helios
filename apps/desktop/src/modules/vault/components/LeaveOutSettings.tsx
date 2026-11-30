import { useState } from "react";
import type { Folder, Vault } from "../data/types";
import { useFolders } from "../data/useFolders";
import { folderNamePath } from "../data/folder-paths";
import { normalizeExt, type LeaveOut, type RuleKind } from "../data/leave-out";
import { NO_TEAM_RULES, useMyLeaveOut, useSetTeamLeaveOut, useTeamLeaveOut } from "../data/useLeaveOut";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { DEVICE_NOUN } from "../../../lib/platform";

/** Vault Settings section: folders and file formats Helios never downloads by
 *  itself, for this computer and (vault admins) for everyone. */
export function LeaveOutSettings({ vault, admin }: { vault: Vault; admin: boolean }) {
  const { data: folders } = useFolders(vault.id);
  const { mine, setMine } = useMyLeaveOut(vault.id);
  const { team, known } = useTeamLeaveOut(vault);
  const save = useSetTeamLeaveOut();
  const [ask, setAsk] = useState<{ kind: RuleKind; value: string; on: boolean; name: string } | null>(null);
  return (
    <section className="max-w-xl space-y-3">
      <h2 className="text-sm uppercase tracking-wider text-helios-dim">Left out of downloads in {vault.name}</h2>
      <p className="text-xs text-helios-dim">
        Helios doesn't download these by itself, and the "download everything" buttons skip them. They stay in the
        vault, copies you already have stay put, and you can still download any of them on purpose.
      </p>
      <Rules title={`On this ${DEVICE_NOUN}`} rules={mine} folders={folders ?? []} why={null} onSet={(k, value, on) => setMine(k, value, on)} />
      <Rules
        title="For everyone" rules={team} folders={folders ?? []}
        why={!known ? NO_TEAM_RULES : admin ? null : "Only admins of this vault can change this."}
        onSet={(kind, value, on, name) => setAsk({ kind, value, on, name })}
      />
      {save.error && <p className="text-xs text-[#EF5350]">{save.error}</p>}
      {ask && (
        <ConfirmDialog
          title={ask.on ? `Leave out ${ask.name} for everyone?` : `Stop leaving out ${ask.name} for everyone?`}
          body={ask.on
            ? `Nobody's Helios will download it by itself in ${vault.name}. Copies people already have stay. Helios versions without this setting keep downloading it.`
            : `Every computer that auto-syncs ${vault.name} will start downloading it, unless it is left out there.`}
          confirmLabel={ask.on ? "Leave out" : "Stop leaving out"}
          confirmTone="default"
          cancelLabel="Cancel"
          onConfirm={() => { void save.run(vault.id, ask.kind, ask.value, ask.on); setAsk(null); }}
          onClose={() => setAsk(null)}
        />
      )}
    </section>
  );
}

function Rules({ title, rules, folders, why, onSet }: {
  title: string; rules: LeaveOut; folders: Folder[]; why: string | null;
  onSet: (kind: RuleKind, value: string, on: boolean, name: string) => void;
}) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const nameOf = (id: string) => folderNamePath(id, folders) || "A folder that is gone";
  const list = [
    ...rules.folders.map((value) => ({ kind: "folder" as const, value, name: nameOf(value) })),
    ...rules.exts.map((value) => ({ kind: "ext" as const, value, name: `.${value}` })),
  ];
  const options = folders.filter((f) => !rules.folders.includes(f.id)).map((f) => ({ id: f.id, path: folderNamePath(f.id, folders) })).filter((o) => o.path).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  const add = () => {
    const ext = normalizeExt(text);
    if (!ext) return setBad(true);
    setText("");
    if (!rules.exts.includes(ext)) onSet("ext", ext, true, `.${ext}`);
  };
  return (
    <div className="space-y-2 rounded border border-helios-line bg-helios-base p-4 text-sm" role="group" aria-label={title}>
      <p className="text-helios-text">{title}</p>
      {list.length === 0 && <p className="text-xs text-helios-dim">Nothing is left out.</p>}
      <ul className="space-y-1">
        {list.map((r) => (
          <li key={`${r.kind}:${r.value}`} className="flex items-center justify-between gap-3 text-xs">
            <span className="min-w-0 break-words text-helios-text">{r.name}</span>
            {!why && <button type="button" aria-label={`Stop leaving out ${r.name}`} onClick={() => onSet(r.kind, r.value, false, r.name)} className="rounded border border-helios-line px-2 py-0.5 text-helios-dim hover:bg-helios-line hover:text-helios-text">Remove</button>}
          </li>
        ))}
      </ul>
      {why ? <p className="text-xs text-helios-dim">{why}</p> : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            value={text} aria-label={`Format to leave out, ${title}`} aria-invalid={bad} placeholder="Format, e.g. csv"
            onChange={(e) => { setText(e.target.value); setBad(false); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
            className="w-36 rounded border border-helios-line bg-helios-base px-2 py-1 text-helios-text"
          />
          <button type="button" onClick={add} disabled={!text.trim()} className="rounded border border-helios-line px-2 py-1 text-helios-text hover:bg-helios-line disabled:opacity-50">Add format</button>
          <select
            value="" aria-label={`Folder to leave out, ${title}`}
            onChange={(e) => { if (e.target.value) onSet("folder", e.target.value, true, nameOf(e.target.value)); }}
            className="max-w-[16rem] rounded border border-helios-line bg-helios-base px-2 py-1 text-helios-text"
          >
            <option value="">Add a folder…</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.path}</option>)}
          </select>
          {bad && <span className="text-[#EF5350]">That is not a file format.</span>}
        </div>
      )}
    </div>
  );
}
