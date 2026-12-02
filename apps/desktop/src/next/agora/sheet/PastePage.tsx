import { useMemo, useRef, useState } from "react";
import { Button, Checkbox, Command, Inspector, Popup, ReachLine, TextField, buttonOrder, moneyText, plural } from "../../kit";
import { ModuleBar, useBusy } from "../../shell";
import { addItems, can, importItems, subteamsOfCar } from "../../../modules/purchasing/lib/api";
import { groupNewRows } from "../../../modules/purchasing/lib/partPaste";
import { PASTE_FIELDS, PASTE_LABELS, type NewRow, type PasteField } from "../../../modules/purchasing/lib/paste";
import { rowProblems, usePasteImport } from "../../../modules/purchasing/lib/pasteImport";
import { lineFor } from "../../../modules/purchasing/lib/queue";
import { normalizeVendor } from "../../../modules/purchasing/finance/importers";
import type { PageProps } from "../View";
import { Frame } from "../parts/Frame";
import { BudgetBar, NoLine } from "../parts/BudgetBar";
import { BudgetPick, Field } from "../parts/fields";
import { LOST, errText, isLost, say } from "../act";
import { ids, useLost } from "../lost";
import { addedAs } from "../requests/RequestForm";
import { setUi, type Ui } from "../ui";

const LIMIT = 300;
const rowCents = (r: NewRow): number => r.total_estimate_cents ?? (r.unit_price_cents !== undefined ? Math.round((r.quantity ?? 1) * r.unit_price_cents) + (r.tax_shipping_cents ?? 0) : 0);

/** Pasted rows or a CSV before they become parts: problems first, what is skipped, what it costs. */
export function PastePage({ a, shown, setShown, paste }: PageProps & { paste: NonNullable<Ui["paste"]> }) {
  const [car, setCar] = useState(paste.car);
  const [team, setTeam] = useState(paste.team);
  const offered = car ? subteamsOfCar(a.pur.subteams, a.pur.carSubteams, a.pur.items, car).filter((s) => a.can.approve || can(a.caps, "purchasing.request", s.id)) : [];
  const existing = useMemo(() => new Set(a.pur.items.filter((i) => i.item_allocations.some((x) => x.subteam_id === team && x.project_id === car)).map((i) => i.title.trim().toLowerCase())), [a.pur.items, car, team]);
  const p = usePasteImport({ matrix: paste.matrix, startFields: paste.fields as (PasteField | null)[], existingTitles: existing, canSetStatus: a.can.approve });
  const [line, setLine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const landed = useRef(new Set<NewRow>());
  useBusy("agora:paste", "Pasted rows are not added yet");
  const close = () => setUi({ paste: null });

  const view = useMemo(() => {
    const dup = (r: NewRow | undefined) => !!r && existing.has(r.title.trim().toLowerCase());
    const xs = p.lines.map((l, n) => {
      const probs = rowProblems(l.values, p.mapping, l.row);
      const late = l.row && !a.can.approve && l.row.status && l.row.status !== "PLANNED" && l.row.status !== "READY";
      if (late) probs.push("Only execs bring in ordered rows, left out");
      const d = dup(l.row);
      if (d) probs.push(p.includeDups ? "Already on this list, added again" : "Already on this list, left out");
      return { ...l, n, probs, out: !l.row || !!late || (d && !p.includeDups) };
    });
    return [...xs].sort((x, y) => Number(y.probs.length > 0) - Number(x.probs.length > 0) || x.n - y.n);
  }, [p.lines, p.mapping, p.includeDups, existing, a.can.approve]);
  const problems = view.filter((v) => v.probs.length).length;
  const sum = p.rows.reduce((s, r) => s + rowCents(r), 0);
  const noPrice = p.rows.filter((r) => !rowCents(r)).length;
  const bl = car && team ? lineFor(a.pur.budgets, car, team) : undefined;
  const subteam = a.pur.subteams.find((s) => s.id === team);
  const where = `${a.pur.projects.find((x) => x.id === car)?.car_code ?? ""} ${subteam?.name ?? ""}`.trim();
  const why = a.off ?? (!car || !team ? "Pick the car and subteam" : !p.mapping.includes("title") ? "Pick which column is the item" : !p.rows.length ? "Nothing new to add" : null);

  const again = useLost<{ rows: NewRow[]; car: string; team: string }, string>("agora:paste", {
    look: async (s) => {
      const fresh = (await a.read()).items.filter((i) => !s.had.has(i.id));
      // One call is all or nothing: its first row tells.
      const id = fresh.find((i) => addedAs(i, { title: s.what.rows[0]!.title.trim(), car: s.what.car, team: s.what.team }, a.uid))?.id ?? null;
      if (id) for (const r of s.what.rows) landed.current.add(r);
      return id;
    },
    found: (_, w) => { const left = p.rows.filter((r) => !landed.current.has(r)).length; say(`It did arrive: ${plural(w.rows.length, "part")}.${left ? ` ${left} to go.` : ""}`); if (!left) close(); },
  });
  const add = async () => {
    if (again.lost) return;
    again.clear();
    setBusy(true);
    setError(null);
    const fixed = p.rows.filter((r) => !landed.current.has(r));
    let n = 0;
    let going: NewRow[] = [];
    const had = ids(a.pur.items);
    try {
      for (const [st, rs] of groupNewRows(fixed, p.ready)) {
        const send = rs.map((r) => (r.vendor ? { ...r, vendor: normalizeVendor(r.vendor, a.pur.vendors) } : r));
        going = rs;
        if (st === "PLANNED" || st === "READY") await addItems(a.client, car!, team!, send, st === "READY");
        else await importItems(a.client, car!, team!, send.map((r) => ({ ...r, status: st })));
        // Ticked off one call at a time: trying again never adds these twice.
        for (const r of rs) landed.current.add(r);
        n += rs.length;
      }
      await a.reload();
      say(`Added ${plural(n, "part")} to ${where}${sends ? `, ${sends === p.rows.length ? "waiting for votes" : `${sends} waiting for votes`}` : ""}.`);
      close();
    } catch (e) {
      await a.reload();
      if (isLost(e) && going.length) again.took(LOST, had, { rows: going, car: car!, team: team! });
      setError(isLost(e) ? null : `${n ? `Added ${n} of ${fixed.length}, then: ` : ""}${errText(e)}`);
      setBusy(false);
      if (isLost(e)) setLine(false);
    }
  };
  // A row can say Ready by itself: that reaches the execs too.
  const sends = p.rows.filter((r) => (r.status ?? (p.ready ? "READY" : "PLANNED")) === "READY").length;
  const rest = p.rows.length - sends;
  const commitWords = sends ? `Add ${rest ? `${rest} and send ${sends}` : `and send ${sends}`}...` : `Add ${plural(p.rows.length, "part")}`;

  return (
    <>
      <ModuleBar title={paste.source} sub={`${plural(p.body.length, "line")}${problems ? `, ${problems} to look at` : ""}`} inspector={{ shown: true, onChange: () => setShown(!shown) }} />
      <Frame
        list={
          <div className="nx-ag-paste nx-scroll" tabIndex={0} data-pane>
            <table>
              <thead>
                <tr>
                  <th aria-label="Line" />
                  <th className="nx-ag-ph">Look at</th>
                  {p.mapping.map((f, k) => <th key={k}><Popup small label={`Column ${k + 1}`} value={f ?? "none"} width="100%" options={[{ id: "none", label: "Leave out" }, "-", ...PASTE_FIELDS.map((x) => ({ id: x as string, label: PASTE_LABELS[x] }))]} onChange={(v) => p.setMapping((m) => m.map((x, j) => (j === k ? (v === "none" ? null : (v as PasteField)) : x)))} /></th>)}
                </tr>
              </thead>
              <tbody>
                {p.header && <tr className="nx-ag-pout"><td className="nx-q">1</td><td className="nx-q nx-ag-pw">Heading</td>{p.mapping.map((_, k) => <td key={k}>{paste.matrix[0]?.[k] ?? ""}</td>)}</tr>}
                {view.slice(0, LIMIT).map((v) => (
                  <tr key={v.n} className={v.out ? "nx-ag-pout" : v.row && landed.current.has(v.row) ? "nx-ag-pout" : ""}>
                    <td className="nx-q nx-num">{v.n + 1 + (p.header ? 1 : 0)}</td>
                    <td className={`nx-ag-pw${v.probs.length ? " nx-b5" : ""}`} data-tip={v.probs.length > 1 ? v.probs.join(". ") : undefined}>{v.probs.join(". ")}</td>
                    {p.mapping.map((f, k) => <td key={k} className={f ? "" : "nx-q"} data-tip={(v.values[k] ?? "").length > 30 ? v.values[k] : undefined}>{v.values[k] ?? ""}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {view.length > LIMIT && <p className="nx-q nx-ag-none">and {view.length - LIMIT} more lines, added too.</p>}
          </div>
        }
        insp={
          <Inspector label="What will be added" foot={
            <div className="nx-ag-ffoot">
              {line ? (
                <ReachLine commit={rest ? "Add and send" : "Send"} busy={busy} error={error} why={why} onClose={() => setLine(false)} onCommit={() => void add()}>
                  <b className="nx-b6">{plural(sends, "part")}</b> for {where} {sends === 1 ? "goes" : "go"} to the votes{sends === p.rows.length ? `, ${moneyText(sum)}` : ""}. {a.rule.required === 1 ? "One exec" : `${a.rule.required} execs`} must approve each. Every exec is told.{rest ? ` ${plural(rest, "more")} ${rest === 1 ? "is" : "are"} added and not sent.`.replace(/more(s)?/, "more") : ""}
                </ReachLine>
              ) : (
                <>
                  {(again.text ?? error) && <p className="nx-danger" role="alert">{again.text ?? error}</p>}
                  <div className="nx-actions">{again.lost ? again.button : buttonOrder(<Button key="a" kind={sends ? "plain" : "filled"} busy={busy} why={why} testId="paste-add" onClick={() => (sends ? setLine(true) : void add())}>{commitWords}</Button>, <Button key="c" why={busy ? "Adding" : null} onClick={close}>Cancel</Button>)}</div>
                </>
              )}
            </div>
          }>
            <div className="nx-ag-head nx-ag-headtop"><h2 className="nx-h-obj">{plural(p.rows.length, "new part")}</h2><p className="nx-q nx-ag-line">{moneyText(sum)}{noPrice ? `, ${noPrice} with no price` : ""}</p></div>
            <div className="nx-ag-body nx-ag-fields">
              <Field label="For"><BudgetPick pur={a.pur} car={car} team={team} teams={offered} onCar={(c) => { setCar(c); setTeam(null); }} onTeam={setTeam} /></Field>
              <Field label="Vendor where there is none" optional><TextField value={p.vendor} onChange={p.setVendor} label="Vendor where there is none" /></Field>
              <Checkbox checked={p.header} onChange={p.setHeader}>The first line is a heading</Checkbox>
              {p.dups.length > 0 && <Checkbox checked={p.includeDups} onChange={p.setIncludeDups}>Add {p.dups.length === 1 ? "the one" : `the ${p.dups.length}`} already on this list again</Checkbox>}
              <Checkbox checked={p.ready} onChange={p.setReady}>Send them all for approval</Checkbox>
              {p.blocked.length > 0 && <p className="nx-b5">{plural(p.blocked.length, "line")} marked ordered or received {p.blocked.length === 1 ? "is" : "are"} left out. Only execs bring those in.</p>}
              {p.mapping.includes("status") && <p className="nx-q">Not ready, Ready, Ordered and Received carry over from the status column.</p>}
              <p className="nx-q">Vendor names are matched to the team's list.</p>
              {problems > 0 && <p className="nx-q">{plural(problems, "line")} to look at {problems === 1 ? "is" : "are"} at the top.</p>}
              <Command onClick={() => p.setMapping((m) => m.map(() => null))}>Clear the columns</Command>
            </div>
          </Inspector>
        }
        strip={bl ? <BudgetBar line={bl} team={subteam} segs={sum ? [{ id: "paste", label: plural(p.rows.length, "line"), cents: sum, on: true }] : []} /> : <NoLine name={where || "No subteam picked"} execs={a.can.approve} />}
      />
    </>
  );
}
