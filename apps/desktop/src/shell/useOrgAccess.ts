import { useCallback, useEffect, useState } from "react";
import { useSupabaseClientOrNull, useUser } from "@helios/auth";

/**
 * Does the signed-in account hold ANY org role (a pm role membership from
 * Org & Access, or a legacy pdm vault role)? Backed by the pm.is_org_member()
 * SECURITY DEFINER probe — the same predicate the default-deny RLS policies
 * gate on (20260714010000), so the UI and the database can never disagree
 * about who is "in".
 *
 * `member` is `null` while unknown (signed out, loading, or probe failed).
 * Callers should treat null as "don't gate" — the RLS policies are the real
 * enforcement; this hook only decides whether to show the friendly
 * "contact your team lead" screen instead of a wall of empty modules.
 *
 * Refetches when the signed-in identity changes and on window focus, so a
 * user who just got granted a role gets in with an alt-tab instead of a
 * restart.
 */
export function useOrgAccess(): {
  member: boolean | null;
  /** Holds any capability the Org & Access tool serves (granting roles,
   *  editing role definitions, editing the org structure) — gates the rail
   *  entry alongside the legacy owner/admin role, so capability-only leads,
   *  role editors, and structure editors can all reach the tool their
   *  server-side grants already authorize. */
  canManageOrg: boolean;
  recheck: () => void;
  /** A probe is in flight. `member` keeps its last known answer meanwhile: a
   *  recheck must never read as "allowed" (it mounted modules for a moment). */
  checking: boolean;
} {
  const client = useSupabaseClientOrNull();
  const user = useUser();
  const userId = user?.id ?? null;
  const [member, setMember] = useState<boolean | null>(null);
  const [canManageOrg, setCanManageOrg] = useState(false);
  const [tick, setTick] = useState(0);
  const [checking, setChecking] = useState(false);

  const recheck = useCallback(() => setTick((t) => t + 1), []);

  // A different account (or none) starts from unknown. A recheck does not.
  useEffect(() => {
    setMember(null);
    setCanManageOrg(false);
  }, [client, userId]);

  useEffect(() => {
    if (!client || !userId) {
      setChecking(false);
      return;
    }
    let on = true;
    setChecking(true);
    (async () => {
      try {
        const { data, error } = await client.schema("pm").rpc("is_org_member");
        if (!on) return;
        if (error) {
          // Keep what we knew (unknown on a first probe: no gate, RLS still
          // protects the data).
          console.error("useOrgAccess: is_org_member probe failed", error);
          return;
        }
        setMember(data === true);
        if (data !== true) {
          setCanManageOrg(false);
          return;
        }
        const { data: caps } = await client.schema("pm").rpc("my_capabilities");
        if (!on) return;
        const keys = new Set(
          ((caps as Array<{ capability_key: string }>) ?? []).map((c) => c.capability_key),
        );
        setCanManageOrg(
          keys.has("org.grant_roles") ||
            keys.has("pm.grant_subteam_roles") ||
            keys.has("org.manage_roles") ||
            keys.has("org.manage_structure"),
        );
      } catch {
        // A thrown probe (offline, stub client in tests) changes nothing:
        // unknown ≠ locked out, and locked out stays locked out.
      } finally {
        if (on) setChecking(false);
      }
    })();
    return () => { on = false; };
  }, [client, userId, tick]);

  // A no-access user's most likely next step happens OUTSIDE the app (their
  // lead grants them a role). Recheck on focus so returning to the window is
  // enough to get in.
  useEffect(() => {
    if (member !== false) return;
    function onFocus() { recheck(); }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [member, recheck]);

  return { member, canManageOrg, recheck, checking };
}
