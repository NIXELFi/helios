import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IconBook, IconFileText, IconFolder, IconFolderOpen, IconHome, IconNotes, IconPin, IconPinnedOff, IconRefresh, IconShare2 } from "@tabler/icons-react";
import { useAttachments } from "../../modules/amethyst/data/useAttachments";
import type { KbNote } from "../../modules/amethyst/types";
import { Button, Empty, ErrorBlock, LoadingRows, NoteBar, SplitPane, SubteamGlyph, ToolButton, WORDS, cx, dateText, useMedia, useNote, useStored, type DataListHandle, type MenuItem } from "../kit";
import { ModuleBar, ModulePlaces, Place, PlaceHead, useCommands, useModuleKeys, useModulePlace, useShell } from "../shell";
import { teamCode } from "../system/teams";
import { NoteGlyph } from "./Figure";
import { GraphPage, GraphSide } from "./GraphPage";
import { Home, HomeSide } from "./Home";
import { ListPage } from "./ListPage";
import { NotePage, NoteSide } from "./NotePage";
import { NO_SEARCH, Side, searching, type NoteSearch } from "./Side";
import { rememberRead, togglePin, useMemory, useNotes } from "./store";
import { pathOf, shortRoot } from "./words";
import "./notes.css";
import { readSearch, writeSearch } from "./kept";

type NPlace = { home: true } | { note: string; heading?: string; find?: string } | { list: string } | { graph: string | null };
const HOME: NPlace = { home: true };

export function View() {
  const n = useNotes();
  const att = useAttachments(n.vault);
  const { openSearch } = useShell();
  const [place, go, cold] = useModulePlace<NPlace>("amethyst", HOME);
  // The last search is there again next time, for this notes folder.
  const [search, setSearch] = useState<NoteSearch>(() => readSearch(n.root));
  const searchRoot = useRef(n.root);
  useEffect(() => {
    if (searchRoot.current === n.root) writeSearch(n.root, search);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  const [details, setDetails] = useStored<boolean>("helios.next.notes.details", true);
  const [spy, setSpy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const wide = useMedia("(min-width: 1180px)");
  const roomy = useMedia("(min-width: 960px)");
  const note = useNote();
  const list = useRef<DataListHandle>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const { recent, pins } = useMemory(n.root);
  const { vault, index } = n;

  const byId = useCallback((id: string | null): KbNote | null => {
    const hit = id && vault ? vault.resolve.get(id.toLowerCase()) : undefined;
    return hit && id && hit.id.toLowerCase() === id.toLowerCase() ? hit : null;
  }, [vault]);
  const current = "note" in place ? byId(place.note) : null;
  const inGraph = "graph" in place;
  const graphNote = inGraph ? byId(place.graph) : null;
  const dir = "list" in place ? place.list : null;

  const read = useCallback((id: string, heading?: string, find?: string) => {
    note.clear();
    go({ note: id, heading, find });
  }, [go, note]);
  useEffect(() => {
    if (current && !cold) rememberRead(n.root, current.id);
  }, [current, cold, n.root]);
  // Another folder: what was open there is not here.
  const rootWas = useRef(n.root);
  useEffect(() => {
    if (rootWas.current === n.root) return;
    rootWas.current = n.root;
    searchRoot.current = n.root;
    setSearch(readSearch(n.root));
    go(HOME, { replace: true });
  }, [n.root, go]);

  const pickFolder = useCallback(() => {
    n.pick().catch((e: unknown) => note.show({ text: `The folder was not chosen. ${e instanceof Error ? e.message : String(e)}`, tone: "error" }));
  }, [n, note]);
  const reveal = useCallback((x: KbNote) => {
    invoke("reveal_in_explorer", { path: x.path }).catch((e: unknown) => note.show({ text: `It could not be shown. ${e instanceof Error ? e.message : String(e)}`, tone: "error" }));
  }, [note]);
  const menuOf = useCallback((x: KbNote): MenuItem[] => [
    { label: "Read", keys: "Enter", run: () => read(x.id) },
    { label: "Show in the graph", run: () => go({ graph: x.id }) },
    "-",
    { label: pins.includes(x.id) ? "Unpin" : "Pin to the sidebar", run: () => togglePin(n.root, x.id) },
    { label: "Copy link to it", run: () => void navigator.clipboard.writeText(`[[${x.id}]]`).then(() => note.show({ text: `Copied [[${x.id}]].` })).catch(() => note.show({ text: "The clipboard did not take it.", tone: "error" })) },
    { label: WORDS.show, run: () => reveal(x) },
  ], [read, go, pins, n.root, note, reveal]);

  const tops = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of vault?.notes ?? []) {
      const top = x.dir.split("/")[0];
      if (top) m.set(top, (m.get(top) ?? 0) + 1);
    }
    // Cars first, the newest on top; then the rest by name.
    const car = (t: string) => /\d/.test(t);
    return [...m.entries()].sort(([a], [b]) => (car(a) !== car(b) ? (car(a) ? -1 : 1) : car(a) ? b.localeCompare(a, undefined, { numeric: true }) : a.localeCompare(b)));
  }, [vault]);
  const pinned = pins.map(byId).filter((x): x is KbNote => !!x);
  const on = searching(search);

  useModuleKeys({
    "Mod+O": [() => openSearch(), { inFields: true }],
    "Mod+Shift+F": [() => document.querySelector<HTMLInputElement>(".nx-bar .nx-flt input")?.focus(), { inFields: true }],
    "Mod+1": () => (inGraph && place.graph ? read(place.graph) : inGraph ? go(HOME) : false),
    "Mod+2": () => (inGraph ? false : go({ graph: current?.id ?? null })),
    "Mod+R": () => n.reload(),
    F5: () => n.reload(),
  });
  useCommands(
    () => [
      { id: "amethyst.folder", title: n.root ? "Choose another notes folder..." : "Choose the notes folder...", module: "amethyst", icon: IconFolderOpen, run: pickFolder },
      n.root !== null && { id: "amethyst.reload", title: "Read the notes again", module: "amethyst", icon: IconRefresh, run: n.reload },
      vault && { id: "amethyst.graph", title: "Graph of notes", module: "amethyst", icon: IconShare2, run: () => go({ graph: current?.id ?? null }) },
      current && { id: "amethyst.pin", title: pins.includes(current.id) ? "Unpin this note" : "Pin this note", fact: current.title, module: "amethyst", icon: IconPin, run: () => togglePin(n.root, current.id) },
    ],
    [n.root, vault, current, pins],
  );

  const folderMenu = (): MenuItem[] => [
    { head: n.root ?? "" },
    { label: "Choose another folder...", run: pickFolder },
    { label: "Read it again", run: n.reload },
    { label: WORDS.show, run: () => n.root && void invoke("reveal_in_explorer", { path: n.root }).catch(() => {}) },
    "-",
    { label: "Forget this folder", run: () => { const was = n.root; n.clear(); note.show({ text: "Forgotten. The files stay where they are.", action: was ? { label: "Choose again...", run: pickFolder } : undefined }); } },
  ];

  const title = current ? current.title : inGraph ? "Graph" : dir !== null ? (dir ? (dir.split("/").pop() ?? dir) : "All notes") : "Amethyst";
  const sub = !n.root ? undefined : n.error && n.readAt ? `From ${dateText(n.readAt, { time: true })}` : current ? pathOf(current.dir) || undefined : inGraph ? (graphNote?.title ?? undefined) : shortRoot(n.root);
  // The picture says where notes belong: the list of folders steps aside for it, and comes back for a search.
  const showSide = wide && !!vault && !!index && !(inGraph && !on);
  const pickedNote = dir !== null ? byId(picked) : null;
  const showDetails = details && roomy && !!vault && (dir === null || !!pickedNote);
  const find = "note" in place ? (place.find ?? null) : null;
  const openNote = (id: string, f?: string) => read(id, undefined, f);

  const main = () => {
    if (!n.root) return <Choose onPick={pickFolder} />;
    if (!vault)
      return n.error ? (
        <div className="nx-nt-center">
          <ErrorBlock detail={n.error} onRetry={n.reload} busy={n.loading}>{shortRoot(n.root)} cannot be read. It may have moved, or its drive is away.</ErrorBlock>
          <div className="nx-actions nx-nt-errmore"><Button onClick={pickFolder}>Choose another folder...</Button></div>
        </div>
      ) : (
        <LoadingRows rows={10} label={`Reading ${shortRoot(n.root)}`} />
      );
    if (vault.notes.length === 0) return <Empty action={<Button onClick={pickFolder}>Choose another folder...</Button>} note={shortRoot(n.root)}>There are no notes in this folder. Notes are Markdown files.</Empty>;
    if (inGraph) return <GraphPage vault={vault} active={graphNote?.id ?? null} onPick={(id) => go({ graph: id }, { replace: true })} onRead={(id) => read(id)} onClear={() => go({ graph: null }, { replace: true })} />;
    if (dir !== null) return <ListPage key={dir} vault={vault} dir={dir} filter={search.text} onOpen={(id) => read(id)} onSelect={setPicked} menu={menuOf} />;
    if ("note" in place && !current) return <Empty action={<Button onClick={() => go(HOME)}>Go to Home</Button>}>{place.note.split("/").pop()} is not in the folder any more.</Empty>;
    if (current)
      return (
        <NotePage
          note={current} vault={vault} att={att} heading={("note" in place && place.heading) || null} find={find} scrollRef={scroll}
          onClearFind={() => go({ note: current.id }, { replace: true })}
          onRead={(id, h) => read(id, h)}
          onMissing={(t) => note.show({ text: `No note named ${t}.` })}
          onHeading={setSpy}
        />
      );
    return (
      <Home
        vault={vault} att={att} recent={recent} onRead={(id) => read(id)} onGraph={() => go({ graph: null })}
        onFind={(car, team) => setSearch({ ...NO_SEARCH, facets: { car, subteam: team, type: "" } })}
        onType={(type) => setSearch({ ...NO_SEARCH, facets: { car: "", subteam: "", type } })}
      />
    );
  };
  const right = () => {
    if (!vault || vault.notes.length === 0) return null;
    if (dir !== null) return <GraphSide note={pickedNote} vault={vault} att={att} onPick={(id) => read(id)} onRead={(id) => read(id)} />;
    if (inGraph) return <GraphSide note={graphNote} vault={vault} att={att} onPick={(id) => go({ graph: id }, { replace: true })} onRead={(id) => read(id)} />;
    if (current)
      return (
        <NoteSide
          note={current} vault={vault} heading={spy} onRead={(id) => read(id)}
          onHeading={(slug) => scroll.current?.querySelector(`[id="${CSS.escape(slug)}"]`)?.scrollIntoView({ block: "start" })}
          onTag={(t) => setSearch({ ...NO_SEARCH, text: t })}
          onFacet={(k, v) => setSearch({ ...NO_SEARCH, facets: { ...NO_SEARCH.facets, [k]: v } })}
          reveal={WORDS.show} onReveal={() => reveal(current)}
        />
      );
    if ("home" in place) return <HomeSide vault={vault} onRead={(id) => read(id)} />;
    return null;
  };
  const side = right();
  const body = (
    <div className={cx("nx-nt-body", showDetails && side && "nx-nt-withside")}>
      <div className="nx-nt-main">
        {main()}
        {n.error && vault && <NoteBar note={{ text: `The folder could not be read again. Showing it as it was. ${n.error}`, tone: "error", action: { label: "Try again", run: n.reload, keep: true, busy: n.loading } }} onClear={n.reload} />}
        <NoteBar note={note.note} onClear={note.clear} />
      </div>
      {showDetails && side}
    </div>
  );
  // Without room for the tree, searching still needs its list.
  const listOver = !showSide && on && dir === null && !!vault && !!index;
  const left = vault && index ? (
    <Side vault={vault} index={index} search={search} onSearch={setSearch} active={current?.id ?? graphNote?.id ?? null} listRef={list} menu={menuOf} onList={(d) => go({ list: d })}
      onOpen={(id, f) => { read(id, undefined, f); if (listOver) setSearch(NO_SEARCH); }}
      onPick={(id, f) => (listOver ? undefined : inGraph ? go({ graph: id }, { replace: true }) : id === current?.id && (f ?? null) === find ? undefined : "note" in place ? go({ note: id, find: f }, { replace: on }) : openNote(id, f))} />
  ) : null;

  return (
    <>
      <ModuleBar
        title={title}
        sub={sub}
        titleMenu={n.root ? (current ? () => [{ label: "Home", run: () => go(HOME) }, ...current.dir.split("/").filter(Boolean).map((_, i, all) => { const d = all.slice(0, i + 1).join("/"); return { label: d.split("/").pop()!, run: () => go({ list: d }) }; }), "-", ...folderMenu()] : folderMenu) : undefined}
        views={vault && vault.notes.length > 0 ? { label: "View", value: inGraph ? "graph" : "read", items: [{ id: "read", label: "Read", icon: IconBook, keys: "Mod+1" }, { id: "graph", label: "Graph", icon: IconShare2, keys: "Mod+2" }], onChange: (v: "read" | "graph") => (v === "graph" ? go({ graph: current?.id ?? (dir !== null ? picked : null) }) : inGraph && place.graph ? read(place.graph) : go(HOME)) } : undefined}
        commands={current ? <ToolButton icon={pins.includes(current.id) ? IconPinnedOff : IconPin} label={pins.includes(current.id) ? "Unpin this note" : "Pin this note"} on={pins.includes(current.id)} onClick={() => togglePin(n.root, current.id)} /> : undefined}
        filter={vault && vault.notes.length > 0 ? { value: search.text, onChange: (text) => setSearch((s) => ({ ...s, text })), placeholder: dir !== null ? "Filter" : "Search notes", onLeave: () => list.current?.focus() } : undefined}
        inspector={vault && roomy && (dir === null || pickedNote) ? { shown: details, onChange: setDetails } : undefined}
      />
      <ModulePlaces label="Amethyst">
        <Place label="Home" icon={IconHome} current={"home" in place} onOpen={() => go(HOME)} menu={n.root ? folderMenu : undefined} why={n.root ? null : "Choose the folder first"} />
        {vault && vault.notes.length > 0 && <Place label="All notes" icon={IconNotes} count={vault.notes.length} current={dir === ""} onOpen={() => go({ list: "" })} />}
        {/* One list of folders: the tree beside the page, or these when there is no room for it. */}
        {!showSide && !(wide && inGraph) && tops.map(([t, c]) => <Place key={t} label={t} icon={teamCode(t) ? undefined : IconFolder} lead={teamCode(t) ? <SubteamGlyph code={teamCode(t)} /> : undefined} count={c} current={dir === t} onOpen={() => go({ list: t })} />)}
        {pinned.length > 0 && <PlaceHead>Pinned</PlaceHead>}
        {pinned.map((x) => <Place key={x.id} label={x.title} lead={<NoteGlyph note={x} />} current={current?.id === x.id} onOpen={() => read(x.id)} menu={() => menuOf(x)} />)}
        {!wide && recent.length > 0 && vault && <PlaceHead>Read lately</PlaceHead>}
        {!wide && vault && recent.slice(0, 5).map(byId).map((x) => x && !pins.includes(x.id) && <Place key={`r${x.id}`} label={x.title} icon={IconFileText} current={current?.id === x.id} onOpen={() => read(x.id)} />)}
      </ModulePlaces>
      <div className="nx-nt">
        {showSide ? (
          <SplitPane id="notes.side" axis="x" fixed="first" initial={264} min={200} max={420} label="Notes">
            {left}
            {body}
          </SplitPane>
        ) : listOver ? (
          left
        ) : (
          body
        )}
      </div>
    </>
  );
}

function Choose({ onPick }: { onPick: () => void }) {
  return (
    <div className="nx-nt-choose">
      <Shelf />
      <p>Choose the folder the team's notes are in. Helios reads Markdown and figures from it and never writes to it.</p>
      <Button kind="filled" icon={IconFolderOpen} onClick={onPick}>Choose folder...</Button>
    </div>
  );
}

/** Notes on a shelf, in a few lines. */
function Shelf() {
  return (
    <svg width="232" height="112" viewBox="0 0 232 112" fill="none" stroke="var(--nx-glyph)" strokeWidth="1.5" aria-hidden>
      <path d="M8 98h216" stroke="var(--nx-edge)" />
      <path d="M34 98V30h18v68M52 98V22h22v76M74 98V38h14v60M96 98l14-66 17 4-14 62M138 98V26h24v72M162 98V44h16v54M178 98V34h20v64" fill="var(--nx-stage-flat)" strokeLinejoin="round" />
      <path d="M57 34h12M57 40h8M143 40h14M143 46h9M183 46h10" />
      <circle cx="43" cy="86" r="3" /><circle cx="150" cy="86" r="3.5" /><circle cx="188" cy="86" r="3" />
    </svg>
  );
}
