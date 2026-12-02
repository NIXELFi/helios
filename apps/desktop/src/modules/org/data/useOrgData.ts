import { useCallback, useEffect, useState } from "react";
import { useSupabaseClient } from "@helios/auth";

// All Org & Access reads go through the `pm` schema (the client's default schema
// is `pdm`, so we must scope to `pm` like the PM module does). The role/capability
// definitions are world-readable to authenticated users (RLS select policies);
// the people directory comes from the admin-gated pm.list_people() RPC.

export interface MyCapability {
  capability_key: string;
  subteam_id: string | null; // null = applies everywhere (org-scoped)
}

export interface PersonRole {
  role: string;
  label: string;
  tag: string | null;
  scope: "org" | "subteam";
  subteam_id: string | null;
  /** Car program a subteam grant applies to; null = both cars. Only the lead
   *  grant's tag matters today (it picks who a task's Slack ping goes to). */
  program?: "ic" | "ev" | null;
}

export interface Person {
  user_id: string;
  email: string | null;
  display_name: string | null;
  signup_subteam: string | null;
  roles: PersonRole[];
}

export interface OrgRole {
  id: string;
  key: string;
  label: string;
  tag: string | null;
  scope: "org" | "subteam";
  is_system: boolean;
  sort_order: number;
}

/** One read: the rows, or the error in words. Never throws. */
async function ask<T>(run: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>): Promise<{ rows: T | null; error: Error | null }> {
  try {
    const { data, error } = await run();
    if (error) return { rows: null, error: new Error(error.message ?? String(error)) };
    return { rows: data as T | null, error: null };
  } catch (e) {
    return { rows: null, error: e instanceof Error ? e : new Error(String(e)) };
  }
}

/** The signed-in user's effective capabilities, with a `can(cap, subteamId?)`
 *  helper that mirrors the server resolver: an org-scoped grant (subteam_id null)
 *  applies everywhere; a subteam grant applies only to that subteam. */
export function useMyCapabilities() {
  const client = useSupabaseClient();
  const [caps, setCaps] = useState<MyCapability[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data, error: err } = await client.schema("pm").rpc("my_capabilities");
      if (!mounted) return;
      if (err) setError(new Error(err.message ?? String(err)));
      else setCaps((data as MyCapability[]) ?? []);
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);

  const can = useCallback(
    (cap: string, subteamId?: string | null) =>
      caps.some(
        (c) => c.capability_key === cap && (c.subteam_id === null || (!!subteamId && c.subteam_id === subteamId)),
      ),
    [caps],
  );

  // True if the user holds `cap` in ANY scope (org OR any subteam). The check for
  // org-wide actions that subteam-scoped roles (e.g. Lead) may also perform
  // regardless of which subteam they belong to — `can()` without a target subteam
  // id only honors org-scoped grants and would miss a subteam-scoped Lead.
  const canAnywhere = useCallback(
    (cap: string) => caps.some((c) => c.capability_key === cap),
    [caps],
  );

  // Re-run my_capabilities so newly-granted/revoked/edited permissions take
  // effect immediately instead of staying stale until a full reload.
  const refetch = useCallback(() => setTick((t) => t + 1), []);

  return { caps, can, canAnywhere, loading, error, refetch };
}

/** Every account + their roles (admin-gated server-side; raises for others). */
export function usePeople() {
  const client = useSupabaseClient();
  const [data, setData] = useState<Person[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let mounted = true;
    setError(null);
    (async () => {
      const { rows, error: err } = await ask<Person[]>(() => client.schema("pm").rpc("list_people"));
      if (!mounted) return;
      // A failed reload keeps the last answer; `error` says it is not fresh.
      if (err) setError(err);
      else {
        setData(rows ?? []);
        setLoadedAt(new Date());
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, loadedAt, refetch };
}

export interface Subteam {
  id: string;
  name: string;
  code: string;
  color: string | null;
  icon?: string | null;
}
export interface Project {
  id: string;
  name: string;
  program: "ic" | "ev" | null;
}
export interface Capability {
  key: string;
  label: string;
  description: string | null;
  scope: "org" | "subteam";
}
export interface RoleWithCaps extends OrgRole {
  capabilities: string[];
}

/** A `can(cap, subteamId?)` predicate, as returned by {@link useMyCapabilities}. */
export type CanFn = (cap: string, subteamId?: string | null) => boolean;

/** Server-side grant-subset rule (`pm.grant_role`/`pm.upsert_role`), mirrored on
 *  the client so the UI never offers a role/cap the RPC would reject: every
 *  capability the role grants must be one the caller holds in the target scope
 *  (`scopeSubteamId = null` ⇒ org scope). An org-wide grant of a cap satisfies
 *  every subteam, which `can` already encodes. */
export function roleCapsHeldInScope(
  capabilities: string[],
  can: CanFn,
  scopeSubteamId: string | null,
): boolean {
  return capabilities.every((capKey) => can(capKey, scopeSubteamId));
}

/** Server-side revoke gate (`pm.revoke_role`), mirrored on the client so a role
 *  chip only shows its remove button when the RPC would honor it: owner /
 *  executive need `org.manage_admins`; other org-scoped grants need
 *  `org.grant_roles`; a subteam grant needs `pm.grant_subteam_roles` in THAT
 *  subteam (or org-wide `org.grant_roles`). */
export function canRevokeRole(
  pr: Pick<PersonRole, "role" | "subteam_id">,
  can: CanFn,
): boolean {
  if (pr.role === "owner" || pr.role === "executive") return can("org.manage_admins");
  if (pr.subteam_id === null) return can("org.grant_roles");
  return can("org.grant_roles") || can("pm.grant_subteam_roles", pr.subteam_id);
}

/** Server-side gate of `pm.set_role_program`, mirrored on the client: retagging
 *  a subteam grant's car program is checked exactly like granting it — the
 *  subteam branch of `pm.grant_role` (`pm.grant_subteam_roles` in THAT subteam
 *  or org-wide `org.grant_roles`) plus the grant-subset rule. Org-scoped grants
 *  carry no program. */
export function canSetRoleProgram(
  pr: Pick<PersonRole, "scope" | "subteam_id">,
  roleCaps: string[],
  can: CanFn,
): boolean {
  if (pr.scope !== "subteam" || pr.subteam_id === null) return false;
  if (!(can("org.grant_roles") || can("pm.grant_subteam_roles", pr.subteam_id))) return false;
  return roleCapsHeldInScope(roleCaps, can, pr.subteam_id);
}

/**
 * What this person may hand out, so the UI never offers what `pm.grant_role`
 * would refuse. An org granter hands out any role in any subteam; a lead only
 * subteam roles, and only where they hold the grant capability; nobody hands
 * out a role holding more than they hold there; owner and executive need
 * `org.manage_admins`.
 */
export function grantOptions<S extends { id: string }>(roles: readonly RoleWithCaps[], subteams: readonly S[], can: CanFn) {
  const orgGranter = can("org.grant_roles");
  const grantableSubteams = orgGranter ? [...subteams] : subteams.filter((s) => can("pm.grant_subteam_roles", s.id));
  const inScope = (r: RoleWithCaps, subteamId: string | null) => roleCapsHeldInScope(r.capabilities, can, subteamId);
  const subteamsFor = (r: RoleWithCaps) => grantableSubteams.filter((s) => inScope(r, s.id));
  const canGrantAdmins = can("org.manage_admins");
  /** Roles worth offering, with a subteam already chosen or not. */
  const rolesFor = (subteamId: string | null): RoleWithCaps[] =>
    (orgGranter ? [...roles] : roles.filter((r) => r.scope === "subteam")).filter((r) => {
      if (r.scope === "org") {
        if ((r.key === "owner" || r.key === "executive") && !canGrantAdmins) return false;
        return inScope(r, null);
      }
      return subteamId ? inScope(r, subteamId) : subteamsFor(r).length > 0;
    });
  return { orgGranter, grantableSubteams, inScope, subteamsFor, rolesFor };
}

/**
 * Client mirror of the server's admin tier guard (20260721000100): only the
 * owner may edit or delete someone holding an org role that carries
 * `org.grant_roles` or `org.manage_admins`. Legacy only admins are not visible
 * here; the server still refuses those.
 */
export function isAdminTier(person: Pick<Person, "roles">, roles: readonly RoleWithCaps[]): boolean {
  return person.roles.some((pr) => {
    if (pr.scope !== "org") return false;
    const caps = roles.find((r) => r.key === pr.role)?.capabilities ?? [];
    return caps.includes("org.grant_roles") || caps.includes("org.manage_admins");
  });
}

/** The capability set safe to send to `pm.upsert_role`: only caps the caller can
 *  actually grant org-wide. Filtering here prevents a disabled-but-selected cap
 *  (one the admin lacks) from being included in the payload and tripping the
 *  server's subset check — which previously made every save fail. */
export function grantableCapsPayload(selected: Iterable<string>, can: CanFn): string[] {
  return [...selected].filter((capKey) => can(capKey));
}

export function useSubteams() {
  const client = useSupabaseClient();
  const [data, setData] = useState<Subteam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // True after one success. Until then an empty list is "unknown", not "none".
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      const { rows, error: err } = await ask<Subteam[]>(() => client.schema("pm").from("subteams").select("id,name,code,color,icon").order("name"));
      if (!mounted) return;
      setError(err);
      if (!err) {
        setData(rows ?? []);
        setLoaded(true);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, loaded, refetch };
}

export function useProjects() {
  const client = useSupabaseClient();
  const [data, setData] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      const { rows, error: err } = await ask<Project[]>(() => client.schema("pm").from("projects").select("id,name,program").order("name"));
      if (!mounted) return;
      setError(err);
      if (!err) {
        setData(rows ?? []);
        setLoaded(true);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, loaded, refetch };
}

/** The subteam↔project map, as a Set of `${projectId}:${subteamId}` keys. */
export function useProjectSubteams() {
  const client = useSupabaseClient();
  const [keys, setKeys] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  // False: the map is unknown. An unchecked box would be a lie.
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      const { rows, error: err } = await ask<{ project_id: string; subteam_id: string }[]>(() => client.schema("pm").from("project_subteams").select("project_id,subteam_id"));
      if (!mounted) return;
      setError(err);
      if (!err) {
        const next = new Set<string>();
        for (const r of rows ?? []) next.add(`${r.project_id}:${r.subteam_id}`);
        setKeys(next);
        setLoaded(true);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { keys, loading, error, loaded, refetch };
}

export function useCapabilities() {
  return useCapabilityCatalog().data;
}

/** The catalog with its state: an empty list before `loaded` is unknown. */
export function useCapabilityCatalog() {
  const client = useSupabaseClient();
  const [data, setData] = useState<Capability[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      const { rows, error: err } = await ask<Capability[]>(() => client.schema("pm").from("capabilities").select("key,label,description,scope"));
      if (!mounted) return;
      setError(err);
      if (!err) {
        setData(rows ?? []);
        setLoaded(true);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, loaded, refetch };
}

/** The roles as the server has them this moment. Throws with the server's sentence. */
export async function fetchRolesWithCaps(client: ReturnType<typeof useSupabaseClient>): Promise<RoleWithCaps[]> {
  const [roles, links] = await Promise.all([
    ask<OrgRole[]>(() => client.schema("pm").from("roles").select("id,key,label,tag,scope,is_system,sort_order").order("sort_order")),
    ask<{ role_id: string; capability_key: string }[]>(() => client.schema("pm").from("role_capabilities").select("role_id,capability_key")),
  ]);
  // Roles without their capabilities would read as roles that can do nothing.
  const err = roles.error ?? links.error;
  if (err) throw err;
  const byRole = new Map<string, string[]>();
  for (const l of links.rows ?? []) {
    const arr = byRole.get(l.role_id) ?? [];
    arr.push(l.capability_key);
    byRole.set(l.role_id, arr);
  }
  return (roles.rows ?? []).map((r) => ({ ...r, capabilities: byRole.get(r.id) ?? [] }));
}

/** Roles plus the set of capability keys each one grants. */
export function useRolesWithCaps() {
  const client = useSupabaseClient();
  const [data, setData] = useState<RoleWithCaps[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const rows = await fetchRolesWithCaps(client);
        if (!mounted) return;
        setData(rows);
        setError(null);
      } catch (e) {
        if (mounted) setError(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);
  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, refetch };
}

/** The role catalog (definitions), sorted for display. */
export function useRoles() {
  const client = useSupabaseClient();
  const [data, setData] = useState<OrgRole[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data: rows, error: err } = await client
        .schema("pm")
        .from("roles")
        .select("id,key,label,tag,scope,is_system,sort_order")
        .order("sort_order", { ascending: true });
      if (!mounted) return;
      if (err) setError(new Error(err.message ?? String(err)));
      else setData((rows as OrgRole[]) ?? []);
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, refetch };
}
