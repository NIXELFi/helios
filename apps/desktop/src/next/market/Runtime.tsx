import { useCallback, useEffect, useMemo, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import { mergeInstalled, useAvailablePlugins, useMyInstalls, type AvailablePlugin } from "../../modules/marketplace/data/useMarketplace";
import { useMyCapabilities, useSubteams } from "../../modules/org/data/useOrgData";
import { useDocumentVisible } from "../shell";
import { marketStore } from "./store";

const EVERY = 60_000;
const NONE: ReadonlyMap<string, string> = new Map();

/** One catalogue read for the window: Market, the rows under Tools, Search. A failure keeps the last list. */
export default function Runtime({ onScreen }: { onScreen: boolean }) {
  const av = useAvailablePlugins();
  const mine = useMyInstalls();
  const { data: subteams } = useSubteams();
  const { can, canAnywhere, loading: capsLoading, refetch: refetchCaps } = useMyCapabilities();
  const [token, setToken] = useState(0);
  const [kept, setKept] = useState<{ list: AvailablePlugin[]; at: Date } | null>(null);

  // The hook empties its list on an error; what was read before stays here.
  useEffect(() => {
    if (!av.loading && !av.error) setKept({ list: av.plugins, at: new Date() });
  }, [av.loading, av.error, av.plugins]);

  // Who sent it: only authors and reviewers are shown that, so only they ask.
  const client = useSupabaseClient();
  const wantsNames = onScreen && (canAnywhere("marketplace.publish") || canAnywhere("marketplace.review"));
  const [names, setNames] = useState<ReadonlyMap<string, string>>(NONE);
  useEffect(() => {
    if (!wantsNames || names !== NONE) return;
    let on = true;
    void (async () => {
      const { data } = await client.schema("pm").rpc("list_directory");
      if (on && data) setNames(new Map((data as { id: string; name: string | null }[]).filter((p) => p.name).map((p) => [p.id, p.name!])));
    })().catch(() => {});
    return () => {
      on = false;
    };
  }, [client, wantsNames, names]);

  const { refetch: ra } = av;
  const { refetch: rm, forget } = mine;
  const refetch = useCallback(() => {
    ra();
    rm();
    setToken((t) => t + 1);
  }, [ra, rm]);

  // Coming back to the window while Market is on screen, at most once a minute.
  const visible = useDocumentVisible();
  useEffect(() => {
    if (!onScreen || !visible) return;
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last < EVERY) return;
      last = Date.now();
      refetch();
      refetchCaps();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [onScreen, visible, refetch, refetchCaps]);

  const teams = useMemo(() => subteams.map((s) => ({ id: s.id, name: s.name, code: s.code })), [subteams]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const available = useMemo(() => kept?.list ?? [], [kept]);
  const installed = useMemo(() => mergeInstalled(available, mine.rows), [available, mine.rows]);
  useEffect(() => {
    marketStore.set({ available, installed, rows: mine.rows, loaded: kept !== null, loading: av.loading || mine.loading, error: av.error, loadedAt: kept?.at ?? null, names, teams, teamById, can, canAnywhere, capsLoading, refetch, forget, token });
  }, [available, installed, mine.rows, kept, names, av.loading, mine.loading, av.error, teams, teamById, can, canAnywhere, capsLoading, refetch, forget, token]);
  useEffect(() => () => marketStore.set(null), []);
  return null;
}
