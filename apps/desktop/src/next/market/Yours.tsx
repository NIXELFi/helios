import { useEffect, useMemo, useRef, useState } from "react";
import { IconDots } from "@tabler/icons-react";
import { useUser } from "@helios/auth";
import { useMyPlugins, type MyPlugin, type MyVersion, type ReviewStatus } from "../../modules/marketplace/manage/useMyPlugins";
import type { HelpTopic } from "../../modules/marketplace/authoring/helpContent";
import {
  Button, Checkbox, Command, DataList, Empty, ErrorBlock, Facts, Inspector, LoadingRows, Mark, NO_SELECTION, NoteBar, PaneEdge, ReachLine, Section, SubteamGlyph, ToolButton, announce, coldSelection, dateText, handSelection, only, onRowPress, openMenu, plural, sizeText, useMedia, useNote, usePaneSize, useStored,
  type Column, type DataListHandle, type ListGroup, type MenuItem,
} from "../kit";
import { ModuleBar, useModuleKeys } from "../shell";
import { Permissions } from "./Consent";
import { STATE, plain, say } from "./model";
import { useSticky } from "./sticky";
import { marketStore, useMarket } from "./store";

interface Row {
  id: string;
  p: MyPlugin;
  v: MyVersion;
}

export function StateMark({ s }: { s: ReviewStatus }) {
  if (s === "approved") return <Mark name="check" title="Live" />;
  if (s === "pending") return <Mark name="late" title="In review" />;
  if (s === "rejected")
    return <svg className="nx-mk" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label="Sent back"><title>Sent back</title><path d="M5.4 2.4L2 5.8l3.4 3.4M2.4 5.8H9a3 3 0 0 1 0 6H6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <Mark name="nostore" title={STATE[s]} />;
}

export function nameOf(id: string, me: string | null): string {
  if (id === me) return "You";
  return marketStore.get()?.names.get(id) ?? "Someone else";
}

/** Every plugin this account can send, and where each version is. */
export function Yours({ on, selected, cold, onSelect, onSend, onHelp, onCount }: { on: boolean; selected: string | null; cold: boolean; onSelect: (id: string) => void; onSend: () => void; onHelp: (t: HelpTopic) => void; onCount: (n: number | null) => void }) {
  const m = useMarket()!;
  const me = useUser()?.id ?? null;
  const my = useMyPlugins();
  const note = useNote();
  const list = useRef<DataListHandle>(null);
  const [details, setDetails] = useStored("helios.next.market.details", true);
  const [line, setLine] = useState<{ kind: "withdraw" | "pull"; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [everLoaded, setEver] = useState(false);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const under = useMedia("(max-width: 1099px)");
  const small = useMedia("(max-width: 1300px)");
  const [paneW, setPaneW] = usePaneSize("market.details", small ? 304 : 368, 272, 560);
  useEffect(() => {
    if (!my.loading && !my.error) setEver(true);
  }, [my.loading, my.error]);
  useEffect(() => onCount(everLoaded ? my.plugins.length : null), [everLoaded, my.plugins.length, onCount]);
  // A publish or a decision elsewhere: read again.
  const first = useRef(m.token);
  const { refetch } = my;
  useEffect(() => {
    if (m.token !== first.current) {
      first.current = m.token;
      refetch();
    }
  }, [m.token, refetch]);
  useModuleKeys({ "Mod+R": () => (on ? refetch() : false), F5: () => (on ? refetch() : false) });

  const groups = useMemo<ListGroup<Row>[]>(() => my.plugins.map((p) => {
    const t = p.subteam ? m.teamById.get(p.subteam) : undefined;
    return { id: p.id, title: <span className="nx-store-gt">{t && <SubteamGlyph code={t.code} />}{p.name}{p.isRecommended && <span className="nx-q nx-store-sg">Suggested</span>}</span>, count: p.versions.length, collapsed: !!shut[p.id], items: p.versions.map((v) => ({ id: `${p.id}@${v.version}`, p, v })) };
  }), [my.plugins, m.teamById, shut]);
  const rows = useMemo(() => my.plugins.flatMap((p) => p.versions.map((v) => ({ id: `${p.id}@${v.version}`, p, v }))), [my.plugins]);
  const stuck = useSticky(selected, useMemo(() => rows.map((r) => r.id), [rows]));
  const one = rows.find((r) => r.id === stuck) ?? null;
  const columns = useMemo<Column<Row>[]>(() => [
    { id: "v", head: "Version", width: 92, cell: (r) => <span className="nx-num nx-b5">{r.v.version}</span> },
    { id: "s", head: "State", width: 116, winWidth: 128, cell: (r) => <span className="nx-mkt"><StateMark s={r.v.status} /><span className="nx-cut">{STATE[r.v.status] ?? r.v.status}</span></span> },
    { id: "n", head: "Note", width: "flex", min: 80, hideBelow: 520, cell: (r) => <span className="nx-cut nx-q">{r.v.reviewNotes ? plain(r.v.reviewNotes) : ""}</span> },
    { id: "b", head: "By", width: 96, winWidth: 108, hideBelow: 620, cell: (r) => <span className="nx-cut nx-q">{nameOf(r.v.publishedBy, me).split(" ").slice(0, 1)}</span> },
    { id: "z", head: "Size", width: 68, align: "end", hideBelow: 700, cell: (r) => <span className="nx-q">{sizeText(r.v.bundleBytes)}</span> },
    { id: "d", head: "Sent", width: 72, winWidth: 84, align: "end", cell: (r) => <span className="nx-q">{dateText(r.v.publishedAt, { column: true })}</span> },
  ], [me, m.names]);

  const reviewer = (p: MyPlugin) => m.can("marketplace.review", p.subteam);
  const manages = (r: Row) => reviewer(r.p) || r.v.publishedBy === me;
  const whyNot = (r: Row) => (manages(r) ? null : "Only who sent it, or a reviewer, changes it.");
  const menu = (r: Row): MenuItem[] => [
    r.v.status === "pending" ? { label: "Take it back...", why: whyNot(r), run: () => setLine({ kind: "withdraw", id: r.id }) } : null,
    r.v.status === "approved" ? { label: "Pull it...", why: whyNot(r), run: () => setLine({ kind: "pull", id: r.id }) } : null,
    { label: "Copy id", run: () => void navigator.clipboard?.writeText(`${r.p.id} ${r.v.version}`).catch(() => {}) },
  ];
  const go = async (r: Row, kind: "withdraw" | "pull", reason: string) => {
    setBusy(true);
    setError(null);
    try {
      if (kind === "withdraw") await my.withdraw(r.p.id, r.v.version);
      else await my.yank(r.p.id, r.v.version, reason);
      m.refetch();
      setLine(null);
      note.show({ text: kind === "withdraw" ? `${r.p.name} ${r.v.version} is withdrawn.` : `${r.p.name} ${r.v.version} is pulled.` });
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  const suggest = async (p: MyPlugin, v: boolean) => {
    try {
      await my.setRecommended(p.id, v);
      m.refetch();
      note.show({ text: v ? `${p.name} is suggested.` : `${p.name} is no longer suggested.`, action: { label: "Undo", run: () => void suggest(p, !v) } });
    } catch (e) {
      note.show({ text: `Not changed. ${say(e)}`, tone: "error" });
      announce("Not changed");
    }
  };
  const lineRow = line ? rows.find((r) => r.id === line.id) : null;
  const pane = one && details && (
    <Inspector label={`${one.p.name} ${one.v.version}`} foot={
      <>
        {line && lineRow && lineRow.id === one.id && (
          <ReachLine key={line.id + line.kind} commit={line.kind === "withdraw" ? "Take it back" : "Pull it"} busy={busy} error={error} onClose={() => { setLine(null); setError(null); }} onCommit={(t) => void go(lineRow, line.kind, t)}
            field={line.kind === "pull" ? { label: "Why, for reviewers", draftKey: `pull:${line.id}` } : undefined}>
            {line.kind === "withdraw" ? <><b className="nx-b6">{one.p.name} {one.v.version}</b> leaves the review. To try again, send a new number.</> : <><b className="nx-b6">{one.p.name} {one.v.version}</b> stops being offered. People who have it keep a working copy; nobody can install it again.</>}
          </ReachLine>
        )}
        <NoteBar note={note.note} onClear={note.clear} />
      </>
    }>
      <div className="nx-sec nx-store-head">
        <div className="nx-store-hrow"><h2 className="nx-h-obj nx-seltext">{one.p.name} {one.v.version}</h2><ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, menu(one), { align: "end" })} /></div>
        <p className="nx-mkt"><StateMark s={one.v.status} /><span>{one.v.status === "approved" ? (one.p.latestVersion === one.v.version ? "Live. What everyone is offered" : `Replaced by ${one.p.latestVersion ?? "a newer one"}`) : one.v.status === "pending" ? `In review since ${dateText(one.v.publishedAt)}` : STATE[one.v.status] ?? one.v.status}</span></p>
        <div className="nx-actions nx-store-acts">
          {one.v.status === "pending" && <Button why={whyNot(one)} onClick={() => setLine({ kind: "withdraw", id: one.id })}>Take it back...</Button>}
          {one.v.status === "approved" && <Button why={whyNot(one)} onClick={() => setLine({ kind: "pull", id: one.id })}>Pull it...</Button>}
          {(one.v.status === "rejected" || one.v.status === "withdrawn") && <Button onClick={onSend}>Send a new version...</Button>}
          {one.v.status === "rejected" && <Command onClick={() => onHelp("rejected")}>What to do now</Command>}
        </div>
      </div>
      {one.v.reviewNotes && <Section title={one.v.status === "rejected" ? "What the reviewer said" : "Reviewer's note"}><p className="nx-seltext nx-store-pre">{plain(one.v.reviewNotes)}</p>{one.v.reviewedAt && <p className="nx-q nx-s12">{dateText(one.v.reviewedAt, { time: true })}</p>}</Section>}
      {one.v.status === "pending" && <div className="nx-sec"><p className="nx-q">A reviewer reads it before anyone can install it. Nobody approves their own.</p></div>}
      <Section title="What it can do"><Permissions keys={one.v.permissions} /></Section>
      <Section title="Suggested">
        <Checkbox checked={one.p.isRecommended} onChange={(v) => void suggest(one.p, v)} why={my.pending === one.p.id ? "Saving." : !reviewer(one.p) ? "A reviewer suggests plugins." : !one.p.versions.some((v) => v.status === "approved") ? "Only a live plugin can be suggested." : null}>Suggest it to {one.p.subteam ? (m.teamById.get(one.p.subteam)?.name ?? "its subteam") : "everyone"}</Checkbox>
        <p className="nx-q nx-s12 nx-store-cannot">It moves up in everyone's Market.</p>
      </Section>
      <Section title="About"><Facts rows={[["Sent by", nameOf(one.v.publishedBy, me)], ["Sent", dateText(one.v.publishedAt, { time: true })], ["Size", sizeText(one.v.bundleBytes)], ["From", one.p.subteam ? m.teamById.get(one.p.subteam)?.name : "Whole team"], ["Id", one.p.id]]} /></Section>
    </Inspector>
  );
  return (
    <>
      {on && <ModuleBar title="Yours" sub={everLoaded ? `${plural(my.plugins.length, "plugin")}, ${plural(rows.length, "version")}` : undefined} commands={<Button onClick={onSend}>Send a plugin...</Button>} inspector={{ shown: details, onChange: setDetails }} />}
      <div className="nx-store" hidden={!on}>
        <div className="nx-store-g" style={pane ? (under ? { gridTemplateRows: "minmax(0,1fr) 280px" } : { gridTemplateColumns: `minmax(0,1fr) ${paneW}px` }) : undefined}>
          <div className="nx-store-main">
            {everLoaded && my.error && <div className="nx-store-line nx-store-bad" role="alert"><span className="nx-cut">Reading it again failed. {say(my.error)}</span><Button small onClick={refetch}>Try again</Button></div>}
            {!everLoaded ? (my.error ? <ErrorBlock detail={say(my.error)} onRetry={refetch}>Your plugins did not load.</ErrorBlock> : <LoadingRows label="Reading your plugins" />) : (
              <div className="nx-store-fill" onClick={onRowPress(() => setDetails(true))}>
                <DataList<Row> ref={list} label="Your plugins" groups={groups} columns={columns} getId={(r) => r.id} getLabel={(r) => `${r.p.name} ${r.v.version}`} describe={(r) => STATE[r.v.status] ?? r.v.status} persist="market.yours"
                  selection={one ? (cold || one.id !== selected ? coldSelection(one.id) : handSelection(one.id)) : NO_SELECTION} onSelect={(s) => { const id = only(s); if (id) { setLine(null); onSelect(id); } }} menu={menu} onOpen={() => setDetails(true)} onToggleGroup={(id, c) => setShut((x) => ({ ...x, [id]: c }))}
                  empty={<Empty action={<div className="nx-actions"><Button onClick={onSend}>Send a plugin...</Button><Button onClick={() => onHelp("getting-started")}>How to build one</Button></div>}>You have sent nothing yet.</Empty>} />
              </div>
            )}
            {!pane && <NoteBar note={note.note} onClear={note.clear} />}
          </div>
          {pane && <div className="nx-store-side">{!under && <PaneEdge side="start" value={paneW} onChange={setPaneW} min={272} max={560} label="Details width" reset={368} />}{pane}</div>}
        </div>
      </div>
    </>
  );
}
