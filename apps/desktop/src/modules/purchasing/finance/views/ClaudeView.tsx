import { Button, Card, Empty } from "../../components/ui";
import type { Planned } from "../roundtrip";
import { CLAUDE_PROMPT, useClaudeChanges, useSnapshot, type ChangeResult } from "../useClaude";
import { Badge, shortDate, type FinanceProps } from "./shared";

/**
 * Execs: keep Agora up to date with Claude's help. Export a snapshot (with
 * instructions for Claude inside), give it to Claude with new emails and
 * invoices, and load the changes file Claude sends back. Every change is
 * shown against what Agora says now, and only ticked ones are written.
 */
export function ClaudeView({ client, fin, pur, reload, flash, me }: FinanceProps) {
  const { ends, save: exportSnapshot } = useSnapshot({ fin, pur, flash, me });

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <p className="text-sm text-helios-dim">
        Claude can read order emails, invoices and receipts and work out what they mean for Agora: which parts shipped, which charge an invoice
        explains, how to split a charge. You hand it a snapshot and the documents; it hands back a list of changes; you tick the ones to make.
      </p>

      <Step n={1} title="Save a snapshot of Agora">
        <p className="text-xs text-helios-dim">
          One file with the parts list ({pur.items.length} parts), the ledger ({fin.txns.length} lines), invoices, reimbursements and the
          {" "}{ends.length} loose ends, plus instructions that tell Claude what to send back. Card and account numbers are only ever the last four
          digits, but it is the team's books: keep it private, and never put it in the Helios repository.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void exportSnapshot()}>Save snapshot</Button>
          <Button kind="ghost" onClick={() => void navigator.clipboard.writeText(CLAUDE_PROMPT).then(() => flash("Copied. Paste it into Claude with the files."))}>
            Copy the message for Claude</Button>
        </div>
      </Step>

      <Step n={2} title="Give it to Claude">
        <ol className="ml-4 list-decimal space-y-1 text-sm text-helios-dim">
          <li>Start a new chat in Claude (claude.ai or the Claude app).</li>
          <li>Attach the snapshot and the new material: order confirmations and shipping emails (print to PDF, or paste the text), invoices and receipts, and a line on anything else that changed.</li>
          <li>Paste the message you copied, and send. Claude replies with <b className="text-helios-text">agora-changes.json</b>: download it.</li>
        </ol>
      </Step>

      <Step n={3} title="Load Claude's changes">
        <ChangesLoader {...{ client, fin, pur, reload, flash }} />
      </Step>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card className="flex gap-4">
      <div className="grid size-7 shrink-0 place-items-center rounded-full bg-asu-gold/15 text-sm font-bold text-asu-gold">{n}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-2"><b>{title}</b>{children}</div>
    </Card>
  );
}

function ChangesLoader({ client, fin, pur, reload, flash }: Pick<FinanceProps, "client" | "fin" | "pur" | "reload" | "flash">) {
  const { file, pick, close, ticked, setTicked, toggle, results, busy, doable, notes, changes, tickedCount, apply } = useClaudeChanges({ client, fin, pur, reload, flash });

  return (
    <div className="flex flex-col gap-3">
      <label className="w-fit cursor-pointer rounded-md border border-helios-line px-3 py-1.5 text-sm hover:bg-helios-strip">
        {file ? `${file.name}: pick another` : "Pick agora-changes.json"}
        <input type="file" accept=".json,application/json" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f); }} />
      </label>

      {file && (
        <>
          {(file.summary || file.basedOn) && (
            <div className="rounded-md border border-helios-line bg-helios-strip/50 px-3 py-2 text-sm">
              {file.summary && <p>{file.summary}</p>}
              {file.basedOn && <p className="mt-1 text-xs text-helios-dim">Made from the snapshot saved {shortDate(file.basedOn)}. Every change below is
                compared with Agora as it is now, so anything already done since shows as done.</p>}
            </div>
          )}

          {notes.length > 0 && (
            <div className="rounded-md border border-asu-gold/50 bg-asu-gold/10 px-3 py-2 text-sm">
              <b>For you to check</b>
              <ul className="ml-4 mt-1 list-disc space-y-0.5">{notes.map((p) => <li key={p.n}>{p.note}</li>)}</ul>
            </div>
          )}

          {changes.length ? (
            <div className="overflow-hidden rounded-lg border border-helios-line">
              <div className="flex items-center gap-3 border-b border-helios-line bg-helios-strip px-3 py-2 text-xs text-helios-dim">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={doable.length > 0 && doable.every((p) => ticked.has(p.n))}
                    onChange={(e) => setTicked(e.target.checked ? new Set(doable.map((p) => p.n)) : new Set())} />
                  {doable.length} to make
                </label>
                <span>{changes.filter((p) => p.nothing).length} already true</span>
                {changes.some((p) => p.problem) && <span className="text-helios-danger">{changes.filter((p) => p.problem).length} can't be made</span>}
              </div>
              <div className="divide-y divide-helios-line">
                {changes.map((p) => <ChangeRow key={p.n} p={p} on={ticked.has(p.n)} toggle={toggle} result={results.get(p.n)} />)}
              </div>
            </div>
          ) : !notes.length && <Empty>That file has no changes.</Empty>}

          <div className="flex items-center gap-2">
            <Button disabled={busy || !tickedCount} onClick={() => void apply()}>{busy ? "Making changes..." : `Make ${tickedCount} change${tickedCount === 1 ? "" : "s"}`}</Button>
            <Button kind="ghost" onClick={close}>Close</Button>
            <span className="text-xs text-helios-dim">Each change goes through the same checks as doing it by hand, and shows in the history.</span>
          </div>
        </>
      )}
    </div>
  );
}

function ChangeRow({ p, on, toggle, result }: { p: Planned; on: boolean; toggle: (n: number, on: boolean) => void; result?: ChangeResult }) {
  const doable = !!p.action && !p.problem && !p.nothing;
  return (
    <div className={`flex gap-3 px-3 py-2.5 text-sm ${doable ? "" : "bg-helios-strip/30"}`}>
      <input type="checkbox" className="mt-1" disabled={!doable} checked={doable && on} onChange={(e) => toggle(p.n, e.target.checked)}
        aria-label={`Make change ${p.n}`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`font-semibold ${doable ? "" : "text-helios-dim"}`}>{p.title || `Change ${p.n}`}</span>
          <Badge>{p.op.replace(/_/g, " ")}</Badge>
          {result?.ok && <Badge tone="good">done</Badge>}
          {result && !result.ok && <Badge tone="bad">failed</Badge>}
          {!result && p.nothing && <Badge tone="good">already true</Badge>}
          {p.problem && <Badge tone="bad">can't be made</Badge>}
        </div>
        {p.lines.length > 0 && (
          <table className="mt-1 text-xs">
            <tbody>{p.lines.map((l, k) => (
              <tr key={k}>
                <td className="whitespace-nowrap pr-3 align-top text-helios-dim">{l.field}</td>
                <td className="align-top">{l.from ? <><span className="text-helios-muted line-through decoration-helios-muted/50">{l.from}</span> <span className="text-helios-dim">to</span> </> : null}
                  <span className="font-medium">{l.to}</span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {p.why && <p className="mt-1 text-xs text-helios-dim"><span className="text-helios-muted">Claude's reason:</span> {p.why}</p>}
        {p.problem && <p className="mt-1 text-xs text-helios-danger">{p.problem}</p>}
        {!result?.ok && p.warnings.map((w, k) => <p key={k} className="mt-1 text-xs text-asu-gold">{w}</p>)}
        {result && !result.ok && <p className="mt-1 text-xs text-helios-danger">{result.error}</p>}
      </div>
    </div>
  );
}
