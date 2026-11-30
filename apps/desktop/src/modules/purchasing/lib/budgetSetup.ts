import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@helios/auth";
import { deleteBudgetLine, fetchBudgetLines, fetchSeasons, setCarSubteam, upsertBudgetLine, upsertSeason, type BudgetLine, type Season } from "./api";
import { typedCents } from "./money";

export interface BudgetDraft { id: string | null; project_id: string; name: string; amount: string; subteam_ids: string[] }

type Draft = BudgetDraft;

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
    return act(d.id ? "Budget line saved." : `Added ${d.name.trim()}.`, () =>
      upsertBudgetLine(client, { id: d.id, season_id: seasonId, project_id: d.project_id, name: d.name.trim(), amount_cents: cents, subteam_ids: d.subteam_ids }));
  }

  const addSeason = async (n: { name: string; starts_on: string; ends_on: string }) => {
    let id = "";
    const ok = await act(`Season ${n.name} created and made current.`, async () => {
      id = await upsertSeason(client, { id: null, name: n.name, starts_on: n.starts_on || null, ends_on: n.ends_on || null, is_current: true });
    });
    if (ok) { setNewSeason(null); await load(id); }
    return ok;
  };
  const saveSeason = (patch: Partial<Season>, label = "Saved.") => season ? act(label, () => upsertSeason(client, { ...season, ...patch }), season.id) : Promise.resolve(false);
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
