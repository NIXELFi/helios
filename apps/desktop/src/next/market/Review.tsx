import { useEffect, useMemo, useRef, useState } from "react";
import { useUser } from "@helios/auth";
import { useReviewInspect, useReviewPreview, useReviewQueue, useReviewVersion, type ReviewItem } from "../../modules/marketplace/data/useReview";
import type { HelpTopic } from "../../modules/marketplace/authoring/helpContent";
import { permissionDiff } from "../../modules/marketplace/publish/permissionDiff";
import type { PreflightFinding, PreflightReport } from "../../modules/marketplace/publish/preflight";
import { approveBlocked, isDrifted } from "../../modules/marketplace/review/rules";
import { Button, Command, DataList, Empty, ErrorBlock, Facts, Inspector, LoadingRows, Mark, NO_SELECTION, NoteBar, ReachLine, Section, coldSelection, dateText, handSelection, only, onRowPress, plural, readDraft, sizeText, useDraft, useNote, useStored, writeDraft, type Column, type ListGroup } from "../kit";
import { ModuleBar, useModuleKeys } from "../shell";
import { PluginArt, PluginMini } from "./art";
import { Permissions } from "./Consent";
import { iconOf, permWords, plain, say } from "./model";
import { closeSession, runPreview, useMarket, useSessions } from "./store";
import { useSticky } from "./sticky";
import { nameOf } from "./Yours";

const keyOf = (r: ReviewItem) => `${r.pluginId}@${r.version}`;

/** What was sent, what it asks for that is new, what a scan of the real bytes says, and a decision. */
export function Review({ on, selected, cold, onSelect, onRun, onCount, onHelp }: { on: boolean; selected: string | null; cold: boolean; onSelect: (id: string) => void; onRun: (id: string) => void; onCount: (n: number | null) => void; onHelp: (t: HelpTopic) => void }) {
  const m = useMarket()!;
  const me = useUser()?.id ?? null;
  const q = useReviewQueue();
  const ins = useReviewInspect();
  const [details, setDetails] = useStored("helios.next.market.details", true);
  const [ever, setEver] = useState(false);
  const note = useNote();
  useEffect(() => {
    if (!q.loading && !q.error) setEver(true);
  }, [q.loading, q.error]);
  useEffect(() => onCount(ever ? q.queue.length : null), [ever, q.queue.length, onCount]);
  const first = useRef(m.token);
  const { refetch } = q;
  useEffect(() => {
    if (m.token !== first.current) {
      first.current = m.token;
      refetch();
    }
  }, [m.token, refetch]);
  useModuleKeys({ "Mod+R": () => (on ? refetch() : false), F5: () => (on ? refetch() : false) });

  const stuck = useSticky(selected, useMemo(() => q.queue.map(keyOf), [q.queue]));
  const one = q.queue.find((r) => keyOf(r) === stuck) ?? null;
  const oneKey = one ? keyOf(one) : null;
  // The scan reads the bytes in storage and changes nothing, so it runs by itself for the one being read.
  const scanned = useRef(new Set<string>());
  const { inspect } = ins;
  useEffect(() => {
    if (!on || !one || !oneKey || scanned.current.has(oneKey) || ins.inspecting) return;
    const t = setTimeout(() => {
      scanned.current.add(oneKey);
      void inspect(one);
    }, 350);
    return () => clearTimeout(t);
  }, [on, one, oneKey, inspect, ins.inspecting]);

  const teamOf = (r: ReviewItem) => (r.subteam ? m.teamById.get(r.subteam) : undefined);
  const groups = useMemo<ListGroup<ReviewItem>[]>(() => [{ id: "q", items: q.queue }], [q.queue]);
  const columns = useMemo<Column<ReviewItem>[]>(() => [{
    id: "r", head: "", width: "flex", min: 120,
    cell: (r) => <span className="nx-store-qi"><PluginMini item={{ name: r.name, code: r.subteam ? (m.teamById.get(r.subteam)?.code ?? null) : null, icon: iconOf(r.manifest.icon) }} /><span className="nx-store-nm"><span className="nx-cut">{r.manifest.name || r.name}</span><span className="nx-q nx-s12 nx-cut">{r.version}, {nameOf(r.publishedBy, me) === "You" ? "yours" : nameOf(r.publishedBy, me)}, {dateText(r.publishedAt)}</span></span></span>,
  }], [m.teamById, m.names, me]);

  const bar = on && <ModuleBar title="Review" sub={ever ? (q.queue.length ? `${q.queue.length} to read` : "Nothing to read") : undefined} inspector={one ? { shown: details, onChange: setDetails } : undefined} />;
  if (!ever || !one)
    return (
      <>
        {bar}
        <div className="nx-store" hidden={!on}>
          {!ever ? (q.error ? <ErrorBlock detail={say(q.error)} onRetry={refetch}>The review queue did not load.</ErrorBlock> : <LoadingRows label="Reading the queue" />)
            : <Empty action={<Button onClick={() => onHelp("review")}>How review works</Button>}>Nothing to read. What people send lands here before anyone can install it.</Empty>}
          <div className="nx-store-foot"><NoteBar note={note.note} onClear={note.clear} /></div>
        </div>
      </>
    );
  const team = teamOf(one);
  return (
    <>
      {bar}
      <div className="nx-store" hidden={!on}>
        <div className="nx-store-rv" data-details={details}>
          <div className="nx-store-q">
            {q.error && <div className="nx-store-line nx-store-bad" role="alert"><span className="nx-cut">Reading it again failed. Scans and notes are kept.</span><Button small onClick={refetch}>Try again</Button></div>}
            <div className="nx-store-fill" onClick={onRowPress(() => setDetails(true))}>
              <DataList<ReviewItem> label="Waiting to be read" head={false} rowHeight={44} groups={groups} columns={columns} getId={keyOf} getLabel={(r) => r.name} pad={8}
                selection={oneKey ? (cold || oneKey !== selected ? coldSelection(oneKey) : handSelection(oneKey)) : NO_SELECTION} onSelect={(s) => { const id = only(s); if (id) onSelect(id); }} onOpen={() => setDetails(true)} empty={<Empty>Nothing to read.</Empty>} />
            </div>
          </div>
          <Submission key={`s${oneKey}`} r={one} team={team} report={ins.reports[oneKey!]?.report ?? null} scanning={ins.inspecting === oneKey} scanError={ins.inspecting === null && !ins.reports[oneKey!] && scanned.current.has(oneKey!) ? ins.error : null} onScan={() => void inspect(one)} onRun={onRun} onHelp={onHelp} />
          {details && <Decide key={`d${oneKey}`} r={one} team={team?.name ?? null} report={ins.reports[oneKey!]?.report ?? null} me={me} note={note} onDone={() => { refetch(); m.refetch(); }} />}
        </div>
      </div>
    </>
  );
}

function Finding({ f, onHelp }: { f: PreflightFinding; onHelp: (t: HelpTopic) => void }) {
  return (
    <li>
      {f.level === "ok" ? <Mark name="check" title="Fine" /> : f.level === "error" ? <Mark name="loose" title="Stops it" /> : <Mark name="late" title="Worth a look" />}
      <span>
        <span className={f.level === "error" ? "nx-danger nx-b5" : undefined}>{plain(f.title)}{f.path ? <span className="nx-q"> in {f.path}</span> : null}</span>
        {f.level === "error" && <span className="nx-q nx-s12 nx-store-pre">{plain(f.detail)}</span>}
        {f.level === "warning" && <details className="nx-store-why"><summary className="nx-q nx-s12">Why</summary><span className="nx-q nx-s12 nx-store-pre">{plain(f.detail)}</span></details>}
        {f.level === "error" && <Command className="nx-q nx-s12" onClick={() => onHelp(f.helpTopic)}>About this</Command>}
      </span>
    </li>
  );
}

export function Findings({ report, onHelp }: { report: PreflightReport; onHelp: (t: HelpTopic) => void }) {
  return <ul className="nx-store-find">{[...report.errors, ...report.warnings, ...report.passed].map((f, i) => <Finding key={`${f.code}${i}`} f={f} onHelp={onHelp} />)}</ul>;
}

function Submission({ r, team, report, scanning, scanError, onScan, onRun, onHelp }: { r: ReviewItem; team?: { name: string; code: string }; report: PreflightReport | null; scanning: boolean; scanError: string | null; onScan: () => void; onRun: (id: string) => void; onHelp: (t: HelpTopic) => void }) {
  const m = useMarket()!;
  const { preview, previewing } = useReviewPreview();
  const [ask, setAsk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = m.available.find((p) => p.id === r.pluginId) ?? null;
  const diff = useMemo(() => permissionDiff(live?.permissions ?? null, r.permissions), [live, r.permissions]);
  const ready = m.installed.some((p) => p.id === r.pluginId && p.isPreview && p.installedVersion === r.version);
  const running = useSessions().find((s) => s.id === r.pluginId && s.preview);
  const busy = previewing !== null;
  const run = async (replace: boolean) => {
    setError(null);
    setAsk(false);
    try {
      const out = await preview(r, { replaceInstall: replace });
      if (out === "needs-replace-confirm") return setAsk(true);
      closeSession(r.pluginId);
      m.refetch();
      runPreview(r);
      onRun(r.pluginId);
    } catch (e) {
      setError(say(e));
    }
  };
  const open = () => {
    if (!running) runPreview(r);
    onRun(r.pluginId);
  };
  return (
    <div className="nx-store-rm nx-scroll" data-pane tabIndex={-1}>
      <div className="nx-store-rstage">
        <PluginArt item={{ id: r.pluginId, name: r.name, code: team?.code ?? null, icon: iconOf(r.manifest.icon) }} size={64} />
        <div>
          <h1 className="nx-h-big">{r.manifest.name || r.name} <span className="nx-store-v nx-q">{r.version}</span></h1>
          {r.manifest.description && <p className="nx-seltext">{plain(r.manifest.description)}</p>}
          <p className="nx-q">{live ? `People have ${live.version}` : "The first version"}{team ? `. From ${team.name}` : ""}.</p>
          <div className="nx-actions nx-store-acts">
            {ready && <Button onClick={open}>{running ? "Go to it" : `Open ${r.version}`}</Button>}
            <Button busy={busy} onClick={() => void run(false)} testId="review-run">{ready ? "Get it again" : `Run ${r.version}`}</Button>
            <span className="nx-q nx-s12">On this computer only, marked not approved.</span>
          </div>
        </div>
      </div>
      {ask && (
        <ReachLine commit="Replace and run" onCommit={() => void run(true)} onClose={() => setAsk(false)}>
          You have {r.name} {m.rows?.find((x) => x.plugin_id === r.pluginId)?.installed_version}. Running {r.version} replaces your copy on this computer. What it saved is kept; install the approved one again when you are done.
        </ReachLine>
      )}
      {error && <p className="nx-danger nx-store-pad" role="alert">It did not run. {error}</p>}
      {r.manifest.name && r.manifest.name !== r.name && <p className="nx-store-pad"><span className="nx-b5">Renames {r.name}.</span> Approving changes the name everyone sees.</p>}
      <div className="nx-store-cols">
        <section>
          <h2 className="nx-b6 nx-store-h3">Scan of what was sent</h2>
          {scanning ? <p className="nx-q" role="status"><Mark name="ask" title="Scanning" /> Reading the bytes in storage.</p>
            : report ? <><p className={report.ok ? "nx-q" : "nx-danger nx-b5"}>{report.ok ? "Nothing that stops it." : plural(report.errors.length, "problem")}</p><Findings report={report} onHelp={onHelp} /><Command className="nx-store-cmd" onClick={onScan}>Scan again</Command></>
            : scanError ? <ErrorBlock detail={scanError} onRetry={onScan} retryLabel="Scan again">This plugin could not be scanned.</ErrorBlock>
            : <p className="nx-q">Not scanned yet. <Command onClick={onScan}>Scan it</Command></p>}
        </section>
        <section>
          <h2 className="nx-b6 nx-store-h3">What it can do</h2>
          <Permissions keys={r.permissions} fresh={diff.isFirstVersion ? undefined : diff.added} detail />
          {diff.removed.length > 0 && <p className="nx-q nx-s12">No longer asks to: {permWords(diff.removed).map((p) => p.short.toLowerCase()).join(", ")}.</p>}
          {!diff.isFirstVersion && diff.identical && <p className="nx-q nx-s12">The same as the version people have.</p>}
          {diff.addsHighTrust && <p className="nx-danger nx-b5">New: it reaches outside the sandbox, on every computer that installs it.</p>}
        </section>
      </div>
    </div>
  );
}

function Decide({ r, team, report, me, note, onDone }: { r: ReviewItem; team: string | null; report: PreflightReport | null; me: string | null; note: ReturnType<typeof useNote>; onDone: () => void }) {
  const m = useMarket()!;
  const { review, reviewing } = useReviewVersion();
  const [line, setLine] = useState<"approve" | "back" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draftKey = `review:${keyOf(r)}`;
  const [draft] = useDraft(draftKey);
  const own = r.publishedBy === me && !m.can("marketplace.approve_own", r.subteam);
  const drift = isDrifted(report);
  const noApprove = own ? "You sent it. Someone else has to approve it." : !report ? "It has to be scanned first." : drift ? "What was sent is not what was recorded. Send it back." : null;
  const go = async (decision: "approved" | "rejected", notes: string) => {
    // The same rule the shipped review uses, asked again at the moment of sending.
    if (decision === "approved") {
      const why = approveBlocked(report, notes);
      if (why) return setError(`${plain(why)}.`);
    }
    setError(null);
    try {
      await review({ pluginId: r.pluginId, version: r.version, decision, notes: notes.trim() || undefined, report: report?.raw ?? undefined });
      note.show({ text: decision === "approved" ? `${r.name} ${r.version} is live.` : `${r.name} ${r.version} went back to who sent it.` });
      writeDraft(draftKey, "");
      onDone();
    } catch (e) {
      // No reload here: it would take the words and the error away.
      setError(say(e));
    }
  };
  const bad = report && !report.ok && !drift;
  return (
    <Inspector label="Decide" foot={
      <>
        {line === "approve" && (
          <ReachLine key="a" commit={bad ? "Approve anyway" : "Approve"} busy={reviewing} error={error} why={noApprove} status={reviewing ? "Asking the server" : undefined} field={{ label: bad ? "Why it is fine anyway" : "A note, if you want", draftKey, required: bad ? "The scan found problems. Say why you approve it anyway." : undefined }} onCommit={(t) => void go("approved", t)} onClose={() => { setLine(null); setError(null); }} testId="review-approve">
            Everyone can install <b className="nx-b6">{r.manifest.name || r.name} {r.version}</b>.
          </ReachLine>
        )}
        {line === "back" && (
          <ReachLine key="b" commit="Send it back" busy={reviewing} error={error} field={{ label: "What has to change", draftKey, required: "Say what has to change. Who sent it reads this.", rows: 4 }} onCommit={(t) => void go("rejected", t)} onClose={() => { setLine(null); setError(null); }}>
            <b className="nx-b6">{r.manifest.name || r.name} {r.version}</b> goes back to {nameOf(r.publishedBy, me) === "You" ? "you" : nameOf(r.publishedBy, me)}.
          </ReachLine>
        )}
        <NoteBar note={note.note} onClear={note.clear} />
      </>
    }>
      <div className="nx-sec nx-store-head">
        <h2 className="nx-h-obj">{r.manifest.name || r.name} {r.version}</h2>
        <p className="nx-q">{nameOf(r.publishedBy, me)}{team ? `, ${team}` : ""}, {dateText(r.publishedAt, { time: true })}</p>
        <div className="nx-actions nx-store-acts">
          <Button why={noApprove} onClick={() => { setError(null); setLine("approve"); }}>{bad ? "Approve anyway..." : "Approve..."}</Button>
          <Button why={own ? "You sent it. Take it back in Yours." : null} onClick={() => { setError(null); setLine("back"); }}>Send back...</Button>
        </div>
        {noApprove && <p className="nx-q nx-s12">{noApprove}</p>}
        {!line && draft && readDraft(draftKey) && <p className="nx-q nx-s12">You have a note started.</p>}
      </div>
      <Section title="About">
        <Facts rows={[["Replaces", m.available.find((p) => p.id === r.pluginId)?.version ?? "Nothing"], ["Scan", !report ? "Not yet" : report.ok ? "Nothing that stops it" : <span className="nx-danger">{plural(report.errors.length, "problem")}</span>], ["Size", sizeText(r.bundleBytes)], ["Id", r.pluginId]]} />
      </Section>
    </Inspector>
  );
}
