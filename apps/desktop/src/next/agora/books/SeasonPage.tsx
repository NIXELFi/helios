import { useEffect, useMemo, useState } from "react";
import { IconAlertTriangle, IconCash, IconCheckbox, IconChecklist, IconCreditCard, IconPackage, IconScale, IconTruckDelivery, IconUserDollar, type TablerIcon } from "@tabler/icons-react";
import { Command, DateField, Inspector, Section, SubteamGlyph, cx, dateText, moneyText, plural, subteamColor, useSize } from "../../kit";
import { ModuleBar } from "../../shell";
import { fetchSeasons, itemCost, type BudgetRow, type Season } from "../../../modules/purchasing/lib/api";
import { dashboard, discrepancies, allEvidence } from "../../../modules/purchasing/finance/compute";
import { claimsACharge } from "../../../modules/purchasing/finance/discrepancies";
import { isSpend } from "../../../modules/purchasing/finance/ledger";
import { whereLabel } from "../../../modules/purchasing/finance/views/shared";
import { today } from "../../../modules/purchasing/lib/dates";
import { remaining } from "../../../modules/purchasing/lib/queue";
import type { PageProps } from "../View";
import { useBookCounts } from "../View";
import { Frame } from "../parts/Frame";
import { Tile, Two } from "../parts/bits";
import { StepLine, StripHead, WeekBars, byWeek } from "../parts/charts";
import { daysLate, inText, leftWords, roundMoney, signedMoney, txnIcon } from "../model/words";
import { flowLayout, freeSeries, incomeBy, ribbon, teamOfLine } from "../model/season";
import { accountName } from "../model/accounts";
import { lineKey } from "../votes/ballot";
import { LineBar } from "../budgets/BudgetsPage";

/** The whole team's money: what is free, where it comes from and where it goes. */
export function SeasonPage({ a, go, stale, shown, setShown }: PageProps) {
  const { fin, pur } = a;
  const [asOf, setAsOf] = useState(today());
  const [seasons, setSeasons] = useState<Season[] | null>(null);
  useEffect(() => { let on = true; fetchSeasons(a.client).then((s) => on && setSeasons(s), () => on && setSeasons([])); return () => { on = false; }; }, [a.client, a.purAt]);
  const season = seasons?.find((s) => s.is_current) ?? null;
  const d = useMemo(() => dashboard(fin, asOf), [fin, asOf]);
  const ev = useMemo(() => allEvidence(fin, pur.items, whereLabel(pur)), [fin, pur]);
  const disc = useMemo(() => discrepancies(fin, ev), [fin, ev]);
  const counts = useBookCounts(a);
  const [hov, setHov] = useState<string | null>(null);
  const line = hov ? pur.budgets.find((b) => (b.budget_line_id ?? b.name) === hov) ?? null : null;
  const f = d.funds, s = d.summary;
  const income = useMemo(() => incomeBy(fin.txns, season?.starts_on ?? null, asOf), [fin.txns, season, asOf]);
  const from = season?.starts_on ?? fin.txns[0]?.date ?? asOf;
  const pts = useMemo(() => freeSeries(fin, from, asOf), [fin, from, asOf]);
  const weeks = useMemo(() => byWeek(fin.txns.filter((t) => t.kind !== "transfer" && t.status === "posted"), from, asOf), [fin.txns, from, asOf]);
  const ready = pur.items.filter((i) => i.status === "READY");
  const approved = pur.items.filter((i) => i.status === "APPROVED");
  const late = pur.items.filter((i) => daysLate(i) > 0);
  const wait = fin.reimbursements.filter((r) => r.status === "requested");
  const owed = fin.reimbursements.filter((r) => r.status === "owed");
  const untied = d.checking ? d.recon.filter((r) => r.account_id === d.checking!.id).at(-1) : undefined;
  const noBalance = f.others.filter((o) => o.balance_cents === null);
  const unmatched = ev.filter((e) => e.txn_id === null && claimsACharge(e) && e.kind !== "request" && e.kind !== "airtable").length;
  const noTeam = fin.txns.filter((t) => isSpend(t) && t.status === "posted" && !t.txn_allocations.length).length;
  const sum = (xs: { amount_cents: number | null }[]) => xs.reduce((n, r) => n + (r.amount_cents ?? 0), 0);

  type Need = { icon: TablerIcon; a: string; b: string; go: () => void };
  const needs: Need[] = ([
    ready.length && { icon: IconCheckbox, a: plural(ready.length, "vote"), b: `${moneyText(ready.reduce((n, i) => n + itemCost(i), 0))} waiting`, go: () => go({ at: a.can.approve ? "votes" : "all" }) },
    approved.length && { icon: IconPackage, a: `${plural(approved.length, "part")} to order`, b: moneyText(approved.reduce((n, i) => n + itemCost(i), 0)), go: () => go({ at: a.can.order ? "order" : "all" }) },
    late.length && { icon: IconTruckDelivery, a: `${plural(late.length, "late part")}`, b: late.slice(0, 2).map((i) => i.title).join(", "), go: () => go({ at: a.can.order ? "orders" : "all", sel: late[0]!.id }) },
    wait.length && { icon: IconUserDollar, a: `${plural(wait.length, "reimbursement")} to look at`, b: moneyText(sum(wait)), go: () => go({ at: "reimburse" }) },
    owed.length && { icon: IconCash, a: `${plural(new Set(owed.map((r) => r.person_name.trim())).size, "person", "people")} to pay`, b: `${moneyText(sum(owed))}${s?.reimbursements_missing_amount ? `, ${s.reimbursements_missing_amount} with no amount` : ""}`, go: () => go({ at: "reimburse" }) },
    counts.loose && { icon: IconChecklist, a: plural(counts.loose, "loose end"), b: noTeam ? `${noTeam} with no subteam` : unmatched ? `${plural(unmatched, "paper")} with no charge` : "Papers missing", go: () => go({ at: "loose" }) },
    disc.open.length && { icon: IconAlertTriangle, a: `${plural(disc.open.length, "thing")} that does not add up`.replace("things that does", "things that do"), b: `${disc.open.filter((x) => x.severity === "high").length} to look at first`, go: () => go({ at: "loose", view: "flags" }) },
    untied?.difference_cents ? { icon: IconScale, a: `${d.checking!.name} does not tie out`, b: `${signedMoney(untied.difference_cents)} unexplained`, go: () => go({ at: "balances", sel: String(d.checking!.id) }) } : null,
    noBalance.length && { icon: IconScale, a: `${plural(noBalance.length, "account")} with no balance`, b: noBalance.map((o) => o.account.name).join(", "), go: () => go({ at: "balances", sel: String(noBalance[0]!.account.id) }) },
    ...d.cards.filter((c) => c.account.active && !c.headroom.basis && c.account.credit_limit_cents).map((c) => ({ icon: IconCreditCard, a: `Check ${c.account.name} this cycle`, b: "Pending charges are not known", go: () => go({ at: "balances", sel: String(c.account.id) }) })),
  ] as (Need | 0 | null | false)[]).filter((x): x is Need => !!x);

  const recent = useMemo(() => [...fin.txns].filter((t) => t.date <= asOf && t.kind !== "transfer").sort((x, y) => (x.date === y.date ? y.id - x.id : x.date < y.date ? 1 : -1)).slice(0, 6), [fin.txns, asOf]);
  const others = f.others.reduce((n, o) => n + (o.balance_cents ?? 0), 0);
  return (
    <>
      <ModuleBar title="Season" sub={stale ?? (season ? season.name : "No current season")} inspector={{ shown, onChange: setShown }} />
      <Frame
        shown={shown} stripId="season" stripHeight={176}
        list={
          <div className="nx-ag-season">
            <div className="nx-ag-shead">
              <div className="nx-ag-bigm"><b className={(f.total_cents ?? 0) < 0 ? "nx-danger" : ""}>{f.total_cents !== null ? moneyText(Math.abs(f.total_cents)) : "Not known yet"}</b><span className="nx-q">{f.total_cents === null ? "Enter a bank balance" : f.total_cents < 0 ? "short of what is owed" : "free to spend"}</span></div>
              <p className="nx-q nx-num nx-ag-ssum">
                {d.checking && s?.bank_balance_cents != null ? <>{moneyText(s.bank_balance_cents)} in {d.checking.name}, less {moneyText(s.card_owed_cents + s.card_pending_cents)} on cards{s.outstanding_checks_cents ? `, ${moneyText(s.outstanding_checks_cents)} in uncashed checks` : ""}{s.reimbursements_owed_cents ? ` and ${moneyText(s.reimbursements_owed_cents)} owed to people` : ""}{others ? `, with ${moneyText(others)} elsewhere` : ""}.</> : d.checking ? "No confirmed balance for the bank account." : "No bank account yet."}
              </p>
              <label className="nx-ag-asof"><span className="nx-q">As of</span><DateField small value={asOf} allowEmpty={false} onCommit={(v) => setAsOf(v ?? today())} label="As of" /></label>
            </div>
            {d.unconfirmed && s?.bank_balance_cents != null && <p className="nx-ag-fline"><span>{d.unconfirmed.entered_by_name} wrote {moneyText(d.unconfirmed.balance_cents)} for {d.checking!.name}, {inText(d.unconfirmed.as_of)}. The statements explain {moneyText(s.bank_balance_cents)}, so that is used.</span><Command onClick={() => go({ at: "balances", sel: String(d.checking!.id) })}>Enter the balance</Command></p>}
            <Flow a={a} income={income} lines={pur.budgets} hov={hov} setHov={setHov} open={(b) => go({ at: "budgets", sel: lineKey(b) })} empty={seasons === null} />
          </div>
        }
        insp={
          <Inspector label="Season">
            {line ? (
              <div className="nx-ag-body nx-ag-btopp">
                <h2 className="nx-h-obj nx-ag-tn"><SubteamGlyph code={teamOfLine(line, pur.subteams)?.code} size={18} />{[line.project_code, line.name].join(" ")}</h2>
                <p className="nx-ag-bigm"><b className={remaining(line) < 0 ? "nx-danger" : ""}>{moneyText(Math.abs(remaining(line)))}</b><span className="nx-q">{remaining(line) < 0 ? "over" : "left of"} {moneyText(line.budget_cents)}</span></p>
                <LineBar b={line} code={teamOfLine(line, pur.subteams)?.code} scale={Math.max(line.budget_cents, line.spent_cents + line.committed_cents + line.planned_cents)} height={12} />
                <dl className="nx-ag-legend" style={{ "--c": subteamColor(teamOfLine(line, pur.subteams)?.code), "--s": subteamColor(teamOfLine(line, pur.subteams)?.code, "soft") } as React.CSSProperties}>
                  <dt><i className="nx-spd" />Spent</dt><dd>{moneyText(line.spent_cents)}</dd><dt><i className="nx-com" />On order</dt><dd>{moneyText(line.committed_cents)}</dd><dt><i className="nx-pln" />Still on the list</dt><dd>{moneyText(line.planned_cents)}</dd>
                </dl>
              </div>
            ) : (
              <div className="nx-ag-body nx-ag-btopp">
                <Section title="Needs you" className="nx-ag-sec">
                  {needs.length ? needs.map((n) => <button key={n.a} type="button" className="nx-ag-lr" onClick={n.go}><Tile icon={n.icon} /><Two a={n.a} b={n.b} /><span /></button>) : <p className="nx-q">Nothing.</p>}
                </Section>
                <Section title="Where it is" className="nx-ag-sec" command={<Command onClick={() => go({ at: "balances" })}>Balances</Command>}>
                  <div className="nx-ag-sums nx-ag-where nx-ag-where2">
                    {d.checking && <div><span><span className="nx-block">{accountName(d.checking)}</span>{s?.bank_balance_basis && <span className="nx-q nx-s12 nx-block">{dateText(s.bank_balance_basis.as_of)}</span>}</span><span className="nx-num">{f.checking_cents === null ? <span className="nx-q">Not known</span> : moneyText(f.checking_cents)}</span></div>}
                    {f.others.map((o) => <div key={o.account.id}><span><span className="nx-block">{accountName(o.account)}</span>{o.basis && <span className="nx-q nx-s12 nx-block">{dateText(o.basis.as_of)}</span>}</span><span className="nx-num">{o.balance_cents === null ? <span className="nx-q">Not known</span> : moneyText(o.balance_cents)}</span></div>)}
                    {d.others.filter((o) => !o.account.active && o.entry).map((o) => <div key={o.account.id} className="nx-q"><span><span className="nx-block">{accountName(o.account)}, on hold</span><span className="nx-s12 nx-block">{dateText(o.entry!.as_of)}</span></span><span className="nx-num">{moneyText(o.entry!.balance_cents)}</span></div>)}
                  </div>
                  {d.cards.map(({ account, headroom: h }) => h.limit_cents > 0 && <button key={account.id} type="button" className="nx-ag-cardrow" onClick={() => go({ at: "balances", sel: String(account.id) })}><span className="nx-cut">{accountName(account)}</span><span className="nx-q nx-num">{moneyText(h.remaining_cents)} left this cycle</span><span className={cx("nx-ag-credit", h.level !== "ok" && "nx-warn")}><i style={{ width: `${Math.min(100, Math.max(0, h.fraction_used * 100))}%` }} /></span>{h.level === "danger" && <span className="nx-danger nx-s12">At its limit</span>}</button>)}
                  <p className="nx-q nx-s12 nx-ag-mt">The bank account is after cards, checks and reimbursements. Some university money is for one purpose only.</p>
                </Section>
                <Section title="Lately" className="nx-ag-sec" command={<Command onClick={() => go({ at: "ledger" })}>Ledger</Command>}>
                  {recent.map((t) => <button key={t.id} type="button" className="nx-ag-lr" onClick={() => go({ at: "ledger", sel: String(t.id) })}><Tile icon={txnIcon(t)} code={t.txn_allocations.length === 1 ? pur.subteams.find((x) => x.id === t.txn_allocations[0]!.subteam_id)?.code : undefined} /><Two a={t.vendor || t.description} b={[t.txn_allocations.length ? whereLabel(pur)(t.txn_allocations[0]!.project_id, t.txn_allocations[0]!.subteam_id) : isSpend(t) ? "Nobody knows yet" : t.category, dateText(t.date)].join(", ")} /><span className="nx-num">{signedMoney(t.amount_cents)}</span></button>)}
                  {recent.length === 0 && <p className="nx-q">The ledger is empty.</p>}
                </Section>
              </div>
            )}
          </Inspector>
        }
        strip={fin.txns.length ? (
          <div className="nx-ag-chart">
            {pts.length >= 4
              ? <><StripHead title="Free to spend" note={`At the end of each week${season ? `, ${season.name}` : ""}`} /><StepLine t0={from} t1={season?.ends_on && asOf <= season.ends_on ? season.ends_on : asOf} pts={pts} today={asOf} /></>
              : <><StripHead title="In and out, by week" note={season ? season.name : undefined} /><WeekBars weeks={weeks} /></>}
          </div>
        ) : undefined}
      />
    </>
  );
}

function Flow({ a, income, lines, hov, setHov, open, empty }: { a: PageProps["a"]; income: { name: string; cents: number }[]; lines: readonly BudgetRow[]; hov: string | null; setHov: (k: string | null) => void; open: (b: BudgetRow) => void; empty: boolean }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  // The car is only named where two lines share a name.
  const twice = useMemo(() => new Set(lines.map((b) => b.name).filter((n, i, xs) => xs.indexOf(n) !== i)), [lines]);
  const nameOf = (b: BudgetRow) => clip(`${b.name}${twice.has(b.name) ? `, ${b.project_code}` : ""}`, 26);
  // The names get the room they need, and 16 px to the edge.
  const labels = useMemo(() => {
    const el = ref.current;
    const c = el && document.createElement("canvas").getContext("2d");
    if (!el || !c || !w) return undefined;
    const st = getComputedStyle(el);
    c.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    const space = parseFloat(st.letterSpacing) || 0;
    return 16 + Math.max(60, ...lines.map((b) => { const t = nameOf(b) + (remaining(b) < 0 ? ", over" : ""); return Math.ceil(c.measureText(t).width + space * t.length) + 2; }));
  }, [w, lines, twice]); // eslint-disable-line react-hooks/exhaustive-deps
  const L = useMemo(() => flowLayout(w, h, income, lines, labels), [w, h, income, lines, labels]);
  const keys = L?.right.filter((r) => r.line).map((r) => r.key) ?? [];
  const code = (b: BudgetRow | null) => (b ? teamOfLine(b, a.pur.subteams)?.code : undefined);
  return (
    <div
      ref={ref} className="nx-stage nx-ag-flowstage" tabIndex={L ? 0 : undefined} role={L && keys.length ? "listbox" : undefined} aria-label="Where the money goes. Arrow keys walk the budgets, Enter opens one." aria-activedescendant={hov && keys.includes(hov) ? `nx-ag-fl-${hov}` : undefined} data-pane
      onMouseLeave={() => setHov(null)}
      onKeyDown={(e) => {
        if (!keys.length) return;
        const i = hov ? keys.indexOf(hov) : -1;
        if (e.key === "ArrowDown" || e.key === "ArrowRight") setHov(keys[Math.min(keys.length - 1, i + 1)]!);
        else if (e.key === "ArrowUp" || e.key === "ArrowLeft") setHov(keys[Math.max(0, i - 1)]!);
        else if (e.key === "Enter" && hov) { const b = L?.right.find((r) => r.key === hov)?.line; if (b) open(b); }
        else if (e.key === "Escape" && hov) setHov(null);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {L ? (
        <svg width={w} height={h} role="presentation">
          <defs><pattern id="nx-ag-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.4" height="5" fill="#fff" fillOpacity=".62" /></pattern></defs>
          {L.left.map((n) => <path key={n.key} d={ribbon(L.lx + 8, n.y, n.h, L.hub.x, n.hy, n.h)} fill="var(--nx-glyph)" fillOpacity={n.ghost ? 0.07 : 0.2} />)}
          {L.right.map((n) => <path key={n.key} d={ribbon(L.hub.x + 10, n.hy, n.h, L.rx, n.y, n.h)} fill={n.line ? subteamColor(code(n.line), "soft") : "var(--nx-well3)"} fillOpacity={n.line ? (!hov || hov === n.key ? 0.62 : 0.16) : 0.4} />)}
          {L.left.map((n) => (
            <g key={n.key}>
              <rect x={L.lx} y={n.y} width={8} height={Math.max(2, n.h)} rx={2} fill={n.ghost ? "none" : "var(--nx-glyph)"} stroke={n.ghost ? "var(--nx-glyph)" : undefined} strokeDasharray={n.ghost ? "3 3" : undefined} />
              <text x={L.lx - 8} y={n.y + n.h / 2 - 2} textAnchor="end" className="nx-ag-ft">{clip(n.name, L.lx / 7.2)}</text>
              <text x={L.lx - 8} y={n.y + n.h / 2 + 12} textAnchor="end" className="nx-ag-fq">{roundMoney(n.cents)}</text>
            </g>
          ))}
          {L.hub.cents * L.k < L.hub.h - 1 && <rect x={L.hub.x + 0.5} y={L.hub.y + 0.5} width={9} height={L.hub.h - 1} rx={2} fill="none" stroke="var(--nx-glyph)" strokeDasharray="3 3" />}
          <rect x={L.hub.x} y={L.hub.y} width={10} height={Math.max(2, L.hub.cents * L.k)} rx={2} fill="var(--nx-ink)" />
          <text x={L.hub.x + 5} y={L.hub.y - 24} textAnchor="middle" className="nx-ag-fbig">{roundMoney(L.hub.cents)}</text>
          <text x={L.hub.x + 5} y={L.hub.y - 8} textAnchor="middle" className="nx-ag-fq">in this season</text>
          {L.right.map((n) => {
            const W = 46;
            const b = n.line;
            const tot = Math.max(1, n.cents);
            const spent = b ? Math.min(1, Math.max(0, b.spent_cents) / tot) * W : 0;
            const com = b ? Math.min(W - spent, (Math.max(0, b.committed_cents) / tot) * W) : 0;
            const over = b ? remaining(b) < 0 : false;
            const op = !hov || hov === n.key ? 1 : 0.35;
            return (
              <g key={n.key} opacity={op}>
                {b ? (
                  <>
                    <rect x={L.rx} y={n.y} width={W} height={Math.max(3, n.h)} rx={2} fill={subteamColor(code(b), "soft")} />
                    <rect x={L.rx} y={n.y} width={spent} height={Math.max(3, n.h)} rx={2} fill={subteamColor(code(b))} />
                    {com > 0.6 && <><rect x={L.rx + spent} y={n.y} width={Math.max(1.5, com)} height={Math.max(3, n.h)} rx={1} fill={subteamColor(code(b))} /><rect x={L.rx + spent} y={n.y} width={Math.max(1.5, com)} height={Math.max(3, n.h)} fill="url(#nx-ag-hatch)" /></>}
                    <text x={L.rx + W + 8} y={n.y + n.h / 2 + 4.5} className={cx("nx-ag-ft", hov === n.key && "nx-b")}>{nameOf(b)}{over && <tspan className="nx-ag-fover">, over</tspan>}</text>
                  </>
                ) : (
                  <>
                    <rect x={L.rx} y={n.y} width={W} height={Math.max(3, n.h)} rx={2} fill="none" stroke="var(--nx-glyph)" strokeDasharray="3 3" />
                    <text x={L.rx + W + 8} y={n.y + n.h / 2 + 4.5} className="nx-ag-fq">{roundMoney(n.cents)} not given out</text>
                  </>
                )}
                {b && <rect x={L.rx - 8} y={n.y - 2 - (n.slot - n.h) / 2} width={W + 190} height={n.slot + 3} fill="transparent" id={`nx-ag-fl-${n.key}`} role="option" aria-selected={hov === n.key} aria-label={`${b.name}, ${leftWords(remaining(b))}`} onMouseEnter={() => setHov(n.key)} onClick={() => open(b)} />}
              </g>
            );
          })}
        </svg>
      ) : <div className="nx-empty">{empty ? null : <p>{lines.length || income.length ? "Not enough room to draw the season." : "No budgets and no money in yet this season."}</p>}</div>}
    </div>
  );
}
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(3, Math.floor(n) - 1)).trimEnd()}...`);
