import { useMemo, type ReactNode } from "react";
import { Face, SubteamGlyph, subteamColor } from "../kit";
import { useAdmin } from "./data";
import { capLabel, effectiveCaps, listText, type AdminPerson } from "./model";
import type { PersonRole, RoleWithCaps } from "../../modules/org/data/useOrgData";

/** One bar, one slice per subteam: who holds a thing, at a glance. */
export function TeamBar({ people }: { people: readonly AdminPerson[] }) {
  const { subteamById } = useAdmin();
  const rows = useMemo(() => {
    const by = new Map<string, number>();
    for (const p of people) by.set(p.home ?? "-", (by.get(p.home ?? "-") ?? 0) + 1);
    return [...by].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, n, code: subteamById.get(id)?.code ?? null, name: subteamById.get(id)?.name ?? "No subteam" }));
  }, [people, subteamById]);
  if (people.length < 2) return null;
  return (
    <div className="nx-ad-tb" role="img" aria-label={rows.map((r) => `${r.name} ${r.n}`).join(", ")}>
      {rows.map((r) => <i key={r.id} style={{ flexGrow: r.n, background: r.code ? subteamColor(r.code) : "var(--nx-glyph)" }} data-tip={`${r.name}, ${r.n}`} />)}
    </div>
  );
}

export function PersonRows({ people, onOpen, fact, max = 40 }: { people: readonly AdminPerson[]; onOpen: (p: AdminPerson) => void; fact?: (p: AdminPerson) => ReactNode; max?: number }) {
  return (
    <div className="nx-ad-prows">
      {people.slice(0, max).map((p) => (
        <button key={p.user_id} type="button" className="nx-prow" onClick={() => onOpen(p)}>
          <Face name={p.name} size={24} />
          <span className="nx-cut">{p.name}</span>
          {fact && <span className="nx-q nx-cut">{fact(p)}</span>}
        </button>
      ))}
      {people.length > max && <p className="nx-q nx-s12">and {people.length - max} more</p>}
    </div>
  );
}

export function TeamLead({ id, size }: { id: string | null | undefined; size?: number }) {
  const { subteamById } = useAdmin();
  const s = id ? subteamById.get(id) : undefined;
  return s ? <SubteamGlyph code={s.code} size={size} /> : null;
}

/** The words of a role's capabilities. Unknown catalog: says nothing rather than a list of keys. */
export function useCapWords() {
  const { capByKey, roles, subteamName } = useAdmin();
  return useMemo(() => {
    const word = (k: string) => {
      const c = capByKey.get(k);
      return c ? capLabel(c) : null;
    };
    const ofKeys = (keys: readonly string[]) => keys.map(word).filter((w): w is string => !!w);
    return {
      ofRole: (r: RoleWithCaps, max?: number) => listText(ofKeys(r.capabilities), max),
      ofKeys: (keys: readonly string[], max?: number) => listText(ofKeys(keys), max),
      /** What someone can do, whole team first, then per subteam. */
      ofHeld: (held: readonly PersonRole[]) => {
        const eff = effectiveCaps(held, roles ?? []);
        const team: string[] = [];
        const per = new Map<string, string[]>();
        for (const [k, where] of eff) {
          const w = word(k);
          if (!w) continue;
          if (where === "team") team.push(w);
          else {
            const at = where.map(subteamName).sort().join(" and ");
            per.set(at, [...(per.get(at) ?? []), w]);
          }
        }
        return [...(team.length ? [{ where: "Whole team", words: team }] : []), ...[...per].map(([where, words]) => ({ where, words }))];
      },
    };
  }, [capByKey, roles, subteamName]);
}
