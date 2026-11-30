import { useEffect, useRef, useState } from "react";
import { IconChevronRight, IconFolder } from "@tabler/icons-react";
import { HELP_ARTICLES, type HelpTopic } from "../../modules/marketplace/authoring/helpContent";
import { usePublish } from "../../modules/marketplace/publish/usePublish";
import { Button, Command, Facts, Icon, Inspector, Mark, Popup, ReachLine, SubteamGlyph, buttonOrder, cx, plural, sizeText, useStored } from "../kit";
import { ModuleBar, useBusy } from "../shell";
import { Permissions } from "./Consent";
import { permWords, plain, say } from "./model";
import { Findings } from "./Review";
import { useMarket } from "./store";

type Pub = ReturnType<typeof usePublish>;

/** Sending a version: a folder, its checks, then who reads it. Three steps on one page. */
export function Submit({ on, topic, setTopic, onYours }: { on: boolean; topic: HelpTopic; setTopic: (t: HelpTopic) => void; onYours: () => void }) {
  const m = useMarket()!;
  const pub = usePublish();
  const [details, setDetails] = useStored("helios.next.market.help", true);
  const [team, setTeam] = useState<string | null>(null);
  const [line, setLine] = useState(false);
  const sending = pub.phase === "uploading" || pub.phase === "publishing";
  useBusy("market:publish", pub.phase === "idle" || pub.phase === "done" ? null : sending ? "A plugin is being sent" : "A plugin is being prepared to send");
  const publishable = m.teams.filter((t) => m.can("marketplace.publish", t.id));
  const step = pub.phase === "idle" || pub.phase === "packing" ? 0 : pub.phase === "preflight" ? 1 : pub.phase === "done" ? 3 : 2;
  // A finished send shows everywhere.
  const told = useRef(false);
  useEffect(() => {
    if (pub.phase === "done" && !told.current) {
      told.current = true;
      m.refetch();
    }
    if (pub.phase !== "done") told.current = false;
  }, [pub.phase, m]);
  const owner = pub.lockedSubteam ? m.teamById.get(pub.lockedSubteam) : null;
  const needsTeam = pub.isNewPlugin && !team;
  const startOver = () => {
    setLine(false);
    setTeam(null);
    pub.reset();
  };

  return (
    <>
      {on && <ModuleBar title="Send a plugin" sub={pub.packed && step > 0 && step < 3 ? `${pub.packed.manifest.name} ${pub.packed.manifest.version}` : undefined} inspector={{ shown: details, onChange: setDetails }} />}
      <div className="nx-store" hidden={!on}>
        <div className="nx-store-g nx-store-sub" data-details={details}>
          <div className="nx-store-main">
            <div className="nx-store-subbody nx-scroll" data-pane tabIndex={-1}>
              {step < 3 && (
                <ol className="nx-store-steps" aria-label="Steps">
                  {["Folder", "Checks", "Confirm"].map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined} className={cx(i < step && "nx-done")}><i>{i < step ? <Mark name="check" title="Done" /> : i + 1}</i>{s}</li>)}
                </ol>
              )}
              {step === 0 && <Folder pub={pub} onHelp={setTopic} />}
              {step === 1 && pub.packed && pub.report && (
                <div className="nx-store-col">
                  <h1 className="nx-h-obj">{pub.packed.manifest.name} {pub.packed.manifest.version}</h1>
                  <p className="nx-q">{plural(pub.packed.entries.length, "file")}, {sizeText(pub.packed.bytes)}. {pub.report.ok ? "Nothing that stops it." : `${plural(pub.report.errors.length, "problem")} to fix before it can be sent.`}</p>
                  {pub.packed.warnings.map((w) => <p key={w} className="nx-q"><Mark name="late" title="Worth a look" /> {plain(w)}</p>)}
                  <Findings report={pub.report} onHelp={setTopic} />
                  <div className="nx-actions"><Button busy={pub.busy} onClick={() => void pub.recheck()}>Check it again</Button><span className="nx-q nx-s12">Reads the same folder, after a new build.</span></div>
                </div>
              )}
              {step === 2 && pub.packed && (
                <div className="nx-store-col">
                  <h1 className="nx-h-obj">{pub.packed.manifest.name} {pub.packed.manifest.version}</h1>
                  <Facts rows={[
                    ["From", pub.isNewPlugin ? <span className="nx-store-from2"><Popup label="Subteam" placeholder="Choose a subteam" value={team} options={publishable.map((t) => ({ id: t.id, label: t.name, lead: <SubteamGlyph code={t.code} /> }))} onChange={setTeam} /><span className="nx-q nx-s12">For good: a plugin does not change subteams.</span></span> : (owner?.name ?? "Its subteam")],
                    ["Files", `${pub.packed.entries.length}, ${sizeText(pub.packed.bytes)}`],
                    ["New", pub.diff ? (pub.diff.isFirstVersion ? "The first version" : pub.diff.added.length ? permWords(pub.diff.added).map((p) => p.short).join(", ") : "Asks for nothing new") : null],
                    ["Dropped", pub.diff?.removed.length ? permWords(pub.diff.removed).map((p) => p.short).join(", ") : null],
                    ["Read by", "A reviewer. Nobody approves their own."],
                  ]} />
                  <div><h2 className="nx-b6 nx-store-h3">What it can do</h2><Permissions keys={pub.packed.manifest.permissions ?? []} fresh={pub.diff?.isFirstVersion ? undefined : pub.diff?.added} detail /></div>
                  {pub.diff?.addsHighTrust && <p className="nx-danger nx-b5">It asks to reach outside the sandbox. Expect to be asked why.</p>}
                  <details className="nx-store-det"><summary><Icon as={IconChevronRight} size={14} />What is uploaded, {plural(pub.packed.entries.length, "file")}</summary><ul className="nx-seltext nx-s12">{pub.packed.entries.map((e) => <li key={e}>{e}</li>)}</ul><p className="nx-q nx-s12 nx-seltext nx-store-pre">sha256 {pub.packed.sha256}</p></details>
                  {pub.error && <div className="nx-store-err" role="alert"><p className="nx-danger nx-b5">{plain(pub.error.title)}</p><p>{plain(pub.error.detail)}</p>{pub.error.helpTopic && <Command onClick={() => setTopic(pub.error!.helpTopic as HelpTopic)}>About this</Command>}</div>}
                </div>
              )}
              {step === 3 && pub.submitted && (
                <div className="nx-store-col nx-store-doneb">
                  <h1 className="nx-h-big">{pub.packed?.manifest.name ?? pub.submitted.pluginId} {pub.submitted.version} is in review</h1>
                  <p className="nx-q">Nobody can install it yet. What the reviewer says shows in Yours.</p>
                  <div className="nx-actions"><Button onClick={() => { startOver(); onYours(); }}>Show it in Yours</Button><Button onClick={startOver}>Send another</Button></div>
                </div>
              )}
            </div>
            {step === 1 && (
              <div className="nx-store-footb">{buttonOrder(
                <Button key="c" kind="filled" why={pub.report?.ok ? null : "Fix what stops it first."} onClick={pub.toConfirm}>Continue</Button>,
                <Button key="o" onClick={startOver}>Another folder</Button>,
              )}</div>
            )}
            {step === 2 && !line && (
              <div className="nx-store-footb">{buttonOrder(
                <Button key="s" busy={sending} why={needsTeam ? "Choose the subteam it is from." : null} onClick={() => setLine(true)}>Send for review...</Button>,
                <Button key="b" why={sending ? "It is being sent." : null} onClick={pub.back}>Back</Button>,
              )}</div>
            )}
            {step === 2 && line && (
              <ReachLine commit="Send" busy={sending} why={needsTeam ? "Choose the subteam it is from." : !pub.canSubmit && !sending ? "Nothing to send." : null} status={pub.phase === "uploading" ? "Uploading" : pub.phase === "publishing" ? "Recording it" : undefined} error={pub.error ? plain(pub.error.title) : undefined} onCommit={() => void pub.submit(team)} onClose={() => setLine(false)}>
                <b className="nx-b6">{pub.packed?.manifest.name} {pub.packed?.manifest.version}</b> goes to the reviewers. The number is used up, even if it comes back.
              </ReachLine>
            )}
          </div>
          {details && <AuthorHelp topic={topic} setTopic={setTopic} />}
        </div>
      </div>
    </>
  );
}

function Folder({ pub, onHelp }: { pub: Pub; onHelp: (t: HelpTopic) => void }) {
  return (
    <div className="nx-store-folder">
      <Icon as={IconFolder} size={48} stroke={1.1} />
      <h1 className="nx-h-obj">The built folder, with manifest.json at the top</h1>
      <p className="nx-q">It is packed and checked on this computer. Nothing is sent yet.</p>
      <Button kind="filled" busy={pub.busy} onClick={() => void pub.chooseFolder().catch(() => {})} testId="publish-choose">Choose a folder...</Button>
      {pub.error && <div className="nx-store-err" role="alert"><p className="nx-danger nx-b5">{plain(pub.error.title)}</p><p className="nx-seltext">{say(pub.error.detail)}</p>{pub.sourceDir && <Button small busy={pub.busy} onClick={() => void pub.recheck()}>Try again</Button>}</div>}
      <Command onClick={() => onHelp("getting-started")}>What a plugin is</Command>
    </div>
  );
}

/** The author's pages, beside the step they explain. */
function AuthorHelp({ topic, setTopic }: { topic: HelpTopic; setTopic: (t: HelpTopic) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(`[data-topic="${topic}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [topic]);
  return (
    <Inspector label="For authors" className="nx-store-help">
      <div ref={box}>
        <div className="nx-sec"><h2 className="nx-h-obj">For authors</h2></div>
        {Object.values(HELP_ARTICLES).map((h) => (
          <details key={h.id} data-topic={h.id} className="nx-store-topic" open={h.id === topic}>
            <summary onClick={(e) => { e.preventDefault(); setTopic(h.id === topic ? ("" as HelpTopic) : h.id); }}><Icon as={IconChevronRight} size={14} /><span><span className="nx-b5">{plain(h.title)}</span><span className="nx-q nx-s12">{plain(h.summary)}</span></span></summary>
            <div className="nx-seltext nx-store-topicb">
              {h.sections.map((x, i) => (
                <section key={i}>
                  {x.heading && <h3 className="nx-b6">{plain(x.heading)}</h3>}
                  {x.body?.map((b) => <p key={b}>{plain(b)}</p>)}
                  {x.bullets && <ul>{x.bullets.map((b) => <li key={b}>{plain(b)}</li>)}</ul>}
                  {x.code && <pre>{x.code}</pre>}
                </section>
              ))}
            </div>
          </details>
        ))}
      </div>
    </Inspector>
  );
}
