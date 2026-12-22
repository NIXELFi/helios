/** The lines that reach someone, and the dialogs for what nothing can undo. */
import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Command, ConfirmDialog, MOD, ReachLine, TextField, WORDS, ageText, buttonOrder, dateText, plural, sizeText, readDraft, useDraft, writeDraft } from "../kit";
import { nameProblem } from "../../modules/vault/data/name-rules";
import { movesUp, useSwYears } from "../../modules/vault/data/useSwYears";
import { useWhereUsed, type WhereUsedRow } from "../../modules/vault/data/useReferences";
import type { VaultFile } from "../../modules/vault/data/types";
import { useBrowser, type Ask, type Browser, type Line } from "./ctx";
import { hasEdits, isAssembly, isCad, type FileState } from "./state";
import { jobWhy, useFileJob } from "./services/jobs";
import { vaultStore } from "./services/store";
import { useSavedAt } from "./useSavedAt";
import { getVersionWhy, putBackWhy } from "./guards";
import type { BatchResult } from "../../modules/vault/data/useVaultBatchOps";
import { nextNum } from "./plan";
import type { Outcome } from "./services/verbs";
import { named, refusal } from "./words";

/** `note:<fileId>`: the half typed note belongs to its file. */
export const noteKey = (id: string): string => `note:${id}`;

export const usedText = (rows: readonly WhereUsedRow[] | null): string | null => {
  if (!rows?.length) return null;
  return `Used in ${rows.length}.`;
};

/** The line of one file, under its buttons. Null when the open line is not about it. */
export function FileLine({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const l = b.line;
  if (!l) return null;
  if (l.kind === "delete") return l.ids.length === 1 && l.ids[0] === file.id ? <DeleteLine ids={l.ids} /> : null;
  if (l.kind === "move") return l.ids.length === 1 && l.ids[0] === file.id ? <MoveLine ids={l.ids} /> : null;
  if (!("fileId" in l) || l.fileId !== file.id) return null;
  return <OneLine key={l.kind + file.id} l={l} file={file} st={st} />;
}

function OneLine({ l, file, st }: { l: Extract<Line, { fileId: string }>; file: VaultFile; st: FileState }) {
  switch (l.kind) {
    case "checkin":
      return <CheckInLine file={file} st={st} />;
    case "stale":
      return <StaleLine file={file} st={st} note={l.note} why={l.why} asSaved={l.asSaved === true} />;
    case "takeback":
      return <TakeBackLine file={file} version={l.version} />;
    case "putback":
      return <PutBackLine file={file} st={st} version={l.version} />;
    case "keep":
      return <KeepLine file={file} st={st} />;
    case "replace":
      return <ReplaceLine file={file} st={st} />;
    case "getversion":
      return <GetVersionLine file={file} st={st} version={l.version} />;
    case "release":
      return <ReleaseLine file={file} lock={l.lock} />;
    case "message":
      return <MessageLine file={file} st={st} />;
    case "deleteFromVault":
      return <DeleteGoneLine file={file} />;
  }
}

/** One send at a time, its words in the line's own place. */
function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async <T,>(work: () => Promise<T>): Promise<T> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, send };
}

/** What is not known to be saved, and the one tick that says the saved copy is the one. */
function UnsavedTick({ file, st, savedAt, on, onChange, act = "checkin" }: { file: VaultFile; st: FileState; savedAt: Date | null; on: boolean; onChange: (v: boolean) => void; act?: "checkin" | "giveback" | "get" }) {
  const at = savedAt ? dateText(savedAt, { time: true }) : null;
  return (
    <div className="nx-vault-unsaved">
      <span>{st.saved === "unsaved" ? (isCad(file.name) ? "It is open in SolidWorks and may hold newer changes." : "It is open in another program and may hold newer changes.") : "SolidWorks may hold newer changes."}</span>
      <Checkbox checked={on} onChange={onChange}>{act === "get" ? `The saved copy is the one${at ? `, ${at}` : ""}` : act === "giveback" ? (at ? `Give back as saved ${at}` : "Give it back anyway") : at ? `Check in as saved ${at}` : "Check in what is saved"}</Checkbox>
    </div>
  );
}
const saveWhy = (file: VaultFile) => (isCad(file.name) ? "Save it in SolidWorks first, or say that the saved copy is the one" : "Save and close it first, or say that the saved copy is the one");

function CheckInLine({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const { v } = b;
  const s = useSend();
  const job = useFileJob(file.id);
  const used = useWhereUsed(file.id);
  const [asSaved, setAsSaved] = useState(false);
  const [unsaved, setUnsaved] = useState(st.saved !== "saved");
  const [raw, setRaw] = useState<string | null>(null);
  const savedAt = useSavedAt(st.local?.absolutePath ?? null, st.local?.sha256 ?? null);
  useEffect(() => {
    if (st.saved !== "saved") setUnsaved(true);
  }, [st.saved]);
  const next = `v${nextNum(file, st)}`;
  const size = st.local ? `, ${sizeText(st.local.sizeBytes)}` : "";
  const fork = st.here === "twoVersions" || st.noBase === true;
  const why = st.noBase ? "Helios does not know which version yours was made from." : `Yours was made from v${st.baseNum}.`;
  // The bytes of the draft are v1 already: no version is made, and a note would be dropped.
  const first = st.draft && !hasEdits(st) && !!file.latest;
  const from = st.draft ? `Everyone will see it as ${next}${size}.${first ? " A note can be added with the next version." : ""}`
    : st.noBase ? `${why} Helios asks about v${file.latest?.version_num ?? 0} before it sends.`
    : fork ? `Yours was made from v${st.baseNum ?? "an older version"}. Helios asks about v${file.latest?.version_num ?? 0} before it sends.`
    : hasEdits(st) ? `v${file.latest?.version_num ?? 0} to ${next}${size}.` : `${st.here === "current" ? "Nothing changed here. " : ""}It is given back, with no new version.`;
  const where = usedText(used.data);
  const same = !hasEdits(st) && !st.draft;
  const { yearOf } = useSwYears();
  const up = same || st.draft ? null : movesUp(yearOf(st.local?.sha256), yearOf(file.latest?.sha256), file.latest?.version_num ?? 0);
  const commit = async (note: string) => {
    // It was never made from the newest: the question comes before anything is sent.
    if (fork) return b.openLine({ kind: "stale", fileId: file.id, note: note || null, why, asSaved });
    // Bytes that are not the newest are nothing to send: only the lock goes.
    const r = await s.send(() => (same && (!unsaved || st.here !== "current") ? v.verbs.giveBack(file.id, { asSaved }) : v.verbs.checkIn(file.id, note || null, { asSaved, expectUnchanged: same || first })));
    if (r.ok) {
      // Words typed while it still had edits were not sent with this one.
      if (!first) writeDraft(noteKey(file.id), "");
      b.openLine(null);
      b.say(r.version
        ? { text: `${file.name} is v${r.version.version_num}.`, action: { label: "Take it back...", keep: true, run: () => { b.openFile(file.id); b.openLine({ kind: "takeback", fileId: file.id, version: r.version! }); } } }
        : { text: named(file.name, r.text) });
      return;
    }
    if (r.needs === "stale") return b.openLine({ kind: "stale", fileId: file.id, note: note || null, why: r.text, asSaved });
    if (r.needs === "unsaved") setUnsaved(true);
    setRaw(r.raw ?? null);
    s.setError(r.text);
  };
  return (
    <ReachLine
      key={same ? "back" : first ? "first" : "in"}
      commit={same ? "Give back" : fork ? "Go on..." : "Check in"}
      commitEmpty={same || first ? undefined : fork ? "Go on without a note..." : "Check in without a note"}
      field={same || first ? undefined : { label: "What changed?", draftKey: noteKey(file.id), rows: 2 }}
      busy={s.busy}
      error={s.error}
      raw={raw}
      status={s.busy ? (job?.text ?? "Looking at the file") : undefined}
      why={unsaved && !asSaved ? saveWhy(file) : null}
      extra={unsaved ? <UnsavedTick file={file} st={st} savedAt={savedAt} on={asSaved} onChange={setAsSaved} act={same ? "giveback" : "checkin"} /> : null}
      onCommit={(t) => void commit(t)}
      onClose={() => b.openLine(null)}
      testId="checkin-confirm"
      fieldTestId="checkin-note"
    >
      <div className="nx-b5 nx-vault-break">{same ? "Give back" : "Check in"} {file.name}</div>
      <div className="nx-q">{from} {where}</div>
      {up && <div className="nx-danger" role="status">{up}</div>}
      {file.name.match(/\.sldasm$/i) && used.error ? <div className="nx-q">Could not read what uses it.</div> : null}
    </ReachLine>
  );
}

/** `force` answers one question only, "somebody checked in since". What is saved is still asked on its own. */
function StaleLine({ file, st, note, why, asSaved: ticked }: { file: VaultFile; st: FileState; note: string | null; why: string; asSaved: boolean }) {
  const b = useBrowser();
  const s = useSend();
  const job = useFileJob(file.id);
  const [asSaved, setAsSaved] = useState(ticked);
  const [unsaved, setUnsaved] = useState(st.saved !== "saved");
  useEffect(() => {
    if (st.saved !== "saved") setUnsaved(true);
  }, [st.saved]);
  const savedAt = useSavedAt(st.local?.absolutePath ?? null, st.local?.sha256 ?? null);
  // The version this answer is about. It does not follow the file: what was read is what may be replaced.
  const [over, setOver] = useState(file.latest ?? null);
  // The server refused: another one landed, and the list may not have it yet.
  const [waiting, setWaiting] = useState(false);
  // One was sent and not refused: no answer. The newest may be that one.
  const [sent, setSent] = useState(false);
  const live = file.latest ?? null;
  const moved = (live?.id ?? null) !== (over?.id ?? null);
  const who = (v: typeof over) => (v?.author_id ? b.v.nameOf(v.author_id) : "Somebody");
  const num = over?.version_num ?? 0;
  const again = () => {
    setOver(live);
    setWaiting(false);
    setSent(false);
    s.setError(null);
  };
  const ready = waiting && moved;
  useEffect(() => {
    if (ready) s.setError(null);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (moved && !s.busy)
    return (
      <ReachLine key="moved" commit={`Look at v${live?.version_num ?? 0}`} safe testId="stale-moved" onClose={() => b.openLine(null)} onCommit={again}>
        <div className="nx-vault-break">{sent && live?.author_id === b.v.me ? `v${live.version_num} of ${file.name} is checked in by you, ${dateText(live.created_at, { time: true })}. Yours may have arrived after all: look before you send it again.` : `${who(live)} checked in v${live?.version_num ?? 0} of ${file.name} meanwhile${live ? `, ${dateText(live.created_at, { time: true })}` : ""}. ${sent ? "What you sent got no answer." : "Nothing was sent."}`}</div>
        <div className="nx-q nx-vault-break">{note ? `Note: ${note}` : "Without a note."}</div>
      </ReachLine>
    );
  return (
    <ReachLine
      key="ask"
      commit={`Check in as v${num + 1} anyway`}
      safe
      busy={s.busy}
      error={s.error}
      status={s.busy ? job?.text : undefined}
      why={waiting ? "Reading which version is newest" : unsaved && !asSaved ? saveWhy(file) : null}
      extra={unsaved ? <UnsavedTick file={file} st={st} savedAt={savedAt} on={asSaved} onChange={setAsSaved} /> : null}
      testId="stale-confirm"
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.checkIn(file.id, note, { force: true, over: over?.sha256 ?? null, asSaved }));
        if (!r.ok) {
          if (r.needs === "unsaved") {
            setUnsaved(true);
            setAsSaved(false);
          }
          // The version named here is not the newest anymore: the line stays and asks about the next one.
          if (r.needs === "stale") setWaiting(true);
          else if (!r.needs) setSent(true);
          return s.setError(r.text);
        }
        // Only the words that were sent are forgotten.
        if (note !== null && readDraft(noteKey(file.id)).trim() === note.trim()) writeDraft(noteKey(file.id), "");
        b.openLine(null);
        b.say(r.version ? `${file.name} is v${r.version.version_num}.` : named(file.name, r.text));
      }}
    >
      <div>{why}</div>
      <div className="nx-vault-break">{who(over)} checked in v{num} of {file.name}{over ? ` ${dateText(over.created_at, { time: true })}` : ""}. Your file becomes the newest and v{num} stays in the history. Only do this if yours already holds those changes.</div>
      <div className="nx-q nx-vault-break">{note ? `Note: ${note}` : "Without a note."}</div>
    </ReachLine>
  );
}

function TakeBackLine({ file, version }: { file: VaultFile; version: import("../../modules/vault/data/types").Version }) {
  const b = useBrowser();
  const s = useSend();
  const st = b.v.states.get(file.id);
  const moved = file.latest_version_id !== version.id ? "A newer version was checked in since." : st?.who === "other" ? "Somebody else has it now." : st?.who === "me" ? "It is yours already." : null;
  return (
    <ReachLine
      commit="Take it back"
      busy={s.busy}
      error={s.error}
      why={moved}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.takeBack(file.id, version));
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.say(named(file.name, r.text));
      }}
    >
      <div className="nx-vault-break">Check {file.name} out again and keep your edits. v{version.version_num} stays in the history.</div>
      {moved && <div className="nx-q">{moved}</div>}
    </ReachLine>
  );
}

function PutBackLine({ file, st, version }: { file: VaultFile; st: FileState; version: import("../../modules/vault/data/types").Version }) {
  const b = useBrowser();
  const s = useSend();
  const why = putBackWhy(b.v, st, file);
  return (
    <ReachLine
      commit={`Put v${version.version_num} back`}
      busy={s.busy}
      error={s.error}
      why={why}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.putVersionBack(file.id, version.id, version.version_num));
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.setScrub(null);
        b.say(named(file.name, r.text));
      }}
    >
      <div className="nx-vault-break">Put v{version.version_num} of {file.name} back. It is written again as v{(file.latest?.version_num ?? 0) + 1} for everyone, and v{file.latest?.version_num} stays in the history.{st.who === "me" ? " Your check out ends." : ""}{st.local ? " The copy on this computer becomes it." : ""}</div>
      {why && <div className="nx-q">{why}</div>}
    </ReachLine>
  );
}

/** A loose edit: lock it and keep the bytes. */
function KeepLine({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const s = useSend();
  return (
    <ReachLine
      commit="Check out and keep"
      busy={s.busy}
      error={s.error}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.checkOut(file.id, "keep"));
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.say(named(file.name, r.text));
      }}
    >
      {st.here === "behind"
        ? <div className="nx-vault-break">{file.name} is open here and may hold changes that are not saved, so v{file.latest?.version_num} is not put over it. Check it out and keep the copy you have{st.localNum !== null ? `, v${st.localNum}` : ""}. Checking in later will ask about v{file.latest?.version_num}. Or save and close it first, and check out the newest.</div>
        : <div className="nx-vault-break">Check out {file.name} and keep the edits on this computer. Nothing is downloaded.</div>}
      {st.here === "twoVersions" && <div>Your copy is on v{st.baseNum}. The vault has v{file.latest?.version_num}. Checking in later will ask about that.</div>}
    </ReachLine>
  );
}

/** Mod E on a loose file: the copy is not what the vault has. Ask before anything is written over. */
function ReplaceLine({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const n = file.latest?.version_num;
  const s = useSend();
  return (
    <ReachLine
      commit="Check out and keep my copy"
      busy={s.busy}
      error={s.error}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.checkOut(file.id, "keep"));
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.say(named(file.name, r.text));
      }}
    >
      <div className="nx-vault-break">{file.name} was edited here and is not checked out, so nothing was put over it. Checking it out keeps your copy as it is.</div>
      {n !== undefined && (
        <>
          <div className="nx-q">To start from the vault's v{n} instead, get that first. Helios keeps your copy where you say.</div>
          <div><Command why={getVersionWhy(b.v, st, false)} testId="replace-get" onClick={() => b.openLine({ kind: "getversion", fileId: file.id, version: null })}>Get v{n}...</Command></div>
        </>
      )}
    </ReachLine>
  );
}

/** The bytes of one version here, whatever is here now. What was edited is kept first, unless the person says otherwise. */
function GetVersionLine({ file, st, version }: { file: VaultFile; st: FileState; version: import("../../modules/vault/data/types").Version | null }) {
  const b = useBrowser();
  const { v } = b;
  const s = useSend();
  const edits = hasEdits(st);
  const [keep, setKeep] = useState(true);
  const [seen] = useState(st.local?.sha256 ?? null);
  const [asSaved, setAsSaved] = useState(false);
  const unsure = st.saved === "unknown" && !!st.local;
  const savedAt = useSavedAt(unsure ? st.local!.absolutePath : null, seen);
  const num = version?.version_num ?? file.latest?.version_num;
  const newest = file.latest?.version_num;
  const older = !!version && version.id !== file.latest_version_id;
  const why = getVersionWhy(v, st, older);
  return (
    <ReachLine
      commit={edits ? (keep ? `Keep mine, get v${num}` : `Throw mine away, get v${num}`) : `Get v${num}`}
      extra={
        <>
          {unsure && <UnsavedTick file={file} st={st} savedAt={savedAt} on={asSaved} onChange={setAsSaved} act="get" />}
          {edits && <Checkbox checked={keep} onChange={setKeep}>Keep a copy of mine first. You choose where.</Checkbox>}
        </>
      }
      busy={s.busy}
      error={s.error}
      why={why ?? (unsure && !asSaved ? saveWhy(file) : null)}
      testId="get-version"
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => v.verbs.getVersion(file.id, version, { asSaved: asSaved && unsure, ...(edits ? { mine: keep ? "keep" as const : "discard" as const, seen } : {}) }));
        if (r.cancelled) return;
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.setScrub(null);
        b.say(named(file.name, r.text));
      }}
    >
      <div className="nx-vault-break">
        {edits ? `Your edited copy${st.baseNum !== null ? `, made from v${st.baseNum},` : ""} is replaced by v${num} on this computer. ` : `The copy of ${file.name} on this computer becomes v${num}. `}
        {st.who === "me" ? "It stays checked out to you. " : ""}Nothing changes for anyone else.
        {edits && !keep ? " Nothing brings your edits back." : ""}
      </div>
      {older && <div>The newest stays v{newest}.{v.mode === "auto" ? ` Helios gets new versions by itself here, so v${newest} comes back the next time it syncs. To look at v${num} longer, save a copy instead.` : ""}</div>}
      {why && <div className="nx-q">{why}</div>}
    </ReachLine>
  );
}

function ReleaseLine({ file, lock }: { file: VaultFile; lock: import("../../modules/vault/data/types").Lock }) {
  const b = useBrowser();
  const s = useSend();
  const who = b.v.nameOf(lock.user_id);
  return (
    <ReachLine
      commit="Release the lock"
      field={{ label: "Why?", draftKey: `release:${file.id}`, required: "Say why. It goes in the record.", rows: 2 }}
      busy={s.busy}
      error={s.error}
      onClose={() => b.openLine(null)}
      onCommit={async (reason) => {
        const r = await s.send(() => b.v.verbs.release(lock, reason));
        if (!r.ok) return s.setError(r.text);
        writeDraft(`release:${file.id}`, "");
        b.openLine(null);
        b.say(named(file.name, r.text));
      }}
    >
      <div className="nx-vault-break">Release {who}'s lock on {file.name}, held {ageText(lock.acquired_at)}. Anything they changed and did not check in stays on their computer as an edit that is not checked out.</div>
      <div className="nx-q">They are not told by Helios. Tell them.</div>
    </ReachLine>
  );
}

/** Nothing sends a message yet, so this does not pretend to. */
function MessageLine({ file, st }: { file: VaultFile; st: FileState }) {
  const b = useBrowser();
  const key = `ask:${file.id}`;
  const who = st.lock ? b.v.nameOf(st.lock.user_id) : "";
  const first = who.split(/\s+/)[0] ?? "";
  const [text, setText] = useDraft(key);
  useEffect(() => {
    if (!text && st.lock) setText(`${first}, you have had ${file.name} checked out for ${ageText(st.lock.acquired_at)}. Can you check it in or give it back?`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <ReachLine
      commit="Copy the message"
      field={{ label: "Message", draftKey: key, rows: 3 }}
      onClose={() => b.openLine(null)}
      onCommit={(t) => {
        void navigator.clipboard?.writeText(t).then(() => b.say(`Copied. Paste it to ${first}.`), () => b.say({ text: "It could not be copied.", tone: "error" }));
        b.openLine(null);
      }}
    >
      <div>To {who}. Helios cannot send it: it is copied for Slack or mail.</div>
    </ReachLine>
  );
}

const looking = "Looking where it is used.";
const deleteUsage = (used: ReturnType<typeof useWhereUsed>) =>
  used.loading ? looking : used.error ? "Could not read where it is used." : usedText(used.data);

function DeleteGoneLine({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const s = useSend();
  const used = useWhereUsed(file.id);
  return (
    <ReachLine
      commit="Delete from the vault"
      why={used.loading ? looking : null}
      safe={used.loading || !!used.error}
      busy={s.busy}
      error={s.error}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const r = await s.send(() => b.v.verbs.deleteFiles([file.id]));
        if (!r.done.length) return s.setError(refusal(r.result?.outcomes[0]?.reason ?? "It was not deleted."));
        b.openLine(null);
        b.say(undoDelete(b, r, [file.id]));
      }}
    >
      <div className="nx-vault-break">{file.name} is gone from this computer. Delete it from the vault too, for everyone. {deleteUsage(used)}</div>
    </ReachLine>
  );
}

/**
 * Deleting is undone by putting back; the lock does not come back with it. What
 * went is said even when the run was stopped: it left everyone's vault.
 */
export function undoDelete(b: Browser, r: { done: readonly string[]; result: BatchResult | null }, asked: readonly string[], kept: readonly string[] = []) {
  const ids = r.done;
  const n = ids.length;
  const bad = r.result?.outcomes.filter((o) => o.kind === "failed") ?? [];
  const nameOf = (id: string) => b.v.fileById.get(id)?.name ?? "The file";
  const name = n === 1 ? nameOf(ids[0]!) : null;
  const head = r.result?.stopped || r.result?.aborted ? `Stopped. Deleted ${n} of ${asked.length}.` : name ? `${name} was deleted. It is in Deleted.` : `Deleted ${plural(n, "file")}.`;
  return {
    text: bad.length ? `${head} ${plural(bad.length, "file")} did not go: ${bad[0]!.name}.` : head,
    action: {
      label: "Undo",
      run: () => void b.v.verbs.restoreFiles(ids).then((x) => {
        if (x.failed.length || x.stopped) return b.say({ text: `${x.stopped ? "Stopped. " : ""}Put back ${x.done.length} of ${n}.${x.failed.length ? ` ${x.failed[0]!.why}` : ""}`, tone: "error" });
        b.pickRows(x.done);
        // The lock ended with the delete. What was edited here is offered the way back.
        const mine = kept.filter((id) => x.done.includes(id));
        b.say({
          text: name ? `${name} is back${mine.length ? ", not checked out" : ""}.` : `Put back ${plural(x.done.length, "file")}${mine.length ? `. ${mine.length} of yours not checked out` : ""}.`,
          action: keepAction(b, mine, nameOf),
        });
      }),
    },
  };
}

interface Risk { mine: VaultFile[]; edited: VaultFile[]; open: VaultFile[]; drafts: VaultFile[]; held: { file: VaultFile; who: string }[] }
/** What a delete takes with it: check outs, and what is here and nowhere else (the delete takes the only road those bytes had). */
export function riskOf(v: Browser["v"], files: readonly VaultFile[]): Risk {
  const r: Risk = { mine: [], edited: [], open: [], drafts: [], held: [] };
  for (const f of files) {
    const st = v.states.get(f.id);
    if (!st) continue;
    if (st.who === "me") r.mine.push(f);
    if (st.who === "other" && st.lock) r.held.push({ file: f, who: v.nameOf(st.lock.user_id) });
    if (hasEdits(st)) r.edited.push(f);
    else if (st.draft && st.local) r.drafts.push(f);
    if (st.saved !== "saved" && st.who === "me") r.open.push(f);
  }
  return r;
}
const isRisky = (r: Risk): boolean => r.edited.length + r.open.length + r.drafts.length > 0;

/** At most this many files are deleted without the line; more always ask. */
export const QUICK_DELETE_MAX = 3;
/** A file checked in or added this recently always asks. */
export const QUICK_DELETE_RECENT_MS = 10 * 60_000;
/** Deletes under way, by file: a second press (key repeat) does nothing while the first runs. */
const deleting = new Set<string>();
/**
 * Why a delete must ask first, or null when the line would only say "it stays in
 * Deleted": nobody has it (not someone else, not me, whose check out would end),
 * nothing here is in no version or unsaved, and it is a few files. Whether an
 * assembly uses it is asked of the server after this (deleteOrAsk).
 */
export function quickDeleteWhyNot(v: Pick<Browser["v"], "fileById" | "states"> & { files?: readonly VaultFile[] | null }, ids: readonly string[], now = Date.now()): string | null {
  if (!ids.length || ids.length > QUICK_DELETE_MAX) return "many";
  const files = ids.map((id) => v.fileById.get(id));
  if (files.some((f) => !f)) return "gone";
  // Where-used sees only checked-in references. A part or assembly may be in an
  // assembly somebody has checked out and not checked in yet: ask while any is out.
  const assemblyOut = () => (v.files ?? [...v.fileById.values()]).some((f) => isAssembly(f.name) && (v.states.get(f.id)?.who ?? "nobody") !== "nobody");
  for (const f of files as VaultFile[]) {
    // Just added or checked in: it may be what someone is working with right now.
    const at = Math.max(Date.parse(f.latest?.created_at ?? "") || 0, Date.parse(f.created_at ?? "") || 0);
    if (now - at < QUICK_DELETE_RECENT_MS) return "recent";
    if (/\.(sldprt|sldasm)$/i.test(f.name) && assemblyOut()) return "assembly out";
    const st = v.states.get(f.id);
    if (!st) return "unknown";
    // "asking": the lock list has not answered, so nobody is not known.
    if (st.who !== "nobody") return st.who === "me" ? "mine" : "held";
    if (st.saved !== "saved") return "open";
    if (st.draft || st.unproven || !["current", "behind", "notHere"].includes(st.here)) return "only here";
  }
  return null;
}

/**
 * Delete at once with Undo when nothing is lost by it (quickDeleteWhyNot) and no
 * assembly uses it now; anything else, or any doubt, opens the delete line as before.
 */
export async function deleteOrAsk(b: Browser, ids: readonly string[]): Promise<void> {
  if (ids.some((id) => deleting.has(id))) return;
  for (const id of ids) deleting.add(id);
  try {
    await quickOrAsk(b, ids);
  } finally {
    for (const id of ids) deleting.delete(id);
  }
}
async function quickOrAsk(b: Browser, ids: readonly string[]): Promise<void> {
  const before = b.selNow?.();
  const ask = () => {
    // Something else was picked during the wait: a question that opens by itself would be read as about that.
    const now = b.selNow?.();
    if (!before || !now || (before.size === now.size && [...before].every((id) => now.has(id)))) return b.openLine({ kind: "delete", ids });
    const name = ids.length === 1 ? (b.v.fileById.get(ids[0]!)?.name ?? "The file") : plural(ids.length, "file");
    b.say({ text: `${name} ${ids.length === 1 ? "was" : "were"} not deleted. It has to be asked first.`, action: { label: "Delete...", run: () => b.openLine({ kind: "delete", ids }) } });
  };
  if (quickDeleteWhyNot(b.v, ids) || !b.whereUsed) return ask();
  let used = true;
  try {
    used = (await Promise.all(ids.map((id) => b.whereUsed!(id)))).some((rows) => rows.length > 0);
  } catch {
    // Not known: ask, the line says where it is used or that it could not tell.
  }
  // Looked at again after the wait: someone may have taken it meanwhile.
  const now = vaultStore.get();
  if (used || !now || quickDeleteWhyNot(now, ids)) return ask();
  const r = await b.v.verbs.deleteFiles(ids);
  const bad = r.result?.outcomes.filter((o) => o.kind === "failed") ?? [];
  if (!r.done.length) return b.say({ text: bad[0] ? refusal(bad[0].reason, bad[0].name) : r.result?.stopped ? "Stopped. Nothing was deleted." : "Nothing was deleted.", tone: "error" });
  b.say(undoDelete(b, r, ids));
}
function RiskWords({ r, one }: { r: Risk; one: boolean }) {
  if (!isRisky(r)) return null;
  const n = r.edited.length;
  const names = (fs: readonly VaultFile[]) => (fs.length <= 2 ? `: ${fs.map((f) => f.name).join(", ")}` : "");
  return (
    <div className="nx-b5 nx-vault-break">
      {[
        n ? `${plural(n, "file")} ${n === 1 ? "holds" : "hold"} changes that are in no version${names(r.edited)}.` : null,
        r.drafts.length ? `${plural(r.drafts.length, "draft")} ${r.drafts.length === 1 ? "was" : "were"} never checked in${names(r.drafts)}.` : null,
        r.open.length ? `${r.open.length} may be unsaved${names(r.open)}.` : null,
      ].filter(Boolean).join(" ")}
      {one ? null : " The copies on this computer stay, not checked out."}
    </div>
  );
}

/** How long Delete waits for the checks. What is left by then is said to be unchecked. */
const USAGE_WAIT_MS = 10_000;

/** Read in small batches so a large selection cannot flood the server. */
function useBulkUsage(ids: readonly string[], b: Browser) {
  const [result, setResult] = useState<{ ids: readonly string[]; text: string } | null>(null);
  useEffect(() => {
    if (ids.length < 2) return;
    let closed = false;
    const name = (id: string) => b.v.fileById.get(id)?.name;
    const read = b.whereUsed;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), USAGE_WAIT_MS); });
    async function check() {
      const warnings: string[] = [];
      const unknown: string[] = [];
      const batchSize = 3;
      for (let i = 0; i < ids.length; i += batchSize) {
        const batch = ids.slice(i, i + batchSize);
        const results = await Promise.race([Promise.allSettled(batch.map(async (id) => read?.(id))), late]);
        if (closed) return;
        if (!results) {
          unknown.push(...ids.slice(i).map((id) => name(id) ?? "a selected file"));
          break;
        }
        results.forEach((r, j) => {
          const file = name(batch[j]!) ?? "a selected file";
          if (r.status === "rejected" || !r.value) return unknown.push(file);
          const rows = r.value;
          if (!rows.length) return;
          const first = name(rows[0]!.parentFileId) ?? "an assembly";
          warnings.push(`${file} is used in ${first}${rows.length > 1 ? ` and ${rows.length - 1} more` : ""}.`);
        });
      }
      clearTimeout(timer);
      const shown = warnings.slice(0, 3);
      if (warnings.length > 3) shown.push(`Also in use: ${plural(warnings.length - 3, "other file")}.`);
      if (unknown.length) shown.push(`Could not check where ${unknown.length === 1 ? unknown[0] + " is" : unknown.length + " files are"} used.`);
      setResult({ ids, text: shown.join(" ") });
    }
    void check();
    return () => { closed = true; clearTimeout(timer); };
    // The browser object is rebuilt on each render. Only a new line needs a new read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  return ids.length < 2 ? "" : result?.ids === ids ? result.text : null;
}

export function DeleteLine({ ids }: { ids: readonly string[] }) {
  const b = useBrowser();
  const s = useSend();
  const files = ids.map((id) => b.v.fileById.get(id)).filter((f): f is VaultFile => !!f);
  const used = useWhereUsed(ids.length === 1 ? ids[0]! : null);
  const bulk = useBulkUsage(ids, b);
  const stOf = (f: VaultFile) => b.v.states.get(f.id);
  const mine = files.filter((f) => stOf(f)?.who === "me").length;
  const held = files.flatMap((f) => {
    const st = stOf(f);
    return st?.who === "other" && st.lock ? [{ file: f, who: b.v.nameOf(st.lock.user_id) }] : [];
  });
  // What is here and nowhere else: the delete takes the only road those bytes had.
  const edited = files.filter((f) => { const st = stOf(f); return !!st && (hasEdits(st) || (st.draft && !!st.local)); });
  const open = files.filter((f) => stOf(f)?.saved !== "saved" && stOf(f)?.who === "me");
  const what = files.length === 1 ? files[0]!.name : plural(files.length, "file");
  const one = files.length === 1 ? files[0]! : null;
  const oneSt = one ? stOf(one) : undefined;
  const risk = edited.length > 0 || open.length > 0;
  const kept = edited.filter((f) => stOf(f)?.who === "me").map((f) => f.id);
  return (
    <ReachLine
      commit={held.length ? `Delete ${files.length === 1 ? "it" : files.length}...` : WORDS.moveToTrash.replace("...", "")}
      safe={risk || ids.length > 1 || used.loading || !!used.error}
      why={bulk === null ? "Checking where these files are used." : used.loading ? looking : null}
      busy={s.busy}
      error={s.error}
      testId="delete-confirm"
      extra={risk && one && oneSt?.who === "me" && oneSt.local ? <div><Button onClick={() => b.openLine({ kind: "checkin", fileId: one.id })} testId="delete-checkin">Check in...</Button></div> : null}
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        if (held.length) return b.setAsk({ kind: "deleteHeld", ids, held, kept });
        const r = await s.send(() => b.v.verbs.deleteFiles(ids));
        const bad = r.result?.outcomes.filter((o) => o.kind === "failed") ?? [];
        if (!r.done.length) return s.setError(bad[0] ? refusal(bad[0].reason, bad[0].name) : r.result?.stopped ? "Stopped. Nothing was deleted." : "Nothing was deleted.");
        b.openLine(null);
        b.say(undoDelete(b, r, ids, kept));
      }}
    >
      {risk && (
        <div className="nx-b5">
          {one
            ? `${edited.length ? `Your changes ${one.latest && !oneSt?.draft ? `since v${one.latest.version_num} ` : ""}are not in the vault.` : ""}${open.length ? ` ${oneSt?.saved === "unsaved" ? "It is open and may hold more." : "SolidWorks may hold more."}` : ""}`.trim()
            : `${edited.length ? `${plural(edited.length, "file")} ${edited.length === 1 ? "holds" : "hold"} changes that are not in the vault.` : ""}${open.length ? ` ${open.length} may be unsaved.` : ""}`.trim()}
        </div>
      )}
      {bulk === null ? <div role="status">Checking where these files are used.</div> : bulk && <div className="nx-danger" role="status">{bulk}</div>}
      <div className="nx-vault-break">
        Delete {what} for everyone. {ids.length === 1 && deleteUsage(used)}
        {mine > 0 ? ` ${files.length === 1 ? "Your check out ends" : `${plural(mine, "check out")} of yours end`}.` : ""} It stays in Deleted and can be put back{mine > 0 ? ", but not checked out" : ""}.
      </div>
      {held.length > 0 && <div className="nx-danger">{held.slice(0, 3).map((h) => `${h.who} has ${h.file.name}`).join(". ")}{held.length > 3 ? `, and ${held.length - 3} more` : ""}. Deleting ends that.</div>}
    </ReachLine>
  );
}

export function MoveLine({ ids }: { ids: readonly string[] }) {
  const b = useBrowser();
  const { v } = b;
  const s = useSend();
  const [q, setQ] = useState("");
  const [to, setTo] = useState<string | null | undefined>(undefined);
  const files = ids.map((id) => v.fileById.get(id)).filter((f): f is VaultFile => !!f);
  const held = files.flatMap((f) => { const t = v.states.get(f.id); return t?.who === "other" && t.lock ? [{ name: f.name, who: v.nameOf(t.lock.user_id) }] : []; });
  const paths = useMemo(() => {
    const path = (id: string): string => {
      const out: string[] = [];
      let at: string | null = id;
      for (let guard = 0; at && guard < 64; guard++) {
        const f = v.folderById.get(at);
        if (!f) break;
        out.unshift(f.name);
        at = f.parent_id;
      }
      return out.join(" / ");
    };
    return [{ id: null as string | null, path: v.vault?.name ?? "Vault" }, ...(v.folders ?? []).map((f) => ({ id: f.id as string | null, path: path(f.id) })).sort((x, y) => x.path.localeCompare(y.path, "en", { numeric: true }))];
  }, [v.folders, v.folderById, v.vault]);
  const hits = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return paths.filter((p) => w.every((x) => p.path.toLowerCase().includes(x))).slice(0, 60);
  }, [paths, q]);
  const target = to === undefined ? null : paths.find((p) => p.id === to);
  return (
    <ReachLine
      commit="Move"
      why={held.length > 0 && held.length === files.length ? (held.length === 1 ? `${held[0]!.who} has it checked out` : "Others have them checked out") : target ? null : "Choose a folder"}
      busy={s.busy}
      error={s.error}
      extra={
        <div className="nx-vault-pick">
          <TextField
            value={q}
            onChange={(t) => { setQ(t); setTo(undefined); }}
            placeholder="Find a folder"
            small
            data-autofocus=""
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              // Enter takes the first folder, and the next Enter moves.
              if (!target && q.trim() && hits[0]) {
                setTo(hits[0].id);
                const box = e.currentTarget.closest(".nx-reach");
                requestAnimationFrame(() => box?.querySelector<HTMLElement>("[data-commit]")?.focus());
              }
            }}
          />
          <div className="nx-scroll" role="listbox" aria-label="Folders">
            {hits.map((p) => (
              <button key={p.id ?? "root"} type="button" role="option" aria-selected={to === p.id} className="nx-vault-pickrow" onClick={() => setTo(p.id)} data-tip={p.path.length > 44 ? p.path : undefined}>
                <span className="nx-cut">{p.path}</span>
              </button>
            ))}
            {hits.length === 0 && <p className="nx-q">No folder by that name.</p>}
          </div>
        </div>
      }
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        if (!target) return;
        const r = await s.send(() => v.verbs.move(ids, target.id));
        if (!r.moved.length && r.failed.length) return s.setError(r.failed[0]!.why);
        b.openLine(null);
        b.say(movedNote(b, r, target.id, target.path));
      }}
    >
      {held.length > 0 && <div className="nx-danger">{held.slice(0, 3).map((h) => `${h.who} has ${h.name}`).join(". ")}{held.length > 3 ? `, and ${held.length - 3} more` : ""}. {held.length === files.length ? "It stays until that is given back." : "Those stay."}</div>}
      <div className="nx-vault-break">Move {files.length === 1 ? files[0]!.name : plural(files.length, "file")}{target ? ` to ${target.path}` : ""}, for everyone.</div>
    </ReachLine>
  );
}

export interface MoveResult { moved: { id: string; from: string | null }[]; failed: { id: string; why: string }[]; left?: readonly string[] }
/** What a move did, and its undo: only what is still where this put it goes back, and what does not go back is said. */
export function movedNote(b: ReturnType<typeof useBrowser>, r: MoveResult, toId: string | null, to: string) {
  const vaultId = b.v.vaultId;
  const names = new Map(r.moved.map((m) => [m.id, b.v.fileById.get(m.id)?.name ?? "The file"]));
  const back = new Map<string | null, string[]>();
  for (const m of r.moved) back.set(m.from, [...(back.get(m.from) ?? []), m.id]);
  const n = r.moved.length;
  const one = n === 1 ? names.get(r.moved[0]!.id)! : null;
  return {
    text: `${n === 0 ? "Nothing was moved." : one ? `${one} is in ${to}.` : `Moved ${plural(n, "file")} to ${to}.`}${r.failed.length ? ` ${r.failed.length === 1 ? (b.v.fileById.get(r.failed[0]!.id)?.name ?? "One file") : plural(r.failed.length, "file")} stayed: ${r.failed[0]!.why}` : ""}${leftText(r.left ?? [], names)}`.replace(/([^.])$/, "$1."),
    tone: n === 0 ? ("error" as const) : undefined,
    action: n === 0 ? undefined : {
      label: "Undo",
      run: () => void (async () => {
        const verbs = vaultStore.get()?.verbs;
        if (!verbs) return b.say({ text: "The vault is not open, so nothing was moved back.", tone: "error" });
        const done: string[] = [];
        const failed: { id: string; why: string }[] = [];
        const left: string[] = [];
        for (const [from, ids] of back) {
          const x = await verbs.move(ids, from, { onlyFrom: toId, vaultId });
          done.push(...x.moved.map((m) => m.id));
          failed.push(...x.failed);
          left.push(...(x.left ?? []));
        }
        b.pickRows(done);
        const u = undoneMove(names, done, failed);
        b.say(left.length ? { ...u, text: `${u.text}${leftText(left, names)}` } : u);
      })(),
    },
  };
}

const leftText = (ids: readonly string[], names: ReadonlyMap<string, string>): string => (ids.length === 0 ? "" : ids.length === 1 ? ` The copy of ${names.get(ids[0]!) ?? "it"} on this computer stayed in the old folder.` : ` ${ids.length} copies on this computer stayed in the old folder.`);

/** How the undo of a move went. Pure. */
export function undoneMove(names: ReadonlyMap<string, string>, done: readonly string[], failed: readonly { id: string; why: string }[]): { text: string; tone?: "error" } {
  const n = names.size;
  if (!failed.length) return { text: n === 1 ? `${names.get(done[0]!) ?? "The file"} is back where it was.` : `Moved ${plural(done.length, "file")} back.` };
  const why = failed[0]!.why.replace(/\.$/, "");
  const first = names.get(failed[0]!.id) ?? "The file";
  if (n === 1) return { text: `${first} was not moved back: ${why}.`, tone: "error" };
  return { text: `Moved ${done.length} of ${n} back. ${failed.length === 1 ? `${first} stayed` : `${plural(failed.length, "file")} stayed`}: ${why}.`, tone: "error" };
}

/** At the foot of the list: a name for a new folder or vault. */
export function NameLine({ kind, parent }: { kind: "folder" | "vault"; parent: string | null }) {
  const b = useBrowser();
  const s = useSend();
  const [name, setName] = useState("");
  const where = kind === "vault" ? "" : parent ? (b.v.folderById.get(parent)?.name ?? "") : (b.v.vault?.name ?? "");
  const commit = async () => {
    const t = name.trim();
    if (!t || s.busy) return;
    if (kind === "vault" && nameProblem(t)) return s.setError("A name cannot hold / or \\.");
    const r = await s.send(() => (kind === "folder" ? b.v.verbs.newFolder(t, parent) : b.v.verbs.newVault(t)));
    if (!r.ok) return s.setError(r.text);
    b.openLine(null);
    if (r.made) b.pickRows([`folder:${r.made}`]);
    b.say(r.text);
  };
  return (
    <div className="nx-vault-nameline" role="group" aria-label={kind === "folder" ? "New folder" : "New vault"} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); b.openLine(null); } }}>
      <span className="nx-q">{kind === "folder" ? `New folder in ${where}` : "New vault"}</span>
      <TextField autoFocus value={name} onChange={(t) => { setName(t); s.setError(null); }} placeholder="Name" label="Name" error={s.error} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void commit(); } }} />
      {buttonOrder(
        <Button key="a" onClick={() => void commit()} busy={s.busy} why={name.trim() ? null : "It needs a name"}>{kind === "folder" ? "Make folder" : "Make vault"}</Button>,
        <Button key="b" onClick={() => b.openLine(null)}>Cancel</Button>,
      )}
    </div>
  );
}

type Named = { id: string; name: string };
/** Files a folder question named, and those of them somebody else has. */
interface Seen { files: readonly Named[]; held: readonly (Named & { who: string })[] }
const idsOf = (s: Seen) => ({ files: s.files.map((f) => f.id), held: s.held.map((f) => f.id) });
const nowOf = (b: Browser, now: NonNullable<Outcome["now"]>): Seen => ({ files: now.files, held: now.held.map((l) => ({ ...l, who: b.v.nameOf(l.user) })) });

/** What came into the folder since the question was read. Null: nothing. */
function cameIn(seen: Seen, now: Seen): string | null {
  const had = idsOf(seen);
  const files = now.files.filter((f) => !had.files.includes(f.id));
  const held = now.held.filter((f) => !had.held.includes(f.id));
  if (!files.length && !held.length) return null;
  return [
    files.length ? `${files.length <= 2 ? files.map((f) => f.name).join(" and ") : plural(files.length, "file")} ${files.length === 1 ? "was" : "were"} added since.` : null,
    ...held.slice(0, 3).map((h) => `${h.who} checked ${h.name} out since.`),
    held.length > 3 ? `${held.length - 3} more were checked out too.` : null,
    "Nothing was deleted. Look at it again, then delete it as it is now.",
  ].filter(Boolean).join(" ");
}

export function FolderDeleteLine({ folder }: { folder: import("../../modules/vault/data/types").Folder }) {
  const b = useBrowser();
  const s = useSend();
  const files = b.filesOf([`folder:${folder.id}`]);
  const risk = riskOf(b.v, files);
  const held = risk.held;
  const kept = keptOf(risk);
  const now: Seen = { files, held: held.map((h) => ({ id: h.file.id, name: h.file.name, who: h.who })) };
  // What it said when it opened, or when it last asked again: only that is agreed to.
  const [seen, setSeen] = useState(now);
  return (
    <ReachLine
      commit={held.length ? "Delete folder..." : WORDS.moveToTrash.replace("...", "")}
      safe={isRisky(risk)}
      busy={s.busy}
      error={s.error}
      testId="delete-folder-confirm"
      onClose={() => b.openLine(null)}
      onCommit={async () => {
        const more = cameIn(seen, now);
        if (more) {
          setSeen(now);
          return s.setError(more);
        }
        if (held.length) return b.setAsk({ kind: "deleteHeld", ids: idsOf(seen).files, folder, held, kept });
        const r = await s.send(() => b.v.verbs.deleteFolder(folder.id, idsOf(seen)));
        if (r.now) {
          const to = nowOf(b, r.now);
          setSeen(to);
          s.setError(cameIn(seen, to) ?? r.text);
          if (to.held.length) b.setAsk({ kind: "deleteHeld", ids: idsOf(to).files, folder, held: to.held.map((h) => ({ file: h, who: h.who })), kept });
          return;
        }
        if (!r.ok) return s.setError(r.text);
        b.openLine(null);
        b.say(folderUndo(b, folder, kept));
      }}
    >
      <RiskWords r={risk} one={false} />
      <div className="nx-vault-break">Delete {folder.name} and {files.length ? `the ${plural(files.length, "file")} in it` : "nothing in it"}, for everyone.{risk.mine.length > 0 ? ` ${plural(risk.mine.length, "check out")} of yours ${risk.mine.length === 1 ? "ends" : "end"}.` : ""} It stays in Deleted and can be put back{risk.mine.length > 0 ? ", but not checked out" : ""}.</div>
      {held.length > 0 && <div className="nx-danger">{held.slice(0, 3).map((h) => `${h.who} has ${h.file.name}`).join(". ")}{held.length > 3 ? `, and ${held.length - 3} more` : ""}. Deleting ends that.</div>}
    </ReachLine>
  );
}

/** Mine, with bytes the vault does not have: an undo offers these back. */
const keptOf = (r: Risk): string[] => {
  const mine = new Set(r.mine.map((f) => f.id));
  return [...r.edited, ...r.drafts].filter((f) => mine.has(f.id)).map((f) => f.id);
};

/** The lock ended with the delete. What was edited here is offered the way back. */
const keepAction = (b: Browser, mine: readonly string[], nameOf: (id: string) => string) => (mine.length
  ? { label: mine.length === 1 ? "Check out and keep the edits" : `Check out ${mine.length} and keep the edits`, run: () => void (async () => {
      for (const id of mine) {
        const c = await b.v.verbs.checkOut(id, "keep");
        if (!c.ok) return b.say({ text: named(nameOf(id), c.text), tone: "error" });
      }
      b.say(mine.length === 1 ? `${nameOf(mine[0]!)} is yours again, with your edits.` : `${mine.length} files are yours again, with your edits.`);
    })() }
  : undefined);

const folderUndo = (b: Browser, folder: { id: string; name: string }, kept: readonly string[] = []) => {
  const names = new Map(kept.map((id) => [id, b.v.fileById.get(id)?.name ?? "The file"]));
  return {
    text: `${folder.name} was deleted. It is in Deleted.`,
    action: { label: "Undo", run: () => void b.v.verbs.restoreFolder(folder.id).then((r) => {
      if (!r.ok) return b.say({ text: r.text, tone: "error" as const });
      b.pickRows([`folder:${folder.id}`]);
      b.say({ text: `${folder.name} is back${kept.length ? `. ${kept.length} of yours not checked out` : ""}.`, action: keepAction(b, kept, (id) => names.get(id) ?? "The file") });
    }) },
  };
};

/** Only what cannot be undone. */
export function Asks() {
  const b = useBrowser();
  const a = b.ask;
  if (!a) return null;
  if (a.kind === "deleteHeld") return <HeldAsk a={a} />;
  if (a.kind === "revisions") return <RevisionsAsk ids={a.ids} />;
  const file = b.v.fileById.get(a.fileId);
  if (!file) return null;
  if (a.kind === "throwaway") return <ThrowAsk file={file} />;
  if (a.kind === "discard") return <DiscardAsk file={file} />;
  return <RevisionAsk file={file} />;
}

function ThrowAsk({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const st = b.v.states.get(file.id);
  const s = useSend();
  const job = useFileJob(file.id);
  const other = job && job.verb !== "throwaway" ? jobWhy(file.id) : null;
  const [restoreOnly, setRestoreOnly] = useState(false);
  const savedAt = useSavedAt(st?.local?.absolutePath ?? null, st?.local?.sha256 ?? null);
  return (
    <ConfirmDialog
      title={`Throw away your changes to ${file.name}?`}
      confirm={restoreOnly ? "Try again" : "Throw away"}
      destructive
      busy={s.busy}
      error={s.error}
      onClose={() => b.setAsk(null)}
      onConfirm={async () => {
        const r = await s.send(() => vaultStore.get()!.verbs.throwAway(file.id, { restoreOnly, seen: restoreOnly ? undefined : (st?.local?.sha256 ?? null) }));
        if (!r.ok) {
          setRestoreOnly(!!r.restoreOnly);
          return s.setError(r.text);
        }
        b.setAsk(null);
        b.say(named(file.name, r.text));
      }}
    >
      The copy on this computer{savedAt ? `, saved ${dateText(savedAt, { time: true })},` : ""} is replaced by v{file.latest?.version_num} and your check out ends. Nothing brings it back.
      {st && st.saved !== "saved" && " It is open now: what SolidWorks holds is not saved."}
      {other && ` ${other}. Wait for that first.`}
    </ConfirmDialog>
  );
}

function DiscardAsk({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const s = useSend();
  return (
    <ConfirmDialog
      title={`Throw away ${file.name}?`}
      confirm="Throw away"
      destructive
      busy={s.busy}
      error={s.error}
      onClose={() => b.setAsk(null)}
      onConfirm={async () => {
        const r = await s.send(() => b.v.verbs.discardDraft(file.id));
        if (!r.ok) return s.setError(r.text);
        b.setAsk(null);
        b.say(named(file.name, r.text));
      }}
    >
      It was never checked in. This removes it from the vault. The copy on this computer stays.
    </ConfirmDialog>
  );
}

function RevisionAsk({ file }: { file: VaultFile }) {
  const b = useBrowser();
  const s = useSend();
  const [n, setN] = useState("");
  // The version this is about: one that lands meanwhile is not numbered unread.
  const [seen] = useState(file.latest_version_id);
  const [num] = useState(file.latest?.version_num);
  const bad = n.trim() !== "" && !/^\d+$/.test(n.trim());
  return (
    <ConfirmDialog
      title={`Set a revision on ${file.name}?`}
      confirm="Set revision"
      destructive
      busy={s.busy}
      error={s.error ?? (bad ? "A revision is a whole number." : null)}
      onClose={() => b.setAsk(null)}
      onConfirm={async () => {
        if (bad) return;
        const r = await s.send(() => b.v.verbs.setRevision(file.id, n.trim() ? Number(n.trim()) : null, seen));
        if (!r.ok) return s.setError(r.text);
        b.setAsk(null);
        b.say(named(file.name, r.text));
      }}
    >
      <p>v{num} gets the number for good, for everyone. It cannot be removed.</p>
      <span className="nx-vault-dfield"><TextField value={n} onChange={setN} placeholder="Next number" label="Revision number" inputMode="numeric" data-autofocus="" /></span>
    </ConfirmDialog>
  );
}

function RevisionsAsk({ ids }: { ids: readonly string[] }) {
  const b = useBrowser();
  const s = useSend();
  const [n, setN] = useState("");
  // The versions this is about, as they were when it was asked.
  const [files] = useState(() => ids.map((id) => b.v.fileById.get(id)).filter((f): f is VaultFile => !!f?.latest));
  // None has a version any more (deleted, or the list moved on): nothing to ask.
  useEffect(() => { if (!files.length) b.setAsk(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = n.trim() !== "" && !/^\d+$/.test(n.trim());
  if (!files.length) return null;
  return (
    <ConfirmDialog
      title={`Set a revision on ${plural(files.length, "file")}?`}
      confirm="Set revisions"
      destructive
      busy={s.busy}
      error={s.error ?? (bad ? "A revision is a whole number." : null)}
      onClose={() => b.setAsk(null)}
      onConfirm={async () => {
        if (bad) return;
        const num = n.trim() ? Number(n.trim()) : null;
        // One after another: each is its own write, and one refused does not stop the rest.
        const out = await s.send(async () => {
          const r: { file: VaultFile; ok: boolean; text: string }[] = [];
          for (const f of files) r.push({ file: f, ...(await b.v.verbs.setRevision(f.id, num, f.latest_version_id)) });
          return r;
        });
        const failed = out.filter((x) => !x.ok);
        if (failed.length === out.length && failed[0]) return s.setError(named(failed[0].file.name, failed[0].text));
        b.setAsk(null);
        b.say(failed[0] ? { text: `Set a revision on ${out.length - failed.length} of ${out.length}. ${named(failed[0].file.name, failed[0].text)}`, tone: "error" } : `Set a revision on ${plural(out.length, "file")}.`);
      }}
    >
      <p>The newest version of each gets the number for good, for everyone. It cannot be removed.</p>
      <span className="nx-vault-dfield"><TextField value={n} onChange={setN} placeholder="Each its next number" label="Revision number" inputMode="numeric" data-autofocus="" /></span>
    </ConfirmDialog>
  );
}

function HeldAsk({ a }: { a: Extract<Ask, { kind: "deleteHeld" }> }) {
  const b = useBrowser();
  const s = useSend();
  const people = [...new Set(a.held.map((h) => h.who))];
  return (
    <ConfirmDialog
      title={a.folder ? `Delete ${a.folder.name}?` : a.ids.length === 1 ? "Delete it?" : `Delete ${a.ids.length} files?`}
      confirm="Delete"
      destructive
      busy={s.busy}
      error={s.error}
      list={a.held.map((h) => `${h.file.name}, ${h.who}`)}
      onClose={() => b.setAsk(null)}
      onConfirm={async () => {
        if (a.folder) {
          const seen: Seen = { files: a.ids.map((id) => ({ id, name: b.v.fileById.get(id)?.name ?? "A file" })), held: a.held.map((h) => ({ id: h.file.id, name: h.file.name, who: h.who })) };
          const r = await s.send(() => b.v.verbs.deleteFolder(a.folder!.id, idsOf(seen)));
          if (r.now) {
            const to = nowOf(b, r.now);
            b.setAsk({ ...a, ids: idsOf(to).files, held: to.held.map((h) => ({ file: h, who: h.who })) });
            return s.setError(cameIn(seen, to) ?? r.text);
          }
          if (!r.ok) return s.setError(r.text);
          b.setAsk(null);
          b.openLine(null);
          b.say(folderUndo(b, a.folder, a.kept));
          return;
        }
        const r = await s.send(() => b.v.verbs.deleteFiles(a.ids));
        if (!r.done.length) return s.setError(r.result?.outcomes[0] ? refusal(r.result.outcomes[0].reason, r.result.outcomes[0].name) : r.result?.stopped ? "Stopped. Nothing was deleted." : "Nothing was deleted.");
        b.setAsk(null);
        b.openLine(null);
        b.say(undoDelete(b, r, a.ids, a.kept));
      }}
    >
      This ends {a.held.length === 1 ? "a check out" : `${a.held.length} check outs`} of {people.join(", ")}. They are not told, and what they have not checked in stays only on their computers. Putting the files back does not give the check outs back.
    </ConfirmDialog>
  );
}

export const keyHint = (k: string): string => `${MOD} ${k}`;
