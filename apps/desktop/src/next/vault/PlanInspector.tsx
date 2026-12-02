import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Checkbox, FileName, Inspector, OS, Section, Sheet, TextArea, announce, buttonOrder, cx, plural, sizeText, splitName, useDraft } from "../kit";
import { movesUp, useSwYears } from "../../modules/vault/data/useSwYears";
import type { BatchResult } from "../../modules/vault/data/useVaultBatchOps";
import type { VaultFile } from "../../modules/vault/data/types";
import { useBrowser, type Plan, type PlanOp } from "./ctx";
import { getWhy, writeWhy, bytesWhy } from "./guards";
import { DeleteLine, MoveLine } from "./Lines";
import { batchFailed, giveBackAll } from "./menus";
import { MiniOf } from "./FileInspector";
import { Roving } from "./Roving";
import { HUGE, nextNum, planCheckIn, planCheckOut, planGet, type PlanRow } from "./plan";
import { bytesOf } from "./rows";
import { useRuns } from "./services/jobs";
import { vaultStore } from "./services/store";
import { runText } from "./services/verbs";
import { refusal } from "./words";

/** A half typed note belongs to the files it was typed for. */
export function bulkNoteKey(ids: readonly string[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of [...ids].sort().join(",")) {
    const k = c.charCodeAt(0);
    a = Math.imul(a ^ k, 2654435761);
    b = Math.imul(b ^ k, 1597334677);
  }
  return `note:${ids.length}:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
/** What happened to one file of a check in, from the server's answer. Pure. */
export function doneWord(id: string, plan: string, unchanged: ReadonlySet<string> | null, drafts: ReadonlySet<string>): string {
  if (!unchanged) return plan;
  // A draft with the same bytes makes no new version, and everyone sees it from now on.
  if (unchanged.has(id)) return drafts.has(id) ? plan : "given back";
  return plan === "given back" ? "checked in" : plan;
}

const bare = (name: string): string => splitName(name)[0];
/** `a`, `a and b`, `a, b and c`. Pure. */
export const nameList = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

const NONE: ReadonlyMap<string, string> = new Map();
export { HUGE } from "./plan";

/** Several files: what each will do, one note, one button. The list that is shown is the list that runs. */
export function PlanInspector({ plan, files, foot, pick }: { plan: Plan | null; files: VaultFile[]; foot?: ReactNode; /** A key asked for the plan of these files: an act, or just the keyboard. */ pick?: { op: PlanOp | null; key: string; n: number } | null }) {
  const b = useBrowser();
  const { v } = b;
  const rows = useMemo(() => files.flatMap((file) => {
    const st = v.states.get(file.id);
    return st ? [{ file, st }] : [];
  }), [files, v.states]);
  const inPlan = useMemo(() => planCheckIn(rows, v.nameOf), [rows, v.nameOf]);
  const outPlan = useMemo(() => planCheckOut(rows, v.nameOf, v.asked), [rows, v.nameOf, v.asked]);
  const getPlan = useMemo(() => planGet(rows), [rows]);

  // What was chosen, or has run, belongs to these files. It stays until others are
  // picked: the button a hand is on never turns into the opposite verb.
  const filesKey = files.map((f) => f.id).join(",");
  const [chosen, setChosen] = useState<{ key: string; op: PlanOp } | null>(null);
  const setPicked = (o: PlanOp) => setChosen({ key: filesKey, op: o });
  const picked = chosen?.key === filesKey ? chosen.op : null;
  const body = useRef<HTMLDivElement>(null);
  const asked = pick && pick.key === filesKey ? pick : null;
  const askedN = asked?.n ?? 0;
  useEffect(() => {
    if (asked?.op) setChosen({ key: filesKey, op: asked.op });
    // Only for that press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedN]);
  const op: PlanOp = plan?.op ?? picked ?? (inPlan.will.length || inPlan.back.length || inPlan.needs.length ? "checkin" : getPlan.will.length ? "get" : "checkout");

  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  // A tick answers one question about these files, once.
  useEffect(() => setTicks(new Set()), [filesKey]);
  const [back, setBack] = useState(true);
  const [note, setNote] = useDraft(useMemo(() => bulkNoteKey(filesKey.split(",")), [filesKey]));
  const [result, setResult] = useState<{ key: string; r: BatchResult; done: ReadonlyMap<string, string> } | null>(null);
  const [sheet, setSheet] = useState(false);
  const key = `${op}:${filesKey}`;
  // A plan that was asked for takes the keyboard: the words first, then the button.
  const planOpen = plan ? `${plan.op}:${filesKey}` : "";
  useEffect(() => {
    if (!askedN && !planOpen) return;
    const t = requestAnimationFrame(() => {
      const box = body.current?.closest("aside");
      // Nothing goes until something is ticked: then the first tick is the next thing to do.
      const foot = box?.querySelector<HTMLElement>(".nx-vault-planfoot textarea") ?? box?.querySelector<HTMLElement>('[data-t="plan-commit"]');
      const tick = box?.querySelector<HTMLElement>('[data-plantick] [role="checkbox"]');
      const to = foot ?? tick;
      to?.focus({ preventScroll: true });
      if (to === tick) tick?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(t);
  }, [askedN, planOpen]);
  const runs = useRuns();
  const ids = new Set(files.map((f) => f.id));
  const run = runs.find((r) => r.phase !== "done" && r.ids.some((id) => ids.has(id)));
  const shown = result && result.key === key ? result.r : null;
  // What went through says so, until something else is selected.
  const done = result && result.key === key ? result.done : NONE;
  const open = <T extends PlanRow>(xs: readonly T[]) => xs.filter((x) => !done.has(x.file.id));
  const say = new Map((shown?.outcomes ?? []).map((o) => [o.id, refusal(o.reason, o.name)]));

  // What is known to be open is ticked one by one; the one tick for all is about what nobody can know.
  const asksSaved = inPlan.needs.filter((n) => n.tick === "saved" && n.st.saved === "unknown");
  const someOpen = inPlan.needs.some((n) => n.tick === "saved" && n.st.saved === "unsaved");
  const tickKey = (n: PlanRow & { tick: string }) => `${n.tick}:${n.file.id}`;
  const savedTicked = asksSaved.filter((n) => ticks.has(tickKey(n))).length;
  const asksBack = inPlan.needs.filter((n) => n.tick === "back");
  const backTicked = asksBack.filter((n) => ticks.has(tickKey(n)));
  const ticked = inPlan.needs.filter((n) => n.tick !== "back" && ticks.has(tickKey(n)));
  const sends = [...inPlan.will, ...ticked];
  const backs = [...(back ? inPlan.back : []), ...backTicked];
  const { yearOf } = useSwYears();
  const up = sends.filter((x) => !x.st.draft && movesUp(yearOf(x.st.local?.sha256), yearOf(x.file.latest?.sha256), 0));

  const start = async (said: ReadonlyMap<string, string>, work: () => Promise<BatchResult | null>, after?: (r: BatchResult) => void) => {
    setResult(null);
    setPicked(op);
    const k = key;
    const drafts = new Set(rows.filter((x) => x.st.draft).map((x) => x.file.id));
    let r: BatchResult | null;
    try {
      r = await work();
    } catch (e) {
      setTicks(new Set());
      b.say({ text: batchFailed(op === "checkin" ? "check in" : op === "checkout" ? "check out" : "get", e), tone: "error" });
      return;
    }
    setTicks(new Set());
    if (r) {
      const bad = new Set(r.outcomes.map((o) => o.id));
      const went = r.done ? new Set(r.done) : null;
      // What happened is what the server answered, not what was planned.
      const same = r.unchanged ? new Set(r.unchanged) : null;
      const word = (id: string, plan: string) => doneWord(id, plan, same, drafts);
      setResult({ key: k, r, done: new Map([...said].filter(([id]) => (went ? went.has(id) : !r.aborted && !bad.has(id))).map(([id, t]) => [id, word(id, t)])) });
      after?.(r);
      announce(runText({ id: 0, op: r.op, ids: [], phase: "done", progress: null, stopping: false, result: r, at: 0 }));
    }
  };
  const commit = () => {
    setSheet(false);
    if (op === "checkin") {
      const said = new Map([...sends.map((x) => [x.file.id, `checked in as v${nextNum(x.file, x.st)}`] as const), ...backs.map((x) => [x.file.id, "given back"] as const)]);
      void start(said, async () => {
        const r = await v.verbs.checkInMany([...said.keys()], note.trim() || null, { asSaved: new Set([...ticked.filter((t) => t.tick === "saved"), ...backTicked].map((t) => t.file.id)), unchanged: new Set(backs.map((x) => x.file.id)) });
        // Once anything was sent with it, it is not the note of what is left.
        if (r && (r.done?.length ?? r.ok) > 0) setNote("");
        return r;
      });
    } else if (op === "checkout") void start(new Map(outPlan.will.map((x) => [x.file.id, "yours"])), () => v.verbs.checkOutMany(outPlan.will.map((x) => x.file.id)), (r) => {
      const took = r.done ?? [];
      if (!took.length) return;
      b.say({
        text: `Checked out ${plural(took.length, "file")}.`,
        action: { label: "Give back", run: () => giveBackAll(b, took) },
        still: () => took.some((id) => vaultStore.get()?.states.get(id)?.who === "me"),
      });
    });
    else getAll();
  };
  const getAll = () => void start(new Map(getPlan.will.map((x) => [x.file.id, `v${x.file.latest?.version_num ?? ""} is here`])), () => v.verbs.get(getPlan.will.map((x) => x.file.id)));
  const resultText = (r: BatchResult): string => {
    if (r.op !== "checkin" || r.stopped) return runText({ id: 0, op: r.op, ids: [], phase: "done", progress: null, stopping: false, result: r, at: 0 });
    const gave = [...done.values()].filter((t) => t === "given back").length;
    const sent = done.size - gave;
    const not = r.outcomes.length;
    return [sent ? `Checked in ${plural(sent, "file")}.` : null, gave ? `Gave back ${gave}.` : null, not ? `${plural(not, "file")} did not go.` : null].filter(Boolean).join(" ") || "Nothing was checked in.";
  };

  const why = op === "get" ? getWhy(v) : (writeWhy(v) ?? (op === "checkin" ? bytesWhy(v) : v.vaultPath ? bytesWhy(v) : null));
  const n = op === "checkin" ? sends.length : op === "checkout" ? outPlan.will.length : getPlan.will.length;
  const label = op === "checkin"
    ? sends.length ? (note.trim() ? `Check in ${sends.length}` : `Check in ${sends.length} without a note`) : `Give back ${backs.length}`
    : op === "checkout" ? `Check out ${n}` : `Get ${n}, ${sizeText(bytesOf(getPlan.will.map((x) => x.file)))}`;
  const nothing = op === "checkin" ? sends.length + backs.length === 0 : n === 0;
  const line = b.line?.kind === "delete" ? <DeleteLine ids={b.line.ids} /> : b.line?.kind === "move" ? <MoveLine ids={b.line.ids} /> : null;
  const huge = n > HUGE && op !== "get";
  const go = () => (huge ? setSheet(true) : commit());
  /** Mod Enter is the plan's key wherever the keyboard is in it; Enter on a tick that is set goes on to the button. The same rule as one line. */
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.isComposing || line || sheet) return;
    const at = e.target as Element;
    if (OS === "mac" ? e.metaKey : e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || run) return;
      if (why || nothing) {
        announce(why ?? (inPlan.needs.length ? "Tick what should go first" : "Nothing here to do"));
        box.current?.querySelector<HTMLElement>('[data-plantick] [role="checkbox"]')?.focus();
        return;
      }
      go();
    } else if (!e.metaKey && !e.ctrlKey && at.getAttribute("role") === "checkbox" && at.getAttribute("aria-checked") === "true") {
      e.preventDefault();
      e.stopPropagation();
      box.current?.querySelector<HTMLElement>('[data-t="plan-commit"]')?.focus();
    }
  };
  const keyNow = useRef(onKey);
  keyNow.current = onKey;
  const box = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = body.current?.closest<HTMLElement>("aside") ?? null;
    box.current = el;
    const on = (e: KeyboardEvent) => keyNow.current(e);
    el?.addEventListener("keydown", on);
    return () => el?.removeEventListener("keydown", on);
  }, []);

  const list = (title: string, items: readonly PlanRow[], tone?: "quiet", extra?: (r: PlanRow) => ReactNode) =>
    items.length ? (
      <Section title={title} count={items.length}>
        <Roving
          label={title}
          rows={items.slice(0, 200).map((r) => ({
            id: r.file.id,
            onPress: () => b.openFile(r.file.id),
            tip: r.file.name.length > 34 ? r.file.name : undefined,
            lead: <MiniOf id={r.file.id} name={r.file.name} />,
            children: (
              <>
                <span className="nx-vault-planname"><FileName name={r.file.name} /></span>
                <span className={cx("nx-s12 nx-q", say.has(r.file.id) && "nx-danger")}>{say.get(r.file.id) ?? r.why}</span>
              </>
            ),
            extra: extra?.(r),
          }))}
        />
        {items.length > 200 && <p className="nx-q nx-s12">and {items.length - 200} more</p>}
      </Section>
    ) : null;

  const ops: { id: PlanOp; label: string }[] = [{ id: "checkin", label: "Check in" }, { id: "checkout", label: "Check out" }, { id: "get", label: "Get" }];
  return (
    <Inspector
      className="nx-vault-insp"
      foot={nothing && !shown && !run && !line && !plan && !(op === "checkin" && getPlan.will.length) ? undefined : (
        <div className="nx-vault-planfoot">
          {line ?? (
            <>
              {op === "checkin" && sends.length > 0 && !run && <TextArea label="What changed?" placeholder="What changed?" rows={2} value={note} onChange={setNote} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!why && !nothing) go(); } }} />}
              {run ? (
                <div className="nx-vault-syncline">
                  <span>{run.stopping ? "Stopping. Files in hand finish first." : `${run.progress?.verb ?? "Starting"} ${run.progress?.done ?? 0} of ${run.ids.length}`}</span>
                  <Button why={run.stopping ? "Stopping" : null} onClick={() => v.verbs.stop(run.id)}>Stop</Button>
                </div>
              ) : (
                <>
                  {shown && <p className={shown.failedCount ? "nx-danger" : undefined} role="status">{resultText(shown)}</p>}
                  {why && !nothing && <p className="nx-q nx-s12">{why}.</p>}
                  <div className={plan ? "nx-acts" : "nx-actions"}>
                    {op === "checkin" && getPlan.will.length > 0 && <span className="nx-sp"><Button why={getWhy(v)} onClick={getAll}>Get {getPlan.will.length}, {sizeText(bytesOf(getPlan.will.map((x) => x.file)))}</Button></span>}
                    {buttonOrder(
                      !nothing && <Button key="go" why={why} onClick={go} testId="plan-commit">{label}{huge ? "..." : ""}</Button>,
                      plan && <Button key="no" onClick={() => b.setPlan(null)}>{shown ? "Done" : "Cancel"}</Button>,
                    )}
                  </div>
                </>
              )}
              {foot}
            </>
          )}
        </div>
      )}
    >
      <div className="nx-vault-head" ref={body}>
        <h2 className="nx-h-obj">{plan?.name ?? `${files.length.toLocaleString("en-US")} selected`}</h2>
        <div className="nx-q">{plan?.name ? `${plural(files.length, "file")}, ` : ""}{sizeText(bytesOf(files))}</div>
        {!plan && (
          <div className="nx-vault-ops" role="tablist" aria-label="What to do">
            {ops.map((o) => <button key={o.id} type="button" role="tab" aria-selected={op === o.id} className="nx-vault-op" onClick={() => setPicked(o.id)}>{o.label}</button>)}
          </div>
        )}
      </div>
      {done.size > 0 && list("Done", rows.filter((r) => done.has(r.file.id)).map((r) => ({ ...r, why: done.get(r.file.id)! })))}
      {op === "checkin" && (
        <>
          {list("Will check in", inPlan.will)}
          {up.length > 0 && <Section><p className="nx-danger" role="status">{up.length <= 3 ? nameList(up.map((x) => bare(x.file.name))) : `${up.length} of these`} {up.length === 1 ? "is" : "are"} now saved in a newer SolidWorks than in the vault. People who still have the older one may not be able to open {up.length === 1 ? "it" : "them"} any more.</p></Section>}
          {inPlan.needs.length > 1 && asksSaved.length > 1 && (
            <div className="nx-sec nx-vault-allsaved" data-plantick="">
              <p className="nx-q nx-s12">SolidWorks may hold newer changes to {asksSaved.length <= 3 ? nameList(asksSaved.map((n) => bare(n.file.name))) : someOpen ? `${asksSaved.length} of these` : `these ${asksSaved.length}`}.</p>
              <Checkbox
                checked={savedTicked === asksSaved.length}
                mixed={savedTicked > 0 && savedTicked < asksSaved.length}
                onChange={(on) => { const t = new Set(ticks); for (const n of asksSaved) if (on) t.add(tickKey(n)); else t.delete(tickKey(n)); setTicks(t); }}
              >
                {asksSaved.length <= 3 ? `Check in ${nameList(asksSaved.map((n) => bare(n.file.name)))} as saved` : `Check in ${asksSaved.length} as saved`}
              </Checkbox>
            </div>
          )}
          {asksBack.length > 1 && (
            <div className="nx-sec nx-vault-allsaved" data-plantick="">
              <p className="nx-q nx-s12">{asksBack.length.toLocaleString("en-US")} are not edited here, and SolidWorks may hold newer changes to them.</p>
              <Checkbox
                checked={backTicked.length === asksBack.length}
                mixed={backTicked.length > 0 && backTicked.length < asksBack.length}
                onChange={(on) => { const t = new Set(ticks); for (const n of asksBack) if (on) t.add(tickKey(n)); else t.delete(tickKey(n)); setTicks(t); }}
              >
                {`Give back ${asksBack.length.toLocaleString("en-US")} as saved`}
              </Checkbox>
            </div>
          )}
          {list("Needs you", inPlan.needs, undefined, (r) => {
            const tick = (r as PlanRow & { tick: string }).tick;
            const say = tick === "back" ? "Give back as saved" : tick === "saved" ? "Check in what is saved" : "Check it out and check it in";
            return <span className="nx-vault-plantick" data-plantick=""><Checkbox label={`${say}: ${r.file.name}`} checked={ticks.has(`${tick}:${r.file.id}`)} onChange={(on) => { const t = new Set(ticks); if (on) t.add(`${tick}:${r.file.id}`); else t.delete(`${tick}:${r.file.id}`); setTicks(t); }}>{say}</Checkbox></span>;
          })}
          {inPlan.back.length > 0 && list("Gives back", inPlan.back)}
          {inPlan.back.length > 0 && <Section className="nx-vault-tight"><Checkbox checked={back} onChange={setBack}>{inPlan.back.length === 1 ? "Give it back too" : `Give the ${inPlan.back.length} back too`}</Checkbox></Section>}
          {list("Stays as it is", open(inPlan.stays))}
          {nothing && !shown && <Section><p className="nx-q">{inPlan.needs.length ? (asksSaved.length || someOpen ? "Tick what is saved in SolidWorks, then check it in." : asksBack.length ? "Tick what is saved in SolidWorks, then give it back." : "Tick what should be checked out and in.") : "Nothing here to check in."}</p></Section>}
        </>
      )}
      {op === "checkout" && (
        <>
          {list("Will check out", open(outPlan.will))}
          {list("With someone else", outPlan.others)}
          {list("Stays as it is", open(outPlan.stays))}
          {nothing && !shown && <Section><p className="nx-q">Nothing here can be checked out.</p></Section>}
        </>
      )}
      {op === "get" && (
        <>
          {list("Will get", open(getPlan.will))}
          {list("Stays as it is", open(getPlan.stays))}
          {nothing && !shown && <Section><p className="nx-q">Everything is here.</p></Section>}
        </>
      )}
      {sheet && (
        <Sheet
          title={op === "checkout" ? `Check out ${n} files?` : `Check in ${sends.length} files?`}
          onClose={() => setSheet(false)}
          actions={buttonOrder(<Button key="a" onClick={commit}>{label}</Button>, <Button key="b" data-autofocus="" onClick={() => setSheet(false)}>Cancel</Button>)}
        >
          <p>{op === "checkout" ? `Nobody else can change these ${n} files until you check them in or give them back.` : `${sends.length} new versions, for everyone.`}</p>
          <ul className="nx-vault-plan nx-vault-sheetlist">
            {(op === "checkout" ? outPlan.will : sends).map((r) => <li key={r.file.id}><MiniOf id={r.file.id} name={r.file.name} /><FileName name={r.file.name} /></li>)}
          </ul>
        </Sheet>
      )}
    </Inspector>
  );
}

