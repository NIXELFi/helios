import { useMemo, useState } from "react";
import { can } from "../lib/api";
import { today } from "../lib/dates";
import { applyChange, saveTextFile } from "./api";
import { allEvidence } from "./compute";
import { looseEnds, type LooseEnd } from "./looseEnds";
import { buildSnapshot, planChanges, readChanges } from "./roundtrip";
import { whereLabel, type FinanceProps } from "./views/shared";

/** What to type to Claude alongside the files. */
export const CLAUDE_PROMPT = "Here is a snapshot of our team's books from Agora (agora-snapshot JSON), with new order emails, invoices and notes. "
  + "Follow the instructions_for_claude inside the snapshot and send me back agora-changes.json. Add a note for anything you aren't sure about.";

/** The loose ends as they stand, and the snapshot save. */
export function useSnapshot({ fin, pur, flash, me }: Pick<FinanceProps, "fin" | "pur" | "flash" | "me">): { ends: LooseEnd[]; save: () => Promise<void> } {
  const evidence = useMemo(() => allEvidence(fin, pur.items, whereLabel(pur)), [fin, pur]);
  const resolved = useMemo(() => new Set(fin.resolutions.map((r) => r.key)), [fin.resolutions]);
  const ends = useMemo(() => looseEnds(fin.txns, evidence, resolved), [fin.txns, evidence, resolved]);
  async function save() {
    const snap = buildSnapshot({
      items: pur.items, projects: pur.projects, subteams: pur.subteams, carSubteams: pur.carSubteams, vendors: pur.vendors,
      accounts: fin.accounts, categories: fin.categories, txns: fin.txns, evidence: fin.evidence, reimbursements: fin.reimbursements,
      looseEnds: ends, exportedAt: new Date().toISOString(), exportedBy: me,
    });
    try {
      if (await saveTextFile(`agora-snapshot-${today()}.json`, JSON.stringify(snap, null, 1), { name: "JSON", extension: "json", mime: "application/json" })) {
        flash("Snapshot saved. Give it to Claude with the new emails and invoices.");
      }
    } catch (e) { flash(`Couldn't save the file: ${e instanceof Error ? e.message : String(e)}`, true); }
  }
  return { ends, save };
}

export type ChangeResult = { ok: true } | { ok: false; error: string };
type Result = ChangeResult;

/** Reading agora-changes.json, checking each change against Agora as it is now, and making the ticked ones. */
export function useClaudeChanges({ client, fin, pur, reload, flash }: Pick<FinanceProps, "client" | "fin" | "pur" | "reload" | "flash">) {
  const [file, setFile] = useState<{ name: string; basedOn: string; summary: string; changes: Record<string, unknown>[] } | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [results, setResults] = useState<Map<number, Result>>(new Map());
  const [busy, setBusy] = useState(false);
  const override = can(pur.caps, "purchasing.override");

  // re-checked against Agora every time it changes: once applied, a change shows as done
  const planned = useMemo(() => file ? planChanges(file.changes, {
    items: pur.items, projects: pur.projects, subteams: pur.subteams, vendors: pur.vendors, txns: fin.txns,
    evidence: fin.evidence, categories: fin.categories, override,
  }) : [], [file, pur, fin, override]);
  const doable = planned.filter((p) => p.action && !p.problem && !p.nothing);
  const notes = planned.filter((p) => p.note);
  const changes = planned.filter((p) => !p.note);

  async function pick(f: File) {
    try {
      const read = readChanges(await f.text());
      setFile({ name: f.name, ...read });
      setResults(new Map());
      // tick everything that can be applied
      const plan = planChanges(read.changes, {
        items: pur.items, projects: pur.projects, subteams: pur.subteams, vendors: pur.vendors, txns: fin.txns,
        evidence: fin.evidence, categories: fin.categories, override,
      });
      setTicked(new Set(plan.filter((p) => p.action && !p.problem && !p.nothing).map((p) => p.n)));
    } catch (e) { flash(e instanceof Error ? e.message : String(e), true); }
  }

  async function apply() {
    if (!file) return;
    setBusy(true);
    const out = new Map(results);
    let done = 0, failed = 0;
    for (const p of doable) {
      if (!ticked.has(p.n) || !p.action) continue;
      try { await applyChange(client, p.action, `claude:${file.name}:${p.n}`); out.set(p.n, { ok: true }); done++; }
      catch (e) { out.set(p.n, { ok: false, error: e instanceof Error ? e.message : String(e) }); failed++; }
    }
    setResults(out);
    setTicked(new Set());
    await reload();
    setBusy(false);
    flash(failed ? `Made ${done} change${done === 1 ? "" : "s"}; ${failed} couldn't be made (see below).` : `Made ${done} change${done === 1 ? "" : "s"}.`, failed > 0);
  }

  const toggle = (n: number, on: boolean) => setTicked((s) => { const x = new Set(s); if (on) x.add(n); else x.delete(n); return x; });
  const tickedCount = doable.filter((p) => ticked.has(p.n)).length;
  const close = () => { setFile(null); setResults(new Map()); };
  return { file, pick, close, ticked, setTicked, toggle, results, busy, doable, notes, changes, tickedCount, apply };
}
