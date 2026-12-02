import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import {
  useCapabilityCatalog, useMyCapabilities, usePeople, useProjects, useProjectSubteams, useRolesWithCaps, useSubteams,
  grantOptions, type CanFn, type Capability, type Person, type Project, type RoleWithCaps, type Subteam,
} from "../../modules/org/data/useOrgData";
import { useOrgMutations } from "../../modules/org/data/useOrgMutations";
import { useOpsPeople } from "../../modules/org/pulse/usePulse";
import { useMyRole } from "../../modules/vault/data/useMyRole";
import { useNote, type NoteSpec } from "../kit";
import { useModuleLive } from "../shell";
import { say, toAdminPeople, type AdminPerson, type Step } from "./model";
import { NOT_LOOKED, type RoleIo, type UndoEnd } from "./undo";

/** One read of the team for every view of Admin. Never loaded is never drawn as empty. */
export function useAdminData() {
  const me = useUser()?.id ?? null;
  const mine = useMyCapabilities();
  const myRole = useMyRole();
  const { can, canAnywhere } = mine;
  const legacyAdmin = myRole === "owner" || myRole === "admin";
  // Same gate as pm.list_people: anyone else gets an error, not a list.
  const seesPeople = mine.loading || can("org.grant_roles") || can("org.manage_roles") || canAnywhere("pm.grant_subteam_roles");
  // Same gate as pm.can_triage_reports plus the legacy admins.
  const seesReports = legacyAdmin || canAnywhere("org.grant_roles") || canAnywhere("pm.grant_subteam_roles");

  const peopleQ = usePeople();
  const subteamsQ = useSubteams();
  const projectsQ = useProjects();
  const mapQ = useProjectSubteams();
  const capsQ = useCapabilityCatalog();
  const rolesQ = useRolesWithCaps();
  const ops = useOpsPeople(legacyAdmin);

  const people = useMemo<AdminPerson[] | null>(() => (peopleQ.data ? toAdminPeople(peopleQ.data, subteamsQ.data, ops.people) : null), [peopleQ.data, subteamsQ.data, ops.people]);
  const subteamById = useMemo(() => new Map(subteamsQ.data.map((s) => [s.id, s])), [subteamsQ.data]);
  const subteamName = useCallback((id: string) => subteamById.get(id)?.name ?? "a subteam that is gone", [subteamById]);
  const roles = rolesQ.data;
  const grants = useMemo(() => grantOptions<Subteam>(roles ?? [], subteamsQ.data, can), [roles, subteamsQ.data, can]);
  const capByKey = useMemo(() => new Map(capsQ.data.map((c) => [c.key, c])), [capsQ.data]);

  const { refetch: rp } = peopleQ, { refetch: rs } = subteamsQ, { refetch: rj } = projectsQ, { refetch: rm } = mapQ, { refetch: rr } = rolesQ, { refetch: rc } = capsQ, { refetch: rmine } = mine, { refresh: ro } = ops;
  const at = useRef(Date.now());
  const refresh = useCallback(() => {
    at.current = Date.now();
    rp(); rs(); rj(); rm(); rr(); rc(); rmine(); ro();
  }, [rp, rs, rj, rm, rr, rc, rmine, ro]);

  // Coming back after a while catches up; a hidden Admin asks for nothing.
  const live = useModuleLive();
  useEffect(() => {
    if (!live) return;
    if (Date.now() - at.current > 60_000) refresh();
    const onFocus = () => Date.now() - at.current > 60_000 && refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [live, refresh]);

  const mut = useOrgMutations();
  const note = useNote();

  /* What the server holds this moment, read before a write that rests on it. Each throws when it could not be read. */
  const client = useSupabaseClient();
  const fresh = useMemo(() => {
    const pm = () => client.schema("pm");
    const rows = async <T,>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => {
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data as T[] | null) ?? [];
    };
    return {
      people: () => rows<Person>(pm().rpc("list_people")),
      person: async (id: string) => (await rows<Person>(pm().rpc("list_people"))).find((p) => p.user_id === id) ?? null,
      subteam: async (id: string) => (await rows<Subteam>(pm().from("subteams").select("id,name,code,color,icon").eq("id", id)))[0] ?? null,
      project: async (id: string) => (await rows<Project>(pm().from("projects").select("id,name,program").eq("id", id)))[0] ?? null,
      /** The cars a subteam builds. */
      builds: async (subteamId: string) => new Set((await rows<{ project_id: string }>(pm().from("project_subteams").select("project_id").eq("subteam_id", subteamId))).map((r) => r.project_id)),
    };
  }, [client]);

  const io = useMemo<RoleIo>(() => ({
    people: fresh.people,
    step: async (personId, st) => {
      const r =
        st.do === "grant" ? await mut.grantRole(personId, st.role, st.subteamId)
        : st.do === "revoke" ? await mut.revokeRole(personId, st.role, st.subteamId)
        : await mut.setRoleProgram(personId, st.role, st.subteamId, st.program);
      return r.ok ? null : say(r.error);
    },
  }), [fresh, mut]);
  /** Runs steps in order and stops at the first refusal. Null: all done. */
  const runSteps = useCallback(async (personId: string, steps: readonly Step[]): Promise<string | null> => {
    for (const st of steps) {
      const no = await io.step(personId, st);
      if (no) return no;
    }
    return null;
  }, [io]);

  /** A note that can be taken back. The act already happened; undo is a new act that looks first and says what it did. */
  const { show, replace } = note;
  const sayUndo = useCallback((text: string, undo?: () => Promise<UndoEnd>, done = "Put back.") => {
    let busy = false;
    const run = () => {
      if (busy || !undo) return;
      busy = true;
      // What the Undo says next takes its place: a plain sentence must not leave it to be pressed again.
      replace({ text: "Looking first" });
      void undo().catch((e: unknown) => say(e)).then((end) => {
        busy = false;
        if (end === null) replace({ text: done });
        else if (typeof end === "object") replace({ text: end.part, tone: "error" });
        else if (end === NOT_LOOKED) replace({ text: end, tone: "error", action: { label: "Undo", keep: true, run } });
        else replace({ text: /nothing was put back|as it was already/.test(end) ? end : `Not put back. ${end}`, tone: "error" });
        refresh();
      });
    };
    const spec: NoteSpec = undo ? { text, action: { label: "Undo", keep: true, run } } : { text };
    show(spec);
  }, [show, replace, refresh]);

  return {
    me, can, canAnywhere, capsLoading: mine.loading, legacyAdmin, isOwner: myRole === "owner", seesPeople, seesReports,
    people, peopleError: peopleQ.error, peopleAt: peopleQ.loadedAt, peopleLoading: peopleQ.loading,
    subteams: subteamsQ.data, subteamsQ, subteamById, subteamName,
    projects: projectsQ.data, projectsQ, mapKeys: mapQ.keys, mapQ,
    roles, rolesQ, caps: capsQ.data, capsQ, capByKey, grants,
    opsKnown: ops.people !== null, refresh, mut, note, io, fresh, runSteps, sayUndo,
  };
}

export type AdminData = ReturnType<typeof useAdminData>;
export type { CanFn, Capability, Project, RoleWithCaps, Subteam };

export const AdminContext = createContext<AdminData | null>(null);
export function useAdmin(): AdminData {
  const c = useContext(AdminContext);
  if (!c) throw new Error("useAdmin outside Admin");
  return c;
}

/** Null when the computer knows it has no network: then every verb that needs the server is dim. */
export function useOffline(): string | null {
  const [on, set] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const go = () => set(navigator.onLine !== false);
    window.addEventListener("online", go);
    window.addEventListener("offline", go);
    return () => {
      window.removeEventListener("online", go);
      window.removeEventListener("offline", go);
    };
  }, []);
  return on ? null : "Needs the server.";
}
