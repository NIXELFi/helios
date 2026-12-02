import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconDots } from "@tabler/icons-react";
import {
  Button, DataList, Empty, ErrorBlock, Facts, Inspector, LoadingRows, Mark, NO_SELECTION, NoteBar, PaneEdge, PictureGrid, Section, SubteamGlyph, ToolButton, coldSelection, dateText, handSelection, only, openMenu, plural, staleText, onRowPress, useMedia, useNote, usePaneSize, useStored,
  type Column, type DataListHandle, type ListGroup, type MenuItem,
} from "../kit";
import { ModuleBar, useModuleKeys, useModuleActive, useShell } from "../shell";
import { PluginArt } from "./art";
import { ConsentSheet, Permissions, RemoveDialog } from "./Consent";
import { browseGroups, factLine, isHere, say, type Item } from "./model";
import { useSticky } from "./sticky";
import { useItems, useMarket, useSessions } from "./store";

export function Browse({ on, list, selected, cold, myTeams, onSelect, onList, onRun }: { on: boolean; list: string; selected: string | null; cold: boolean; myTeams: ReadonlySet<string>; onSelect: (id: string) => void; onList: (l: string) => void; onRun: (id: string) => void }) {
  const m = useMarket();
  const { s } = useShell();
  const active = useModuleActive();
  const items = useItems();
  const [q, setQ] = useState("");
  const [details, setDetails] = useStored("helios.next.market.details", true);
  const [consent, setConsent] = useState<Item | null>(null);
  const [removing, setRemoving] = useState<Item | null>(null);
  const note = useNote();
  const grid = useRef<DataListHandle>(null);
  const under = useMedia("(max-width: 1099px)");
  const big = useMedia("(min-width: 1800px)");
  const small = useMedia("(max-width: 1300px)");
  const wide = big ? 440 : small ? 304 : 368;
  const [paneW, setPaneW] = usePaneSize("market.details", wide, 272, 560);
  const [paneH, setPaneH] = usePaneSize("market.detailsH", 280, 180, 520);

  useEffect(() => setQ(""), [list]);
  const g = useMemo(() => browseGroups(items, list, q, myTeams), [items, list, q, myTeams]);
  const groups = useMemo<ListGroup<Item>[]>(() => [
    ...(g.here.length ? [{ id: "here", title: "On this computer", count: g.here.length, items: g.here }] : []),
    ...(g.rest.length ? [{ id: "rest", title: "Not here yet", count: g.rest.length, items: g.rest }] : []),
  ], [g]);
  const shown = useMemo(() => [...g.here, ...g.rest], [g]);
  const failed = !!m && !m.loaded && !!m.error && !m.loading;
  const reading = (!m && !!s.user) || (!!m && !m.loaded && !failed);
  const stuck = useSticky(selected, useMemo(() => shown.map((i) => i.id), [shown]), !reading);
  const one = reading && !selected ? null : (shown.find((i) => i.id === stuck) ?? null);
  const selection = one ? (cold || one.id !== selected ? coldSelection(one.id) : handSelection(one.id)) : NO_SELECTION;

  const focus = useCallback(() => grid.current?.focus(), []);
  useEffect(() => {
    if (on && active && (!document.activeElement || document.activeElement === document.body)) requestAnimationFrame(focus);
  }, [on, active, focus]);
  useModuleKeys({ "Mod+R": () => (on && m ? m.refetch() : false), F5: () => (on && m ? m.refetch() : false) });

  const removePreview = (i: Item) => setRemoving(i);
  const menu = (i: Item): MenuItem[] => [
    isHere(i) ? { label: "Open", run: () => onRun(i.id) } : { label: `Install ${i.version}...`, why: m ? null : "Sign in to install it.", run: () => setConsent(i) },
    i.update ? { label: `Update to ${i.version}...`, run: () => setConsent(i) } : null,
    i.plugin && isHere(i) && i.hasApproved && !i.update && !i.preview && i.installedStatus !== "yanked" ? { label: "Install again...", run: () => setConsent(i) } : null,
    "-",
    i.bundled ? null : i.preview ? { label: "Remove the preview...", run: () => removePreview(i) } : isHere(i) ? { label: "Remove...", run: () => setRemoving(i) } : null,
    { label: "Copy name", run: () => void navigator.clipboard?.writeText(i.name).catch(() => {}) },
  ];
  const acts = { menu, install: setConsent, remove: setRemoving, removePreview, run: onRun };

  const team = m?.teamById.get(list);
  const title = list === "here" ? "On this computer" : list === "newer" ? "Newer" : team ? team.name : "Market";
  const sub = reading ? undefined : failed && list === "all" ? "Only what is on this computer" : [q.trim() ? `${shown.length} of ${browseGroups(items, list, "", myTeams).here.length + browseGroups(items, list, "", myTeams).rest.length}, filtered by ${q.trim()}` : plural(shown.length, "plugin"), m?.error && m.loaded ? staleText(m.loadedAt) : ""].filter(Boolean).join(", ");
  const updates = items.filter((i) => i.update);
  const empty = reading ? <LoadingRows rows={6} label="Reading the plugins" /> : <Empty action={<Button onClick={() => (q ? setQ("") : onList("all"))}>Show all plugins</Button>}>{q ? `Nothing named ${q.trim()}.` : list === "newer" ? "Everything here is up to date." : list === "here" ? "No plugin is on this computer." : team ? `Nothing from ${team.name} yet.` : "No plugins yet."}</Empty>;

  return (
    <>
      {on && <ModuleBar title={title} sub={sub} filter={{ value: q, onChange: setQ, placeholder: "Filter plugins", onLeave: focus }} inspector={{ shown: details, onChange: setDetails }} titleMenu={() => [{ label: "All plugins", run: () => onList("all") }, { label: "On this computer", run: () => onList("here") }, ...(updates.length ? [{ label: `Newer, ${updates.length}`, run: () => onList("newer") }] : [])]} />}
      <div className="nx-store" hidden={!on}>
        <div className="nx-store-g" style={details && one ? (under ? { gridTemplateRows: `minmax(0,1fr) ${paneH}px` } : { gridTemplateColumns: `minmax(0,1fr) ${paneW}px` }) : undefined}>
          <div className="nx-store-main">
            {!s.user && <div className="nx-store-line"><span className="nx-cut">These come with Helios. The team's plugins need an account.</span><Button small onClick={() => s.setAuthModalOpen(true)}>Sign in</Button></div>}
            {failed && <div className="nx-store-line nx-store-bad" role="alert"><span className="nx-cut">The team's plugins did not load. {say(m!.error)} What is on this computer still opens.</span><Button small busy={m!.loading} onClick={m!.refetch}>Try again</Button></div>}
            {m?.loaded && m.error && <div className="nx-store-line" role="status"><span className="nx-cut nx-q">{say(m.error)} The list is {staleText(m.loadedAt).toLowerCase()}.</span><Button small busy={m.loading} onClick={m.refetch}>Try again</Button></div>}
            <div className="nx-store-fill" onClick={onRowPress(() => setDetails(true))}>
              {/* A shelf of a few reads better as sentences; a full one as pictures. */}
              {items.length < 11 ? (
                <DataList<Item>
                  ref={grid} label="Plugins" groups={groups} getId={(i) => i.id} getLabel={(i) => i.name} describe={factLine} head={false} rowHeight={84} pad={8} multi={false} columns={ROWS}
                  selection={selection} onSelect={(x) => { const id = only(x); if (id) onSelect(id); }} onOpen={(i) => (isHere(i) ? onRun(i.id) : m ? setConsent(i) : undefined)} menu={menu} empty={empty}
                />
              ) : (
              <PictureGrid<Item>
                ref={grid} label="Plugins" groups={groups} getId={(i) => i.id} getLabel={(i) => i.name} describe={factLine} size={108}
                picture={(i) => <span className="nx-store-tile"><PluginArt item={i} size={44} />{i.update && <span className="nx-ov nx-ovl"><Mark name="newer" title={`${i.version} is out`} /></span>}</span>}
                caption={(i) => <><span className="nx-gname"><span>{i.name}</span></span><span className="nx-q nx-s12 nx-cut nx-store-fact">{factLine(i)}</span></>}
                selection={selection} onSelect={(x) => { const id = only(x); if (id) onSelect(id); }} onOpen={(i) => (isHere(i) ? onRun(i.id) : m ? setConsent(i) : undefined)} menu={menu}
                empty={empty}
              />)}
              {reading && shown.length > 0 && <div className="nx-store-reading nx-q" role="status">Reading the team's plugins</div>}
            </div>
            {(!details || !one || under) && <NoteBar note={note.note} onClear={note.clear} />}
          </div>
          {details && one && (
            <div className="nx-store-side">
              {under ? <PaneEdge side="top" value={paneH} onChange={setPaneH} min={180} max={520} label="Details height" reset={280} /> : <PaneEdge side="start" value={paneW} onChange={setPaneW} min={272} max={560} label="Details width" reset={wide} />}
              <PluginPane key={one.id} i={one} hand={selection.hand} acts={acts} foot={under ? null : <NoteBar note={note.note} onClear={note.clear} />} signedIn={!!m} />
            </div>
          )}
        </div>
      </div>
      {consent && <ConsentSheet item={consent} onClose={() => setConsent(null)} onDone={() => note.show({ text: `${consent.name} ${consent.version} is on this computer.`, action: { label: "Open", run: () => onRun(consent.id) } })} />}
      {removing && <RemoveDialog item={removing} onClose={() => setRemoving(null)} onDone={() => note.show({ text: `${removing.name} is removed.` })} />}
    </>
  );
}

const ROWS: Column<Item>[] = [
  {
    id: "p", head: "", width: "flex", min: 200,
    cell: (i) => (
      <span className="nx-store-row">
        <span className="nx-store-rowpic"><PluginArt item={i} size={26} /></span>
        <span className="nx-store-rowt"><span className="nx-b6 nx-cut">{i.name}</span>{i.about && <span className="nx-store-say">{i.about}</span>}<span className="nx-q nx-s12 nx-cut">{[i.team, i.suggested && !isHere(i) ? "suggested" : ""].filter(Boolean).join(", ")}</span></span>
      </span>
    ),
  },
  { id: "v", head: "", width: 220, winWidth: 264, align: "end", hideBelow: 520, cell: (i) => <span className={i.update ? "nx-b5 nx-store-rowv" : "nx-q"}>{i.update && <Mark name="newer" />}{i.preview ? `Preview ${i.installed}` : i.update ? `${i.version} is out, you have ${i.installed}` : i.installedStatus === "yanked" ? "Pulled, your copy works" : i.bundled ? "Comes with Helios" : isHere(i) ? `${i.installed}` : `${i.version}`}</span> },
];

interface Acts {
  menu: (i: Item) => MenuItem[];
  install: (i: Item) => void;
  remove: (i: Item) => void;
  removePreview: (i: Item) => void;
  run: (id: string) => void;
}

function PluginPane({ i, hand, acts, foot, signedIn }: { i: Item; hand: boolean; acts: Acts; foot: React.ReactNode; signedIn: boolean }) {
  const { open } = useShell();
  const running = useSessions().find((x) => x.id === i.id);
  const here = isHere(i);
  return (
    <Inspector label={i.name} foot={foot}>
      <div className="nx-store-stage"><PluginArt item={i} size={72} /></div>
      <div className="nx-sec nx-store-head">
        <h2 className="nx-h-obj nx-seltext">{i.name}</h2>
        <p className="nx-q">{i.bundled ? `Comes with Helios${i.version ? `, ${i.version}` : ""}` : i.preview ? `${i.installed}, a preview you are reviewing` : here ? `${i.installed} on this computer` : `${i.version}, not on this computer`}{running?.state === "running" ? ". Running" : ""}</p>
        <div className="nx-actions nx-store-acts">
          {/* Nothing is armed by a selection nobody made. */}
          {here ? <Button kind={hand ? "filled" : "plain"} onClick={() => acts.run(i.id)} testId="plugin-open">{running?.state === "running" ? "Go to it" : "Open"}</Button> : <Button kind={hand ? "filled" : "plain"} why={signedIn ? null : "Sign in to install it."} onClick={() => acts.install(i)} testId="plugin-install">Install {i.version}...</Button>}
          {i.update && <Button onClick={() => acts.install(i)}>Update to {i.version}...</Button>}
          {i.preview && i.hasApproved && <Button onClick={() => acts.install(i)}>Install {i.version}...</Button>}
          {i.preview && <Button onClick={() => acts.removePreview(i)}>Remove the preview...</Button>}
          <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, acts.menu(i), { align: "end" })} />
        </div>
      </div>
      {i.installedStatus === "yanked" && <div className="nx-sec"><p>Its author pulled this version. Your copy keeps working; nobody can install it again.</p></div>}
      {i.preview && <div className="nx-sec"><p>Nobody else can install it until it is approved. What it saves is shared with the version people have.</p></div>}
      {i.bundled && <div className="nx-sec"><p className="nx-q">Runs in the same sandbox as any plugin.</p></div>}
      {i.about && <div className="nx-sec"><p className="nx-seltext nx-store-about">{i.about}</p></div>}
      <Section title="What it can do"><Permissions keys={i.permissions} detail />{i.permissions.length > 0 && <p className="nx-q nx-s12 nx-store-cannot">It cannot reach the network, the vault or other plugins.</p>}</Section>
      <Section title="About">
        <Facts rows={[
          ["From", i.bundled ? "Helios" : i.teamId ? <button type="button" className="nx-cmd" onClick={() => open("marketplace", { view: "browse", list: i.teamId! })}><SubteamGlyph code={i.code} />{i.team}</button> : i.team],
          ["Version", i.version && !i.preview ? i.version : null],
          ["Sent", i.publishedAt && i.hasApproved ? dateText(i.publishedAt) : null],
          ["Suggested", i.suggested ? `By ${i.team ?? "its subteam"}` : null],
          ["Id", i.id],
        ]} />
      </Section>
    </Inspector>
  );
}
