import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@helios/auth";
import { deleteBudgetLine, fetchBudgetLines, fetchSeasons, setCarSubteam, upsertBudgetLine, upsertSeason, type BudgetLine, type Season } from "./api";
import { typedCents } from "./money";

export interface BudgetDraft { id: string | null; project_id: string; name: string; amount: string; subteam_ids: string[] }

type Draft = BudgetDraft;

const sameMoney = (a: string, b: string): boolean => a === b || (typedCents(a) !== null && typedCents(a) === typedCents(b));
const sameText = (a: string, b: string): boolean => a.trim() === b.trim();
const sameTeams = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join();
/**
 * A line that came in new (somebody's change, or this person's own save) while its
 * row is being edited: a field this person did not touch takes the new value, so a
 * later Save cannot write the old one over it.
 */
export function followLine(d: Draft, from: Draft, now: Draft): Draft {
  return {
    ...now,
    name: sameText(d.name, from.name) || sameText(d.name, now.name) ? now.name : d.name,
    amount: sameMoney(d.amount, from.amount) || sameMoney(d.amount, now.amount) ? now.amount : d.amount,
    subteam_ids: sameTeams(d.subteam_ids, from.subteam_ids) || sameTeams(d.subteam_ids, now.subteam_ids) ? now.subteam_ids : d.subteam_ids,
  };
}

/** Seasons and their budget lines (execs): what there is, and each change. */
export function useBudgetSetup({ client, reload, flash }: { client: SupabaseClient; reload: () => Promise<void>; flash: (msg: string, error?: boolean) => void }) {
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState<string | null>(null);
  const [lines, setLines] = useState<BudgetLine[]>([]);
  const [newSeason, setNewSeason] = useState<{ name: string; starts_on: string; ends_on: string } | null>(null);
  const [draft, setDraft] = useState<Draft>({ id: null, project_id: "", name: "", amount: "", subteam_ids: [] });

  const load = useCallback(async (pick?: string) => {
    try {
      const s = await fetchSeasons(client);
      setSeasons(s);
      const id = pick ?? seasonId ?? s.find((x) => x.is_current)?.id ?? s[0]?.id ?? null;
      setSeasonId(id);
      setLines(id ? await fetchBudgetLines(client, id) : []);
      if (!s.length) setNewSeason((n) => n ?? { name: seasonName(), starts_on: "", ends_on: "" });
    } catch (e) { flash(e instanceof Error ? e.message : String(e), true); }
  }, [client, seasonId, flash]);
  // load once; later loads pick their season explicitly
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  async function act(label: string, fn: () => Promise<unknown>, pick?: string): Promise<boolean> {
    try { await fn(); await load(pick); await reload(); if (label) flash(label); return true; }
    catch (e) { flash(e instanceof Error ? e.message : String(e), true); return false; }
  }

  const season = seasons.find((s) => s.id === seasonId) ?? null;
  const taken = (projectId: string, exceptLine: string | null) =>
    new Set(lines.filter((l) => l.project_id === projectId && l.id !== exceptLine).flatMap((l) => l.budget_line_subteams.map((x) => x.subteam_id)));

  async function saveLine(d: Draft) {
    if (!seasonId) { flash("Create a season first.", true); return false; }
    if (!d.project_id) { flash("Pick the car.", true); return false; }
    if (!d.name.trim()) { flash("Name the budget line.", true); return false; }
    const cents = typedCents(d.amount);
    if (cents === null || cents < 0) { flash(`"${d.amount}" isn't an amount.`, true); return false; }
    if (!d.subteam_ids.length) { flash("Pick at least one subteam whose spending counts toward it.", true); return false; }
    const was = d.id ? lines.find((l) => l.id === d.id) : undefined;
    return act(d.id ? "Budget line saved." : `Added ${d.name.trim()}.`, async () => {
      let next = { name: d.name.trim(), amount_cents: cents, subteam_ids: d.subteam_ids };
      if (d.id && was) {
        // The whole line is written, so it is read first: what this person did not
        // change stays as it is now, and what both changed is asked about.
        const now = (await fetchBudgetLines(client, seasonId)).find((l) => l.id === d.id);
        if (!now) throw new Error("That budget line is gone. Nothing was saved.");
        const teams = (l: BudgetLine) => l.budget_line_subteams.map((x) => x.subteam_id).sort().join();
        const clash = (mine: unknown, old: unknown, live: unknown) => mine !== old && live !== old && live !== mine;
        const mineTeams = [...d.subteam_ids].sort().join();
        if (clash(next.name, was.name, now.name) || clash(cents, was.amount_cents, now.amount_cents) || clash(mineTeams, teams(was), teams(now))) {
          await load(seasonId);
          throw new Error(`${now.name} was changed by someone else just now. Nothing was saved: look again.`);
        }
        next = {
          name: next.name === was.name ? now.name : next.name,
          amount_cents: cents === was.amount_cents ? now.amount_cents : cents,
          subteam_ids: mineTeams === teams(was) ? now.budget_line_subteams.map((x) => x.subteam_id) : d.subteam_ids,
        };
      }
      await upsertBudgetLine(client, { id: d.id, season_id: seasonId, project_id: d.project_id, ...next });
    });
  }

  const addSeason = async (n: { name: string; starts_on: string; ends_on: string }) => {
    let id = "";
    const ok = await act(`Season ${n.name} created and made current.`, async () => {
      id = await upsertSeason(client, { id: null, name: n.name, starts_on: n.starts_on || null, ends_on: n.ends_on || null, is_current: true });
    });
    if (ok) { setNewSeason(null); await load(id); }
    return ok;
  };
  const saveSeason = (patch: Partial<Season>, label = "Saved.") => season ? act(label, async () => {
    const now = (await fetchSeasons(client)).find((s) => s.id === season.id);
    if (!now) throw new Error("That season is gone. Nothing was saved.");
    const keys = Object.keys(patch) as (keyof Season)[];
    if (keys.some((k) => now[k] !== season[k] && now[k] !== patch[k])) {
      await load(season.id);
      throw new Error(`${now.name} was changed by someone else just now. Nothing was saved: look again.`);
    }
    await upsertSeason(client, { ...now, ...patch });
  }, season.id) : Promise.resolve(false);
  const removeLine = (l: BudgetLine) => act("Budget line deleted.", () => deleteBudgetLine(client, l.id));
  const putSubteam = (projectId: string, subteamId: string, on: boolean) =>
    act(on ? "Subteam added to this car." : "Subteam taken off this car (its parts stay).", () => setCarSubteam(client, projectId, subteamId, on));
  return { seasons, seasonId, season, lines, newSeason, setNewSeason, draft, setDraft, load, taken, saveLine, addSeason, saveSeason, removeLine, putSubteam };
}

/** "2026-27" for the season that starts this summer (after competition). */
export function seasonName(now = new Date()): string {
  const y = now.getMonth() >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}
