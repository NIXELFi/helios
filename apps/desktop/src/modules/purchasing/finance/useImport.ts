import { useEffect, useMemo, useState } from "react";
import { parseCsv } from "../lib/paste";
import { fetchImports, fetchVendors, importTransactions, insertInvoices, type ImportLog } from "./api";
import {
  detectFormat, guessGenericMap, matchInvoice, parseChaseCard, parseChaseChecking, parseGeneric, parseInvoices,
  parseSquare, planImport, sha256, type Format, type GenericMap, type Line, type Plan, type VendorRule,
} from "./importers";
import { attempt, type FinanceProps } from "./views/shared";
import {
  StatementError, cardLines, checkingLines, parseCardWords, parseCheckingWords, pdfKind, pdfWords,
  type CardStatement, type CheckingStatement,
} from "./statementPdf";

export interface Loaded {
  name: string; sha: string; matrix: string[][];
  pdf?: { card?: CardStatement; checking?: CheckingStatement };   // a statement PDF, already checked against its own totals
}
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/** Reading a bank, card, Square or invoice file, what importing it would do, and the import. Nothing is written until `run`. */
export function useImport({ client, fin, reload, flash }: Pick<FinanceProps, "client" | "fin" | "reload" | "flash">) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [format, setFormat] = useState<Format>("generic");
  const [accountId, setAccountId] = useState<number | null>(null);
  const [map, setMap] = useState<GenericMap | null>(null);
  const [squareCategory, setSquareCategory] = useState("Dues");
  const [statement, setStatement] = useState({ on: false, start: "", closing: "" });
  const [overrides, setOverrides] = useState<Record<number, string>>({});   // row index -> category
  const [rules, setRules] = useState<VendorRule[]>([]);
  const [history, setHistory] = useState<ImportLog[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = () => { void fetchImports(client).then(setHistory).catch(() => {}); };
  useEffect(() => { void fetchVendors(client).then(setRules).catch(() => {}); refresh(); }, [client]);

  async function load(f: File) {
    const byKind = (k: string) => fin.accounts.find((a) => a.kind === k && a.active)?.id ?? null;
    const byLast4 = (k: string, last4: string) => fin.accounts.find((a) => a.kind === k && a.last4 === last4)?.id ?? byKind(k);
    if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
      const bytes = await f.arrayBuffer();
      const sha = await sha256(bytes.slice(0));
      try {
        const pages = await pdfWords(bytes);
        const kind = pdfKind(pages);
        if (kind === "unknown") {
          flash("Helios can read Chase checking and Chase card statement PDFs. For anything else (Square), use its CSV export for now.", true);
          return;
        }
        const pdf = kind === "chase-card" ? { card: parseCardWords(pages) } : { checking: parseCheckingWords(pages) };
        setFile({ name: f.name, sha, matrix: [], pdf });
        setFormat(kind);
        setAccountId(kind === "chase-card" ? byLast4("credit_card", pdf.card!.last4) : byLast4("checking", pdf.checking!.last4));
        setOverrides({});
        setStatement({ on: false, start: "", closing: "" });
      } catch (e) {
        flash(e instanceof StatementError ? e.message : `Couldn't read that PDF: ${e instanceof Error ? e.message : String(e)}`, true);
      }
      return;
    }
    if (!/\.csv$/i.test(f.name) && f.type !== "text/csv") { flash("Upload a PDF statement or a CSV export.", true); return; }
    const text = await f.text();
    const matrix = parseCsv(text);
    if (matrix.length < 2) { flash("That file has no rows.", true); return; }
    const fmt = detectFormat(matrix[0]!);
    setFile({ name: f.name, matrix, sha: await sha256(text) });
    setFormat(fmt);
    setMap(guessGenericMap(matrix[0]!));
    setOverrides({});
    setAccountId(fmt === "chase-checking" ? byKind("checking") : fmt === "chase-card" ? byKind("credit_card")
      : fmt === "square" ? fin.accounts.find((a) => /square/i.test(a.name))?.id ?? null : null);
    setStatement({ on: false, start: "", closing: "" });
  }

  const account = fin.accounts.find((a) => a.id === accountId) ?? null;
  const already = file ? history.find((h) => h.sha256 === file.sha)
    ?? (fin.statements.some((st) => st.sha256 === file.sha) ? ({ imported_at: "" } as ImportLog) : undefined) : undefined;
  const pdfLast4 = file?.pdf?.card?.last4 ?? file?.pdf?.checking?.last4;
  const wrongAccount = !!(pdfLast4 && account?.last4 && account.last4 !== pdfLast4);

  const lines: Line[] = useMemo(() => {
    if (!file) return [];
    if (file.pdf?.card) return cardLines(file.pdf.card);
    if (file.pdf?.checking) return checkingLines(file.pdf.checking);
    if (format === "chase-checking") return parseChaseChecking(file.matrix);
    if (format === "chase-card") return parseChaseCard(file.matrix);
    if (format === "square") return parseSquare(file.matrix);
    if (format === "generic" && map && map.date >= 0 && (map.amount >= 0 || map.debit >= 0 || map.credit >= 0)) return parseGeneric(file.matrix, map);
    return [];
  }, [file, format, map]);

  const plan: Plan | null = useMemo(() => {
    if (!file || !account || format === "invoices") return null;
    const card = file.pdf?.card;
    const p = planImport(format, lines, account, {
      fileName: file.name, rules, accounts: fin.accounts, existing: fin.txns, squareCategory,
      source: file.pdf ? `${format}-pdf` : undefined,
      cardStatement: card ? { periodStart: null, closing: card.closing_date }
        : account.kind === "credit_card" && statement.on && statement.closing ? { periodStart: statement.start || null, closing: statement.closing } : null,
    });
    const chk = file.pdf?.checking;
    if (chk) {
      // the statement's own opening and daily balances, keyed like the old ledger's so they never double up
      p.statement = {
        account_id: account.id, period_start: chk.period_start, closing_date: chk.period_end, net_charges_cents: chk.ending_cents - chk.opening_cents,
        purchases_cents: chk.totals.withdrawal + chk.totals.check, credits_cents: chk.totals.deposit, opening_cents: chk.opening_cents, ending_cents: chk.ending_cents,
      } as Plan["statement"];
      const points: [string, number, string][] = [[addDays(chk.period_start, -1), chk.opening_cents, "Opening balance"],
        ...chk.daily_balances.map(([d, c]) => [d, c, "Daily balance"] as [string, number, string])];
      p.balances = points.map(([as_of, balance_cents, what]) => ({
        account_id: account.id, as_of, balance_cents, note: `${what} from ${file.name}`, source_key: `chase-checking-balance:${chk.last4}:${as_of}`,
      }));
    }
    return p;
  }, [file, account, format, lines, rules, fin.accounts, fin.txns, squareCategory, statement]);

  const invoices = useMemo(() => {
    if (!file || format !== "invoices") return [];
    const taken = new Set(fin.evidence.filter((e) => e.txn_id !== null).map((e) => e.txn_id!));
    return parseInvoices(file.matrix, rules).map((inv) => {
      const t = matchInvoice(inv, fin.txns, taken, rules);
      if (t) taken.add(t.id);
      const key = `invoice-csv:${inv.vendor.toLowerCase()}:${inv.order_ref ?? `${inv.date}:${inv.total_cents}`}`;
      const dup = fin.evidence.some((e) => e.source_key === key || (inv.order_ref && e.order_ref === inv.order_ref && e.vendor === inv.vendor));
      return { inv, txn: t, key, dup };
    });
  }, [file, format, rules, fin.txns, fin.evidence]);

  async function run() {
    if (!file) return;
    setBusy(true);
    if (format === "invoices") {
      await attempt(flash, reload, "", async () => {
        const n = await insertInvoices(client, invoices.filter((x) => !x.dup).map(({ inv, txn, key }) => ({
          kind: "invoice", source_file: file.name, source_key: key, vendor: inv.vendor, order_ref: inv.order_ref, date: inv.date,
          total_cents: inv.total_cents, items: inv.items, record_type: "invoice", txn_id: txn?.id ?? null,
          match_method: txn ? "auto" : "", match_score: txn ? 0.9 : 0,
        })));
        flash(`${n} invoice${n === 1 ? "" : "s"} added, ${invoices.filter((x) => x.txn && !x.dup).length} matched to their charge.`);
        setFile(null);
      });
    } else if (plan && account) {
      const adds = plan.lines.filter((p) => p.action === "add").map((p, _i) => {
        const idx = plan.lines.indexOf(p);
        return overrides[idx] ? { ...p.txn, category: overrides[idx]!, needs_review: overrides[idx] === "Needs category" ? p.txn.needs_review : false } : p.txn;
      });
      const pairs = plan.lines.flatMap((p) => (p.action === "add" && p.pair ? [p.pair] : []));
      await attempt(flash, reload, "", async () => {
        const r = await importTransactions(client, {
          file: { sha256: file.sha, file_name: file.name, format, account_id: account.id },
          statement: plan.statement, rows: [...adds, ...pairs, ...plan.extra],
          clears: plan.lines.filter((p) => p.action === "clears-check").map((p) => ({ txn_id: p.matchId!, cleared_date: p.line.date })),
          confirms: plan.lines.filter((p) => p.action === "confirms-autopay").map((p) => ({ transfer_group: p.group!, date: p.line.date, amount_cents: p.amount_cents })),
          balances: plan.balances,
        });
        flash(`Imported: ${r.added} new line${r.added === 1 ? "" : "s"}${r.cleared ? `, ${r.cleared} check${r.cleared > 1 ? "s" : ""} cleared` : ""}`
          + `${r.confirmed ? ", autopay confirmed" : ""}${r.balances ? `, ${r.balances} bank balance${r.balances > 1 ? "s" : ""}` : ""}. New lines needing a category or subteam are under Ledger -> Needs attention.`);
        setFile(null);
      });
    }
    setBusy(false);
    refresh();
  }

  const counts = plan ? plan.lines.reduce<Record<string, number>>((m, p) => ({ ...m, [p.action]: (m[p.action] ?? 0) + 1 }), {}) : {};
  return {
    file, setFile, load, format, setFormat, accountId, setAccountId, account, map, setMap, squareCategory, setSquareCategory, statement, setStatement,
    overrides, setOverrides, history, busy, already, wrongAccount, pdfLast4, plan, invoices, counts, run,
  };
}
