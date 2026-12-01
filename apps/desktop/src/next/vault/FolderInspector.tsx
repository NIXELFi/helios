import { useMemo } from "react";
import { Button, Command, Face, FileName, Inspector, Mark, Section, dateText, plural, sizeText } from "../kit";
import { useRecentVersions } from "../../modules/vault/data/useRecentVersions";
import { filesUnder } from "../../modules/vault/data/folder-scope";
import type { VaultFile } from "../../modules/vault/data/types";
import { useBrowser } from "./ctx";
import { MiniOf } from "./FileInspector";
import { Roving } from "./Roving";
import { FolderDeleteLine } from "./Lines";
import { writeWhy } from "./guards";
import { addLocals, getsOf } from "./menus";
import { addable, bytesOf } from "./rows";
import { leftFolderWhy } from "./leftOut";
import { noteLine } from "./state";
import { heldText } from "./words";
import { RECENT_DAYS } from "./useRows";

/** Where you are, when nothing is selected: what happened in it and who is in it. */
export function FolderInspector({ folderId, title, files, onlyHere = 0 }: { folderId: string | null | undefined; title: string; files: VaultFile[] | null; /** Rows of the list that are no vault files. */ onlyHere?: number }) {
  const b = useBrowser();
  const { v } = b;
  const scope = useMemo(() => (folderId !== undefined && v.files && v.folders ? filesUnder(folderId, v.files, v.folders) : (files ?? [])), [folderId, files, v.files, v.folders]);
  const inScope = useMemo(() => new Map(scope.map((f) => [f.id, f])), [scope]);
  const since = useMemo(() => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - RECENT_DAYS * 86_400_000).toISOString(), []);
  // Read again when the newest check-in anywhere moves, not on every render.
  const newest = useMemo(() => (v.files ?? []).reduce((m, f) => (f.latest && f.latest.created_at > m ? f.latest.created_at : m), ""), [v.files]);
  const recent = useRecentVersions(v.files ? since : null, newest);
  const list = useMemo(() => recent.forIds((id) => inScope.has(id) && !v.states.get(id)?.draft), [recent, inScope, v.states]);
  const days = useMemo(() => {
    const m = new Map<string, typeof list>();
    for (const r of list) {
      const day = dateText(r.created_at.slice(0, 10)) || "";
      const key = new Date(r.created_at).toDateString() === new Date().toDateString() ? "Today" : day;
      m.set(key, [...(m.get(key) ?? []), r]);
    }
    return [...m];
  }, [list]);

  const people = useMemo(() => {
    const m = new Map<string, { n: number; since: string }>();
    for (const f of scope) {
      const s = v.states.get(f.id);
      if (!s?.lock) continue;
      const cur = m.get(s.lock.user_id);
      m.set(s.lock.user_id, { n: (cur?.n ?? 0) + 1, since: cur && cur.since < s.lock.acquired_at ? cur.since : s.lock.acquired_at });
    }
    return [...m].sort((a, c) => (a[0] === v.me ? -1 : c[0] === v.me ? 1 : a[1].since < c[1].since ? -1 : 1));
  }, [scope, v.states, v.me]);

  const adds = useMemo(() => (folderId === undefined ? [] : addable(v.unmatched, folderId, v.folders ?? [], v.deletedFiles, v.deletedFolders)), [folderId, v.unmatched, v.folders, v.deletedFiles, v.deletedFolders]);
  const bytes = bytesOf(scope);
  const folder = folderId ? (v.folderById.get(folderId) ?? null) : null;
  const left = leftFolderWhy(v, folderId);
  const gets = folderId !== undefined ? getsOf(b, scope, folder?.name ?? v.vault?.name ?? null, 20, !!left) : null;
  const getAct = gets && (gets.act ?? gets.leftAct);
  const line = b.line?.kind === "deleteFolder" ? <FolderDeleteLine folder={b.line.folder} /> : null;
  return (
    <Inspector className="nx-vault-insp">
      <div className="nx-vault-head">
        <h2 className="nx-h-obj nx-vault-break">{title}</h2>
        <div className="nx-q">{onlyHere ? `${scope.length} in the vault, ${onlyHere} only here` : plural(scope.length, "file")}{folderId !== undefined && scope.some((f) => f.folder_id !== folderId) ? " with its folders" : ""}{bytes ? `, ${sizeText(bytes)}` : ""}</div>
        {left && (b.place.kind !== "folder" || b.place.folderId !== folderId) && <p className="nx-vault-leftline"><Mark name="leftout" title="" /><span>{left} It is in the vault. Get brings it here; newer versions come when you get them.</span></p>}
        {v.archived && <p className="nx-q">{v.vault?.name} is archived. Helios does not get its files by itself.</p>}
        {(folder || getAct) && (
          <div className="nx-actions nx-vault-foldacts">
            {getAct && <Button why={getAct.why} testId="folder-get" onClick={getAct.run}>{getAct.label}</Button>}
            {folder && (b.place.kind !== "folder" || b.place.folderId !== folder.id) ? <Button onClick={() => b.openFolder(folder.id)}>Open</Button> : null}
            {folder && <Button onClick={() => b.setPin(folder.id, !b.pins.includes(folder.id))} tip={b.pins.includes(folder.id) ? "Take it out of the sidebar" : "Keep it in the sidebar"}>{b.pins.includes(folder.id) ? "Unpin" : "Pin"}</Button>}
          </div>
        )}
      </div>
      {line}
      {people.length > 0 && (
        <Section title="Checked out" count={people.reduce((n, [, p]) => n + p.n, 0)}>
          <ul className="nx-vault-people">
            {people.slice(0, 8).map(([id, p]) => {
              const name = v.nameOf(id);
              return (
                <li key={id}>
                  <button type="button" className="nx-vault-personrow" data-tip={id === v.me ? "Everything you have" : `Everything ${name} has`} onClick={() => b.go(id === v.me ? { kind: "yours" } : { kind: "everyone", who: id })}>
                    {id === v.me ? <Mark name="gold" /> : <Face name={name} size={18} />}
                    <span className="nx-cut">{id === v.me ? "You" : name}</span>
                    <span className="nx-q">{plural(p.n, "file")}, {heldText(p.since)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {people.length > 8 && <Command onClick={() => b.go({ kind: "everyone" })}>and {people.length - 8} more</Command>}
        </Section>
      )}
      {(recent.error || !recent.data || list.length > 0) && <Section title="Checked in" count={recent.data ? list.length : undefined}>
        <p className="nx-q nx-s12">Last {RECENT_DAYS} days</p>
        {recent.error && <><p className="nx-q">Could not read the check-ins.</p><Command onClick={recent.refetch}>Try again</Command></>}
        {days.slice(0, 8).map(([day, rows]) => (
          <div key={day} className="nx-vault-day">
            <h4 className="nx-s12 nx-q">{day} <span className="nx-num">{rows.length}</span></h4>
            <Roving
              label={`Checked in, ${day}`}
              rows={rows.slice(0, 8).map((r) => {
                const f = inScope.get(r.file_id)!;
                const who = v.nameOf(r.author_id);
                const note = noteLine(r.comment);
                return {
                  id: r.id,
                  onPress: () => b.openFile(f.id),
                  lead: <MiniOf id={f.id} name={f.name} />,
                  children: (
                    <>
                      {note ? <span className="nx-vault-planname nx-cut">{note}</span> : <span className="nx-vault-planname"><FileName name={f.name} /></span>}
                      <span className="nx-s12 nx-q nx-vault-who"><Face name={who} size={18} /> {note ? <><span className="nx-cut nx-vault-first">{who.split(/\s+/)[0]},</span> <FileName name={f.name} /> <span className="nx-num">v{r.version_num}</span></> : <span className="nx-cut">{who.split(/\s+/)[0]}, v{r.version_num}</span>}</span>
                    </>
                  ),
                };
              })}
            />
            {rows.length > 8 && <Command onClick={() => b.go({ kind: "recent" })}>and {rows.length - 8} more</Command>}
          </div>
        ))}
      </Section>}
      {adds.length > 0 && v.mode === "manual" && v.perms.canEdit && folderId !== undefined && (
        <Section title="Only on this computer" count={adds.length}>
          <p className="nx-q nx-s12">In the Helios folder, not in the vault.</p>
          <Button why={writeWhy(v)} onClick={() => void addLocals(b, adds)}>Add {adds.length} to the vault</Button>
        </Section>
      )}
    </Inspector>
  );
}
