import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconDots } from "@tabler/icons-react";
import {
  Button, Command, Face, Facts, Mark, MarkText, OS, ObjectHead, PartPicture, Quote, Section, ToolButton, WORDS, dateText, fileKind, firstName, openMenu, plural, sizeText, useFold, cx,
} from "../kit";
import { PartStage } from "../part3d";
import { useInContext } from "../../modules/vault/data/useInContext";
import { filesOf } from "./services/inContext";
import { useContains, useWhereUsed } from "../../modules/vault/data/useReferences";
import { noType, tooNew, useSwYears } from "../../modules/vault/data/useSwYears";
import { useFileProperties } from "../../modules/vault/data/useFileProperties";
import { ANSYS_SOLVER_OUTPUT_NOTE } from "../../modules/vault/data/ansys-solver-output";
import type { VaultFile, Version } from "../../modules/vault/data/types";
import type { LocalFile } from "../../modules/vault/data/useLocalFolderScan";
import { formatMass, parseMassGrams } from "../../modules/vault/lib/massStats";
import { useBrowser } from "./ctx";
import { dragFile, dragProps } from "./dragOut";
import { FileLine } from "./Lines";
import { bytesWhy, checkInWhy, checkOutWhy, getFileWhy, getVersionWhy, getWhy, putBackWhy, serverWhy, writeWhy } from "./guards";
import { addLocals, fileMenu, localMenu, openPart, putBackLocal, putBackLocalWhy } from "./menus";
import { IS_WINDOWS } from "../../lib/platform";
import { codeOf, hasEdits, isAssembly, isCad, noteText, type FileState } from "./state";
import { leftFileWhy } from "./leftOut";
import { factLine, heldText, refusal } from "./words";
import { jobWhy, useFileJob, type FileJob } from "./services/jobs";
import { hereMark } from "./cells";
import { useSavedAt } from "./useSavedAt";
import type { LocalWhy } from "./rows";

/** Holds still before the 3D model is read: arrowing down a list stays instant. */
export function useSettled(key: string, ms = 240): boolean {
  const [at, set] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => set(key), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return at === key;
}

const PART_NO = /^(part ?(number|no\.?)|number|partno)$/i;
const MATERIAL = /^material$/i;
const MASS = /^(mass|weight)$/i;

/** A property as the pane says it: one name and one unit, wherever it is printed. Pure. */
export function saidProp<T extends { name: string; value: string }>(p: T): { name: string; value: string } {
  const n = p.name.trim();
  if (PART_NO.test(n)) return { name: "Part number", value: p.value };
  if (MATERIAL.test(n)) return { name: "Material", value: p.value };
  if (!MASS.test(n)) return { name: p.name, value: p.value };
  const grams = p.value.trim() ? parseMassGrams(p.value) : null;
  return { name: "Mass", value: grams !== null ? formatMass(grams) : p.value };
}

function pick(props: readonly { name: string; value: string }[] | null, re: RegExp): string | null {
  const p = props?.find((x) => re.test(x.name.trim()) && x.value.trim());
  return p ? p.value.trim() : null;
}

export function FileInspector({ file, st, versions, stageH, side }: { file: VaultFile; st: FileState; versions: Version[] | null; stageH: number; side: boolean }) {
  const b = useBrowser();
  const settled = useSettled(file.id);
  const shown = b.scrub ? (versions?.find((x) => x.id === b.scrub) ?? null) : null;
  // An edited copy is not the newest version: picking that shows the vault's.
  const old = shown && (shown.id !== file.latest_version_id || hasEdits(st));
  const path = old ? null : (st.local?.absolutePath ?? null);
  const sha = old ? shown.sha256 : (st.local?.sha256 ?? file.latest?.sha256 ?? null);

  // The picture is large beside this already (viewer, Compare): the pane begins with the words.
  const stage = stageH === 0 ? null : (
    <PartStage
      path={path}
      sha={sha}
      name={file.name}
      live={settled}
      height={stageH}
      onFullWindow={() => b.openViewer({ kind: "part" })}
      stageClassName="nx-vault-stage"
      // An older version shown here is no file on this computer.
      dragOut={old ? undefined : dragProps(b, () => [dragFile(file, st)])}
    />
  );
  const body = (
    <>
      <div className="nx-vault-head">
        {old ? <OldHead file={file} version={shown} st={st} /> : <Head file={file} st={st} />}
      </div>
      <FileLine file={file} st={st} />
      <Body file={file} st={st} versions={versions} shown={old ? shown : null} />
    </>
  );
  if (side) {
    return (
      <aside className="nx-insp nx-vault-sideinsp" aria-label="Details" data-pane>
        {stage && <div className="nx-vault-sidestage">{stage}</div>}
        <div className="nx-inspbody nx-scroll">{body}</div>
      </aside>
    );
  }
  return <Shown stage={stage}>{body}</Shown>;
}

/** The stage stays; the words under it scroll. Classic scrollbars then never cut the picture. */
export function Shown({ stage, children }: { stage: ReactNode; children: ReactNode }) {
  return (
    <aside className="nx-insp nx-vault-insp" aria-label="Details" data-pane>
      {stage}
      <div className="nx-inspbody nx-scroll">{children}</div>
    </aside>
  );
}

function Head({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const job = useFileJob(file.id);
  const code = codeOf(st);
  const savedAt = useSavedAt(st.who === "me" || hasEdits(st) ? (st.local?.absolutePath ?? null) : null, st.local?.sha256);
  // The list says it is mine: whatever the call still waits for, that is the answer.
  const asking: FileJob | null = job && job.phase !== "failed" && !(job.verb === "checkout" && st.who === "me") ? job
    // The verb is over and the list has not said which way it went.
    : v.asked.has(file.id) && st.who !== "me" && !(job?.phase === "failed") ? ASKED : null;
  const more = useRef<HTMLButtonElement>(null);
  // The open line says its own failure. Once is enough.
  const l = b.line;
  const said = !!l && "fileId" in l && l.fileId === file.id;

  const line = asking
    ? asking.phase === "asking" ? "Asking the vault" : (asking.text ?? "Working")
    : factLine(file, st, v.nameOf) + (savedAt && (hasEdits(st) || code === "yoursUnsaved") ? ` Saved ${dateText(savedAt, { time: true })}.` : "");
  const here = hereMark(file, st);
  const danger = code === "fork" || code === "loose";
  const left = leftFileWhy(v, file);

  return (
    <ObjectHead
      name={<span className="nx-vault-name"><Breakable name={file.name} /></span>}
      facts={
        <span className={cx("nx-vault-fact", danger && "nx-danger")}>
          {asking ? <Mark name="ask" /> : danger && here ? <Mark name={here.mark} /> : st.draft ? <Mark name="draft" /> : st.who === "me" ? <Mark name="gold" /> : null}
          <span>{line}</span>
        </span>
      }
      actions={
        <>
          <Primary file={file} st={st} />
          <Reach file={file} st={st} />
          <ToolButton ref={more} icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, fileMenu(b, [file.id]), { align: "end", label: "More" })} />
        </>
      }
    >
      {asking?.phase === "asking" && <StillAsking key={asking.verb} verb={asking.verb} />}
      {job?.phase === "failed" && !said && <Failed file={file} st={st} job={job} />}
      {st.here === "notHere" && st.who !== "me" && !asking && left && <p className="nx-q">{left} Get brings this version; newer ones come when you get them.</p>}
      <Reasons file={file} st={st} />
      <Choices file={file} st={st} />
    </ObjectHead>
  );
}

const ASKED: FileJob = { verb: "checkout", phase: "asking" };

/** The server has not answered for a while. Nobody knows which way it went, so that is what it says. */
function StillAsking({ verb }: { verb: FileJob["verb"] }) {
  const { v } = useBrowser();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), ASK_LATE_MS);
    return () => clearTimeout(t);
  }, []);
  if (!late) return null;
  return (
    <div className="nx-vault-answer" role="status">
      <p>{verb === "checkout" ? "Still asking. It may or may not be yours." : "Still asking. It may or may not have gone."}</p>
      <div className="nx-vault-answeracts"><Command onClick={v.refresh} testId="look-again">Look again</Command></div>
    </div>
  );
}
export const ASK_LATE_MS = 8000;

/** Breaks where people break a name, never inside the extension. */
function Breakable({ name }: { name: string }) {
  const bits = name.split(/(?<=[_-])|(?=\.[a-z0-9]{1,7}$)/i);
  return <>{bits.map((x, i) => <span key={i} className={x.startsWith(".") ? "nx-vault-nowrap" : undefined}>{x}{i < bits.length - 2 && <wbr />}</span>)}</>;
}

/** The race: who has it comes from the list that was asked again, never from the refusal. */
function Failed({ file, st, job }: { file: VaultFile; st: FileState; job: FileJob }) {
  const b = useBrowser();
  const { v } = b;
  const [copied, setCopied] = useState(false);
  const { text, verb, raw } = job;
  if (verb === "checkout" && /already checked out/i.test(text ?? "")) {
    if (st.who === "other" && st.lock) return <p className="nx-vault-answer">{v.nameOf(st.lock.user_id)} took it {dateText(st.lock.acquired_at, { time: true })}.</p>;
    if (st.who === "me") return null;
    return <p className="nx-vault-answer">Somebody has it. Asking who.</p>;
  }
  const again = verb === "checkout" && st.who === "nobody" ? () => b.checkOut(file.id)
    : verb === "checkin" && st.who === "me" ? () => b.openLine({ kind: "checkin", fileId: file.id })
    : verb === "get" ? () => b.get([file.id]) : null;
  const words = refusal(text, file.name);
  return (
    <div className="nx-vault-answer" role="alert">
      <p className="nx-danger">{words}</p>
      <div className="nx-vault-answeracts">
        {again && <Command onClick={again} why={verb === "get" ? getWhy(v) : writeWhy(v)} testId="try-again">Try again</Command>}
        {raw && raw.trim() !== words && <Command onClick={() => void navigator.clipboard?.writeText(raw).then(() => setCopied(true))}>{copied ? "Copied" : "Copy details"}</Command>}
      </div>
    </div>
  );
}

/** Filled only for getting: nobody is reached, nothing is lost. Showing it in the file manager is not the act, so it is not the key. */
function Primary({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  if (!v.vaultPath) return null;
  if (st.here === "behind") return <Button key="get" kind="filled" why={getFileWhy(v, st)} testId="file-get" onClick={() => b.get([file.id])}>Get v{file.latest?.version_num}</Button>;
  if (st.here === "notHere") return <Button key="get" kind="filled" why={getWhy(v) ?? (file.latest ? null : "It has no version yet")} testId="file-get" onClick={() => b.get([file.id])}>{st.who === "me" ? "Get it back" : "Get"}{file.latest ? `, ${sizeText(file.latest.size_bytes)}` : ""}</Button>;
  // Kept out of every Get of many: this one was asked for.
  if (st.here === "notStored") return file.latest ? <Button key="get" why={getWhy(v)} testId="file-get" onClick={() => b.get([file.id])}>Get, {sizeText(file.latest.size_bytes)}</Button> : null;
  if (st.local && IS_WINDOWS && isCad(file.name)) return <Button key="open" why={bytesWhy(v)} testId="file-open" onClick={() => openPart(b, st.local!.absolutePath, file.name)}>{WORDS.openPart}</Button>;
  if (st.local) return <Button key="show" why={bytesWhy(v)} testId="file-show" onClick={() => void v.verbs.show(st.local!.absolutePath)} aria-label={WORDS.show}><ShowLabel /></Button>;
  return null;
}

/** `Show in Explorer`, or `Show` when the row of buttons would break into two. By measure: each system's face has its own widths. */
function ShowLabel() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const row = ref.current?.closest(".nx-actions");
    if (!row) return;
    const look = () => {
      const el = ref.current;
      if (!el) return;
      delete el.dataset.short;
      const kids = [...row.children] as HTMLElement[];
      const top = kids[0]?.getBoundingClientRect().top ?? 0;
      if (kids.some((k) => k.getBoundingClientRect().top > top + 12)) el.dataset.short = "";
    };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(look);
    ro.observe(row);
    return () => ro.disconnect();
  });
  return <span ref={ref} className="nx-vault-show">Show<span className="nx-vault-showin">{WORDS.show.replace(/^Show/, "")}</span></span>;
}

function Reach({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const job = useFileJob(file.id);
  const busy = !!job && job.phase !== "failed";
  // Each verb is its own button: one that replaces another never inherits the keyboard.
  if (st.who === "me") {
    if (st.here === "notHere") return <Button key="delete" why={writeWhy(v)} onClick={() => b.openLine({ kind: "deleteFromVault", fileId: file.id })}>Delete from the vault...</Button>;
    return <Button key="in" kind={hasEdits(st) || st.draft ? "filled" : undefined} why={checkInWhy(v, st) ?? (busy && job.verb !== "checkin" ? jobWhy(file.id) : null)} keys="Mod+Shift+E" testId="file-checkin" onClick={() => b.openLine({ kind: "checkin", fileId: file.id })}>Check in...</Button>;
  }
  if (st.who === "other" && st.lock) return <Button key="ask" testId="file-ask" onClick={() => b.openLine({ kind: "message", fileId: file.id })}>Ask {firstName(v.nameOf(st.lock.user_id))}...</Button>;
  if (st.here === "notStored") return null;
  return <Button key="out" kind={st.here === "current" ? "filled" : undefined} why={checkOutWhy(v, file, st, b.armed) ?? (busy && job.verb !== "checkout" ? jobWhy(file.id) : null)} keys="Mod+E" busy={(busy && job.verb === "checkout") || v.asked.has(file.id)} testId="file-checkout" onClick={() => b.checkOut(file.id)}>Check out</Button>;
}

/** A dimmed verb says why in words, not only in a tooltip. */
function Reasons({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const why = st.unproven ? null : !v.vaultPath ? "No Helios folder is chosen, so nothing here can be got or checked in."
    // Getting it is the first thing to do with an older copy: why that is off comes before what it is off for.
    : st.here === "behind" && getFileWhy(v, st) ? getFileWhy(v, st)
    : st.who === "me" ? (st.here === "notHere" ? (v.scanError ? "It could not be read. Is it open in another program?" : "It is not on this computer. Get it back, or delete it from the vault.") : checkInWhy(v, st))
    : st.who === "nobody" && st.here !== "notStored" ? (b.armed ? checkOutWhy(v, file, st, true) : null)
    : st.who === "asking" ? serverWhy(v) : null;
  if (!why) return null;
  return <p className="nx-q nx-s12 nx-vault-why">{why}{/\.$/.test(why) ? "" : "."}</p>;
}

/** What to do with bytes that differ. Never filled; each says what is lost, which is nothing. */
function Choices({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const code = codeOf(st);
  if (st.unproven) {
    return (
      <div className="nx-vault-choices" role="status">
        <p className="nx-q">{v.lookups.failed ? `The server did not answer which version this copy is. Nothing is put over it. Helios asks again by itself.` : `Asking the server which version this copy is. Nothing is put over it meanwhile.`}</p>
        <Command onClick={v.refresh} testId="lookup-again">Try again</Command>
      </div>
    );
  }
  if (code === "notStored" && !file.latest) return <p className="nx-q nx-s12">{ANSYS_SOLVER_OUTPUT_NOTE.replace(/\s*[\u2013\u2014]\s*/g, ", ")}</p>;
  if (code === "fork") {
    const by = file.latest?.author_id ? v.nameOf(file.latest.author_id) : null;
    const n = file.latest?.version_num ?? 0;
    return (
      <div className="nx-vault-choices">
        {by && <p className="nx-q">{by} checked in v{n}{file.latest ? ` ${dateText(file.latest.created_at, { time: true })}` : ""}.</p>}
        <Command why={getVersionWhy(v, st, false)} testId="get-newest" onClick={() => b.openLine({ kind: "getversion", fileId: file.id, version: null })}>Get v{n}...</Command>
        {st.who === "me"
          ? <Command why={checkInWhy(v, st)} onClick={() => b.openLine({ kind: "checkin", fileId: file.id })}>Check in yours as v{n + 1}...</Command>
          : st.who === "nobody" && <Command why={writeWhy(v)} onClick={() => b.openLine({ kind: "keep", fileId: file.id })}>Check out and keep yours...</Command>}
        <Command onClick={() => b.openViewer({ kind: "compare", a: "here", b: file.latest_version_id ?? "" })}>Compare with v{n}</Command>
      </div>
    );
  }
  if (code === "loose") {
    return (
      <div className="nx-vault-choices">
        {st.who === "nobody" && <Command why={writeWhy(v)} onClick={() => b.openLine({ kind: "keep", fileId: file.id })}>Check out and keep the edits...</Command>}
        <Command why={getVersionWhy(v, st, false)} testId="get-newest" onClick={() => b.openLine({ kind: "getversion", fileId: file.id, version: null })}>Get v{file.latest?.version_num}...</Command>
        <Command onClick={() => b.openViewer({ kind: "compare", a: "here", b: file.latest_version_id ?? "" })}>Compare with v{file.latest?.version_num}</Command>
      </div>
    );
  }
  return null;
}

/** An older version on the stage. It is a picture of the past: nothing here is what is on this computer. */
function OldHead({ file, version, st }: { file: VaultFile; version: Version; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  return (
    <ObjectHead
      name={<span className="nx-vault-name">v{version.version_num}, {dateText(version.created_at)}</span>}
      facts={<span className="nx-vault-break">{file.name}. {sizeText(version.size_bytes)}.</span>}
      actions={
        <>
          <Button why={v.offlineSince ? "Needs the server" : null} onClick={() => void v.verbs.openCopy(file, version).then((r) => r.text && b.say(r.ok ? r.text : { text: r.text, tone: "error" }))}>Save a copy...</Button>
          <Button why={getVersionWhy(v, st, version.id !== file.latest_version_id)} testId="get-this-version" onClick={() => b.openLine({ kind: "getversion", fileId: file.id, version: version.id === file.latest_version_id ? null : version })}>Get v{version.version_num}...</Button>
          {version.id !== file.latest_version_id && <Button why={putBackWhy(v, st, file)} onClick={() => b.openLine({ kind: "putback", fileId: file.id, version })}>Put v{version.version_num} back...</Button>}
          <Button onClick={() => b.setScrub(null)}>{hasEdits(st) ? "Yours" : "Newest"}</Button>
        </>
      }
    />
  );
}

function Body({ file, st, versions, shown }: { file: VaultFile; st: FileState; versions: Version[] | null; shown: Version | null }) {
  const b = useBrowser();
  const { v } = b;
  const latest = versions?.length ? versions[versions.length - 1]! : null;
  const ver = shown ?? (latest && latest.id === file.latest_version_id ? latest : null);
  const meta = ver ?? file.latest ?? null;
  const { props, notDownloaded, loading } = useFileProperties(ver, shown ? null : (st.local?.absolutePath ?? null), file.name, shown ? null : (st.local?.sha256 ?? null));
  const [all, setAll] = useFold("vault.props", false);
  const { yearOf, newestHere } = useSwYears();
  // The copy here may hold edits: what it is saved in now is what opens or does not.
  const year = yearOf(shown ? shown.sha256 : (st.local?.sha256 ?? file.latest?.sha256));
  const sw = [tooNew(year, newestHere), noType(file.name, year)].filter((x): x is string => !!x);

  const note = noteText(meta?.comment);
  const author = meta?.author_id ? v.nameOf(meta.author_id) : null;
  const mass = pick(props, MASS);
  const grams = mass ? parseMassGrams(mass) : null;
  const folder = file.folder_id ? v.folderById.get(file.folder_id) : null;
  const inFolder = b.place.kind !== "folder" || b.place.folderId !== file.folder_id;

  return (
    <>
      {meta && !st.draft && author && (
        <Section>
          <Quote
            face={<Face name={author} size={24} />}
            text={note.restored !== null ? `v${note.restored} put back${note.text ? `, ${note.text}` : ""}` : (note.text ?? <span className="nx-q"><i className="nx-hollow" />No note</span>)}
            who={author}
            when={dateText(meta.created_at, { time: true })}
          />
        </Section>
      )}
      {sw.length > 0 && <Section>{sw.map((x) => <p key={x} className="nx-danger" role="status">{x}</p>)}</Section>}
      <Section>
        <Facts
          rows={[
            ["Part number", pick(props, PART_NO)],
            ["Material", pick(props, MATERIAL)],
            ["Mass", grams !== null ? formatMass(grams) : mass],
            ["Kind", fileKind(file.name).word],
            ["Saved in", year !== null ? `SolidWorks ${year}` : null],
            ["Revision", meta?.revision ?? null],
            // Yours is said in the line under the name, once.
            ["Checked out", st.lock && (st.who !== "me" || st.draft) ? <>{st.who === "me" ? "You" : v.nameOf(st.lock.user_id)}, since {dateText(st.lock.acquired_at, { time: true })}, {heldText(st.lock.acquired_at)}</> : null],
            ["Folder", inFolder ? <button type="button" className="nx-vault-link" onClick={() => b.openFolder(file.folder_id)}>{folder?.name ?? v.vault?.name}</button> : null],
          ]}
        />
        {isCad(file.name) && (
          <div className="nx-vault-props">
            {props && props.length > 0 && <Command onClick={() => setAll(!all)}>{all ? "Fewer properties" : `All ${props.length} properties`}</Command>}
            {all && props && <Facts rows={props.map((p) => [p.name, p.value] as const)} />}
            {!props?.length && !loading && notDownloaded && <p className="nx-q nx-s12">Its properties are read when it is on this computer.</p>}
          </div>
        )}
      </Section>
      {!shown && <MadeIn file={file} st={st} />}
      {!shown && <UsedIn file={file} />}
      {!shown && isAssembly(file.name) && <Contains file={file} />}
    </>
  );
}

const SHOWN = 6;

/** A part modelled in an assembly names it, and SolidWorks may open it with the part: said before it surprises anyone. */
function MadeIn({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const refs = useInContext(file.name, { versionId: file.latest_version_id, path: st.local?.absolutePath ?? null, sha: st.local?.sha256 ?? null, changed: hasEdits(st) });
  const { data: used } = useWhereUsed(file.id);
  const list = useMemo(() => (refs?.length ? filesOf(refs, v.files ?? [], v.fileById) : []), [refs, v.files, v.fileById]);
  if (!list.length) return null;
  const holds = new Set((used ?? []).map((u) => u.parentFileId));
  return (
    <Section title="Linked to assemblies" count={list.length}>
      <p className="nx-q nx-s12">This part was modelled in {list.length === 1 ? "this assembly" : "these assemblies"}. SolidWorks may open and change {list.length === 1 ? "it" : "them"} when you edit the part. What is not checked out by you can be closed without saving.</p>
      <ul className="nx-vault-plan">
        {list.slice(0, 6).map((f) => {
          const s = v.states.get(f.id);
          return (
            <li key={f.id}>
              <MiniOf id={f.id} name={f.name} />
              <div>
                <button type="button" className="nx-vault-swname" onClick={() => b.openFile(f.id)}>{f.name}</button>
                <span className="nx-q nx-s12 nx-vault-who">
                  {s?.who === "me" ? <><Mark name="gold" /><span>You have it</span></>
                    : s?.who === "other" && s.lock ? <><Face name={v.nameOf(s.lock.user_id)} size={18} /><span>{v.nameOf(s.lock.user_id)} has it</span></>
                    : s?.who === "nobody" ? <><span>Available.</span>{st.who === "me" && <Command why={checkOutWhy(v, f, s, true)} onClick={() => b.checkOut(f.id)}>Check out too</Command>}</> : null}
                </span>
                {holds.size > 0 && !holds.has(f.id) && <span className="nx-q nx-s12">Not among the assemblies that hold it now: an old link.</span>}
              </div>
            </li>
          );
        })}
      </ul>
      {list.length > 6 && <p className="nx-q nx-s12">and {list.length - 6} more</p>}
    </Section>
  );
}

function UsedIn({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const { data, error } = useWhereUsed(file.id);
  const [list, setList] = useFold("vault.usedlist", false);
  if (error) return <Section title="Used in"><p className="nx-q">Could not read what uses it.</p></Section>;
  // Absence is not zero: many check-ins recorded no references, so nothing is printed.
  if (!data?.length) return null;
  const items = list ? data : data.slice(0, SHOWN);
  return (
    <Section title="Used in" count={data.length} command={data.length > 1 ? <Command testId="file-whereused" onClick={() => setList(!list)}>{list ? "As pictures" : "As a list"}</Command> : undefined}>
      {list ? (
        <ul className="nx-vault-usedlist">
          {items.map((r) => <li key={r.parentFileId}><button type="button" className="nx-vault-pickrow" onClick={() => b.openFile(r.parentFileId)}><MiniOf id={r.parentFileId} name={r.parentName} /><span className="nx-cut">{r.parentName}</span></button></li>)}
        </ul>
      ) : (
        <div className="nx-vault-used">
          {items.map((r) => (
            <button key={r.parentFileId} type="button" className="nx-vault-usedpic" data-tip={r.parentName} onClick={() => b.openFile(r.parentFileId)}>
              <span className="nx-vault-usedbox"><PicOf id={r.parentFileId} name={r.parentName} /></span>
              <span className="nx-vault-cap nx-s12">{r.parentName.replace(/\.[a-z]+$/i, "")}</span>
            </button>
          ))}
        </div>
      )}
      {!list && data.length > SHOWN && <p className="nx-q nx-s12">and {data.length - SHOWN} more</p>}
    </Section>
  );
}

function Contains({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const { data, error } = useContains(file.latest_version_id);
  if (error) return <Section title="Contains"><p className="nx-q">Could not read what it contains.</p></Section>;
  if (!data) return null;
  if (!data.length) return <Section title="Contains"><p className="nx-q">References not recorded.</p></Section>;
  const uniq = [...new Map(data.map((d) => [d.childFileId ?? d.childPathHint, d])).values()];
  const lost = uniq.filter((d) => !d.resolved).length;
  return (
    <Section title="Contains" count={uniq.length}>
      <ul className="nx-vault-usedlist">
        {uniq.slice(0, 8).map((d) => (
          <li key={d.childFileId ?? d.childPathHint}>
            {d.resolved ? <button type="button" className="nx-vault-pickrow" onClick={() => b.openFile(d.childFileId!)}><MiniOf id={d.childFileId!} name={d.childName} /><span className="nx-cut">{d.childName}</span></button>
              : <span className="nx-vault-pickrow nx-q"><span className="nx-vault-mini" /><span className="nx-cut" data-tip={d.childPathHint}>{d.childName}, not in the vault</span></span>}
          </li>
        ))}
      </ul>
      {uniq.length > 8 && <p className="nx-q nx-s12">and {uniq.length - 8} more. Assembly shows them all.</p>}
      {lost > 0 && uniq.length > 8 && <p className="nx-q nx-s12">{plural(lost, "reference")} not found in the vault.</p>}
    </Section>
  );
}

/** Any file of this vault by id: its local bytes, or what this computer has seen. */
export function PicOf({ id, name }: { id: string; name: string }) {
  const { v } = useBrowser();
  const f = v.fileById.get(id);
  const s = v.states.get(id);
  const h = f && s ? hereMark(f, s) : null;
  return <PartPicture path={s?.local?.absolutePath ?? null} sha={s?.local?.sha256 ?? f?.latest?.sha256 ?? null} name={f?.name ?? name} here={h ? <Mark name={h.mark} title={h.tip} /> : undefined} withWho={s?.who === "me" ? (s.draft ? undefined : <Mark name="gold" />) : s?.who === "other" && s.lock ? <Face name={v.nameOf(s.lock.user_id)} size={20} alone /> : undefined} />;
}
export function MiniOf({ id, name }: { id: string; name: string }) {
  const { v } = useBrowser();
  const f = v.fileById.get(id);
  const s = v.states.get(id);
  return <span className="nx-vault-mini"><PartPicture path={s?.local?.absolutePath ?? null} sha={s?.local?.sha256 ?? f?.latest?.sha256 ?? null} name={f?.name ?? name} mini /></span>;
}

/** A file that is only on this computer: not a vault file yet, or never going to be one. */
export function LocalInspector({ local, why, error, stageH, goneId }: { local: LocalFile; why: LocalWhy; error?: string; stageH: number; goneId?: string }) {
  const b = useBrowser();
  const { v } = b;
  const settled = useSettled(local.absolutePath);
  const solver = why === "notStored";
  const huge = why === "huge";
  const [busy, setBusy] = useState(false);
  const menu: ReactNode = <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, localMenu(b, local, why, goneId), { align: "end", label: "More" })} />;
  return (
    <Shown stage={<PartStage path={solver ? null : local.absolutePath} sha={solver ? null : local.sha256} name={local.basename} live={settled && !solver} height={stageH} stageClassName="nx-vault-stage" />}>
      <div className="nx-vault-head">
        <ObjectHead
          name={<span className="nx-vault-name">{local.basename}</span>}
          facts={goneId ? `Deleted from the vault, ${sizeText(local.sizeBytes)}. This copy is still on this computer.` : huge ? `Only on this computer, ${sizeText(local.sizeBytes)}. Too big to be added by itself.` : solver ? `Solver output, ${sizeText(local.sizeBytes)}. The vault does not store it.` : `Only on this computer, ${sizeText(local.sizeBytes)}. Not in the vault.`}
          actions={
            <>
              <Button onClick={() => void v.verbs.show(local.absolutePath)}>{WORDS.show}</Button>
              {goneId ? <Button busy={busy} why={putBackLocalWhy(b, goneId)} onClick={() => { setBusy(true); void putBackLocal(b, goneId, local.basename).finally(() => setBusy(false)); }}>Put back</Button> : solver || huge ? <Button onClick={() => void navigator.clipboard?.writeText(local.absolutePath).then(() => b.say("Path copied."))}>Copy path</Button>
                : <Button busy={busy} why={writeWhy(v)} onClick={() => { setBusy(true); void addLocals(b, [local]).finally(() => setBusy(false)); }}>Add to the vault</Button>}
              {menu}
            </>
          }
        >
          {error && <p className="nx-danger">{refusal(error)}</p>}
          {goneId && <p className="nx-q nx-s12">It stands in Deleted, with its history. Added again it would be a second file without one.</p>}
          {solver && <p className="nx-q nx-s12">Zip it to store it.</p>}
          {huge && <p className="nx-q nx-s12">Everyone's Helios would download it. Keep it somewhere else and share its path, or add it under More.</p>}
          {why === "adding" && <MarkText name="ask">Adding</MarkText>}
        </ObjectHead>
      </div>
      <Section><Facts rows={[["Where", <span key="w" className="nx-vault-break">{local.relativePath}</span>], ["Kind", fileKind(local.basename).word]]} /></Section>
    </Shown>
  );
}

export const isWin = OS === "win";
