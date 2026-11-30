import { useRef, useState, type ReactNode } from "react";
import { IconCloudUpload, IconDatabaseImport, IconSparkles } from "@tabler/icons-react";
import { Button, Checkbox, Command, ConfirmDialog, DateField, Empty, Popup, ReachLine, Section, cx, dateText, moneyText, plural, buttonOrder } from "../../kit";
import { ModuleBar, useBusy } from "../../shell";
import { FORMAT_LABEL, type Format, type GenericMap } from "../../../modules/purchasing/finance/importers";
import { useImport } from "../../../modules/purchasing/finance/useImport";
import { statusCount, useAirtable, useRestore } from "../../../modules/purchasing/finance/useBringIn";
import { CLAUDE_PROMPT, useClaudeChanges, useSnapshot } from "../../../modules/purchasing/finance/useClaude";
import type { PageProps } from "../View";
import { copyWord, flash } from "../act";
import { Frame } from "../parts/Frame";
import { Field } from "../parts/fields";
import { signedMoney } from "../model/words";
import { accountName } from "../model/accounts";
import { kindName } from "./TxnPane";

type V = "upload" | "claude" | "old";

/** Statements and exports, changes from Claude, and the lists the team kept before. Nothing is written until it is pressed. */
export function FilesPage({ a, place, go, stale }: PageProps) {
  const v: V = place.view === "old" ? "old" : place.view === "claude" && a.can.editBooks ? "claude" : "upload";
  const why = a.off ?? (a.can.editBooks ? null : "You can look at the books, not change them");
  return (
    <>
      <ModuleBar title="Bring in files" sub={stale ?? (v === "upload" ? "Statements, Square, invoices" : v === "claude" ? "Changes worked out from emails and invoices" : "From before Agora")}
        views={{ items: [{ id: "upload", label: "Upload", icon: IconCloudUpload }, { id: "claude", label: "From Claude", icon: IconSparkles, why: a.can.editBooks ? null : "Needs the right to change the books" }, { id: "old", label: "Old lists", icon: IconDatabaseImport }], value: v, onChange: (x: V) => go({ at: "files", view: x }) }} />
      <Frame list={<div className="nx-ag-files nx-scroll" tabIndex={0} data-pane key={v}>{v === "upload" ? <Upload a={a} why={why} openTxn={(id) => go({ at: "ledger", sel: String(id) })} /> : v === "claude" ? <Claude a={a} why={why} /> : <Old a={a} why={why} />}</div>} />
    </>
  );
}
type P = { a: PageProps["a"]; why: string | null };
const props = (a: PageProps["a"]) => ({ client: a.client, fin: a.fin, pur: a.pur, reload: a.reload, flash, me: a.me });

/** Drop a file here, or choose one. */
function Drop({ accept, label, note, multiple, onFiles, busy, children }: { accept: string; label: string; note?: string; multiple?: boolean; onFiles: (f: FileList) => void; busy?: boolean; children?: ReactNode }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cx("nx-ag-dropz", over && "nx-on")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); }}>
      <Button busy={busy} onClick={() => input.current?.click()}>{label}</Button>{children}
      <span className="nx-q">{note}</span>
      <input ref={input} type="file" hidden multiple={multiple} accept={accept} onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

const ACT: Record<string, string> = { add: "New", duplicate: "Already there", "clears-check": "Clears a check", "confirms-autopay": "Confirms autopay" };

function Upload({ a, why, openTxn }: P & { openTxn: (id: number) => void }) {
  const m = useImport(props(a));
  const { file, plan, account } = m;
  useBusy("agora:import", file ? "A file is not imported yet" : null);
  const [line, setLine] = useState(false);
  const bad = m.already ? `This file was imported already${m.already.imported_at ? `, ${dateText(m.already.imported_at)}` : ""}` : m.wrongAccount ? `It is for the account ending ${m.pdfLast4}, not ${account?.last4}` : m.format === "invoices" ? (m.invoices.some((x) => !x.dup) ? null : "Nothing new in it") : !account ? "Pick the account it is for" : plan?.lines.length ? null : "No lines were read";
  const news = m.format === "invoices" ? m.invoices.filter((x) => !x.dup).length : m.counts.add ?? 0;
  return (
    <>
      {!file && <Drop accept=".csv,text/csv,.pdf,application/pdf" label="Choose a file..." note="or drop it here. Chase checking or card statement (PDF or CSV), Square transactions, a list of invoices, any bank CSV." onFiles={(f) => void m.load(f[0]!)} />}
      {file && (
        <>
          <Section title={file.name} command={<Command onClick={() => m.setFile(null)}>Put it back</Command>}>
            <p className="nx-q">{file.pdf?.card ? `Card statement closing ${dateText(file.pdf.card.closing_date)}, ${plural(file.pdf.card.lines.length, "line")}. It adds up.` : file.pdf?.checking ? `Checking statement ${dateText(file.pdf.checking.period_start)} to ${dateText(file.pdf.checking.period_end)}, ${plural(file.pdf.checking.lines.length, "line")}. It adds up.` : plural(file.matrix.length - 1, "row")}</p>
            <div className="nx-ag-srow nx-ag-frow">
              <Field label="What it is"><Popup label="What it is" value={m.format} disabled={!!file.pdf} width="100%" options={(Object.keys(FORMAT_LABEL) as Format[]).map((f) => ({ id: f, label: FORMAT_LABEL[f] }))} onChange={m.setFormat} /></Field>
              {m.format !== "invoices" && <Field label="Into"><Popup label="Into" value={m.accountId ? String(m.accountId) : null} placeholder="Account" width="100%" options={a.fin.accounts.map((x) => ({ id: String(x.id), label: accountName(x) }))} onChange={(v) => m.setAccountId(Number(v))} /></Field>}
              {m.format === "square" && <Field label="Payments are"><Popup label="Payments are" value={m.squareCategory} width="100%" options={a.fin.categories.filter((c) => c.direction === "in").map((c) => ({ id: c.name, label: c.name }))} onChange={m.setSquareCategory} /></Field>}
              {account?.kind === "credit_card" && !file.pdf && <div className="nx-ag-stm"><Checkbox checked={m.statement.on} onChange={(on) => m.setStatement({ ...m.statement, on })}>A full statement</Checkbox>{m.statement.on && <><DateField value={m.statement.start || null} onCommit={(d) => m.setStatement({ ...m.statement, start: d ?? "" })} label="From" /><DateField value={m.statement.closing || null} onCommit={(d) => m.setStatement({ ...m.statement, closing: d ?? "" })} label="Closed on" /></>}</div>}
            </div>
            {(m.already || m.wrongAccount) && <p className="nx-danger nx-b5">{bad}.</p>}
            {m.format === "generic" && m.map && <MapPick headers={file.matrix[0]!} map={m.map} setMap={m.setMap} />}
          </Section>
          {m.format === "invoices" ? (
            <Section title="Invoices" count={m.invoices.length}>
              {m.invoices.length ? (
                <div className="nx-ag-tbl" role="table"><div role="row" className="nx-ag-tr nx-ag-th nx-ag-ti"><span>Vendor</span><span>Date</span><span>Order</span><span className="nx-end">Total</span><span>Matches</span></div>
                  {m.invoices.slice(0, 500).map(({ inv, txn, dup }) => <div role="row" key={inv.n} className={cx("nx-ag-tr nx-ag-ti", dup && "nx-q")}><span className="nx-cut">{inv.vendor}</span><span>{inv.date ? dateText(inv.date) : ""}</span><span className="nx-cut">{inv.order_ref}</span><span className="nx-end nx-num">{moneyText(inv.total_cents)}</span><span className="nx-cut">{dup ? "Already there" : txn ? <button type="button" className="nx-ag-link" onClick={() => openTxn(txn.id)}>{dateText(txn.date)} {txn.vendor || txn.description}</button> : <b className="nx-b5">No charge found</b>}</span></div>)}
                </div>
              ) : <p className="nx-q">No rows with a vendor. It needs Vendor, Date, Total, and an Order column if there is one.</p>}
            </Section>
          ) : plan && plan.lines.length > 0 && (
            <Section title="What it would do" command={<span className="nx-q nx-ag-w4">{[`${m.counts.add ?? 0} new`, m.counts.duplicate && `${m.counts.duplicate} already there`, m.counts["clears-check"] && `${plural(m.counts["clears-check"]!, "check")} cleared`, m.counts["confirms-autopay"] && "autopay confirmed", plan.balances.length && plural(plan.balances.length, "bank balance"), plan.statement && `statement closing ${dateText(plan.statement.closing_date)}`, plan.extra.length && `${plural(plan.extra.length, "linked line")}`].filter(Boolean).join(", ")}</span>}>
              <div className="nx-ag-tbl" role="table"><div role="row" className="nx-ag-tr nx-ag-th nx-ag-tl"><span>Date</span><span>From the file</span><span className="nx-end">Amount</span><span>Will be</span><span>Category</span></div>
                {plan.lines.slice(0, 600).map((p, i) => (
                  <div role="row" key={i} className={cx("nx-ag-tr nx-ag-tl", p.action === "duplicate" && "nx-q")}>
                    <span>{dateText(p.line.date)}</span><span className="nx-cut" data-tip={p.line.description.length > 50 ? p.line.description : undefined}>{p.line.description}{p.line.reference ? `, ${p.line.reference}` : ""}</span><span className="nx-end nx-num">{signedMoney(p.line.amount_cents)}</span>
                    <span className="nx-cut">{p.action === "add" ? <><b className="nx-b5">New</b> {kindName(p.txn.kind).toLowerCase()}{p.txn.vendor ? `, ${p.txn.vendor}` : ""}{p.pair ? ", and out of Square" : ""}{p.txn.review_note ? `. ${p.txn.review_note}` : ""}</> : p.matchId ? <button type="button" className="nx-ag-link" onClick={() => openTxn(p.matchId!)}>{ACT[p.action]}</button> : ACT[p.action]}</span>
                    <span>{p.action === "add" && p.txn.kind !== "transfer" ? <Popup small label="Category" value={m.overrides[i] ?? p.txn.category} width="100%" options={withOwn(a.fin.categories.map((c) => c.name), p.txn.category)} onChange={(c) => m.setOverrides({ ...m.overrides, [i]: c })} /> : <span className="nx-q">{p.txn.category}</span>}</span>
                  </div>
                ))}
                {plan.lines.length > 600 && <p className="nx-q">and {plan.lines.length - 600} more, imported too.</p>}
              </div>
            </Section>
          )}
          <div className="nx-ag-filefoot">
            {line ? <ReachLine commit="Import" busy={m.busy} why={why ?? bad} onClose={() => setLine(false)} onCommit={() => void m.run().then(() => setLine(false))}>Import {m.format === "invoices" ? plural(news, "invoice") : plural(news, "new line")} from {file.name} into the team's books. Lines from a statement are not deleted afterwards.</ReachLine>
              : <div className="nx-actions">{buttonOrder(<Button key="i" testId="import" why={why ?? bad} onClick={() => setLine(true)}>Import {m.format === "invoices" ? plural(news, "invoice") : plural(news, "line")}...</Button>, <Button key="c" onClick={() => m.setFile(null)}>Put it back</Button>)}</div>}
          </div>
        </>
      )}
      <Section title="Brought in" count={m.history.length || undefined}>
        {m.history.length ? <div className="nx-ag-tbl">{m.history.map((h) => <div key={h.id} className="nx-ag-tr nx-ag-thist"><span className="nx-q">{dateText(h.imported_at)}</span><span className="nx-cut">{h.file_name}</span><span className="nx-q nx-cut">{FORMAT_LABEL[h.format as Format] ?? h.format}</span><span className="nx-q nx-cut">{h.account_id ? accountName(a.fin.accounts.find((x) => x.id === h.account_id)) : ""}</span><span className="nx-end nx-q">{plural(h.rows_added, "line")}</span></div>)}</div> : <p className="nx-q">Nothing yet. The same file is never imported twice.</p>}
      </Section>
    </>
  );
}
const withOwn = (names: string[], own: string) => (names.includes(own) ? names : [own, ...names]).map((n) => ({ id: n, label: n }));

function MapPick({ headers, map, setMap }: { headers: string[]; map: GenericMap; setMap: (m: GenericMap) => void }) {
  const f = (k: keyof Omit<GenericMap, "flip">, label: string) => <Field key={k} label={label}><Popup small label={label} value={String(map[k])} width="100%" options={[{ id: "-1", label: "None" }, ...headers.map((h, i) => ({ id: String(i), label: h || `Column ${i + 1}` }))]} onChange={(v) => setMap({ ...map, [k]: Number(v) })} /></Field>;
  return <div className="nx-ag-map">{f("date", "Date")}{f("description", "Description")}{f("amount", "Amount, signed")}{f("debit", "Money out")}{f("credit", "Money in")}{f("reference", "Reference")}{f("balance", "Balance")}<Checkbox checked={map.flip} onChange={(flip) => setMap({ ...map, flip })}>Charges are positive in this file</Checkbox></div>;
}

function Claude({ a, why }: P) {
  const snap = useSnapshot(props(a));
  const c = useClaudeChanges(props(a));
  const [line, setLine] = useState(false);
  useBusy("agora:claude", c.busy ? "Changes are being made" : c.file && c.tickedCount ? "Changes are ticked and not made" : null);
  return (
    <>
      <div className="nx-ag-three">
        <Section title="1. Save a snapshot"><p className="nx-q">{plural(a.pur.items.length, "part")}, {plural(a.fin.txns.length, "ledger line")}, invoices, reimbursements and {plural(snap.ends.length, "loose end")}. It is the team's books: keep it private and out of the Helios repository.</p><div className="nx-actions"><Button onClick={() => void snap.save()}>Save the snapshot...</Button><Button onClick={() => copyWord(CLAUDE_PROMPT)}>Copy the message</Button></div></Section>
        <Section title="2. Give it to Claude"><p className="nx-q">In a new chat, attach the snapshot and the new order emails, invoices and receipts. Paste the message. Claude answers with agora-changes.json.</p></Section>
        <Section title="3. Bring its changes"><Drop accept=".json,application/json" label={c.file ? "Choose another..." : "Choose agora-changes.json..."} onFiles={(f) => void c.pick(f[0]!)} /></Section>
      </div>
      {c.file && (
        <>
          <Section title={c.file.name} command={<Command onClick={c.close}>Put it back</Command>}>
            {c.file.summary && <p className="nx-seltext">{c.file.summary}</p>}
            {c.file.basedOn && <p className="nx-q">Made from the snapshot of {dateText(c.file.basedOn, { time: true })}. Every change is compared with Agora as it is now.</p>}
          </Section>
          {c.notes.length > 0 && <Section title="For you to check" count={c.notes.length}><ul className="nx-ag-notesl">{c.notes.map((p) => <li key={p.n} className="nx-seltext">{p.note}</li>)}</ul></Section>}
          <Section title="Changes" count={c.changes.length} command={<><span className="nx-q nx-ag-w4">{[`${c.doable.length} to make`, c.changes.filter((p) => p.nothing).length && `${c.changes.filter((p) => p.nothing).length} already true`, c.changes.filter((p) => p.problem).length && `${c.changes.filter((p) => p.problem).length} cannot be made`].filter(Boolean).join(", ")}</span><Command onClick={() => c.setTicked(c.doable.every((p) => c.ticked.has(p.n)) ? new Set() : new Set(c.doable.map((p) => p.n)))}>{c.doable.length > 0 && c.doable.every((p) => c.ticked.has(p.n)) ? "Tick none" : "Tick all"}</Command></>}>
            {c.changes.length === 0 && <p className="nx-q">That file has no changes.</p>}
            {c.changes.map((p) => {
              const can = !!p.action && !p.problem && !p.nothing;
              const r = c.results.get(p.n);
              return (
                <div key={p.n} className="nx-ag-chg">
                  <Checkbox checked={can && c.ticked.has(p.n)} why={can ? null : p.problem ?? "Already true"} label={p.title || `Change ${p.n}`} onChange={(on) => c.toggle(p.n, on)} />
                  <div>
                    <p className={can ? "nx-b5" : "nx-q"}>{p.title || `Change ${p.n}`} <span className="nx-q nx-ag-w4">{p.op.replace(/_/g, " ")}{r?.ok ? ", done" : !r && p.nothing ? ", already true" : ""}</span></p>
                    {p.lines.map((l, k) => <p key={k} className="nx-ag-chl"><span className="nx-q">{l.field}</span><span className="nx-seltext">{l.from && <><s className="nx-q">{l.from}</s> to </>}{l.to}</span></p>)}
                    {p.why && <p className="nx-q nx-s12">{p.why}</p>}
                    {p.problem && <p className="nx-b5">{p.problem}</p>}
                    {!r?.ok && p.warnings.map((x, k) => <p key={k} className="nx-b5">{x}</p>)}
                    {r && !r.ok && <p className="nx-danger">{r.error}</p>}
                  </div>
                </div>
              );
            })}
          </Section>
          <div className="nx-ag-filefoot">
            {line ? <ReachLine commit={`Make ${plural(c.tickedCount, "change")}`} busy={c.busy} why={why} onClose={() => setLine(false)} onCommit={() => void c.apply().then(() => setLine(false))}>Each one goes through the same checks as by hand and shows in the history. People a change touches are told as usual.</ReachLine>
              : <div className="nx-actions"><Button why={why ?? (c.tickedCount ? null : "Nothing is ticked")} onClick={() => setLine(true)}>Make {plural(c.tickedCount, "change")}...</Button></div>}
          </div>
        </>
      )}
    </>
  );
}

function Old({ a, why }: P) {
  const r = useRestore(props(a));
  const t = useAirtable(props(a));
  const [sure, setSure] = useState<"clear" | "restore" | null>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const empty = r.blockers.length === 0;
  useBusy("agora:old", r.busy || t.busy ? "Old lists are being added" : t.files.length ? "Lists are not added yet" : null);
  return (
    <>
      <Section title="Airtable parts lists" command={t.files.length ? <Command onClick={() => t.setFiles([])}>Clear</Command> : undefined}>
        <p className="nx-q">One CSV per Airtable tab, or a whole folder. The car and subteam come from the folder and file name. Statuses carry over. Parts already on a list with the same name are left out.</p>
        <Drop accept=".csv,text/csv" multiple label="Choose CSV files..." note="or drop them here." onFiles={(f) => void t.pick(f)}><Button onClick={() => folder.current?.click()}>Choose a folder...</Button></Drop>
        <input type="file" multiple hidden ref={(el) => { (folder as React.MutableRefObject<HTMLInputElement | null>).current = el; if (el) { el.setAttribute("webkitdirectory", ""); el.setAttribute("directory", ""); } }} onChange={(e) => { void t.pick(e.target.files); e.target.value = ""; }} />
        {t.files.length > 0 && (
          <>
            <div className="nx-ag-tbl nx-ag-gapt"><div className="nx-ag-tr nx-ag-th nx-ag-tair"><span>File</span><span>Car</span><span>Subteam</span><span className="nx-end">New parts</span><span>Statuses</span></div>
              {t.files.map((f, k) => {
                const add = f.car && f.subteam ? t.fresh(f) : [];
                const set = (p: Partial<typeof f>) => t.setFiles((fs) => fs.map((x, j) => (j === k ? { ...x, ...p } : x)));
                return <div key={f.path} className="nx-ag-tr nx-ag-tair"><span className="nx-cut" data-tip={f.path}>{f.path}</span><span><Popup small label="Car" value={f.car || null} placeholder="Pick" width="100%" options={a.pur.projects.map((p) => ({ id: p.id, label: p.car_code }))} onChange={(car) => set({ car })} /></span><span><Popup small label="Subteam" value={f.subteam || null} placeholder="Pick" width="100%" options={a.pur.subteams.map((s) => ({ id: s.id, label: s.name }))} onChange={(subteam) => set({ subteam })} /></span><span className="nx-end nx-num">{f.car && f.subteam ? `${add.length}${add.length < f.rows.length ? ` of ${f.rows.length}` : ""}` : ""}</span><span className="nx-q nx-cut">{statusCount(add)}</span></div>;
              })}
            </div>
            {t.files.length > t.ready.length && <p className="nx-b5">{plural(t.files.length - t.ready.length, "file")} with no car or subteam {t.files.length - t.ready.length === 1 ? "is" : "are"} left out.</p>}
            {line ? <ReachLine commit={`Add ${plural(t.toAdd, "part")}`} busy={t.busy} why={why} onClose={() => setLine(false)} onCommit={() => void t.run().then(() => setLine(false))}>Add {plural(t.toAdd, "part")} from {plural(t.ready.length, "file")} to the team's list, with the statuses they had.</ReachLine> : <div className="nx-actions nx-ag-gapt"><Button why={why ?? (t.toAdd ? null : "Nothing new in them")} onClick={() => setLine(true)}>Add {plural(t.toAdd, "part")}...</Button></div>}
          </>
        )}
      </Section>
      <Section title="The old ledger">
        <p className="nx-q">The standalone ledger saves everything as helios-export.json. It goes into an empty Agora only, so it can never write over the live books.</p>
        {!empty && !r.done && <p className="nx-b5">Agora has {r.blockers.map(([n, w]) => `${n} ${w.replace(" in Abacus", "")}`).join(", ")}, so it cannot be restored now.{r.onlyParts ? "" : " Ledger lines, statements and balances are not deleted here."}</p>}
        <Drop accept=".json,application/json" label={r.file ? "Choose another..." : "Choose helios-export.json..."} note={r.file?.name ?? "or drop it here."} onFiles={(f) => void r.pick(f[0]!)} />
        {r.onlyParts && !r.done && <div className="nx-actions nx-ag-gapt"><Button className="nx-danger" why={why ?? (r.file && r.count("line_items") ? null : "Choose the export first, one with its parts list")} onClick={() => setSure("clear")}>Delete all {a.pur.items.length} parts...</Button></div>}
        {r.file && !r.done && (
          <>
            <p className="nx-seltext nx-ag-gapt">{r.count("accounts")} accounts, {r.count("statements")} statements, {r.count("transactions")} ledger lines, {r.count("evidence")} invoices, {r.count("balance_entries")} balances, {r.count("reimbursements")} reimbursements, {r.count("budgets")} budget lines, {r.count("line_items")} parts{r.file.data.exported_at ? `, saved ${dateText(String(r.file.data.exported_at).slice(0, 10))}` : ""}.</p>
            <div className="nx-ag-srow nx-ag-frow">
              {(["IC", "EV", ...(r.needsTeam ? ["Team" as const] : [])] as const).map((k) => <Field key={k} label={k === "Team" ? "Whole team parts go under" : `${k} car is`}><Popup label={k} value={r.cars[k] || null} placeholder="Pick" width="100%" options={a.pur.projects.map((p) => ({ id: p.id, label: `${p.car_code} ${p.name}` }))} onChange={(v) => r.setCars({ ...r.cars, [k]: v })} /></Field>)}
              <Field label={`${r.season} started`}><DateField value={r.seasonStart || null} onCommit={(d) => r.setSeasonStart(d ?? "")} label="Season start" /></Field>
            </div>
            <div className="nx-ag-mapteams">{r.names.map((n) => <label key={n}><span className={r.map[n] ? "nx-cut" : "nx-cut nx-b5"}>{n}</span><Popup small label={n} value={r.map[n] || null} placeholder="Pick" width="100%" options={a.pur.subteams.map((s) => ({ id: s.id, label: s.name }))} onChange={(v) => r.setMap({ ...r.map, [n]: v })} /></label>)}</div>
            <div className="nx-actions nx-ag-gapt"><Button busy={r.busy} why={why ?? (!empty ? "Agora is not empty" : r.ready ? null : "Pick the cars, the start and every subteam")} onClick={() => setSure("restore")}>Restore everything...</Button></div>
          </>
        )}
        {r.done && <p className="nx-b5">Restored {r.done.accounts} accounts, {r.done.statements} statements, {r.done.transactions} ledger lines, {r.done.invoices} invoices, {r.done.balances} balances, {r.done.reimbursements} reimbursements, {r.done.budget_lines} budget lines and {r.done.parts} parts.{r.done.skipped.length ? ` Kept as they were: ${r.done.skipped.join(", ")}.` : ""}</p>}
      </Section>
      {t.files.length === 0 && !r.file && empty && <Empty>Agora is empty.</Empty>}
      {sure === "clear" && <ConfirmDialog title={`Delete all ${a.pur.items.length} parts?`} confirm={`Delete all ${a.pur.items.length} parts`} destructive busy={busy} onClose={() => setSure(null)} onConfirm={() => { setBusy(true); void r.clearAbacus().then(() => { setBusy(false); setSure(null); }); }} list={[`Every part on ${a.pur.projects.map((p) => p.car_code).join(" and ")}`]}>The export's parts list comes back with it. Each part stays in the parts history. Only if {r.file?.name} is the right file.</ConfirmDialog>}
      {sure === "restore" && <ConfirmDialog title="Restore the old ledger?" confirm="Restore everything" busy={r.busy} onClose={() => setSure(null)} onConfirm={() => void r.restore().then(() => setSure(null))}>It fills Agora for the whole team, exactly as the export says. It cannot be taken out here afterwards.</ConfirmDialog>}
    </>
  );
}
