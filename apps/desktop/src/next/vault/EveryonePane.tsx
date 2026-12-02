import { useEffect, useMemo } from "react";
import { Button, Command, DataList, Empty, ErrorBlock, Face, FileName, LoadingRows, Mark, dateText, plural, useStored, type Column, type ListGroup, type Selection } from "../kit";
import { folderNamePath } from "../../modules/vault/data/folder-paths";
import { useActiveCheckouts, type ActiveCheckoutRow } from "../../modules/vault/data/useActiveCheckouts";
import { usePeopleNames } from "../../modules/vault/data/usePeopleNames";
import { useBrowser } from "./ctx";
import { MiniOf } from "./FileInspector";
import { heldText } from "./words";

export type EveryoneBy = "vault" | "person" | "age" | "folder";
export const EVERYONE_BY: readonly { id: EveryoneBy; label: string }[] = [
  { id: "vault", label: "Nothing" },
  { id: "person", label: "Person" },
  { id: "age", label: "How long" },
  { id: "folder", label: "Folder" },
];
export type EveryoneSort = "name" | "folder" | "who" | "age";
export const EVERYONE_SORT: readonly { id: EveryoneSort; label: string }[] = [
  { id: "age", label: "How long" },
  { id: "name", label: "Name" },
  { id: "folder", label: "Folder" },
  { id: "who", label: "Who has it" },
];

export interface EveryoneRow extends ActiveCheckoutRow {
  who: string;
  path: string;
}

const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const cmp = (id: EveryoneSort) => (a: EveryoneRow, b: EveryoneRow): number =>
  id === "name" ? coll.compare(a.file_name ?? "~", b.file_name ?? "~")
    : id === "folder" ? coll.compare(a.path, b.path) || coll.compare(a.file_name ?? "~", b.file_name ?? "~")
    : id === "who" ? coll.compare(a.who, b.who) || (a.acquired_at < b.acquired_at ? -1 : 1)
    : a.acquired_at > b.acquired_at ? -1 : a.acquired_at < b.acquired_at ? 1 : 0;

/** Names, people and folders, every word. Pure. */
export function filterEveryone<T extends { file_name: string | null; who: string; path: string; vault_name: string }>(rows: readonly T[], text: string): T[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows as T[];
  return rows.filter((r) => {
    const hay = `${r.file_name ?? "private draft"} ${(r.file_name ?? "").replace(/_/g, " ")} ${r.who} ${r.path} ${r.vault_name}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const AGES: readonly [number, string][] = [[30, "Over a month"], [14, "Over two weeks"], [7, "Over a week"], [1, "Over a day"], [0, "Today"]];
export function ageBand(iso: string, now = Date.now()): string {
  const days = (now - Date.parse(iso)) / 86_400_000;
  return AGES.find(([d]) => days >= d)?.[1] ?? "Today";
}

/** Pure. A vault that is not the open one is named, and stays apart. */
export function groupEveryone(rows: readonly EveryoneRow[], by: EveryoneBy, sort: { id: EveryoneSort; dir: "asc" | "desc" }, vaultId: string | null, me: string): { id: string; title?: string; items: EveryoneRow[] }[] {
  // "Desc" on an age is the longest first, which is the oldest date.
  const c = cmp(sort.id);
  const order = [...rows].sort((a, b) => (sort.dir === "desc" ? -c(a, b) : c(a, b)));
  const m = new Map<string, { title: string; rank: string; items: EveryoneRow[] }>();
  const put = (id: string, title: string, rank: string, r: EveryoneRow) => {
    const g = m.get(id);
    if (g) g.items.push(r);
    else m.set(id, { title, rank, items: [r] });
  };
  for (const r of order) {
    const other = r.vault_id !== vaultId;
    const tail = other ? `, ${r.vault_name}` : "";
    if (by === "person") put(r.user_id, r.user_id === me ? "You" : r.who, r.user_id === me ? "" : r.who.toLowerCase(), r);
    else if (by === "age") put(ageBand(r.acquired_at), ageBand(r.acquired_at), String(AGES.findIndex(([, t]) => t === ageBand(r.acquired_at))), r);
    else if (by === "folder") put(`${r.vault_id}:${r.folder_id}`, `${r.path || r.vault_name}${tail}`, `${other ? "~" : ""}${(r.path || "").toLowerCase()}`, r);
    else put(r.vault_id, other ? `${r.vault_name}, read only here` : r.vault_name, other ? `~${r.vault_name}` : "", r);
  }
  return [...m].map(([id, g]) => ({ id, ...g })).sort((a, b) => coll.compare(a.rank, b.rank) || (a.id < b.id ? -1 : 1)).map(({ id, title, items }) => ({ id, title, items }));
}

export interface EveryoneArranged {
  by: EveryoneBy;
  setBy: (b: EveryoneBy) => void;
  sort: { id: EveryoneSort; dir: "asc" | "desc" };
  setSort: (s: { id: EveryoneSort; dir: "asc" | "desc" }) => void;
}
export function useEveryoneArranged(): EveryoneArranged {
  const [by, setBy] = useStored<EveryoneBy>("helios.next.vault.everyone.by", "vault");
  const [sort, setSort] = useStored<{ id: EveryoneSort; dir: "asc" | "desc" }>("helios.next.vault.everyone.sort", { id: "age", dir: "desc" });
  return { by, setBy, sort, setSort };
}

const NO_ROWS: EveryoneRow[] = [];

/** Who has what, in every vault you may see. Read only while it is on screen. */
function useEveryone({ by, sort }: EveryoneArranged, filter: string) {
  const { v } = useBrowser();
  const q = useActiveCheckouts();
  const people = usePeopleNames(null);

  // Servers without the RPC: the locks this vault can name are still true.
  const raw = useMemo<ActiveCheckoutRow[] | null>(() => {
    if (q.supported === false) {
      if (!v.locks) return null;
      return v.locks.filter((l) => v.fileById.has(l.file_id)).map((l) => {
        const f = v.fileById.get(l.file_id)!;
        return { lock_id: l.id, file_id: f.id, file_name: f.name, vault_id: f.vault_id, vault_name: v.vault?.name ?? "", folder_id: f.folder_id, user_id: l.user_id, acquired_at: l.acquired_at, is_draft: false, deleted_at: null };
      });
    }
    return q.data;
  }, [q.supported, q.data, v.locks, v.fileById, v.vault]);

  const rows = useMemo<EveryoneRow[] | null>(
    () => (raw ? raw.map((r) => ({ ...r, who: people.get(r.user_id) ?? v.nameOf(r.user_id), path: r.folder_id && r.vault_id === v.vaultId ? folderNamePath(r.folder_id, v.folders ?? []) : "" })) : null),
    [raw, people, v.nameOf, v.vaultId, v.folders],
  );
  const shown = useMemo(() => (rows ? filterEveryone(rows, filter) : NO_ROWS), [rows, filter]);
  const groups = useMemo(() => {
    const g = groupEveryone(shown, by, sort, v.vaultId, v.me);
    // One vault and nothing chosen: a heading would only repeat the title.
    return g.length === 1 && by === "vault" ? [{ ...g[0]!, title: undefined }] : g;
  }, [shown, by, sort, v.vaultId, v.me]);
  return {
    rows, shown, groups,
    count: rows ? (filter ? `${shown.length} of ${plural(rows.length, "file")}` : `${plural(rows.length, "file")}, ${plural(new Set(rows.map((r) => r.user_id)).size, "person", "people")}`) : null,
    error: q.error && !rows ? q.error.message : null,
    refetch: q.refetch,
  };
}

/** Verbs are for the vault that is open. */
export function EveryonePane({ arranged, filter, onAll, onCount, sel, onSelect, onPrune }: { arranged: EveryoneArranged; filter: string; onAll: () => void; onCount: (text: string | null) => void; sel: Selection; onSelect: (s: Selection) => void; onPrune: (all: readonly string[], before: readonly string[]) => void }) {
  const b = useBrowser();
  const { v } = b;
  const view = useEveryone(arranged, filter);
  const { sort, setSort } = arranged;
  const { rows, shown, count } = view;
  useEffect(() => onCount(count), [count, onCount]);

  const columns = useMemo<Column<EveryoneRow>[]>(() => [
    { id: "pic", head: "", width: 28, cell: (r) => (r.file_name ? <MiniOf id={r.file_id} name={r.file_name} /> : null) },
    { id: "name", head: "Name", width: "flex", grow: 1.2, min: 180, sortable: true, cell: (r, row) => (r.file_name ? <FileName name={r.file_name} row={row} /> : <span className="nx-q nx-cut">Private draft</span>) },
    { id: "folder", head: "Folder", width: "flex", grow: 1, min: 120, sortable: true, hideBelow: 620, cell: (r) => <span className="nx-q nx-cut" data-tip={r.path.length > 30 ? r.path : undefined}>{r.deleted_at ? "In Deleted" : shortPath(r.path) || r.vault_name}{r.is_draft && !r.deleted_at ? ". Never checked in" : ""}</span> },
    { id: "who", head: "With", width: 170, winWidth: 186, sortable: true, cell: (r) => (r.user_id === v.me ? <span className="nx-mkt"><Mark name="gold" /><span>You</span></span> : <span className="nx-mkt"><Face name={r.who} size={18} /><span className="nx-cut">{r.who}</span></span>) },
    { id: "age", head: "For", width: 78, winWidth: 88, align: "end", sortable: true, cell: (r) => <span className="nx-q nx-num">{heldText(r.acquired_at)}</span> },
    { id: "at", head: "Since", width: 78, winWidth: 88, align: "end", hideBelow: 760, cell: (r) => <span className="nx-q nx-num">{dateText(r.acquired_at, { column: true })}</span> },
  ], [v.me]);

  if (view.error) return <div className="nx-vault-page"><ErrorBlock detail={view.error} onRetry={view.refetch}>Could not ask who has what.</ErrorBlock></div>;
  if (!rows) return <LoadingRows label="Asking who has what" />;
  return (
    <div className="nx-vault-pane">
      {filter && shown.length > 0 && <div className="nx-vault-held"><span>{view.count}, filtered by {filter}.</span><Command onClick={onAll}>Show all</Command></div>}
      <DataList<EveryoneRow> help="vault.lock"
        label="Checked out, everyone"
        groups={view.groups}
        columns={columns}
        getId={(r) => r.file_id}
        getLabel={(r) => r.file_name ?? "Private draft"}
        describe={(r) => `${r.user_id === v.me ? "you" : r.who}, ${heldText(r.acquired_at)}, in ${r.path || r.vault_name}`}
        selection={sel}
        onSelect={onSelect}
        onPrune={onPrune}
        multi={false}
        sort={sort}
        onSort={(id) => setSort({ id: id as EveryoneSort, dir: sort.id === id ? (sort.dir === "asc" ? "desc" : "asc") : id === "age" ? "desc" : "asc" })}
        onOpen={(r) => r.file_name && !r.deleted_at && b.openFile(r.file_id, { vaultId: r.vault_id })}
        menu={(r) => [
          { label: r.vault_id === v.vaultId ? "Show in its folder" : `Open ${r.vault_name} here`, why: !r.file_name ? "Only its owner sees a draft" : r.deleted_at ? "It is in Deleted" : null, run: () => b.openFile(r.file_id, { vaultId: r.vault_id }) },
          { label: r.user_id === v.me ? "Only yours" : `Only what ${r.who} has`, run: () => b.go({ kind: "everyone", who: r.user_id }) },
          { label: "Copy name", why: r.file_name ? null : "Its name is private", run: () => void navigator.clipboard?.writeText(r.file_name ?? "") },
          r.user_id !== v.me && r.vault_id === v.vaultId && v.perms.isVaultAdmin && v.lockByFile?.get(r.file_id) ? { label: "Release the lock...", run: () => { b.openFile(r.file_id); b.openLine({ kind: "release", fileId: r.file_id, lock: v.lockByFile!.get(r.file_id)! }); } } : null,
        ]}
        empty={filter ? <Empty action={<Button onClick={onAll}>Show all</Button>}>Nothing checked out matches {filter}.</Empty> : <Empty>Nothing is checked out.</Empty>}
        testId="everyone-list"
      />
    </div>
  );
}

/** The last two steps say where a file is; the tip says the whole way. */
export const shortPath = (p: string): string => {
  const bits = p.split("/").map((x) => x.trim()).filter(Boolean);
  return bits.slice(-2).join(" / ");
};
