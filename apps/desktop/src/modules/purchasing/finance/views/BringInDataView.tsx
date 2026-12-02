import { statusCount, useAirtable, useRestore, type CsvFile } from "../useBringIn";
import { Button, Card, useConfirm } from "../../components/ui";
import { Badge, input, type FinanceProps } from "./shared";

/**
 * Execs: fill Agora from what the team already has. The standalone ledger's
 * export restores everything in one go (only into an empty Agora); Airtable
 * CSV exports add parts lists, a whole folder at a time. Statements, Square
 * and invoice files are under Upload files.
 */
export function BringInDataView(p: FinanceProps & { go: (view: string) => void }) {
  const empty = !p.fin.txns.length && !p.fin.reimbursements.length && !p.pur.items.length && !p.fin.balances.length
    && !p.fin.statements.length && !p.fin.evidence.length;
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <p className="text-sm text-helios-dim">
        Bring in the books and parts lists the team kept before Agora. Bank and card statements (PDF or CSV), Square exports and invoice lists
        go in <button className="text-asu-gold hover:underline" onClick={() => p.go("import")}>Upload files</button>.
      </p>
      <RestoreCard {...p} empty={empty} />
      <AirtableCard {...p} />
    </div>
  );
}

// ---------------------------------------------------------------- restore

function RestoreCard({ client, fin, pur, reload, flash, empty }: FinanceProps & { empty: boolean }) {
  const [ask, confirmDialog] = useConfirm();
  const { blockers, onlyParts, clearAbacus: clearNow, file, pick, cars, setCars, seasonStart, setSeasonStart, map, setMap, busy, done, names, count, unmapped, needsTeam, season, restore } =
    useRestore({ client, fin, pur, reload, flash });
  async function clearAbacus() {
    const ok = await ask({ title: `Delete all ${pur.items.length} parts in Abacus?`, confirmLabel: `Delete all ${pur.items.length} parts`, danger: true,
      body: `Every part in Abacus, on both cars, is deleted (each one is kept in the parts history) so the old ledger can be restored; the export's parts list comes back with it. This can't be undone. Do it only if ${file?.name ?? "the export"} is the right file.` });
    if (ok) await clearNow();
  }

  return (
    <Card className="flex flex-col gap-3">
      <div>
        <b>Restore from the old ledger</b> {empty ? <Badge tone="info">Agora is empty</Badge> : <Badge>Agora already has data</Badge>}
        <p className="mt-1 text-xs text-helios-dim">
          The CFO's standalone ledger (sdm-purchasing-tool) exports everything as <b>helios-export.json</b>: accounts, statements, every
          ledger line and its split, invoices, weekly balances, reimbursements, budgets, resolved discrepancies, vendors and the Airtable parts
          list with its statuses. This loads all of it exactly as it was. It only works on an empty Agora, so it can't overwrite live books.
        </p>
      </div>
      {confirmDialog}
      {!empty && !done && (
        <div className="rounded-md border border-asu-gold/50 bg-asu-gold/10 p-3 text-xs">
          A restore only fills an empty Agora, and this one has {blockers.map(([n, what]) => `${n} ${what}`).join(", ")}.
          {onlyParts ? <>
            {" "}If those parts are test rows or a first try, clear Abacus and restore.
            <div className="mt-2 flex items-center gap-2"><Button kind="danger" disabled={!file || !count("line_items")} onClick={() => void clearAbacus()}>Delete all {pur.items.length} parts in Abacus</Button>
              {(!file || !count("line_items")) && <span className="text-helios-dim">Pick the export first (one with its parts list).</span>}</div>
          </> : <> Ledger lines, statements and balances can't be deleted here (that keeps the books safe), so use the Airtable upload below for parts lists, or ask Nick to clear the finance data first.</>}
        </div>
      )}
      <label className="w-fit cursor-pointer rounded-md border border-helios-line px-3 py-1.5 text-sm hover:bg-helios-strip">
        {file ? `${file.name}: pick another` : "Pick helios-export.json"}
        <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f); }} />
      </label>

      {file && !done && (
        <>
          <p className="text-sm">
            {count("accounts")} accounts, {count("statements")} statements, {count("transactions")} ledger lines, {count("evidence")} invoices,{" "}
            {count("balance_entries")} weekly balances, {count("reimbursements")} reimbursements, {count("budgets")} budget lines,{" "}
            {count("line_items")} parts{file.data.exported_at ? `, exported ${String(file.data.exported_at).slice(0, 10)}` : ""}.
          </p>
          <div className="flex flex-wrap gap-4 text-sm">
            {(["IC", "EV"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">{k} car is
                <select className={input} value={cars[k]} onChange={(e) => setCars({ ...cars, [k]: e.target.value })}>
                  <option value="">pick...</option>{pur.projects.map((x) => <option key={x.id} value={x.id}>{x.car_code} {x.name}</option>)}
                </select>
              </label>
            ))}
            {needsTeam && (
              <label className="flex items-center gap-2">Whole-team parts and budgets go under
                <select className={input} value={cars.Team} onChange={(e) => setCars({ ...cars, Team: e.target.value })}>
                  <option value="">pick...</option>{pur.projects.map((x) => <option key={x.id} value={x.id}>{x.car_code} {x.name}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="flex flex-wrap items-center gap-2 text-sm">{season} started on
            <input type="date" className={`${input} ${seasonStart ? "" : "border-asu-gold"}`} value={seasonStart} onChange={(e) => setSeasonStart(e.target.value)} />
            <span className="text-xs text-helios-dim">Spending before this (last season's competition, say) stays in the ledger but doesn't count toward {season}'s budgets.</span>
          </label>
          <div>
            <div className="mb-1 text-xs text-helios-dim">Which Helios subteam each of the old ledger's subteams is:</div>
            <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {names.map((n) => (
                <label key={n} className="flex items-center justify-between gap-2 text-sm">
                  <span className={map[n] ? "" : "text-asu-gold"}>{n}</span>
                  <select className={`${input} w-44`} value={map[n] ?? ""} onChange={(e) => setMap({ ...map, [n]: e.target.value })}>
                    <option value="">pick...</option>{pur.subteams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {unmapped.length > 0 && <p className="mt-1 text-xs text-asu-gold">Pick a subteam for {unmapped.join(", ")}. If Helios doesn't have one, add it in Helios first, or pick the closest.</p>}
          </div>
          <div><Button disabled={busy || !cars.IC || !cars.EV || cars.IC === cars.EV || unmapped.length > 0 || !seasonStart || (needsTeam && !cars.Team)}
            onClick={() => void restore()}>
            {busy ? "Restoring..." : "Restore everything"}</Button></div>
        </>
      )}

      {done && (
        <div className="rounded-md border border-helios-success/40 bg-helios-success/10 p-3 text-sm">
          Restored {done.accounts} accounts, {done.statements} statements, {done.transactions} ledger lines, {done.invoices} invoices,{" "}
          {done.balances} weekly balances, {done.reimbursements} reimbursements, {done.budget_lines} budget lines and {done.parts} parts.
          {done.skipped.length > 0 && <div className="mt-1 text-xs text-helios-dim">Budget lines already set up, kept as they were: {done.skipped.join(", ")}.</div>}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Airtable

function AirtableCard({ client, pur, reload, flash }: FinanceProps) {
  const { files, setFiles, busy, pick, ready, fresh, toAdd, run } = useAirtable({ client, pur, reload, flash });

  return (
    <Card className="flex flex-col gap-3">
      <div>
        <b>Airtable parts lists into Abacus</b>
        <p className="mt-1 text-xs text-helios-dim">
          Pick the CSV exports (one per Airtable tab), or a whole folder of them. Each file's car and subteam come from its folder and name
          ("EV Team/Brakess-Grid view.csv" is EV Brakes); change any that are wrong. Statuses carry over (Not ready, Ready to order, Ordered,
          Received), vendor spellings are fixed, and parts already in Abacus on that car and subteam with the same name are skipped, so a file can be uploaded again safely.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="cursor-pointer rounded-md border border-helios-line px-3 py-1.5 text-sm hover:bg-helios-strip">
          Pick CSV files
          <input type="file" multiple accept=".csv,text/csv" className="hidden" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="cursor-pointer rounded-md border border-helios-line px-3 py-1.5 text-sm hover:bg-helios-strip">
          Pick a folder
          <input type="file" multiple className="hidden" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }}
            ref={(el) => { if (el) { el.setAttribute("webkitdirectory", ""); el.setAttribute("directory", ""); } }} />
        </label>
      </div>

      {files.length > 0 && (
        <>
          <div className="overflow-auto rounded-md border border-helios-line">
            <table className="w-full text-xs">
              <thead className="bg-helios-strip text-[11px] uppercase tracking-wider text-helios-dim">
                <tr><th className="p-1.5 text-left">File</th><th className="p-1.5 text-left">Car</th><th className="p-1.5 text-left">Subteam</th><th className="p-1.5 text-right">New parts</th><th className="p-1.5 text-left">Statuses</th></tr>
              </thead>
              <tbody>
                {files.map((f, k) => {
                  const add = f.car && f.subteam ? fresh(f) : [];
                  const set = (patch: Partial<CsvFile>) => setFiles((fs) => fs.map((x, j) => (j === k ? { ...x, ...patch } : x)));
                  return (
                    <tr key={f.path} className="border-t border-helios-line">
                      <td className="p-1.5">{f.path}</td>
                      <td className="p-1.5"><select className={`${input} ${f.car ? "" : "border-asu-gold"}`} value={f.car} onChange={(e) => set({ car: e.target.value })}>
                        <option value="">pick...</option>{pur.projects.map((x) => <option key={x.id} value={x.id}>{x.car_code}</option>)}</select></td>
                      <td className="p-1.5"><select className={`${input} ${f.subteam ? "" : "border-asu-gold"}`} value={f.subteam} onChange={(e) => set({ subteam: e.target.value })}>
                        <option value="">pick...</option>{pur.subteams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>
                      <td className="p-1.5 text-right tabular-nums">{f.car && f.subteam ? <>{add.length}{add.length < f.rows.length && <span className="text-helios-muted"> of {f.rows.length}</span>}</> : "-"}</td>
                      <td className="p-1.5 text-helios-dim">{statusCount(add)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {files.length > ready.length && <p className="text-xs text-asu-gold">{files.length - ready.length} file(s) still need a car and subteam; they'll be skipped.</p>}
          <div className="flex gap-2">
            <Button disabled={busy || !toAdd} onClick={() => void run()}>{busy ? "Adding..." : `Add ${toAdd} part${toAdd === 1 ? "" : "s"}`}</Button>
            <Button kind="ghost" onClick={() => setFiles([])}>Clear</Button>
          </div>
        </>
      )}
    </Card>
  );
}
