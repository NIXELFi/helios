import "./vault.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { open as openDirDialog } from "@tauri-apps/plugin-dialog";
import { IconArrowLeft, IconArrowsSort, IconBinaryTree, IconLayoutGrid, IconList } from "@tabler/icons-react";
import {
  Button, Command, ConfirmDialog, Empty, ErrorBlock, KEYS, LoadingRows, Mark, NO_SELECTION, NoteBar, PaneEdge, TextField, ToastNotes, ToolButton, announce, coldSelection, cx, handSelection, only, openMenu,
  dateText, plural, prune, readStored, staleText, useMedia, useNote, usePaneSize, useSize, useStored, writeStored,
  type DataListHandle, type ListGroup, type MenuItem, type NotePart, type NoteSpec, type Selection,
  pressUndo,
} from "../kit";
import { ModuleBar, useCommands, useFocusOnShow, useModuleActive, useModuleKeys, useModulePlace, useShell } from "../shell";
import { ancestorsOf, filesUnder } from "../../modules/vault/data/folder-scope";
import { deletedByPath } from "../../modules/vault/data/deleted-paths";
import { normalizePathForCompare } from "../../modules/vault/data/local-match";
import { useVaultDropImport } from "../../modules/vault/data/useVaultDropImport";
import { useCanCreateVault } from "../../modules/vault/data/useVaultRole";
import { vaultToasts } from "../../modules/vault/data/toast";
import type { FileId, FolderId, VaultFile } from "../../modules/vault/data/types";
import { BrowserContext, useBrowser, type Ask, type Browser, type Line, type Plan, type PlanOp, type ViewId } from "./ctx";
import { engineDead } from "./engineDead";
import { holdsFor, setVaultHeld } from "./services/switch";
import { LISTS, ROOT, fileOfPlace, placeKey as keyOf, readPlace, type VaultPlace } from "./place";
import { DEFAULT_SORT, GROUP_BY, type GroupBy, type Row, type RowGroup, type Sort, type SortId } from "./rows";
import { hasEdits } from "./state";
import { checkInWhy, checkOutWhy, deleteWhy, serverWhy, writeWhy } from "./guards";
import { useRows, RECENT_DAYS } from "./useRows";
import { useVaultPropsState } from "../today/data/useVault";
import { useHeldGroups } from "./useHeldGroups";
import { useFileVersions } from "./versions";
import { ListPane } from "./ListPane";
import { noteRunningYear } from "../../modules/vault/data/drag-out";
import { moveAsk } from "../../modules/vault/data/move-files";
import { useSupabaseClient } from "@helios/auth";
import { contextOf } from "../../modules/vault/data/useInContext";
import { filesOf as filesOfRefs } from "./services/inContext";
import { StatusBar } from "./StatusBar";
import { SwChanges } from "./SwChanges";
import { GalleryPane, SIZES } from "./GalleryPane";
import { AssemblyPane } from "./AssemblyPane";
import { FileInspector, LocalInspector } from "./FileInspector";
import { FolderInspector } from "./FolderInspector";
import { PlanInspector } from "./PlanInspector";
import { DayStrip, HERE, VersionStrip } from "./VersionStrip";
import { Asks, DeleteLine, MoveLine, NameLine, deleteOrAsk, movedNote } from "./Lines";
import { fetchWhereUsed } from "../../modules/vault/data/useReferences";
import { DeletedInspector, DeletedPane } from "./DeletedPane";
import { EVERYONE_BY, EVERYONE_SORT, EveryonePane, useEveryoneArranged } from "./EveryonePane";
import { About } from "./About";
import { VaultSettings } from "./VaultSettings";
import { Compare, PartViewer } from "./Viewer";
import { FirstRun, welcomed } from "./FirstRun";
import { Places } from "./Places";
import { leftFolder, leftFolderWhy } from "./leftOut";
import { addLocals, backText, checkOutAll, fileCommands, quickCheckOutOf, fileMenu, getsOf, giveBackOne, hereMenu, rowMenu } from "./menus";
import { filesText, getResult, named } from "./words";
import { jobsStore, useOwn } from "./services/jobs";
import { useVaultServices, vaultStore, type VaultServices } from "./services/store";

/** The gates first. Nothing here ever says "no vaults" before the list really came back empty. */
export function View() {
  const v = useVaultServices();
  const dead = useSyncExternalStore(engineDead.subscribe, engineDead.get, engineDead.get);
  if (dead && !v) return <Plain><ErrorBlock page detail={dead.message} retryLabel="Open again" onRetry={() => { engineDead.set(null); dead.again(); }}>The Vault stopped. The rest of Helios is fine.</ErrorBlock></Plain>;
  if (!v || v.access.status === "loading") return <Plain><LoadingRows label="Asking the vault" /></Plain>;
  if (v.access.status === "error") return <Plain><ErrorBlock page detail={v.access.error} onRetry={v.retryAccess}>{/fetch|network|\bload failed/i.test(v.access.error ?? "") ? "The vault cannot be reached." : "Could not ask whether you may open the vault."}</ErrorBlock></Plain>;
  if (v.access.status === "no-role") return <Plain><Empty note="A lead or an admin can give you one." action={<Button onClick={v.retryAccess}>Ask again</Button>}>Your account has no role that opens the vault.</Empty></Plain>;
  if (v.vaultsState === "error") return <Plain><ErrorBlock page detail={v.vaultsError} onRetry={v.refetchVaults}>Could not read the list of vaults.</ErrorBlock></Plain>;
  if (v.vaultsState === "none") return <NoVault v={v} />;
  if (!v.vaultId || (!v.vault && v.vaultsState === "loading")) return <Plain><LoadingRows label="Reading the vaults" /></Plain>;
  return <BrowserView v={v} key={v.vaultId} />;
}

function Plain({ children }: { children: ReactNode }) {
  return (
    <>
      <ModuleBar title="Vault" />
      <div className="nx-vault-plain">{children}</div>
    </>
  );
}

function NoVault({ v }: { v: VaultServices }) {
  const can = useCanCreateVault();
  const [name, setName] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const make = async () => {
    if (!name?.trim()) return;
    const r = await v.verbs.newVault(name);
    if (!r.ok) setErr(r.text);
    else v.refetchVaults();
  };
  return (
    <Plain>
      <Empty note={can ? undefined : "A lead or an admin can add you to one."} action={can && name === null ? <Button onClick={() => setName("")}>New vault...</Button> : undefined}>No vaults are open to you yet.</Empty>
      {name !== null && (
        <div className="nx-vault-nameline" role="group" aria-label="New vault">
          <TextField autoFocus value={name} onChange={(t) => { setName(t); setErr(null); }} placeholder="Name" label="Name of the vault" error={err} onKeyDown={(e) => { if (e.key === "Enter") void make(); if (e.key === "Escape") setName(null); }} />
          <Button why={name.trim() ? null : "It needs a name"} onClick={() => void make()}>Make vault</Button>
        </div>
      )}
    </Plain>
  );
}

const VIEWS = [
  { id: "list" as const, label: "List", icon: IconList, keys: "Mod+1" },
  { id: "gallery" as const, label: "Gallery", icon: IconLayoutGrid, keys: "Mod+2" },
  { id: "assembly" as const, label: "Assembly", icon: IconBinaryTree, keys: "Mod+3" },
];

const TITLES: Partial<Record<VaultPlace["kind"], string>> = { yours: "Checked out by you", newer: "Updates available", differs: "Needs attention", recent: "Changed lately", deleted: "Deleted", everyone: "All check-outs", settings: "Vault settings" };

function BrowserView({ v }: { v: VaultServices }) {
  const { open: openModule, openSearch } = useShell();
  const active = useModuleActive();
  const vaultId = v.vaultId!;

  // What SolidWorks can open has to be known before somebody drags: a drag cannot wait.
  useEffect(() => {
    if (!active) return;
    const ask = () => void noteRunningYear();
    ask();
    const t = setInterval(ask, 20_000);
    window.addEventListener("focus", ask);
    return () => { clearInterval(t); window.removeEventListener("focus", ask); };
  }, [active]);

  /* ---------- where ---------- */
  const [raw, goRaw, coldPlace] = useModulePlace<unknown>("vault", null);
  const stored = useMemo(() => readPlace(raw ?? readStored<unknown>(keyOf(vaultId), null)), [raw, vaultId]);
  // A folder of another vault, or one that is gone, is not a place here.
  const place = useMemo<VaultPlace>(() => {
    if (stored.kind === "folder" && stored.folderId !== null && v.folders && !v.folderById.has(stored.folderId)) return ROOT;
    return stored;
  }, [stored, v.folders, v.folderById]);
  const placeRef = useRef(place);
  placeRef.current = place;
  const go = useCallback((p: VaultPlace, o?: { replace?: boolean }) => {
    goRaw(p, o);
    if (p.kind !== "file") writeStored(keyOf(vaultId), p);
  }, [goRaw, vaultId]);

  /* ---------- how it is shown, on this computer ---------- */
  const [view, setView] = useStored<ViewId>("helios.next.vault.view", "list");
  const [by, setBy] = useStored<GroupBy>("helios.next.vault.by", "state");
  const [sort, setSort] = useStored<Sort>("helios.next.vault.sort", DEFAULT_SORT);
  const [sorted, setSorted] = useStored<boolean>("helios.next.vault.sorted", false);
  const [deep, setDeep] = useStored<boolean>("helios.next.vault.deep", false);
  const [picSize, setPicSize] = useStored<number>("helios.next.vault.pic", 82);
  const [closed, setClosed] = useStored<Record<string, boolean>>("helios.next.vault.closed", {});
  const [insp, setInsp] = useStored<boolean>("helios.next.vault.details", true);
  const [pins, setPins] = useStored<FolderId[]>(`helios.next.vault.pins.${vaultId}`, []);
  const [notes, setNotes] = useStored<boolean>("helios.next.vault.notes", false);
  const [filter, setFilter] = useState(() => (place.kind === "everyone" && place.who ? v.nameOf(place.who) : ""));
  const isList = LISTS.has(place.kind);
  const groupBy: GroupBy = place.kind === "recent" ? "changed" : place.kind === "newer" ? "folder" : by;
  const crossFolders = place.kind !== "folder" || deep;
  // The filter finds SolidWorks properties too: read (once, then kept up to date) when somebody first types in it.
  const [propsWanted, setPropsWanted] = useState(false);
  useEffect(() => { if (filter.trim()) setPropsWanted(true); }, [filter]);
  const { map: props, failed: propsFailed } = useVaultPropsState(propsWanted);
  const rows = useRows(v, place, { filter, by: groupBy, sort: place.kind === "recent" ? { id: "changed", dir: "desc" } : sort, sorted, deep: deep && place.kind === "folder", props });

  /* ---------- what is selected ---------- */
  const [sel, setSelRaw] = useState<Selection>(() => (coldPlace ? coldSelection(fileOfPlace(stored)) : fileOfPlace(stored) && stored.kind !== "file" ? handSelection(fileOfPlace(stored)!) : NO_SELECTION));
  const [otherSel, setOtherSel] = useState<Selection>(NO_SELECTION);
  const [line, setLine] = useState<Line | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [scrub, setScrub] = useState<string | null>(null);
  const [viewer, setViewer] = useState<Browser["viewer"]>(null);
  // "Show what's in it": the assembly the Assembly view opens on, once.
  const [asmAsk, setAsmAsk] = useState<{ id: string } | null>(null);
  const clearAsmAsk = useCallback(() => setAsmAsk(null), []);
  // A switch of car from outside waits while something here is open, on screen or hidden (services/switch.ts).
  const holds = holdsFor({ line, ask, plan });
  useEffect(() => {
    setVaultHeld(holds);
    return () => setVaultHeld(false);
  }, [holds]);
  const from = useRef<DOMRect | null>(null);
  const list = useRef<DataListHandle>(null);
  const note = useNote();
  const { show: showRaw, clear: clearNote } = note;
  // A failure that names the server leaves when the server answers.
  const showNote = useCallback((n: NoteSpec) => showRaw(n.tone === "error" && typeof n.text === "string" && /\bserver\b|could not ask|did not answer/i.test(n.text) ? { server: true, ...n } : n), [showRaw]);
  const noteNow = useRef(note.note);
  noteNow.current = note.note;
  useNoteLife(note.note, clearNote, v);

  const leadId = only(sel);
  const selNow = useRef(sel);
  selNow.current = sel;
  const toPickRef = useRef<() => void>(() => {});
  const setSel = useCallback((s: Selection) => {
    if (s.hand) toPickRef.current();
    const id = only(s);
    if (only(selNow.current) !== id) {
      setScrub(null);
      // A line about what is picked now was opened for it, in this same press.
      setLine((l) => (l && (l.kind === "newFolder" || l.kind === "newVault" || ("fileId" in l && l.fileId === id)) ? l : null));
    }
    selNow.current = s;
    setSelRaw(s);
    setPlan(null);
    const p = placeRef.current;
    if (p.kind !== "file" && s.hand && (p.file ?? null) !== id) go({ ...p, file: id }, { replace: true });
  }, [go]);

  // A list only takes away what it drew. It may say so one commit late, after a
  // file arrived from elsewhere: what is selected by then is what is pruned.
  const pruneSel = useCallback((all: readonly string[], before: readonly string[]) => setSelRaw((s) => prune(s, all, before)), []);
  useEffect(() => {
    selNow.current = sel;
  }, [sel]);
  // A line is about what is selected, whoever changed that.
  useEffect(() => {
    setLine((l) => (l && "fileId" in l && l.fileId !== leadId ? null : l));
  }, [leadId]);

  const openLine = useCallback((l: Line | null) => {
    if (l && "fileId" in l) {
      if (only(selNow.current) !== l.fileId) selNow.current = handSelection(l.fileId);
      setSelRaw((s) => (only(s) === l.fileId ? { ...s, hand: true } : handSelection(l.fileId)));
      setInsp(true);
      setPlan(null);
    }
    if (l && (l.kind === "delete" || l.kind === "move" || l.kind === "deleteFolder")) setInsp(true);
    setLine(l);
  }, [setInsp]);

  const openFolder = useCallback((id: FolderId | null) => {
    setFilter("");
    setSelRaw(NO_SELECTION);
    setScrub(null);
    setLine(null);
    setPlan(null);
    setViewer(null);
    go({ kind: "folder", folderId: id });
  }, [go]);

  const pendingReveal = useRef<string | null>(null);
  /** Opened to be checked out: its button gets the keyboard, and the person presses it. */
  const [arm, setArm] = useState<string | null>(null);
  const openFile = useCallback<Browser["openFile"]>((id, o = {}) => {
    if (o.vaultId && o.vaultId !== vaultId) {
      const no = v.setVault(o.vaultId);
      if (no) return showNote({ text: no, tone: "error" });
      goRaw({ kind: "file", fileId: id, vaultId: o.vaultId, then: o.then });
      return;
    }
    const f = v.fileById.get(id);
    if (!f) return showNote({ text: v.files ? "That file is not in this vault anymore. It may be in Deleted." : "The vault is still being read.", tone: "error" });
    const p = placeRef.current;
    setScrub(null);
    setLine(null);
    setPlan(null);
    setSelRaw(handSelection(id));
    pendingReveal.current = id;
    // Already listed here: stay. Otherwise its folder.
    const listed = LISTS.has(p.kind) && p.kind !== "folder" ? rows?.byId.has(id) : p.kind === "folder" && (p.folderId === f.folder_id || rows?.byId.has(id));
    if (listed) go({ ...p, file: id } as VaultPlace, { replace: true });
    else {
      setFilter("");
      go({ kind: "folder", folderId: f.folder_id, file: id });
    }
    if (o.then === "versions") setNotes(true);
    else if (o.then === "checkin") setLine({ kind: "checkin", fileId: id });
    else if (o.then === "checkout") { setInsp(true); setArm(id); }
  }, [vaultId, v, go, goRaw, rows, showNote, setNotes, setInsp]);

  // Somebody opened a file from elsewhere.
  useEffect(() => {
    if (place.kind !== "file") return;
    if (place.vaultId && place.vaultId !== vaultId) {
      const no = v.setVault(place.vaultId);
      if (no) {
        showNote({ text: no, tone: "error" });
        go(ROOT, { replace: true });
      }
      return;
    }
    if (!v.files || !v.folders) return;
    const f = v.fileById.get(place.fileId);
    if (!f) {
      const gone = v.deletedFiles?.find((x) => x.id === place.fileId);
      showNote({ text: gone ? `${gone.name} is in Deleted.` : "That file is not in this vault.", tone: gone ? "plain" : "error" });
      go(gone ? { kind: "deleted" } : ROOT, { replace: true });
      return;
    }
    setFilter("");
    setSelRaw(handSelection(f.id));
    pendingReveal.current = f.id;
    setInsp(true);
    go({ kind: "folder", folderId: f.folder_id, file: f.id }, { replace: true });
    if (place.then === "checkin") setLine({ kind: "checkin", fileId: f.id });
    if (place.then === "checkout") setArm(f.id);
    if (place.then === "versions") setNotes(true);
  }, [place, v, vaultId, go, showNote, setInsp, setNotes]);

  // Back and Forward carry the file that was selected.
  const placeFile = fileOfPlace(place);
  const placeKey = `${place.kind}:${place.kind === "folder" ? place.folderId : place.kind === "everyone" ? (place.who ?? "") : ""}`;
  const lastKey = useRef(placeKey);
  useEffect(() => {
    if (lastKey.current === placeKey) return;
    lastKey.current = placeKey;
    setOtherSel(NO_SELECTION);
    setFilter(place.kind === "everyone" && place.who ? v.nameOf(place.who) : "");
    // What is still undoable stays; the rest was about where you were.
    clearButUndo(noteNow.current, clearNote);
    setViewer(null);
    setScrub(null);
    setPlan(null);
    setLine((l) => (l && placeFile && "fileId" in l && l.fileId === placeFile ? l : l && (l.kind === "newFolder" || l.kind === "newVault") ? l : null));
    setSelRaw((s) => {
      if (only(s) === placeFile) return s;
      if (placeFile) {
        pendingReveal.current = placeFile;
        return handSelection(placeFile);
      }
      return NO_SELECTION;
    });
    // Only when the place changes: what it reads is what is true then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, placeFile]);

  // What was just made or put back is selected as soon as the list has it, unless
  // the person picked something else or went elsewhere meanwhile.
  const toPick = useRef<{ ids: readonly string[]; at: number; key: string } | null>(null);
  toPickRef.current = () => { toPick.current = null; };
  const [pickN, setPickN] = useState(0);
  /** It came by itself (made, put back): where it belongs is not known until the folder here was read. */
  const [arrived, setArrived] = useState<string | null>(null);
  const pickRows = useCallback((ids: readonly string[]) => {
    if (!ids.length) return;
    toPick.current = { ids, at: Date.now(), key: lastKey.current };
    setPickN((n) => n + 1);
  }, []);
  useEffect(() => {
    const p = toPick.current;
    if (!p || !rows) return;
    if (p.key !== placeKey || Date.now() - p.at > 10_000) {
      toPick.current = null;
      return;
    }
    if (!p.ids.every((id) => rows.byId.has(id))) return;
    toPick.current = null;
    const id = p.ids[0]!;
    setArrived(p.ids.length === 1 ? id : null);
    if (p.ids.length === 1) setSel(handSelection(id));
    else setSel({ ids: new Set(p.ids), anchor: id, lead: id, hand: true });
    pendingReveal.current = id;
    requestAnimationFrame(() => list.current?.reveal(id, "center"));
  }, [rows, pickN, placeKey, setSel]);

  // Bring it into view once it is listed.
  useLayoutEffect(() => {
    const id = pendingReveal.current;
    if (!id || !rows?.byId.has(id)) return;
    pendingReveal.current = null;
    requestAnimationFrame(() => list.current?.reveal(id, "center"));
  }, [rows, view, placeKey, leadId]);
  // A restored file is shown, cold.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || !rows || !leadId) return;
    first.current = false;
    // A row picked by hand is under the pointer: the list does not move then.
    if (sel.hand) return;
    if (rows.byId.has(leadId)) requestAnimationFrame(() => list.current?.reveal(leadId, "center"));
  }, [rows, leadId]);
  // Gone files leave the selection even when the list that shows them is not up.
  useEffect(() => {
    if (!v.files || !rows) return;
    setSelRaw((s) => {
      if (![...s.ids].some((id) => !id.startsWith("folder:") && !id.startsWith("local:") && !v.fileById.has(id))) return s;
      return prune(s, [...s.ids].filter((id) => id.startsWith("folder:") || id.startsWith("local:") || v.fileById.has(id)));
    });
  }, [v.files, v.fileById, rows]);

  // A short list of your own work opens on its first file, not on nothing. Cold: no verb is armed by it.
  const firstRow = rows && !filter && (place.kind === "yours" || place.kind === "differs" || place.kind === "newer") && sel.ids.size === 0 && !sel.hand && rows.fileCount <= 24 ? rows.groups.find((g) => g.items.length && !closed[`${groupBy}:${g.id}`])?.items[0]?.id : undefined;
  useEffect(() => {
    if (firstRow) setSelRaw((s) => (s.ids.size || s.hand ? s : coldSelection(firstRow)));
  }, [firstRow]);

  const file = leadId ? (v.fileById.get(leadId) ?? null) : null;
  const st = file ? (v.states.get(file.id) ?? null) : null;
  const leadRow = leadId ? rows?.byId.get(leadId) : undefined;
  const versions = useFileVersions(file?.id ?? null, file?.latest_version_id ?? null);

  const filesOf = useCallback((ids: Iterable<string>): VaultFile[] => {
    const out = new Map<string, VaultFile>();
    for (const id of ids) {
      if (id.startsWith("folder:")) {
        const fid = id.slice(7) || null;
        for (const f of filesUnder(fid, v.files ?? [], v.folders ?? [])) out.set(f.id, f);
      } else {
        const f = v.fileById.get(id);
        if (f) out.set(f.id, f);
      }
    }
    return [...out.values()];
  }, [v.files, v.folders, v.fileById]);

  const say = useCallback((n: NoteSpec | string) => showNote(typeof n === "string" ? { text: n } : n), [showNote]);
  const bNow = useRef<Browser | null>(null);
  /** What was left: the rows when they are listed here, else a list of them. Selects, does nothing to them. */
  const showThem = useCallback((ids: readonly FileId[]) => {
    const now = bNow.current;
    const have = ids.filter((id) => vaultStore.get()?.fileById.has(id));
    if (!now || !have.length) return;
    if (have.length === 1) return now.openFile(have[0]!);
    if (!LISTS.has(now.place.kind) || !have.every((id) => now.rowById(id))) return now.setPlan({ op: "get", name: "Left as they are", ids: have });
    setInsp(true);
    setSel({ ids: new Set(have), anchor: have[0]!, lead: have[0]!, hand: true });
    requestAnimationFrame(() => list.current?.reveal(have[0]!, "center"));
  }, [setInsp, setSel]);
  const getFiles = useCallback((ids: readonly FileId[], edited: readonly FileId[] = []) => {
    void v.verbs.get(ids).then((r) => {
      if (!r) return;
      const f = ids.length === 1 && r.done?.length ? vaultStore.get()?.fileById.get(ids[0]!) : undefined;
      const left = [...new Set([...r.outcomes.map((o) => o.id), ...edited])];
      const said = f && !edited.length ? { text: `v${f.latest?.version_num ?? ""} of ${f.name} is here.` } : getResult(r, edited.length);
      // One that was asked for on its own is in front of the person.
      showNote(left.length && (ids.length > 1 || edited.length) ? { ...said, action: { label: "Show them", run: () => showThem(left) } } : said);
    });
  }, [v.verbs, showNote, showThem]);
  const [pick, setPick] = useState<{ op: PlanOp | null; key: string; n: number } | null>(null);

  const inspOpen = useRef(false);
  const contextClient = useSupabaseClient();
  const checkOut = useCallback((id: FileId) => {
    const f = v.fileById.get(id);
    const s = v.states.get(id);
    if (!f || !s) return;
    const why = checkOutWhy(v, f, s, true);
    if (why) return showNote({ text: `${why}.`, tone: "error" });
    // Edited here: nothing is written over without a choice.
    if (hasEdits(s)) return openLine({ kind: "replace", fileId: id });
    // Open in SolidWorks on an older version: nothing is put under it. The copy that is open can be kept.
    if (s.here === "behind" && s.saved !== "saved") return openLine({ kind: "keep", fileId: id });
    void v.verbs.checkOut(id).then((r) => {
      if (r.ok) {
        const said = (text: string) => showNote({
          text,
          action: { label: "Give back", run: () => { if (bNow.current) giveBackOne(bNow.current, id); } },
          still: () => {
            const s = vaultStore.get()?.states.get(id);
            return !!s && (s.who === "me" ? !hasEdits(s) : !!vaultStore.get()?.asked.has(id));
          },
        });
        said(`${f.name} is yours.`);
        // A part linked to an assembly: who has that one is worth knowing before the first edit.
        if (/\.sldprt$/i.test(f.name)) void contextOf(contextClient, { versionId: f.latest_version_id, path: s.local?.absolutePath ?? null, sha: s.local?.sha256 ?? null, changed: false }).then((refs) => {
          const now = vaultStore.get();
          const taken = now ? filesOfRefs(refs, now.files ?? [], now.fileById).flatMap((x) => { const t = now.states.get(x.id); return t?.who === "other" && t.lock ? [`${x.name} (${now.nameOf(t.lock.user_id)})`] : []; }) : [];
          if (taken.length) said(`${f.name} is yours. It is linked to ${taken.slice(0, 2).join(" and ")}${taken.length > 2 ? ` and ${taken.length - 2} more` : ""}: if SolidWorks opens ${taken.length === 1 ? "it, do not save it" : "them, do not save them"}.`);
        }, () => {});
        // It was saved in that moment: what to do with the edit is a question, asked where the file is.
      } else if (r.needs === "changed" && only(selNow.current) === id) openLine({ kind: "replace", fileId: id });
        // Its own object says a failure, with Try again. Once is enough.
      else if (!r.race && !inspOpen.current) showNote({ text: named(f.name, r.text), tone: "error" });
    });
  }, [v, openLine, showNote, contextClient]);

  const openViewer = useCallback<Browser["openViewer"]>((x, el) => {
    from.current = el?.getBoundingClientRect() ?? null;
    setViewer(x);
  }, []);

  const b: Browser = {
    v, place, go, openFile, openFolder, sel, setSel, file, armed: sel.hand, line, openLine, ask, setAsk,
    plan, setPlan: useCallback((p: Plan | null) => { setPlan(p); if (p) { setInsp(true); setLine(null); } }, [setInsp]),
    scrub, setScrub, viewer, openViewer, say, get: getFiles, checkOut, pickRows, filesOf, rowById: (id) => rows?.byId.get(id), notes, setNotes, pins,
    setPin: (id, on) => setPins(on ? [...pins.filter((x) => x !== id), id] : pins.filter((x) => x !== id)),
    showAssembly: (id) => {
      // Checked out and Deleted have no Assembly view: it opens in the file's folder.
      if (!LISTS.has(placeRef.current.kind)) openFile(id);
      setAsmAsk({ id });
      setView("assembly");
    },
    selNow: () => selNow.current.ids,
    whereUsed: (id) => fetchWhereUsed(contextClient, id),
  };

  bNow.current = b;

  /* ---------- layout ---------- */
  const narrow = useMedia("(max-width: 1099px)");
  const short = useMedia("(max-height: 799px)");
  const [root, size] = useSize<HTMLDivElement>();
  const w = size.w || 1250;
  const initial = w >= 1600 ? 440 : w >= 1240 ? 368 : w >= 1120 ? 320 : 288;
  const [inspW, setInspW] = usePaneSize("vault.details", initial, 264, Math.max(264, Math.min(560, Math.floor(w * 0.4))));
  const [inspH, setInspH] = usePaneSize("vault.detailsH", 264, 200, Math.max(220, Math.floor((size.h || 900) * 0.5)));
  const [notesH, setNotesH] = usePaneSize("vault.notesH", 300, 180, Math.max(200, Math.floor((size.h || 900) * 0.5)));
  const stageH = narrow ? inspH : short ? (line ? 112 : 220) : Math.max(220, Math.min(380, Math.round(inspW * 0.8)));
  const broken = (!!v.filesError && !v.files) || (!!v.foldersError && !v.folders);
  const showInsp = insp && !broken && place.kind !== "settings" && place.kind !== "about";
  inspOpen.current = showInsp;
  const stripOn = (isList || (place.kind === "everyone" && !!file)) && !!rows;
  const stripMode = notes ? "notes" : short || narrow ? "ticks" : "pictures";

  const armed = arm !== null && arm === leadId && !!st && showInsp;
  useEffect(() => {
    if (!armed) return;
    const t = requestAnimationFrame(() => {
      setArm(null);
      root.current?.querySelector<HTMLElement>('[data-t="file-checkout"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(t);
  }, [armed, root]);

  /* ---------- drop from Explorer or Finder ---------- */
  const [bringBack, setBringBack] = useState<{ names: string[]; answer: (yes: boolean) => void } | null>(null);
  const drop = useVaultDropImport({
    enabled: active && v.perms.canEdit && !v.offlineSince && place.kind === "folder" && !v.rootMissing && (!v.vaultPath || v.localFiles !== null),
    containerRef: root,
    vaultId,
    folders: v.folders ?? [],
    selectedFolder: place.kind === "folder" ? place.folderId : null,
    vaultRoot: v.vaultPath,
    onComplete: v.refresh,
    refuseExisting: true,
    standsInDeleted: (rel) => (v.deletedFiles === null || v.deletedFolders === null ? null : deletedByPath(v.deletedFiles, [...(v.folders ?? []), ...v.deletedFolders]).has(normalizePathForCompare(rel))),
    askDeleted: (names) => new Promise<boolean>((resolve) => setBringBack((was) => { was?.answer(false); return { names, answer: resolve }; })),
  });
  // A question nobody answers any more is a no.
  const bringRef = useRef(bringBack);
  bringRef.current = bringBack;
  useEffect(() => () => bringRef.current?.answer(false), []);
  const dropFolder = drop.hoverFolderId ? v.folderById.get(drop.hoverFolderId)?.name : place.kind === "folder" && place.folderId ? v.folderById.get(place.folderId)?.name : v.vault?.name;

  const moveDrop = useCallback((ids: string[], to: FolderId | null) => {
    const why = writeWhy(v) ?? (v.perms.isVaultAdmin ? null : "Admins of this vault move files");
    if (why) return showNote({ text: `${why}.`, tone: "error" });
    const name = to ? (v.folderById.get(to)?.name ?? "the folder") : (v.vault?.name ?? "the vault");
    const { ids: go, ask } = moveAsk(ids, to, (id) => v.fileById.get(id), name);
    const move = { ids: go, to, name, vaultId };
    if (ask !== null) setMoving(move);
    else if (go.length > 0) moveNow(move);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, vaultId, say, showNote]);
  // More than one for everyone by a slip of the hand: asked first.
  const [moving, setMoving] = useState<MoveAsked | null>(null);
  const moveNow = (m: MoveAsked) => void v.verbs.move(m.ids, m.to, { vaultId: m.vaultId }).then((r) => say(movedNote(b, r, m.to, m.name)));

  /* ---------- groups with what they can do ---------- */
  const [over, setOver] = useState(false);
  const overTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (overTimer.current && clearTimeout(overTimer.current)), []);
  const holdKey = JSON.stringify([placeKey, filter, groupBy, sort, sorted, deep]);
  const own = useOwn();
  const held = useHeldGroups(rows?.groups ?? null, holdKey, over, leadId, own, arrived);
  const heldGroups = held.groups;
  // What came back by itself is shown where it belongs once that is known, not where it stood before the scan.
  const arrivedIn = arrived && arrived === leadId ? held.groups.find((g) => g.items.some((r) => r.id === arrived))?.id : undefined;
  useEffect(() => {
    if (arrivedIn && arrived) requestAnimationFrame(() => list.current?.reveal(arrived, "center"));
  }, [arrivedIn, arrived]);
  const groups = useMemo<ListGroup<Row>[]>(() => {
    if (!rows) return [];
    const cmd = (g: RowGroup): ReactNode => {
      if (g.state === "yours") {
        const ids = g.items.flatMap((r) => (r.kind === "file" && checkInWhy(v, r.st) === null && (hasEdits(r.st) || r.st.draft) ? [r.id] : []));
        return ids.length ? <Command why={writeWhy(v)} testId="group-checkin" onClick={() => (ids.length === 1 ? openLine({ kind: "checkin", fileId: ids[0]! }) : b.setPlan({ op: "checkin", name: "Checked out by you", ids: g.items.map((r) => r.id) }))}>Check in {ids.length}...</Command> : null;
      }
      // The list of updates is by folder: every group of it is one.
      if (g.state === "differs" || g.state === "newer" || g.state === "notHere" || place.kind === "newer") {
        const gets = getsOf(b, g.items.flatMap((r) => (r.kind === "file" ? [r.file] : [])), g.title ?? "Get", 200, place.kind === "folder" && leftFolder(v, place.folderId) !== null);
        const act = gets.act ?? gets.leftAct;
        const add = g.items.flatMap((r) => (r.kind === "local" && (r.why === "unmatched" || r.why === "failed") ? [r.local] : []));
        return (
          <>
            {add.length > 0 && v.mode === "manual" && <Command why={writeWhy(v)} onClick={() => void addLocals(b, add)}>Add {add.length}</Command>}
            {gets.left.length > 0 && <span className="nx-q">{gets.left.length.toLocaleString("en-US")} left out</span>}
            {act && <Command why={act.why} testId="group-get" onClick={act.run}>{act.label}</Command>}
          </>
        );
      }
      return null;
    };
    return heldGroups.map((g) => ({ id: g.id, title: g.title, count: g.items.length, items: g.items, command: cmd(g), collapsed: g.title !== undefined && closed[`${groupBy}:${g.id}`] === true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, heldGroups, closed, groupBy, place.kind, v, setSel, openLine, say]);

  const toggleGroup = (id: string, c: boolean) => setClosed({ ...closed, [`${groupBy}:${id}`]: c });
  const onSort = (id: string) => {
    // Third press on a column returns to the order that matters.
    if (sorted && sort.id === id && sort.dir === "desc") {
      setSorted(false);
      setSort(DEFAULT_SORT);
    } else {
      setSort({ id: id as SortId, dir: sorted && sort.id === id ? "desc" : id === "changed" ? "desc" : "asc" });
      setSorted(true);
    }
  };

  const askPlan = (op: PlanOp | null = null) => {
    setInsp(true);
    setPlan(null);
    setLine(null);
    setPick((p) => ({ op, key: filesOf(sel.ids).map((f) => f.id).join(","), n: (p?.n ?? 0) + 1 }));
  };
  const openRow = (r: Row, el: Element | null) => {
    // Several are picked: Enter is about all of them, and never drops them.
    if (sel.ids.size > 1 && sel.ids.has(r.id)) return askPlan();
    if (r.kind === "folder") return openFolder(r.folder.id);
    if (r.kind === "file") {
      setSelRaw(handSelection(r.id));
      openViewer({ kind: "part" }, el);
    }
  };
  const peekRow = (r: Row, el: Element | null) => {
    if (viewer) return setViewer(null);
    if (sel.ids.size > 1 && sel.ids.has(r.id)) return;
    if (r.kind === "file") openRow(r, el);
  };

  /* ---------- title, menus, keys ---------- */
  const folder = place.kind === "folder" && place.folderId ? v.folderById.get(place.folderId) : undefined;
  const title = place.kind === "folder" ? (folder?.name ?? v.vault?.name ?? "Vault") : place.kind === "about" ? `About ${v.vault?.name ?? ""}` : (TITLES[place.kind] ?? "Vault");
  const under = useMemo(() => (place.kind === "folder" ? filesUnder(place.folderId, v.files ?? [], v.folders ?? []) : []), [place, v.files, v.folders]);
  const chain = useMemo(() => (place.kind === "folder" ? ancestorsOf(place.folderId, v.folderById) : []), [place, v.folderById]);
  const canCreate = useCanCreateVault();
  const stale = v.loadedAt && (v.filesError || v.locksError || v.foldersError || v.offlineSince) ? staleText(v.loadedAt) : "";
  const countText = rows ? (filter ? (rows.fileCount === 0 && rows.all.length ? `${rows.shown.length} of ${plural(rows.all.length, "folder")}` : `${rows.shown.filter((r) => r.kind !== "folder").length} of ${filesText(rows.fileCount)}`) : rows.fileCount === 0 && place.kind === "folder" && rows.all.length ? `${plural(rows.all.length, "folder")}, ${filesText(under.length)}` : filesText(rows.fileCount)) : "";
  const everyone = useEveryoneArranged();
  const [everyoneCount, setEveryoneCount] = useState<string | null>(null);
  const sub = [
    short && place.kind === "folder" && chain.length > 1 ? chain[chain.length - 2]!.name : null,
    isList ? countText : place.kind === "everyone" ? everyoneCount : place.kind === "deleted" && v.deletedFiles ? filesText(v.deletedFiles.length) : null,
    v.archived ? "archived" : null,
    v.locks === null && !v.locksError && rows ? "Asking the vault" : null,
    stale || null,
  ].filter(Boolean).join(", ");

  const vaultMenu = (): MenuItem[] => [
    ...v.vaults.map((x): MenuItem => ({ label: x.name, checked: x.id === vaultId, run: () => { if (x.id === vaultId) return openFolder(null); const no = v.setVault(x.id); if (no) say({ text: no, tone: "error" }); else goRaw(readStored<unknown>(keyOf(x.id), null) ?? ROOT); } })),
    canCreate ? { label: "New vault...", run: () => { openFolder(null); setLine({ kind: "newVault" }); } } : null,
    "-",
    { label: `About ${v.vault?.name ?? "this vault"}`, run: () => go({ kind: "about" }) },
    { label: "Changed lately", run: () => go({ kind: "recent" }) },
    { label: "Checked out, everyone", run: () => go({ kind: "everyone" }) },
    { label: "Deleted", run: () => go({ kind: "deleted" }) },
    { label: "Vault settings", run: () => go({ kind: "settings" }) },
  ];
  const titleMenu = (): MenuItem[] => [
    ...(chain.length
      ? [{ label: v.vault?.name ?? "Vault", run: () => openFolder(null) } as MenuItem, ...chain.slice(0, -1).map((f): MenuItem => ({ label: f.name, run: () => openFolder(f.id) })), "-" as MenuItem]
      : []),
    ...(place.kind === "folder" ? [...hereMenu(b), "-" as MenuItem] : []),
    ...vaultMenu(),
  ];
  const arrangeMenu = (): MenuItem[] => (place.kind === "everyone" ? [
    { head: "Group by" },
    ...EVERYONE_BY.map((g): MenuItem => ({ label: g.label, checked: everyone.by === g.id, run: () => everyone.setBy(g.id) })),
    "-",
    { head: "Sort by" },
    ...EVERYONE_SORT.map((x): MenuItem => ({ label: x.label, checked: everyone.sort.id === x.id, run: () => everyone.setSort({ id: x.id, dir: x.id === "age" ? "desc" : "asc" }) })),
  ] : [
    { head: "Group by" },
    ...GROUP_BY.map((g): MenuItem => ({ label: g.label, checked: groupBy === g.id, why: place.kind === "recent" && g.id !== "changed" ? "This list is by day" : place.kind === "newer" && g.id !== "folder" ? "This list is by folder" : null, run: () => setBy(g.id) })),
    "-",
    { head: "Sort by" },
    ...([["type", "Type"], ["name", "Name"], ["changed", "Changed"], ["with", "Who has it"], ["size", "Size"]] as const).map(([id, label]): MenuItem => ({ label, checked: sorted && sort.id === id, run: () => { setSort({ id, dir: id === "changed" || id === "size" ? "desc" : "asc" }); setSorted(true); } })),
    { label: "What matters", checked: !sorted, run: () => { setSorted(false); setSort(DEFAULT_SORT); } },
    "-",
    place.kind === "folder" ? { label: "Subfolders too", checked: deep, run: () => setDeep(!deep) } : null,
  ]);

  // A key that cannot act says why. It never takes away a note that can still undo something.
  const refuse = (text: string) => (noteNow.current?.action ? announce(text) : showNote({ text, tone: "plain" }));
  const focusList = () => list.current?.focus();
  useFocusOnShow(focusList);
  // A new view takes the keyboard, unless somebody is typing.
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    const t = requestAnimationFrame(() => { if (!document.activeElement?.closest("input, textarea")) list.current?.focus(); });
    return () => cancelAnimationFrame(t);
  }, [view]);
  useModuleKeys({
    "Mod+1": () => setView("list"),
    "Mod+2": () => setView("gallery"),
    "Mod+3": () => setView("assembly"),
    "Mod+E": () => {
      if (sel.ids.size > 1 && sel.hand && isList) {
        const why = writeWhy(v);
        if (why) return refuse(`${why}.`);
        // All of them simply go: at once. Anything to decide, or many: the plan says it first.
        const quick = [...sel.ids].some((id) => id.startsWith("folder:")) ? null : quickCheckOutOf(b, filesOf(sel.ids));
        if (quick) return void checkOutAll(b, quick);
        return askPlan("checkout");
      }
      if (!file || !st || !sel.hand || !isList) return false;
      const why = st.who === "me" ? "You have it already" : checkOutWhy(v, file, st, true);
      if (why) refuse(`${file.name}: ${why.replace(/\.$/, "")}.`);
      else checkOut(file.id);
    },
    "Mod+Shift+E": () => {
      if (!sel.hand) return false;
      if (sel.ids.size > 1) return b.setPlan({ op: "checkin", name: null, ids: filesOf(sel.ids).map((f) => f.id) });
      if (!file || !st) return false;
      const why = checkInWhy(v, st);
      if (why) refuse(`${file.name}: ${why.replace(/\.$/, "")}.`);
      else openLine({ kind: "checkin", fileId: file.id });
    },
    [KEYS.refresh]: () => v.refresh(),
    "Mod+ArrowUp": () => {
      if (place.kind !== "folder" || place.folderId === null) return false;
      openFolder(rows?.up(place.folderId) ?? null);
    },
    Backspace: () => {
      // Explorer's habit. Never a delete.
      if (place.kind !== "folder" || place.folderId === null || isMac) return false;
      openFolder(rows?.up(place.folderId) ?? null);
    },
    c: () => {
      const cur = scrub ?? file?.latest_version_id;
      const all = versions.versions ?? [];
      const i = all.findIndex((x) => x.id === cur);
      if (!file || i < 1 || !(document.activeElement as HTMLElement | null)?.closest('[data-t="file-history"]')) return false;
      setViewer({ kind: "compare", a: all[i]!.id, b: all[i - 1]!.id });
    },
    [KEYS.undo]: () => {
      if (!pressUndo(note.note, note.clear, /^(Undo|Give back)$/)) return false;
    },
  });
  const onListKey = (e: React.KeyboardEvent, lead: Row | null): boolean | void => {
    const mac = KEYS.trash === "Mod+Backspace";
    if ((mac && e.metaKey && e.key === "Backspace") || (!mac && e.key === "Delete")) {
      // A held key repeats: one press is one delete.
      if (!sel.hand || e.repeat) return true;
      const ids = filesOf([...sel.ids].filter((id) => !id.startsWith("folder:"))).map((f) => f.id);
      const onlyFolder = sel.ids.size === 1 && lead?.kind === "folder" ? lead.folder : null;
      e.preventDefault();
      if (onlyFolder) openLine({ kind: "deleteFolder", folder: onlyFolder });
      else if (ids.length) {
        const why = deleteWhy(v, ids.map((id) => v.states.get(id)!).filter(Boolean));
        if (why) say({ text: `${why}.`, tone: "error" });
        // Folders in the selection: the line, which says what is left out, as before.
        else if (bNow.current && ![...sel.ids].some((id) => id.startsWith("folder:"))) void deleteOrAsk(bNow.current, ids);
        else openLine({ kind: "delete", ids });
      }
      return true;
    }
    if (e.key === "ArrowRight" && lead?.kind === "folder" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      openFolder(lead.folder.id);
      return true;
    }
    if (e.key === "ArrowLeft" && place.kind === "folder" && place.folderId !== null && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      openFolder(rows?.up(place.folderId) ?? null);
      return true;
    }
    if (e.key === " " && viewer) {
      e.preventDefault();
      setViewer(null);
      return true;
    }
    return false;
  };

  const compareIds = ((): [string, string] | null => {
    const all = versions.versions ?? [];
    if (!file || !st || st.draft || !all.length) return null;
    if (!scrub && hasEdits(st) && st.local && file.latest_version_id) return [HERE, file.latest_version_id];
    const i = all.findIndex((x) => x.id === (scrub ?? file.latest_version_id));
    return i > 0 ? [all[i]!.id, all[i - 1]!.id] : null;
  })();
  useCommands(() => [
    file && st && sel.hand && st.who === "me" ? { id: "vault.checkin", module: "vault", title: `Check in ${file.name}...`, keys: "Mod+Shift+E", why: checkInWhy(v, st), run: () => { openModule("vault"); openLine({ kind: "checkin", fileId: file.id }); } } : null,
    file && st && sel.hand && st.who === "nobody" ? { id: "vault.checkout", module: "vault", title: `Check out ${file.name}`, keys: "Mod+E", why: checkOutWhy(v, file, st, true), run: () => { openModule("vault"); checkOut(file.id); } } : null,
    ...(file && st && sel.hand ? fileCommands(fileMenu(b, [file.id]), file.name, () => openModule("vault")) : []),
    compareIds && file ? { id: "vault.compare", module: "vault", title: "Compare with the version before", also: "difference changed versions", fact: file.name, run: () => { openModule("vault"); setViewer({ kind: "compare", a: compareIds[0], b: compareIds[1] }); } } : null,
    canCreate ? { id: "vault.newvault", module: "vault", title: "New vault...", quiet: true, run: () => { openModule("vault"); openFolder(null); setLine({ kind: "newVault" }); } } : null,
    { id: "vault.differs", module: "vault", title: "Needs attention in the vault", also: "differs conflict edited loose", run: () => { openModule("vault", { kind: "differs" }); } },
    { id: "vault.recent", module: "vault", title: "Changed lately", also: "recent new versions", run: () => { openModule("vault", { kind: "recent" }); } },
    { id: "vault.yours", module: "vault", title: "What I have checked out", also: "yours checkouts", run: () => { openModule("vault", { kind: "yours" }); } },
    { id: "vault.newer", module: "vault", title: "Updates available in the vault", also: "newer get update behind", run: () => { openModule("vault", { kind: "newer" }); } },
    { id: "vault.everyone", module: "vault", title: "Who has what checked out", also: "locks checkouts everyone", run: () => { openModule("vault", { kind: "everyone" }); } },
    { id: "vault.deleted", module: "vault", title: "Deleted files", also: "recycle bin trash restore", run: () => { openModule("vault", { kind: "deleted" }); } },
    { id: "vault.about", module: "vault", title: `About ${v.vault?.name ?? "the vault"}`, also: "mass insights numbers bom", run: () => { openModule("vault", { kind: "about" }); } },
    { id: "vault.settings", module: "vault", title: "Vault settings", also: "folder sync slack archive add-in", run: () => { openModule("vault", { kind: "settings" }); } },
    { id: "vault.newfolder", module: "vault", title: "New folder...", why: writeWhy(v), fact: title, run: () => { openModule("vault"); openLine({ kind: "newFolder", parent: place.kind === "folder" ? place.folderId : null }); } },
    { id: "vault.refresh", module: "vault", title: "Look again for changes", also: "rescan refresh reload sync", run: v.refresh },
  ], [file, st, sel.hand, v, title, place, compareIds?.join(), canCreate]);

  // The classic Settings dialog still asks for this with an event.
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === "settings") go({ kind: "settings" });
    };
    window.addEventListener("helios:vault:screen", on);
    return () => window.removeEventListener("helios:vault:screen", on);
  }, [go]);

  const [asked, setAsked] = useState(() => welcomed());

  /* ---------- panes ---------- */
  const arranged = (
    <ToolButton icon={IconArrowsSort} label="Group and sort" menu why={isList && view === "assembly" ? "An assembly keeps its own order" : null} onClick={(e) => openMenu(e.currentTarget, arrangeMenu(), { label: "Group and sort" })} />
  );
  const empty = emptyOf({ v, place, filter, props: props !== null ? "read" : propsFailed ? "failed" : "reading", below: rows?.below ?? 0, onBelow: () => setDeep(true), onSearch: () => openSearch(filter), onAll: () => setFilter(""), go: openModule, canEdit: v.perms.canEdit, newFolder: () => openLine({ kind: "newFolder", parent: null }) });
  let main: ReactNode;
  if (place.kind === "settings") {
    main = (
      <div className="nx-vault-page nx-scroll" data-pane tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !(e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu]")) { e.preventDefault(); openFolder(null); } }}>
        <div className="nx-vault-back"><Button icon={IconArrowLeft} testId="settings-back" onClick={() => openFolder(null)}>Back to {v.vault?.name ?? "the vault"}</Button></div>
        <VaultSettings />
      </div>
    );
  }
  else if (v.filesError && !v.files) main = <div className="nx-vault-page"><ErrorBlock page detail={v.filesError} onRetry={v.refresh}>Could not read the files of {v.vault?.name ?? "the vault"}.</ErrorBlock></div>;
  else if (v.foldersError && !v.folders) main = <div className="nx-vault-page"><ErrorBlock page detail={v.foldersError} onRetry={v.refresh}>Could not read the folders of {v.vault?.name ?? "the vault"}.</ErrorBlock></div>;
  else if (place.kind === "about") main = <About />;
  else if (place.kind === "deleted") main = <DeletedPane sel={otherSel} onSelect={setOtherSel} onFirst={(id) => setOtherSel((s) => (s.lead || s.hand ? s : coldSelection(id)))} />;
  else if (place.kind === "everyone") main = <EveryonePane arranged={everyone} onCount={setEveryoneCount} filter={filter} onAll={() => setFilter("")} sel={sel} onSelect={setSel} onPrune={pruneSel} />;
  else if (!rows) main = <LoadingRows rows={18} label={`Reading ${v.vault?.name ?? "the vault"}`} />;
  else if (view === "assembly") main = <AssemblyPane ref={list} ask={asmAsk} onAsked={clearAsmAsk} inPlace={rows.all.filter((r) => r.kind === "file").map((r) => r.id)} onPeek={() => setViewer({ kind: "part" })} />;
  else if (view === "gallery") {
    main = (
      <GalleryPane
        ref={list}
        rows={rows}
        groups={groups.filter((g) => g.id !== "folders")}
        folders={rows.shown.filter((r): r is Extract<Row, { kind: "folder" }> => r.kind === "folder")}
        size={SIZES.includes(picSize as (typeof SIZES)[number]) ? picSize : 82}
        onSize={setPicSize}
        onToggleGroup={toggleGroup}
        onOpen={openRow}
        onPeek={peekRow}
        menu={(r, ids) => rowMenu(b, r, ids)}
        backgroundMenu={() => hereMenu(b)}
        empty={empty}
        sel={sel}
        onSelect={setSel}
        onPrune={pruneSel}
        arranged={null}
      />
    );
  } else {
    main = (
      <ListPane
        ref={list}
        rows={rows}
        groups={groups}
        sort={sorted ? sort : { id: "type", dir: "asc" }}
        onSort={onSort}
        onToggleGroup={toggleGroup}
        onOpen={openRow}
        onPeek={peekRow}
        menu={(r, ids) => rowMenu(b, r, ids)}
        backgroundMenu={() => hereMenu(b)}
        empty={empty}
        sel={sel}
        onSelect={setSel}
        onPrune={pruneSel}
        onMoveDrop={moveDrop}
        folders={crossFolders}
        onKey={onListKey}
      />
    );
  }

  const selectedFiles = plan ? plan.ids.map((id) => v.fileById.get(id)).filter((f): f is VaultFile => !!f) : sel.ids.size > 1 ? filesOf(sel.ids) : [];
  let inspector: ReactNode = null;
  if (showInsp && (rows || place.kind === "deleted")) {
    if (place.kind === "deleted") inspector = <DeletedInspector lead={only(otherSel)} ids={otherSel.ids} stageH={stageH} />;
    else if (plan || selectedFiles.length > 1) inspector = <PlanInspector plan={plan} files={selectedFiles} pick={pick} />;
    else if (file && st) inspector = <FileInspector file={file} st={st} versions={versions.versions} stageH={viewer ? 0 : stageH} side={narrow} />;
    else if (leadRow?.kind === "local") inspector = <LocalInspector local={leadRow.local} why={leadRow.why} error={leadRow.error} goneId={leadRow.goneId} stageH={stageH} />;
    else if (leadRow?.kind === "folder") inspector = <FolderInspector folderId={leadRow.folder.id} title={leadRow.folder.name} files={null} />;
    else inspector = <FolderInspector folderId={place.kind === "folder" ? place.folderId : undefined} title={title} onlyHere={place.kind === "differs" ? (rows?.all.filter((r) => r.kind === "local").length ?? 0) : 0} files={place.kind === "everyone" ? (v.files ?? []).filter((f) => v.lockByFile?.has(f.id)) : rows ? rows.all.flatMap((r) => (r.kind === "file" ? [r.file] : [])) : v.files} />;
  }
  const shownVersion = scrub ? (versions.versions?.find((x) => x.id === scrub) ?? null) : null;
  const twoWeeks = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  const dayFiles = !stripOn || (file && !plan) ? [] : (selectedFiles.length ? selectedFiles : place.kind === "folder" ? under : rows!.all.flatMap((r) => (r.kind === "file" ? [r.file] : []))).filter((f) => (f.latest?.created_at ?? "") > twoWeeks && !v.states.get(f.id)?.draft);
  const strip = !stripOn ? null
    : file && st && sel.ids.size <= 1 && !plan ? (
      <VersionStrip file={file} st={st} versions={versions.versions} error={versions.error} onRetry={versions.refetch} mode={stripMode} />
    ) : stripMode === "pictures" && new Set(dayFiles.map((f) => new Date(f.latest!.created_at).toDateString())).size >= DAYS_MIN ? <DayStrip files={dayFiles} /> : null;

  const footLine = line?.kind === "newFolder" ? <NameLine kind="folder" parent={line.parent} /> : line?.kind === "newVault" ? <NameLine kind="vault" parent={null} />
    // With the details hidden a line still has to be somewhere.
    : line?.kind === "delete" && (!showInsp || line.ids.length === 0) ? <DeleteLine ids={line.ids} />
    : line?.kind === "move" && !showInsp ? <MoveLine ids={line.ids} /> : null;
  const why = serverWhy(v);

  return (
    <BrowserContext.Provider value={b}>
      <ModuleBar<ViewId>
        title={title}
        sub={sub}
        titleMenu={titleMenu}
        views={isList ? { items: VIEWS, value: view, onChange: setView } : undefined}
        commands={isList || place.kind === "everyone" ? arranged : undefined}
        filter={isList || place.kind === "everyone" ? { off: isList && view === "assembly", value: filter, onChange: setFilter, placeholder: `Filter ${title}`, onLeave: focusList } : undefined}
        inspector={place.kind === "settings" || place.kind === "about" ? undefined : { shown: insp, onChange: setInsp }}
      />
      <Places vaultMenu={vaultMenu} onMoveDrop={moveDrop} />
      <div
        ref={root}
        className={cx("nx-vault", narrow && "nx-narrowvault", !showInsp && "nx-noinsp")}
        style={{
          gridTemplateColumns: !narrow && showInsp ? `minmax(0,1fr) ${inspW}px` : "minmax(0,1fr)",
          gridTemplateRows: narrow && showInsp ? `minmax(0,1fr) ${inspH}px auto` : "minmax(0,1fr) auto",
        }}
      >
        <div className="nx-vault-main">
          {isList && rows && <SwChanges />}
          {isList && place.kind === "folder" && rows && <LeftBar folder={place.folderId} files={under} />}
          {isList && place.kind === "folder" && rows && v.vaultPath && !v.rootMissing && <StatusBar files={under} folder={place.folderId} />}
          {filter && isList && rows && rows.shown.length > 0 && view !== "assembly" && (
            <div className="nx-vault-held"><span>{countText}, filtered by {filter}.</span>{rows.below > 0 && <Command onClick={() => setDeep(true)}>Look in subfolders, {rows.below.toLocaleString("en-US")} more</Command>}<Command onClick={() => setFilter("")}>Show all</Command></div>
          )}
          {deep && place.kind === "folder" && rows && <div className="nx-vault-held"><span>Subfolders too.</span><Command onClick={() => setDeep(false)}>This folder only</Command></div>}
          {isList && v.locksError && !v.offlineSince && rows && <div className="nx-vault-held"><span>Could not ask who has what, so nothing can be checked out.</span><Command onClick={v.refresh}>Try again</Command></div>}
          {isList && v.offlineSince && rows && <div className="nx-vault-held"><span>The server cannot be reached. This is the list from {v.loadedAt ? dateText(v.loadedAt, { time: true }) : "before"}. Looking works; nothing can be checked out or in.</span><Command onClick={v.refresh}>Try again</Command></div>}
          {isList && !v.vaultPath && rows && <NoFolder v={v} />}
          {isList && v.vaultPath && v.rootMissing && <div className="nx-vault-held"><span className="nx-danger">The Helios folder cannot be reached.</span><span className="nx-q nx-cut">{v.vaultPath}</span><Command onClick={v.rescan}>Look again</Command><PickFolder v={v} label="Choose another folder..." /></div>}
          <div
            className="nx-vault-body"
            onPointerEnter={() => { if (overTimer.current) clearTimeout(overTimer.current); setOver(true); }}
            onPointerLeave={() => { if (overTimer.current) clearTimeout(overTimer.current); overTimer.current = setTimeout(() => setOver(false), 2000); }}
          >
            {main}
            {held.pending > 0 && isList && view !== "assembly" && <div className="nx-vault-changed"><span>List changed</span><Command onClick={held.release} testId="held-release">Show</Command></div>}
          </div>
          {viewer?.kind === "part" && file && st && <PartViewer key={file.id} file={file} st={st} shown={shownVersion} from={from.current} onClose={() => setViewer(null)} />}
          {viewer?.kind === "compare" && file && st && versions.versions && <Compare file={file} st={st} versions={versions.versions} a={viewer.a} b={viewer.b} onClose={() => setViewer(null)} />}
          {footLine}
          {(drop.importing || drop.results.length > 0) && <DropResults drop={drop} />}
          <NoteBar note={note.note} onClear={note.clear} />
          {active && <ToastNotes store={vaultToasts} />}
          {!short && place.kind === "folder" && rows && (
            <nav className="nx-vault-path" aria-label="Folder">
              {[{ id: null as string | null, name: v.vault?.name ?? "Vault" }, ...chain].map((f, i, all) => (
                <span key={f.id ?? "root"} className="nx-vault-crumb">
                  {i > 0 && <span className="nx-q" aria-hidden>&rsaquo;</span>}
                  <button type="button" aria-current={i === all.length - 1 ? "page" : undefined} onClick={() => openFolder(f.id)} className="nx-cut">{f.name}</button>
                </span>
              ))}
            </nav>
          )}
        </div>
        {showInsp && (
          <div className="nx-vault-side">
            {inspector}
            {narrow
              ? <PaneEdge side="top" value={inspH} onChange={setInspH} min={200} max={Math.max(220, Math.floor((size.h || 900) * 0.5))} label="Details height" reset={264} />
              : <PaneEdge side="start" value={inspW} onChange={setInspW} min={264} max={Math.max(264, Math.min(560, Math.floor(w * 0.4)))} label="Details width" reset={initial} />}
          </div>
        )}
        {strip && (
          <div className="nx-vault-time" style={stripMode === "notes" && file ? { height: notesH } : undefined}>
            {strip}
            {stripMode === "notes" && file && <PaneEdge side="top" value={notesH} onChange={setNotesH} min={180} max={Math.max(200, Math.floor((size.h || 900) * 0.5))} label="Versions height" reset={300} />}
          </div>
        )}
        {drop.dragActive && place.kind === "folder" && <div className="nx-vault-drophint" aria-hidden><span>Add to {dropFolder}</span></div>}
      </div>
      <Asks />
      {moving && (
        <ConfirmDialog title={`Move ${plural(moving.ids.length, "file")} to ${moving.name}?`} confirm={`Move ${plural(moving.ids.length, "file")}`} list={moving.ids.map((id) => v.fileById.get(id)?.name ?? "A file")} onClose={() => setMoving(null)} onConfirm={() => { setMoving(null); moveNow(moving); }}>
          <p>They move for everyone.</p>
        </ConfirmDialog>
      )}
      {bringBack && <BringBack names={bringBack.names} answer={(yes) => { bringBack.answer(yes); setBringBack(null); }} />}
      {active && !asked && v.vaultsState === "ready" && <FirstRun v={v} onDone={() => setAsked(true)} />}
      <span className="nx-sr" role="status">{why && rows ? why : ""}</span>
    </BrowserContext.Provider>
  );
}

const isMac = KEYS.trash === "Mod+Backspace";

function NoFolder({ v }: { v: VaultServices }) {
  return (
    <div className="nx-vault-held">
      <span>No Helios folder on this computer, so the files are a list only.</span>
      <PickFolder v={v} label="Choose folder..." />
    </div>
  );
}

function PickFolder({ v, label }: { v: VaultServices; label: string }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <Command onClick={() => void (async () => {
        try {
          const p = await openDirDialog({ directory: true, multiple: false });
          if (typeof p === "string") v.setRoot(p);
        } catch (e) {
          setErr(e instanceof Error ? e.message : String(e));
        }
      })()}>{label}</Command>
      {err && <span className="nx-danger">{err}</span>}
    </>
  );
}

/** Dropped names that stand in Deleted: adding one brings its row back for everyone, with the version it had. */
interface MoveAsked { ids: string[]; to: FolderId | null; name: string; vaultId: string }

function BringBack({ names, answer }: { names: readonly string[]; answer: (yes: boolean) => void }) {
  return (
    <ConfirmDialog title={names.length === 1 ? `Bring ${names[0]} back?` : `Bring ${names.length} files back?`} confirm={names.length === 1 ? "Bring it back" : "Bring them back"} destructive list={names.length > 1 ? [...names] : undefined} onClose={() => answer(false)} onConfirm={() => answer(true)}>
      <p>{names.length === 1 ? "It stands in Deleted. It comes back for everyone, with the version it had, and the one you dropped is an edit of it." : "They stand in Deleted. They come back for everyone, with the versions they had, and the ones you dropped are edits of them."}</p>
    </ConfirmDialog>
  );
}

function DropResults({ drop }: { drop: ReturnType<typeof useVaultDropImport> }) {
  const bad = drop.results.filter((r) => !r.ok);
  const old = drop.results.filter((r) => r.ok && r.existing);
  const ok = drop.results.length - bad.length - old.length;
  return (
    <div className="nx-vault-drop" role="status">
      <span>{drop.importing ? `Adding ${drop.results.length} of ${drop.total}` : bad.length ? `Added ${ok}. ${plural(bad.length, "file")} did not go.` : ok ? `Added ${plural(ok, "file")}. Only you see them until you check them in.` : "Nothing new was added."}</span>
      {old.length > 0 && <ul className="nx-scroll">{old.slice(0, 30).map((r) => <li key={r.name}>{backText({ name: r.name, num: r.existing!.versionNum, same: r.existing!.same, was: true, mine: r.mine === true })}</li>)}</ul>}
      {bad.length > 0 && <ul className="nx-scroll">{bad.slice(0, 30).map((r) => <li key={r.name}><span className="nx-cut">{r.name}</span> <span className="nx-q nx-cut">{(r.error ?? "").replace(/\s*[\u2013\u2014]\s*/g, ", ")}</span></li>)}</ul>}
      {!drop.importing && <Command onClick={drop.clearResults}>Dismiss</Command>}
    </div>
  );
}

/** Days of check-ins worth a strip: fewer say less than the room they take. */
const DAYS_MIN = 4;

/**
 * A note leaves when what it says is over: another verb began, the server that
 * failed answers again, or its action is not possible anymore.
 */
/** What was about something that is over goes, held notes too. An Undo stays, on top or held under a sentence. */
export function clearButUndo(n: NoteSpec | null, clear: (which?: NotePart) => void): void {
  if (!n || n.action) return;
  if (n.under?.action) clear("top");
  else clear();
}

export function useNoteLife(n: NoteSpec | null, clear: (which?: NotePart) => void, v: VaultServices) {
  const cur = useRef(n);
  cur.current = n;
  const off = serverWhy(v) !== null;
  useEffect(() => {
    if (off) return;
    // Held under a plain sentence or on top: either way it is not so anymore.
    if (cur.current?.under?.server) clear("under");
    if (cur.current?.server) clear("top");
  }, [off, clear]);
  useEffect(() => {
    if (n?.still && !n.still()) clear("top");
    if (n?.under?.still && !n.under.still()) clear("under");
  }, [n, v.states, clear]);
  useEffect(() => {
    const count = () => jobsStore.get().runs.filter((r) => r.phase !== "done").length + [...jobsStore.get().files.values()].filter((f) => f.phase !== "failed").length;
    let was = count();
    return jobsStore.subscribe(() => {
      const now = count();
      if (now > was) clearButUndo(cur.current, clear);
      was = now;
    });
  }, [clear]);
}

/** In a folder that is left out: that it is, why, and the way to have it. */
function LeftBar({ folder, files }: { folder: string | null; files: readonly VaultFile[] }) {
  const b = useBrowser();
  const why = leftFolderWhy(b.v, folder);
  if (!why || !folder) return null;
  const gets = getsOf(b, files, b.v.folderById.get(folder)?.name ?? null, 20, true);
  return (
    <div className="nx-vault-held" data-t="left-out">
      <span className="nx-vault-leftline"><Mark name="leftout" title="" /><span><b className="nx-b5">Not synced.</b> {why} Newer versions come when you get them.</span></span>
      {gets.act && <Command why={gets.act.why} testId="left-out-get" onClick={gets.act.run}>{gets.act.label}</Command>}
    </div>
  );
}

/** An empty list names what is hiding the rest, or the one thing to do. */
function emptyOf({ v, place, filter, props, below, onBelow, onSearch, onAll, go, canEdit, newFolder }: { v: VaultServices; place: VaultPlace; filter: string; props: "read" | "reading" | "failed"; below: number; onBelow: () => void; onSearch: () => void; onAll: () => void; go: (m: "vault", p?: unknown) => void; canEdit: boolean; newFolder: () => void }): ReactNode {
  if (filter) {
    return (
      <Empty
        action={
          <span className="nx-actions">
            {below > 0 && <Button onClick={onBelow} testId="filter-below">Look in subfolders, {below.toLocaleString("en-US")} match</Button>}
            <Button onClick={onSearch}>Search {v.vault?.name ?? "everything"}</Button>
            <Button onClick={onAll}>Show all</Button>
          </span>
        }
      >
        <>Nothing {place.kind === "folder" ? "in this folder" : "here"} matches {filter}.{props === "read" ? "" : props === "failed" ? " SolidWorks properties could not be read, so only names and notes were looked at." : " SolidWorks properties are still being read."}</>
      </Empty>
    );
  }
  switch (place.kind) {
    case "yours":
      return v.locks === null ? <Empty>Asking the vault who has what.</Empty> : <Empty>Nothing checked out.</Empty>;
    case "newer":
      return v.localFiles === null ? <Empty>{v.vaultPath ? "Still reading the folder on this computer." : "No Helios folder on this computer, so nothing here can be older."}</Empty> : <Empty>Everything here is the newest.</Empty>;
    case "differs":
      return v.localFiles === null ? <Empty>{v.vaultPath ? "Still reading the folder on this computer." : "No Helios folder on this computer."}</Empty> : <Empty>Nothing here needs you.</Empty>;
    case "recent":
      return <Empty>Nothing was checked in for {RECENT_DAYS} days.</Empty>;
    default: {
      const whole = v.files?.length === 0 && v.folders?.length === 0;
      if (!whole) return <Empty note={canEdit ? "Drop files here to add them." : undefined}>Nothing in this folder.</Empty>;
      return (
        <Empty
          note={canEdit ? "Drop files here, or save them in the folder from SolidWorks." : "Somebody with a role that can change it adds the first files."}
          action={!v.root ? <Button onClick={() => go("vault", { kind: "settings" })}>Choose folder...</Button> : canEdit ? <Button onClick={newFolder}>New folder...</Button> : undefined}
        >
          {v.vault?.name ?? "This vault"} is empty.
        </Empty>
      );
    }
  }
}

