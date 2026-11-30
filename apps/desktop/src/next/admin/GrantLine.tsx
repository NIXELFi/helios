import { useMemo, useState } from "react";
import { Checkbox, Popup, ReachLine, SubteamGlyph } from "../kit";
import type { PersonRole } from "../../modules/org/data/useOrgData";
import { useAdmin, useOffline } from "./data";
import { useCapWords } from "./parts";
import { PROGRAM, listText, replacedBy, roleText, say, undoGrant, undoRevoke, type AdminPerson, type Step } from "./model";
import { afterGrant, afterRevoke, putRolesBack, scopeRoles, type RoleUndo } from "./undo";

export const MOVED = "Their roles changed just now. Look again.";
/** Null when someone still holds what the screen shows in these places. Else the sentence, and the lists are read again. */
export async function notMoved(a: ReturnType<typeof useAdmin>, person: Pick<AdminPerson, "user_id" | "roles">, scopes: readonly (string | null)[]): Promise<string | null> {
  let now;
  try { now = (await a.io.people()).find((x) => x.user_id === person.user_id); } catch { return "Could not look first, so nothing was changed."; }
  if (now && scopes.every((s) => scopeRoles(now, s).join() === scopeRoles(person, s).join())) return null;
  a.refresh();
  return MOVED;
}

export interface GrantDefaults {
  role?: string | null;
  subteamId?: string | null;
  /** Offer to give up this rank too: moving someone. */
  from?: PersonRole | null;
}

/** What a role does, and who it replaces, before it is given. */
export function GrantLine({ person, defaults = {}, commit, onClose, onDone }: { person: AdminPerson; defaults?: GrantDefaults; commit: string; onClose: () => void; onDone?: () => void }) {
  const a = useAdmin();
  const words = useCapWords();
  const offline = useOffline();
  const [sub, setSub] = useState<string | null>(() => {
    const id = defaults.subteamId ?? person.home;
    return id && a.grants.grantableSubteams.some((s) => s.id === id) ? id : a.grants.grantableSubteams.length === 1 ? a.grants.grantableSubteams[0]!.id : null;
  });
  const offered = a.grants.rolesFor(null);
  const [roleKey, setRole] = useState<string | null>(() => {
    const want = defaults.role ?? (defaults.from ? defaults.from.role : "engineer");
    return offered.some((r) => r.key === want) ? want : null;
  });
  const [giveUp, setGiveUp] = useState(!!defaults.from);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const role = offered.find((r) => r.key === roleKey) ?? null;
  const needsSub = role?.scope === "subteam";
  const subs = useMemo(() => (role && needsSub ? a.grants.subteamsFor(role) : []), [role, needsSub, a.grants]);
  const subId = needsSub ? (subs.some((s) => s.id === sub) ? sub : null) : null;
  const held = role ? person.roles.some((r) => r.role === role.key && (r.subteam_id ?? null) === subId) : false;
  const replaced = replacedBy(person, subId);
  const self = person.user_id === a.me;

  const why = offline
    ?? (!offered.length ? "You cannot give any role." : !role ? "Choose a role." : needsSub && !subId ? "Choose a subteam." : held ? `${person.name} is already ${role.label}${subId ? ` in ${a.subteamName(subId)}` : ""}.` : null);

  const go = async () => {
    if (!role) return;
    setBusy(true);
    setError(null);
    const steps: Step[] = [{ do: "grant", role: role.key, subteamId: subId }];
    const from = giveUp && defaults.from && defaults.from.subteam_id !== subId ? defaults.from : null;
    const moved = await notMoved(a, person, from ? [subId, from.subteam_id] : [subId]);
    if (moved) {
      setBusy(false);
      setError(moved);
      return;
    }
    const err = await a.runSteps(person.user_id, steps);
    if (err) {
      setBusy(false);
      setError(err);
      return;
    }
    const undo: Step[] = undoGrant(role.key, subId, replaced);
    const stood: RoleUndo["stood"][number][] = [{ subteamId: subId, roles: afterGrant(person, role.key, subId) }];
    let partial: string | null = null;
    if (from) {
      partial = await a.runSteps(person.user_id, [{ do: "revoke", role: from.role, subteamId: from.subteam_id }]);
      if (!partial) {
        stood.push({ subteamId: from.subteam_id, roles: afterRevoke(person, from.role, from.subteam_id) });
        undo.push({ do: "grant", role: from.role, subteamId: from.subteam_id }, ...(from.program && from.subteam_id ? [{ do: "program" as const, role: from.role, subteamId: from.subteam_id, program: from.program }] : []));
      }
    }
    setBusy(false);
    a.refresh();
    const text = `${person.name} is ${role.label}${subId ? ` in ${a.subteamName(subId)}` : ""}.`;
    if (partial) a.note.show({ text: `${text} Still ${roleText(from!, a.subteamName)}: ${partial}`, tone: "error" });
    else a.sayUndo(text, () => putRolesBack(a.io, [{ userId: person.user_id, name: person.name, stood, steps: undo }]));
    onDone?.();
    onClose();
  };

  return (
    <ReachLine commit={commit} why={why} busy={busy} status={busy ? "Asking the server" : why && why !== "Needs the server." ? why : undefined} error={error} onCommit={() => void go()} onClose={onClose} testId="grant-confirm"
      extra={
        <>
          <div className="nx-ad-pick">
            <Popup label="Role" placeholder="Role" value={roleKey} onChange={setRole} options={offered.map((r) => ({ id: r.key, label: r.label }))} />
            {needsSub && <Popup label="Subteam" placeholder="Subteam" value={subId} onChange={setSub} options={subs.map((s) => ({ id: s.id, label: s.name, lead: <SubteamGlyph code={s.code} /> }))} />}
          </div>
          {role && (
            <div className="nx-s12 nx-q nx-ad-says">
              {replaced && !held && <p className="nx-ad-strong">Replaces {replaced.label}{replaced.program ? `, ${PROGRAM[replaced.program]},` : ""} in {a.subteamName(subId!)}. One rank per subteam.</p>}
              {role.capabilities.length > 0 && <p>Can {words.ofRole(role, 8)}{role.scope === "subteam" ? `, in ${subId ? a.subteamName(subId) : "that subteam"}` : ", for the whole team"}.</p>}
              {self && <p className="nx-ad-strong">This is your own account.</p>}
            </div>
          )}
          {defaults.from && subId && defaults.from.subteam_id !== subId && (
            <Checkbox checked={giveUp} onChange={setGiveUp}>No longer {roleText(defaults.from, a.subteamName)}</Checkbox>
          )}
        </>
      }>
      <b className="nx-b6">{person.name}</b>{person.waiting ? " gets in." : role ? ` becomes ${role.label}${subId ? ` in ${a.subteamName(subId)}` : needsSub ? "" : " for the whole team"}.` : "."}
    </ReachLine>
  );
}

/** Taking a role away. Names what they lose. */
export function RevokeLine({ person, role, onClose }: { person: AdminPerson; role: PersonRole; onClose: () => void }) {
  const a = useAdmin();
  const words = useCapWords();
  const offline = useOffline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const def = a.roles?.find((r) => r.key === role.role);
  const others = person.roles.filter((r) => r !== role);
  const keeps = new Set(words.ofHeld(others).flatMap((x) => x.words));
  const loses = words.ofHeld([role]).flatMap((x) => x.words).filter((w) => !keeps.has(w));
  const self = person.user_id === a.me;
  const go = async () => {
    setBusy(true);
    setError(null);
    const moved = await notMoved(a, person, [role.subteam_id]);
    if (moved) {
      setBusy(false);
      setError(moved);
      return;
    }
    const stood = [{ subteamId: role.subteam_id, roles: afterRevoke(person, role.role, role.subteam_id) }];
    const r = await a.mut.revokeRole(person.user_id, role.role, role.subteam_id);
    setBusy(false);
    if (!r.ok) {
      setError(say(r.error));
      return;
    }
    a.refresh();
    a.sayUndo(`${person.name} is no longer ${roleText(role, a.subteamName)}.`, () => putRolesBack(a.io, [{ userId: person.user_id, name: person.name, stood, steps: undoRevoke(role) }]));
    onClose();
  };
  return (
    <ReachLine commit="Take it away" why={offline} busy={busy} status={busy ? "Asking the server" : undefined} error={error} onCommit={() => void go()} onClose={onClose} testId="revoke-confirm"
      extra={
        <div className="nx-s12 nx-q nx-ad-says">
          {def && (loses.length ? <p>Can no longer {listText(loses, 8)}.</p> : <p>Keeps everything else through other roles.</p>)}
          {others.length === 0 && <p className="nx-ad-strong">It is their only role. They can open nothing until someone lets them in.</p>}
          {self && <p className="nx-ad-strong">This is your own role. You may not be able to give it back.</p>}
        </div>
      }>
      <b className="nx-b6">{person.name}</b> stops being {roleText(role, a.subteamName)}.
    </ReachLine>
  );
}
