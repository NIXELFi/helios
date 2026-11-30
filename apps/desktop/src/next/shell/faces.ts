import { useEffect } from "react";
import { assignFaces } from "../kit";
import { useShell } from "./context";

interface Person { name: string | null; subteam_ids?: readonly string[] | null }

/** One fill per person whatever screen came first: the same people always give the same answer. */
export function assignPeople(people: readonly Person[]): void {
  const teams = new Map<string, string[]>();
  const all: string[] = [];
  for (const p of people) {
    const n = p.name?.trim();
    if (!n) continue;
    all.push(n);
    for (const t of p.subteam_ids ?? []) teams.set(t, [...(teams.get(t) ?? []), n]);
  }
  if (!all.length) return;
  assignFaces([...[...teams.keys()].sort().map((t) => teams.get(t)!), all]);
}

const asked = new WeakSet<object>();
/** Reads the directory once for the window, so no module has to be opened first. A failed read is asked again next time. */
export function useFaces(enabled: boolean): void {
  const { s } = useShell();
  const client = s.client;
  useEffect(() => {
    if (!enabled || !client || asked.has(client)) return;
    asked.add(client);
    void (async () => {
      const { data, error } = await client.schema("pm").rpc("list_directory");
      if (error) throw new Error(error.message);
      assignPeople((data ?? []) as Person[]);
    })().catch(() => asked.delete(client));
  }, [enabled, client]);
}
