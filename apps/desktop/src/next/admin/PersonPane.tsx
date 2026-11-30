import { useMemo, useState } from "react";
import { IconDots, IconSelector, IconShieldLock } from "@tabler/icons-react";
import { usePresenceRoster } from "../../shell/presenceStore";
import { canRevokeRole, canSetRoleProgram, isAdminTier, type PersonRole } from "../../modules/org/data/useOrgData";
import { usePersonWork } from "../../modules/org/data/usePersonWork";
import { formatCount } from "../../modules/org/pulse/pulse-lib";
import {
  Command, ConfirmDialog, DraftField, Face, Facts, Icon, Inspector, NoteBar, PartPicture, Picture, Popup, Section, SubteamGlyph, ToolButton,
  ageText, dateText, openMenu, type MenuItem,
} from "../kit";
import { placeLabel, useShell } from "../shell";
import { useVaultSlice } from "../vault/services/store";
import { useAdmin, useOffline } from "./data";
import { GrantLine, RevokeLine, notMoved, type GrantDefaults } from "./GrantLine";
import { useCapWords } from "./parts";
import { PROGRAM, say, type AdminPerson } from "./model";
import { afterProgram, putFieldsBack, putRolesBack, sameField } from "./undo";
import { noteLine } from "../vault/state";

export type PersonLine = { kind: "grant"; defaults?: GrantDefaults } | { kind: "revoke"; role: PersonRole } | null;

/** What everyone here is doing right now, where this account may see it. */
export function useHereNow(): ReadonlyMap<string, string> | null {
  const { s } = useShell();
  const roster = usePresenceRoster(s.presenceStore);
  return useMemo(() => (s.canSeePresence ? new Map(roster.map((u) => [u.userId, placeLabel(u.module)])) : null), [roster, s.canSeePresence]);
}

export function lastHere(p: AdminPerson, here: ReadonlyMap<string, string> | null): string {
  const place = here?.get(p.user_id);
  if (place) return `In ${place} now`;
  if (p.ops?.online) return "Here now";
  if (!p.ops) return "";
  if (!p.ops.last_active) return "Never here";
  const d = dateText(p.ops.last_active, { time: true });
  return /:\d\d/.test(d) && !/^[A-Z][a-z]{2,8} /.test(d) ? `Last here today, ${d}` : `Last here ${d}`;
}

/** Why this account may not be edited or deleted, or null. Same rules the server checks. */
export function useWhyNotEdit(p: AdminPerson): string | null {
  const a = useAdmin();
  if (!a.can("org.grant_roles") && !a.legacyAdmin) return "Admins change names, subteams and accounts.";
  if (p.user_id !== a.me && !a.isOwner && isAdminTier(p, a.roles ?? [])) return "Only the owner changes an admin.";
  return null;
}

export function PersonPane({ p, here, line, setLine, onSubteam, foot }: { p: AdminPerson; here: ReadonlyMap<string, string> | null; line: PersonLine; setLine: (l: PersonLine) => void; onSubteam: (id: string) => void; foot?: boolean }) {
  const a = useAdmin();
  const { open } = useShell();
  const words = useCapWords();
  const offline = useOffline();
  const work = usePersonWork(p.user_id);
  const whyEdit = useWhyNotEdit(p);
  const [busyRole, setBusyRole] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [allHeld, setAllHeld] = useState(false);
  const picLocal = useVaultSlice((v) => {
    const f = work.last ? v?.states.get(work.last.fileId) : undefined;
    return f?.local && f.local.sha256 === work.last?.sha256 ? f.local.absolutePath : null;
  });
  const can = words.ofHeld(p.roles);
  const homeTeam = p.home ? a.subteamById.get(p.home) : undefined;
  const canGive = a.grants.rolesFor(null).length > 0;

  const setCar = async (r: PersonRole, program: "ic" | "ev" | null) => {
    setBusyRole(`${r.role}:${r.subteam_id}`);
    const before = r.program ?? null;
    const moved = await notMoved(a, p, [r.subteam_id]);
    if (moved) {
      setBusyRole(null);
      return a.note.show({ text: `Not changed. ${moved}`, tone: "error" });
    }
    const stood = [{ subteamId: r.subteam_id, roles: afterProgram(p, r.role, r.subteam_id!, program) }];
    const res = await a.mut.setRoleProgram(p.user_id, r.role, r.subteam_id!, program);
    setBusyRole(null);
    if (!res.ok) return a.note.show({ text: `Not changed. ${say(res.error)}`, tone: "error" });
    a.refresh();
    a.sayUndo(`${p.name} leads ${a.subteamName(r.subteam_id!)} for ${program ? `the ${PROGRAM[program]}` : "both cars"}.`, () => putRolesBack(a.io, [{ userId: p.user_id, name: p.name, stood, steps: [{ do: "program", role: r.role, subteamId: r.subteam_id!, program: before }] }]));
  };
  const roleMenu = (r: PersonRole): MenuItem[] => {
    const def = a.roles?.find((x) => x.key === r.role);
    const noRevoke = offline ?? (canRevokeRole(r, a.can) ? null : r.role === "owner" || r.role === "executive" ? "Only someone who manages owners takes this away." : r.subteam_id ? `${a.subteamName(r.subteam_id)} leads and admins change this.` : "Admins change whole team roles.");
    const carOk = r.role === "lead" && r.scope === "subteam" && r.subteam_id;
    const noCar = offline ?? (carOk && canSetRoleProgram(r, def?.capabilities ?? [], a.can) ? null : "You cannot change this rank.");
    return [
      r.subteam_id ? { label: "Change rank...", why: offline ?? (canGive ? null : "You cannot give any role."), run: () => setLine({ kind: "grant", defaults: { role: r.role, subteamId: r.subteam_id } }) } : null,
      r.subteam_id ? { label: "Move to another subteam...", why: offline ?? noRevoke, run: () => setLine({ kind: "grant", defaults: { from: r, subteamId: null, role: r.role } }) } : null,
      ...(carOk ? ["-" as const, { head: "Leads for" }, { label: "Both cars", checked: !r.program, why: noCar, run: () => r.program && void setCar(r, null) }, { label: "Combustion car", checked: r.program === "ic", why: noCar, run: () => r.program !== "ic" && void setCar(r, "ic") }, { label: "Electric car", checked: r.program === "ev", why: noCar, run: () => r.program !== "ev" && void setCar(r, "ev") }] : []),
      "-",
      { label: "Take it away...", why: noRevoke, run: () => setLine({ kind: "revoke", role: r }) },
    ];
  };
  const more = (): MenuItem[] => [
    { label: "Copy email", why: p.email ? null : "There is no email.", run: () => void navigator.clipboard?.writeText(p.email ?? "").catch(() => {}) },
    homeTeam ? { label: `Show ${homeTeam.name}`, run: () => onSubteam(homeTeam.id) } : null,
    "-",
    { label: "Delete account...", why: offline ?? (p.user_id === a.me ? "You cannot delete your own account." : whyEdit), run: () => setDeleting(true) },
  ];

  const saveName = async (name: string) => update({ display_name: name.trim() || null });
  type Names = { display_name?: string | null; signup_subteam?: string | null };
  /** One call writes both: the one that was not touched goes as the server has it now. */
  const putNames = async (patch: Names, now: Record<string, unknown>): Promise<string | null> => {
    const both = { display_name: (now.display_name ?? null) as string | null, signup_subteam: (now.signup_subteam ?? null) as string | null, ...patch };
    const r = await a.mut.updatePerson(p.user_id, both.display_name, both.signup_subteam);
    return r.ok ? null : say(r.error);
  };
  const look = () => a.fresh.person(p.user_id) as Promise<Record<string, unknown> | null>;
  const update = async (patch: Names) => {
    const k = Object.keys(patch)[0] as keyof Names;
    const shown = p[k] ?? null;
    let now: Record<string, unknown> | null;
    try { now = await look(); } catch { return a.note.show({ text: "Not saved. Could not look first.", tone: "error" }); }
    if (!now) return a.note.show({ text: "Not saved. The account is gone.", tone: "error" });
    if (!sameField(now[k], shown)) {
      a.refresh();
      return a.note.show({ text: `Not saved. It was changed to ${String(now[k] || "nothing")} just now. Look again.`, tone: "error" });
    }
    const no = await putNames(patch, now);
    if (no) return a.note.show({ text: `Not saved. ${no}`, tone: "error" });
    a.refresh();
    a.sayUndo("Saved.", () => putFieldsBack<Names>(look, patch, { [k]: shown }, putNames, (x) => (x === "display_name" ? "name" : "subteam")));
  };
  const subNames = a.subteams.map((x) => x.name);
  const cur = p.signup_subteam?.trim() ?? "";
  const subOptions = [{ id: "", label: "None" }, ...(cur && !subNames.includes(cur) ? [{ id: cur, label: cur }] : []), ...a.subteams.map((x) => ({ id: x.name, label: x.name, lead: <SubteamGlyph code={x.code} /> }))];
  const held = work.held ?? [];

  return (
    <Inspector label={p.name} foot={
      <>
        {line?.kind === "grant" && <GrantLine key={`g${p.user_id}${JSON.stringify(line.defaults ?? {})}`} person={p} defaults={line.defaults} commit={p.waiting ? "Let in" : line.defaults?.from ? "Move" : "Give it"} onClose={() => setLine(null)} />}
        {line?.kind === "revoke" && <RevokeLine key={`r${p.user_id}${line.role.role}${line.role.subteam_id}`} person={p} role={line.role} onClose={() => setLine(null)} />}
        {foot && <NoteBar note={a.note.note} onClear={a.note.clear} />}
      </>
    }>
      <div className="nx-stage nx-ad-stage">
        {work.last ? (
          <>
            <span className="nx-ad-stagepic"><PartPicture path={picLocal} sha={work.last.sha256} name={work.last.name} size="full" /></span>
            <button type="button" className="nx-ad-stagecap" data-tip="Open in Vault" onClick={() => open("vault", { kind: "file", fileId: work.last!.fileId })}>
              <span className="nx-cut">{work.last.name}</span>
              <span className="nx-q nx-s12 nx-cut">{noteLine(work.last.comment) ? `${noteLine(work.last.comment)}, ` : "Checked in "}{dateText(work.last.at)}</span>
            </button>
          </>
        ) : (
          <span className="nx-ad-stageglyph" aria-hidden>{homeTeam ? <SubteamGlyph code={homeTeam.code} size={64} /> : <Icon as={IconShieldLock} size={56} stroke={1} />}</span>
        )}
      </div>
      <div className="nx-sec nx-ad-who">
        <Face name={p.name} size={44} />
        <div className="nx-ad-nm">
          <h2 className="nx-h-obj nx-cut nx-seltext" data-tip={p.name}>{p.name}</h2>
          <span className="nx-q nx-cut">{lastHere(p, here) || p.email}</span>
        </div>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, more(), { align: "end", label: "More" })} />
      </div>
      <Section title="Roles">
        {p.roles.length === 0 && <p className="nx-q">No role. They can open nothing that has data.</p>}
        {p.roles.map((r, i) => (
          <div className="nx-ad-role" key={`${r.role}${r.subteam_id}${i}`}>
            {r.subteam_id ? <SubteamGlyph code={a.subteamById.get(r.subteam_id)?.code} /> : <Icon as={IconShieldLock} />}
            <span className="nx-ad-nm">
              <span className="nx-cut">{r.label}{r.subteam_id ? `, ${a.subteamName(r.subteam_id)}` : ", whole team"}</span>
              {r.program && <span className="nx-q nx-s12">For the {PROGRAM[r.program]}</span>}
            </span>
            <ToolButton icon={IconSelector} label={`Change ${r.label}`} menu busy={busyRole === `${r.role}:${r.subteam_id}`} onClick={(e) => openMenu(e.currentTarget, roleMenu(r), { align: "end", label: r.label })} />
          </div>
        ))}
        <Command className="nx-ad-add" testId="grant" why={offline ?? (canGive ? null : "You cannot give any role.")} onClick={() => setLine({ kind: "grant" })}>{p.waiting ? "Let in..." : "Add a role..."}</Command>
        {!canGive && a.roles && <p className="nx-q nx-s12">You cannot give any role.</p>}
      </Section>
      {can.length > 0 && (
        <Section title="Can">
          {can.map((c) => <p key={c.where} className="nx-ad-can"><span className="nx-q">{c.where === "Whole team" ? "Whole team: " : `In ${c.where}: `}</span>{c.words.map((w) => w.charAt(0).toLowerCase() + w.slice(1)).join(", ")}.</p>)}
        </Section>
      )}
      {(held.length > 0 || work.heldError) && (
        <Section title="Has checked out" count={work.held ? held.length : undefined} command={held.length > 6 ? <Command onClick={() => setAllHeld(!allHeld)}>{allHeld ? "Fewer" : `All ${held.length}`}</Command> : undefined}>
          {work.heldError && <p className="nx-q nx-s12">{say(work.heldError)}</p>}
          {held.slice(0, allHeld ? held.length : 6).map((h) => (
            <button key={h.fileId} type="button" className="nx-ad-held" onClick={() => open("vault", { kind: "file", fileId: h.fileId })}>
              <span className="nx-ad-heldpic"><Picture name={h.name} mini /></span>
              <span className="nx-cut" data-tip={h.name}>{h.name}</span>
              <span className="nx-q">{ageText(h.since)}</span>
            </button>
          ))}
        </Section>
      )}
      {p.ops && (p.ops.vault_actions_30d > 0 || p.ops.pm_actions_30d > 0 || p.ops.games_30d > 0) && (
        <Section title="Last 30 days">
          <Facts rows={[["Vault", formatCount(p.ops.vault_actions_30d)], ["Projects", formatCount(p.ops.pm_actions_30d)], p.ops.games_30d > 0 ? ["Games, apart", formatCount(p.ops.games_30d)] : null]} />
        </Section>
      )}
      <Section title="Account">
        <div className="nx-ad-form">
          <span className="nx-q">Name</span>
          {whyEdit ? <span className="nx-seltext">{p.display_name ?? <span className="nx-q">None</span>}</span> : <DraftField key={p.user_id} small label="Display name" value={p.display_name ?? ""} placeholder="No name" onCommit={(v) => void saveName(v)} />}
          <span className="nx-q">Signed up in</span>
          {whyEdit ? <span className="nx-seltext">{p.signup_subteam ?? <span className="nx-q">None</span>}</span> : <Popup small label="Signed up in" value={cur} options={subOptions} why={offline} onChange={(v) => void update({ signup_subteam: v || null })} />}
          {p.email && <><span className="nx-q">Email</span><span className="nx-seltext nx-ad-wrap">{p.email}</span></>}
          {p.ops && <><span className="nx-q">Joined</span><span>{dateText(p.ops.created_at)}</span></>}
        </div>
        {whyEdit && <p className="nx-q nx-s12 nx-ad-whyline">{whyEdit}</p>}
      </Section>
      {deleting && <DeletePerson p={p} onClose={() => setDeleting(false)} />}
    </Inspector>
  );
}

/** Nothing can undo this. It names what they hold before the key. */
export function DeletePerson({ p, onClose }: { p: AdminPerson; onClose: () => void }) {
  const a = useAdmin();
  const work = usePersonWork(p.user_id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reading = work.held === null && !work.heldError;
  const go = async () => {
    // Only this waits for the reading. Cancel and Escape do not.
    if (reading || busy) return;
    setBusy(true);
    setError(null);
    const r = await a.mut.deletePerson(p.user_id);
    setBusy(false);
    if (!r.ok) return setError(say(r.error));
    a.note.show({ text: `${p.name}'s account is gone.` });
    a.refresh();
    onClose();
  };
  return (
    <ConfirmDialog title={`Delete ${p.name}'s account`} confirm={reading ? "Reading..." : "Delete account"} destructive busy={busy} error={error} onConfirm={() => void go()} onClose={onClose}
      list={work.held?.map((h) => <span key={h.fileId} className="nx-ad-held"><span className="nx-cut" data-tip={h.name}>{h.name}</span><span className="nx-q">{ageText(h.since)}</span></span>)}>
      <p>They can no longer sign in. Tasks they own lose their owner. What they wrote stays, by an unknown person. Problems they reported and plugins they sent become yours.</p>
      <p className="nx-ad-strong">
        {reading ? "Reading what they have checked out." : work.heldError && !work.held ? `What they have checked out could not be read. ${say(work.heldError)} All of it is released at once, with whatever is unsaved on their computer.`
          : work.held!.length ? `Released at once, with whatever is unsaved on their computer:` : "They have nothing checked out."}
      </p>
    </ConfirmDialog>
  );
}
