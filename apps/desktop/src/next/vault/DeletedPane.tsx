import { useEffect, useMemo, useState } from "react";
import { Button, DataList, Empty, ErrorBlock, Face, FileName, Icon, Inspector, LoadingRows, PartPicture, Section, dateText, plural, sizeText, type Column, type Selection } from "../kit";
import { IconFolder } from "@tabler/icons-react";
import { groupDeleted, topFolders, type DeletedAct } from "../../modules/vault/lib/deletedGroups";
import type { Folder, VaultFile } from "../../modules/vault/data/types";
import { useBrowser } from "./ctx";
import { localFileIndex, normalizePathForCompare, vaultRelativePath } from "../../modules/vault/data/local-match";
import { PartStage } from "../part3d";
import { Shown, useSettled } from "./FileInspector";
import { writeWhy } from "./guards";
import { bytesOf, byName } from "./rows";
import type { VaultServices } from "./services/store";

type Item = { key: string; act: DeletedAct; file?: VaultFile; folder?: Folder };

const actName = (a: DeletedAct): string => {
  const top = topFolders(a);
  if (top.length === 1) return a.files.length ? `${top[0]!.name}, ${plural(a.files.length, "file")}` : `${top[0]!.name}, empty folder`;
  if (top.length > 1) return `${plural(top.length, "folder")}, ${plural(a.files.length, "file")}`;
  return a.files.length === 1 ? a.files[0]!.name : plural(a.files.length, "file");
};

/** Whoever deleted it, or an admin of the vault, may put it back. */
export function putBackWhy(v: VaultServices, by: string | null): string | null {
  return writeWhy(v) ?? (by === v.me || v.perms.isVaultAdmin ? null : `${by ? v.nameOf(by) : "Whoever deleted it"} or an admin can put it back`);
}

export function useDeleted(v: VaultServices): DeletedAct[] | null {
  return useMemo(() => (v.deletedFiles && v.deletedFolders ? groupDeleted(v.deletedFiles, v.deletedFolders) : null), [v.deletedFiles, v.deletedFolders]);
}

/** Folders first, then the files that were not in them, each reported. `only`: these come back without the rest of their delete. */
function usePutBack() {
  const b = useBrowser();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, folders: Folder[], files: VaultFile[], only: ReadonlySet<string> = new Set()) => {
    setBusy(key);
    const bad: string[] = [];
    let told: string | undefined;
    const batches = new Set<string>();
    for (const f of folders) {
      const alone = only.has(f.id);
      // One call brings a whole delete back, also when several folders of it are left.
      if (!alone && f.delete_batch && batches.has(f.delete_batch)) continue;
      if (!alone && f.delete_batch) batches.add(f.delete_batch);
      const r = await (alone ? b.v.verbs.restoreFolderOnly(f.id) : b.v.verbs.restoreFolder(f.id));
      if (r.say) told = r.say;
      if (!r.ok) bad.push(`${f.name}: ${r.text}`);
    }
    if (files.length) {
      const r = await b.v.verbs.restoreFiles(files.map((f) => f.id));
      for (const x of r.failed) bad.push(`${files.find((f) => f.id === x.id)?.name ?? "A file"}: ${x.why}`);
    }
    setBusy(null);
    const n = folders.length + files.length;
    const what = folders.length ? (files.length ? `${n} things` : plural(n, "folder")) : plural(n, "file");
    const one = n === 1 ? (folders[0]?.name ?? files[0]!.name) : null;
    if (n === 1 && told) return b.say(bad.length ? { text: told, tone: "error" } : told);
    b.say(bad.length
      ? { text: one ? `${one} did not come back. ${bad[0]!.slice(one.length + 2)}` : `Put ${n - bad.length} of ${n} back. ${bad.length === 1 ? "One" : bad.length} did not come back. ${bad[0]}`, tone: "error" }
      : one ? `${one} is back, not checked out.` : `Put ${what} back, not checked out.`);
  };
  return { busy, run };
}

const restoreSet = (a: DeletedAct) => {
  // A folder delete restores its own batch; files of other acts are asked one by one.
  const folders = topFolders(a);
  return { folders, files: folders.length && a.batch ? [] : a.files };
};

/** The folder that was deleted: with it everything of that delete comes back. Any other one of it comes back alone. */
const isWhole = (a: DeletedAct, f: Folder): boolean => {
  if (!a.batch || !f.delete_batch) return true;
  const top = topFolders(a);
  const inside = new Set(a.folders.map((x) => x.id));
  return top.length === 1 && top[0]!.id === f.id && a.files.every((x) => x.folder_id != null && inside.has(x.folder_id));
};

/** Everything a selection of rows stands for, once, in the order of the list. Pure. */
export function restoreOf(keys: ReadonlySet<string>, acts: readonly DeletedAct[]): { folders: Folder[]; files: VaultFile[]; by: (string | null)[]; n: number; /** Folders to put back without the rest of their delete. */ only: ReadonlySet<string> } {
  const only = new Set<string>();
  const folders = new Map<string, Folder>();
  const files = new Map<string, VaultFile>();
  const by = new Set<string | null>();
  let n = 0;
  for (const a of acts) {
    if (keys.has(a.id)) {
      const r = restoreSet(a);
      for (const f of r.folders) folders.set(f.id, f);
      for (const f of r.files) files.set(f.id, f);
      n += a.files.length || a.folders.length;
      by.add(a.by);
      continue;
    }
    const picked = (id: string) => keys.has(`${a.id}/${id}`);
    const parent = new Map(a.folders.map((f) => [f.id, f.parent_id]));
    /** A picked folder above it brings it already. */
    const brought = (id: string | null | undefined): boolean => {
      for (let at = id, i = 0; at && parent.has(at) && i < 1000; at = parent.get(at), i++) if (picked(at)) return true;
      return false;
    };
    for (const f of a.folders) if (picked(f.id)) {
      n++; by.add(a.by);
      if (brought(f.parent_id)) continue;
      folders.set(f.id, f);
      if (!isWhole(a, f)) only.add(f.id);
    }
    for (const f of a.files) if (picked(f.id)) { n++; by.add(a.by); if (!brought(f.folder_id)) files.set(f.id, f); }
  }
  return { folders: [...folders.values()], files: [...files.values()], by: [...by], n, only };
}

/** What this computer still has of it, or has seen. It is not in the list of live files anymore. */
function useGone(f: VaultFile | undefined): { path: string | null; sha: string | null } {
  const { v } = useBrowser();
  const index = useMemo(() => (v.localFiles ? localFileIndex(v.localFiles) : null), [v.localFiles]);
  if (!f) return { path: null, sha: null };
  const all = [...(v.folders ?? []), ...(v.deletedFolders ?? [])];
  const l = index?.get(normalizePathForCompare(vaultRelativePath(f, all)));
  return { path: l?.absolutePath ?? null, sha: l?.sha256 ?? f.latest?.sha256 ?? null };
}
function GonePic({ file }: { file: VaultFile }) {
  const g = useGone(file);
  return <span className="nx-vault-mini"><PartPicture path={g.path} sha={g.sha} name={file.name} mini /></span>;
}

export function DeletedPane({ sel, onSelect, onFirst }: { sel: Selection; onSelect: (s: Selection) => void; onFirst: (id: string) => void }) {
  const b = useBrowser();
  const { v } = b;
  const acts = useDeleted(v);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const put = usePutBack();

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const a of acts ?? []) {
      const one = a.files.length + a.folders.length === 1;
      out.push({ key: a.id, act: a, file: one ? a.files[0] : undefined, folder: one ? a.folders[0] : undefined });
      if (!one && open.has(a.id)) {
        for (const f of [...a.folders].sort(byName)) out.push({ key: `${a.id}/${f.id}`, act: a, folder: f });
        for (const f of a.files) out.push({ key: `${a.id}/${f.id}`, act: a, file: f });
      }
    }
    return out;
  }, [acts, open]);

  // It opens on the last thing that went, so there is a picture of it.
  const firstKey = sel.lead ? null : (items[0]?.key ?? null);
  useEffect(() => {
    if (firstKey) onFirst(firstKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey]);

  const isAct = (i: Item) => i.key === i.act.id;
  const many = (i: Item) => isAct(i) && i.act.files.length + i.act.folders.length > 1;
  const whereOf = (f: { folder_id?: string | null; parent_id?: string | null }) => {
    const id = f.folder_id ?? f.parent_id ?? null;
    return id ? (v.folderById.get(id)?.name ?? v.deletedFolders?.find((x) => x.id === id)?.name ?? "") : (v.vault?.name ?? "");
  };
  const columns = useMemo<Column<Item>[]>(() => [
    {
      id: "name", head: "Name", width: "flex", min: 220,
      cell: (i, row) => (many(i) ? <span className="nx-b5 nx-cut">{actName(i.act)}</span> : i.folder ? <><span className="nx-vault-mini"><Icon as={IconFolder} /></span><span className="nx-cut">{i.folder.name}</span></> : <><GonePic file={i.file!} /><FileName name={i.file!.name} row={row} /></>),
    },
    { id: "where", head: "From", width: "flex", min: 100, hideBelow: 640, cell: (i) => <span className="nx-q nx-cut">{many(i) ? "" : whereOf(i.file ?? i.folder!)}</span> },
    { id: "who", head: "Deleted by", width: 150, winWidth: 164, hideBelow: 520, cell: (i) => (isAct(i) && i.act.by ? <span className="nx-mkt"><Face name={v.nameOf(i.act.by)} size={18} /><span className="nx-cut">{i.act.by === v.me ? "You" : v.nameOf(i.act.by)}</span></span> : null) },
    { id: "at", head: "Deleted", width: 132, winWidth: 160, align: "end", cell: (i) => (isAct(i) ? <span className="nx-q nx-num">{dateText(i.act.at, { time: true })}</span> : null) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [v.nameOf, v.folderById, v.deletedFolders, v.me]);

  if (v.deletedError && !acts) return <div className="nx-vault-page"><ErrorBlock detail={v.deletedError} onRetry={v.refresh}>Could not read what was deleted.</ErrorBlock></div>;
  if (!acts) return <LoadingRows label="Reading what was deleted" />;
  if (!acts.length) return <Empty>Nothing deleted.</Empty>;
  return (
    <div className="nx-vault-pane">
      <DataList<Item> help="vault.deleted"
        label="Deleted"
        groups={[{ id: "d", items }]}
        columns={columns}
        getId={(i) => i.key}
        getLabel={(i) => (many(i) ? actName(i.act) : (i.file?.name ?? i.folder?.name ?? ""))}
        describe={(i) => `deleted ${dateText(i.act.at, { time: true })}${i.act.by ? ` by ${v.nameOf(i.act.by)}` : ""}`}
        tree={{ level: (i) => (isAct(i) ? 0 : 1), expanded: (i) => (many(i) ? open.has(i.key) : undefined), onToggle: (i, on) => { const n = new Set(open); if (on) n.add(i.key); else n.delete(i.key); setOpen(n); } }}
        selection={sel}
        onSelect={onSelect}
        onOpen={(i) => { if (many(i)) { const n = new Set(open); if (n.has(i.key)) n.delete(i.key); else n.add(i.key); setOpen(n); } }}
        menu={(i, ids) => {
          if (ids.size > 1) {
            const all = restoreOf(ids, acts);
            const no = all.by.map((x) => putBackWhy(v, x)).find(Boolean) ?? null;
            return [{ label: `Put ${all.n} back`, why: no, run: () => void put.run("many", all.folders, all.files, all.only) }];
          }
          const why = putBackWhy(v, i.act.by);
          if (many(i)) { const r = restoreSet(i.act); return [{ label: `Put ${plural(i.act.files.length + (i.act.files.length ? 0 : i.act.folders.length), i.act.files.length ? "file" : "folder")} back`, why, run: () => void put.run(i.key, r.folders, r.files) }]; }
          const one = restoreOf(new Set([i.key]), acts);
          return [{ label: "Put back", why, run: () => void put.run(i.key, one.folders, one.files, one.only) }];
        }}
        testId="deleted-list"
      />
    </div>
  );
}

export function DeletedInspector({ lead, ids, stageH }: { lead: string | null; /** Everything that is selected. */ ids: ReadonlySet<string>; stageH: number }) {
  const b = useBrowser();
  const { v } = b;
  const acts = useDeleted(v);
  const put = usePutBack();
  if (ids.size > 1 && acts) {
    const all = restoreOf(ids, acts);
    const no = all.by.map((x) => putBackWhy(v, x)).find(Boolean) ?? null;
    return (
      <Inspector className="nx-vault-insp">
        <div className="nx-vault-head">
          <h2 className="nx-h-obj">{ids.size.toLocaleString("en-US")} selected</h2>
          <div className="nx-q">{[all.files.length ? `${plural(all.files.length, "file")}, ${sizeText(bytesOf(all.files))}` : null, all.folders.length ? plural(all.folders.length, "folder") : null].filter(Boolean).join(", ")}</div>
          <div className="nx-actions"><Button busy={put.busy === "many"} why={no} testId="deleted-putback" onClick={() => void put.run("many", all.folders, all.files, all.only)}>Put {all.n} back</Button></div>
          {no && <p className="nx-q nx-s12">{no}.</p>}
        </div>
        <Section>
          <ul className="nx-vault-plan">
            {all.folders.slice(0, 30).map((f) => <li key={f.id}><span className="nx-vault-mini"><Icon as={IconFolder} /></span><span className="nx-cut">{f.name}</span></li>)}
            {all.files.slice(0, 60).map((f) => <li key={f.id}><GonePic file={f} /><FileName name={f.name} /></li>)}
          </ul>
          {all.files.length > 60 && <p className="nx-q nx-s12">and {all.files.length - 60} more</p>}
        </Section>
      </Inspector>
    );
  }
  const act = acts?.find((a) => lead === a.id || lead?.startsWith(`${a.id}/`)) ?? null;
  if (!act) {
    const n = (acts ?? []).reduce((x, a) => x + a.files.length, 0);
    return (
      <Inspector className="nx-vault-insp">
        <div className="nx-vault-head">
          <h2 className="nx-h-obj">Deleted</h2>
          <div className="nx-q">{acts ? (n ? plural(n, "file") : "Nothing deleted.") : ""}</div>
          {!!acts?.length && <p className="nx-q nx-s12">Whoever deleted something, or an admin of the vault, can put it back with its whole history.</p>}
        </div>
      </Inspector>
    );
  }
  const part = lead !== act.id ? lead!.slice(act.id.length + 1) : null;
  const file = part ? act.files.find((f) => f.id === part) : act.files.length === 1 && !act.folders.length ? act.files[0] : undefined;
  const folder = part ? act.folders.find((f) => f.id === part) : undefined;
  const why = putBackWhy(v, act.by);
  const r = restoreSet(act);
  const busy = put.busy === (part ?? act.id);
  return (
    <Shown stage={file ? <GoneStage file={file} height={stageH} /> : null}>
      <div className="nx-vault-head">
        <h2 className="nx-h-obj nx-vault-break">{file?.name ?? folder?.name ?? actName(act)}</h2>
        <div className="nx-q">{dateText(act.at, { time: true })}{act.by ? `, ${act.by === v.me ? "you" : v.nameOf(act.by)}` : ""}{file?.latest ? `. ${sizeText(file.latest.size_bytes)}` : !part && act.files.length ? `. ${sizeText(bytesOf(act.files))}` : ""}</div>
        <div className="nx-actions">
          {file ? <Button busy={busy} why={why} onClick={() => void put.run(part ?? act.id, [], [file])}>Put back</Button>
            : folder ? <Button busy={busy} why={why} onClick={() => void put.run(part!, [folder], [], isWhole(act, folder) ? undefined : new Set([folder.id]))}>Put back</Button>
            : <Button busy={busy} why={why} onClick={() => void put.run(act.id, r.folders, r.files)}>Put {act.files.length ? plural(act.files.length, "file") : plural(act.folders.length, "folder")} back</Button>}
        </div>
        {why && <p className="nx-q nx-s12">{why}.</p>}
      </div>
      {!part && act.files.length > 1 && (
        <Section title="Files" count={act.files.length}>
          <ul className="nx-vault-plan">
            {act.files.slice(0, 60).map((f) => <li key={f.id}><GonePic file={f} /><FileName name={f.name} /></li>)}
          </ul>
          {act.files.length > 60 && <p className="nx-q nx-s12">and {act.files.length - 60} more</p>}
        </Section>
      )}
    </Shown>
  );
}


function GoneStage({ file, height }: { file: VaultFile; height: number }) {
  const g = useGone(file);
  const settled = useSettled(file.id);
  return <PartStage path={g.path} sha={g.sha} name={file.name} live={settled} height={height} stageClassName="nx-vault-stage" />;
}
