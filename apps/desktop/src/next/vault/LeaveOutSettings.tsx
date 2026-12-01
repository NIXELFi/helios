/** Vault settings: folders and formats Helios does not download by itself, on this computer and for everyone. */
import { useMemo, useState } from "react";
import { Button, Command, ConfirmDialog, Popup, Section, TextField, plural, sizeText } from "../kit";
import { DEVICE_NOUN } from "../../lib/platform";
import type { Folder, Vault, VaultFile } from "../../modules/vault/data/types";
import { useFolders } from "../../modules/vault/data/useFolders";
import { folderNamePath } from "../../modules/vault/data/folder-paths";
import { NO_LEAVE_OUT, extOf, leaveOutTest, normalizeExt, type LeaveOut, type RuleKind } from "../../modules/vault/data/leave-out";
import { NO_TEAM_RULES, useMyLeaveOut, useSetTeamLeaveOut, useTeamLeaveOut } from "../../modules/vault/data/useLeaveOut";
import { useVaultServices } from "./services";

/** Assemblies need these: never offered, and said so when chosen by hand. */
const CAD = new Set(["sldprt", "sldasm", "slddrw"]);
const NO_FOLDERS: Folder[] = [];
const bytes = (files: readonly VaultFile[]) => files.reduce((n, f) => n + (f.latest?.size_bytes ?? 0), 0);

interface Rule { kind: RuleKind; value: string; name: string; fact: string }
interface Ask { kind: RuleKind; values: string[]; on: boolean; name: string }

export function LeaveOutSettings({ vault, admin }: { vault: Vault; admin: boolean }) {
  const v = useVaultServices();
  const here = v?.vaultId === vault.id;
  const files = useMemo(() => (here ? v?.files ?? [] : []), [here, v?.files]);
  // Settings may be open before the Vault is: the names of the rules do not wait for it.
  const ready = here ? v?.folders ?? null : null;
  const { data: asked } = useFolders(ready ? undefined : vault.id);
  const folders = ready ?? asked ?? NO_FOLDERS;
  const known = (ready ?? asked) !== null;
  const { mine, setMine } = useMyLeaveOut(vault.id);
  const { team, known: onServer } = useTeamLeaveOut(vault);
  const save = useSetTeamLeaveOut();
  const [ask, setAsk] = useState<Ask | null>(null);
  const confirm = async () => {
    if (!ask) return;
    for (const value of ask.values) if (!(await save.run(vault.id, ask.kind, value, ask.on))) return;
    setAsk(null);
  };
  return (
    <Section title={`Left out of downloads in ${vault.name}`}>
      <p className="nx-q">Helios does not get these by itself, and a Get of everything leaves them. They stay in the vault, what is here stays here, and you can still get any of them.</p>
      <Rules title={`On this ${DEVICE_NOUN}`} rules={mine} files={files} folders={folders} known={known} onAdd={(k, xs) => xs.forEach((x) => setMine(k, x, true))} onRemove={(r) => setMine(r.kind, r.value, false)} />
      <Rules
        title="For everyone" rules={team} files={files} folders={folders} known={known}
        why={!onServer ? NO_TEAM_RULES : admin ? null : "An admin of this vault sets this"}
        onAdd={(kind, values) => setAsk({ kind, values, on: true, name: kind === "ext" ? values.map((x) => `.${x}`).join(", ") : folderNamePath(values[0]!, folders) })}
        onRemove={(r) => setAsk({ kind: r.kind, values: [r.value], on: false, name: r.name })}
      />
      {ask && (
        <ConfirmDialog
          title={ask.on ? `Leave out ${ask.name} for everyone?` : `Stop leaving out ${ask.name} for everyone?`}
          confirm={ask.on ? "Leave out" : "Stop leaving out"} busy={save.saving} error={save.error}
          onClose={() => setAsk(null)} onConfirm={() => void confirm()}
        >
          {ask.on
            ? `Nobody's Helios gets it by itself in ${vault.name}. Copies people have stay. Versions of Helios without this setting keep getting it.${ask.kind === "ext" && ask.values.some((x) => CAD.has(x)) ? " SolidWorks needs these files: assemblies will open with parts missing." : ""}`
            : `Every computer that gets new versions of ${vault.name} by itself starts getting it, unless it is left out there.`}
        </ConfirmDialog>
      )}
    </Section>
  );
}

function Rules({ title, rules, files, folders, known, why = null, onAdd, onRemove }: {
  title: string; rules: LeaveOut; files: readonly VaultFile[]; folders: Folder[]; /** The folders have been read. */ known: boolean; why?: string | null;
  onAdd: (kind: RuleKind, values: string[]) => void; onRemove: (r: Rule) => void;
}) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const list = useMemo<Rule[]>(() => {
    const one = (kind: RuleKind, value: string): Rule => {
      const t = leaveOutTest(NO_LEAVE_OUT, kind === "folder" ? { folders: [value], exts: [] } : { folders: [], exts: [value] }, folders);
      const hit = t ? files.filter((f) => t(f)) : [];
      const path = kind === "folder" ? folderNamePath(value, folders) : "";
      return { kind, value, name: kind === "ext" ? `.${value}` : path || (known ? "A folder that is gone" : "A folder"), fact: files.length ? `${plural(hit.length, "file")}, ${sizeText(bytes(hit))}` : "" };
    };
    return [...rules.folders.map((x) => one("folder", x)), ...rules.exts.map((x) => one("ext", x))];
  }, [rules, files, folders, known]);
  // The formats that cost the most here, so nobody has to guess.
  const big = useMemo(() => {
    const by = new Map<string, number>();
    for (const f of files) {
      const x = extOf(f.name);
      if (x && !CAD.has(x) && !rules.exts.includes(x) && normalizeExt(x)) by.set(x, (by.get(x) ?? 0) + (f.latest?.size_bytes ?? 0));
    }
    return [...by].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [files, rules.exts]);
  const options = useMemo(
    () => folders.filter((f) => !rules.folders.includes(f.id)).map((f) => ({ id: f.id, label: folderNamePath(f.id, folders) })).filter((o) => o.label).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    [folders, rules.folders],
  );
  const add = () => {
    const words = text.split(/[\s,;]+/).filter(Boolean);
    const wrong = words.find((w) => !normalizeExt(w));
    if (wrong) return setBad(`${wrong} is not a format`);
    const xs = [...new Set(words.map((w) => normalizeExt(w)!))].filter((x) => !rules.exts.includes(x));
    setBad(null);
    setText("");
    if (xs.length) onAdd("ext", xs);
  };
  return (
    <div className="nx-vault-leave" role="group" aria-label={title}>
      <h4 className="nx-strong">{title}</h4>
      {list.length === 0 && <p className="nx-q">Nothing is left out.</p>}
      {list.length > 0 && (
        <ul>
          {list.map((r) => (
            <li key={`${r.kind}:${r.value}`}>
              <span className="nx-vault-break">{r.name}</span><span className="nx-q">{r.fact}</span>
              <Command why={why} aria-label={`Stop leaving out ${r.name}`} onClick={() => onRemove(r)}>Remove</Command>
            </li>
          ))}
        </ul>
      )}
      {why ? <p className="nx-q">{why}.</p> : (
        <>
          <div className="nx-vault-leaveadd">
            <TextField value={text} onChange={(x) => { setText(x); setBad(null); }} label={`Formats to leave out, ${title}`} placeholder="Formats, such as csv, bin" error={bad} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
            <Button onClick={add} why={text.trim() ? null : "Type a format first"}>Add</Button>
            <Popup label={`Folder to leave out, ${title}`} value={null} options={options} onChange={(id) => onAdd("folder", [id])} placeholder="Add a folder" why={options.length ? null : known ? "No folders to add" : "Reading the folders"} />
          </div>
          {big.length > 0 && (
            <p className="nx-q nx-vault-leavebig">Largest here: {big.map(([x, n]) => <Command key={x} onClick={() => onAdd("ext", [x])}>{`.${x}, ${sizeText(n)}`}</Command>)}</p>
          )}
        </>
      )}
    </div>
  );
}
