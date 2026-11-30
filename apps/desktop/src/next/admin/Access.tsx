import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconDots, IconLock } from "@tabler/icons-react";
import { useSupabaseClient } from "@helios/auth";
import { fetchRolesWithCaps, type RoleWithCaps } from "../../modules/org/data/useOrgData";
import {
  Button, DraftField, Empty, ErrorBlock, FaceStack, Icon, Inspector, LoadingRows, NoteBar, Popup, RadioList, OS, ReachLine, Section, TextField, ToolButton,
  buttonOrder, cx, openContextMenu, openMenu, plural, type MenuItem,
} from "../kit";
import { useBusy } from "../shell";
import { useAdmin, useOffline } from "./data";
import { PersonRows, TeamBar, useCapWords } from "./parts";
import { NOT_LOOKED, putFieldsBack } from "./undo";
import {
  NO_DRAFTS, capGroups, capLabel, checkSave, dropRole, hasCap, isDrafted, listText, plain, roleChanges, roleSlug, say, toggleCap, whyLocked, whyNotNewRole, type AdminPerson, type RoleDrafts,
} from "./model";

export interface AccessProps {
  drafts: RoleDrafts;
  setDrafts: (d: RoleDrafts) => void;
  role: string | null;
  cap: string | null;
  onRole: (key: string) => void;
  onCap: (key: string) => void;
  adding: boolean;
  setAdding: (v: boolean) => void;
  focusRef: React.MutableRefObject<(() => void) | null>;
}

const TAG = "#94a3b8";

function Dot({ on, team, ring }: { on: boolean; team: boolean; ring: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      {on ? (team ? <circle cx="9" cy="9" r="5" fill="currentColor" /> : <><circle cx="9" cy="9" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M9 4.6a4.4 4.4 0 0 0 0 8.8z" fill="currentColor" /></>) : <circle cx="9" cy="9" r="1.3" fill="var(--nx-line2)" />}
      {ring && <circle cx="9" cy="9" r="8" fill="none" stroke="var(--nx-focus)" strokeWidth="1.5" />}
    </svg>
  );
}

export const holdersOf = (people: readonly AdminPerson[] | null, key: string): AdminPerson[] => (people ?? []).filter((p) => p.roles.some((r) => r.role === key));

/** Who can do what, as one table. Nothing is sent until Save. */
export function Access(p: AccessProps) {
  const a = useAdmin();
  const offline = useOffline();
  const client = useSupabaseClient();
  const box = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = a.can("org.manage_roles");
  const roles = a.roles;
  const groups = useMemo(() => capGroups(a.caps), [a.caps]);
  const flat = useMemo(() => groups.flatMap((g) => g.caps), [groups]);
  const changes = useMemo(() => roleChanges(p.drafts, roles ?? []), [p.drafts, roles]);
  const n = changes.reduce((s, c) => s + c.add.length + c.remove.length, 0);
  useBusy("admin:roles", n ? "Role changes are not saved" : null);
  useEffect(() => {
    p.focusRef.current = () => (box.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]') ?? box.current?.querySelector<HTMLElement>("[data-role]"))?.focus({ preventScroll: true });
  }, [p.focusRef]);

  if (!roles || !a.capsQ.loaded) {
    const err = a.rolesQ.error ?? a.capsQ.error;
    return <div className="nx-ad-main">{err ? <ErrorBlock page detail={say(err)} onRetry={a.refresh}>The roles did not load.</ErrorBlock> : <LoadingRows rows={20} label="Reading the roles" />}</div>;
  }
  if (!roles.length) return <div className="nx-ad-main"><Empty>There are no roles.</Empty></div>;

  const roleAt = p.role ?? roles[0]!.key;
  const capAt = p.cap ?? flat[0]?.key ?? null;
  const press = (r: RoleWithCaps, cap: string) => {
    if (cellWhy(r, cap)) return;
    p.setDrafts(toggleCap(p.drafts, r, cap));
    setError(null);
  };
  const cellWhy = (r: RoleWithCaps, cap: string): string | null => whyLocked(r, canManage, a.can) ?? (a.can(cap) ? null : "You cannot do this yourself, so you cannot give it.");
  const onKeyDown = (e: RKeyboardEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    if (!el) return;
    const [rk, ck] = el.dataset.cell!.split("|") as [string, string];
    const ri = roles.findIndex((r) => r.key === rk), ci = flat.findIndex((c) => c.key === ck);
    const to = e.key === "ArrowRight" ? [ri + 1, ci] : e.key === "ArrowLeft" ? [ri - 1, ci] : e.key === "ArrowDown" ? [ri, ci + 1] : e.key === "ArrowUp" ? [ri, ci - 1] : e.key === "Home" ? [0, ci] : e.key === "End" ? [roles.length - 1, ci] : null;
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    const r = roles[to[0]!], c = flat[to[1]!];
    if (!r || !c) return;
    const next = box.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(`${r.key}|${c.key}`)}"]`);
    next?.focus();
    next?.scrollIntoView({ block: "nearest", inline: "nearest" });
    p.onCap(c.key);
    p.onRole(r.key);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const fresh = await fetchRolesWithCaps(client);
      let left = p.drafts;
      const undo: { role: RoleWithCaps; sent: string[] }[] = [];
      const bad: string[] = [];
      for (const c of changes) {
        const ok = checkSave(c, p.drafts.base[c.role.key]!, fresh, a.can);
        if (!ok.ok) {
          bad.push(ok.why);
          // Their set is stale: drop the marks and show what is true now.
          left = dropRole(left, c.role.key);
          continue;
        }
        const r = await a.mut.upsertRole(ok.role.key, ok.role.label, ok.role.tag ?? TAG, ok.role.scope, ok.caps);
        if (!r.ok) {
          bad.push(`${ok.role.label}: ${say(r.error)}`);
          continue;
        }
        undo.push({ role: ok.role, sent: ok.caps });
        left = dropRole(left, c.role.key);
      }
      p.setDrafts(left);
      a.refresh();
      if (undo.length)
        a.sayUndo(`${undo.map((u) => u.role.label).join(", ")} saved.`, async () => {
          const now = await fetchRolesWithCaps(client).catch(() => null);
          if (!now) return NOT_LOOKED;
          let n = 0;
          for (const u of undo) {
            const cur = now.find((r) => r.key === u.role.key);
            if (!cur || [...cur.capabilities].sort().join() !== [...u.sent].sort().join()) return n ? { part: `${plural(n, "role")} put back. ${u.role.label} was changed again since, so it and the rest were left alone.` } : `${u.role.label} was changed again since.`;
            const r = await a.mut.upsertRole(u.role.key, u.role.label, u.role.tag ?? TAG, u.role.scope, u.role.capabilities);
            if (!r.ok) return n ? { part: `${plural(n, "role")} put back, then ${u.role.label}: ${say(r.error)}` } : say(r.error);
            n++;
          }
          return null;
        });
      if (bad.length) setError(bad.join(" "));
      else setSaving(false);
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    const was = p.drafts;
    p.setDrafts(NO_DRAFTS);
    setSaving(false);
    a.note.show({ text: `${plural(n, "change")} dropped.`, action: { label: "Undo", run: () => p.setDrafts(was) } });
  };

  return (
    <div className="nx-ad-main">
      <div ref={box} className="nx-ad-mxwrap nx-scroll" data-pane tabIndex={-1} onKeyDown={onKeyDown}>
        <table className="nx-ad-mx" aria-label="Who can do what" style={{ minWidth: 220 + roles.length * (OS === "win" ? 76 : 66) }}>
          <colgroup><col style={{ width: 220 }} />{roles.map((r) => <col key={r.key} />)}</colgroup>
          <thead>
            <tr>
              <th className="nx-ad-k">
                <span className="nx-ad-key"><span><Dot on team ring={false} />Whole team</span><span><Dot on team={false} ring={false} />Own subteam</span></span>
              </th>
              {roles.map((r) => {
                const hs = holdersOf(a.people, r.key);
                return (
                  <th key={r.key} className={cx(!p.cap && roleAt === r.key && "nx-on")} scope="col">
                    <button type="button" data-role={r.key} aria-pressed={roleAt === r.key && !p.cap} data-tip={r.is_system ? `${r.label}, protected` : r.label} onClick={() => p.onRole(r.key)}>
                      <span className="nx-ad-hf">{a.people && <FaceStack names={hs.map((x) => x.name)} size={18} max={2} />}</span>
                      <span className="nx-ad-rn">{r.label}</span>
                      <span className="nx-q nx-ad-cn">{r.is_system && <Icon as={IconLock} size={12} />}{a.people ? hs.length : ""}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id}>
              <tr className="nx-ad-mg"><th colSpan={roles.length + 1} scope="rowgroup"><span>{g.title}</span></th></tr>
              {g.caps.map((c) => (
                <tr key={c.key} className={cx(p.cap === c.key && "nx-on")}>
                  <th scope="row"><button type="button" aria-pressed={p.cap === c.key} onClick={() => p.onCap(c.key)} data-tip={c.description && plain(c.description) !== capLabel(c, g.title) ? `${capLabel(c, g.title)}. ${plain(c.description)}` : capLabel(c, g.title)}><span className="nx-cut">{capLabel(c, g.title)}</span></button></th>
                  {roles.map((r) => {
                    const on = hasCap(p.drafts, r, c.key);
                    const changed = isDrafted(p.drafts, r.key, c.key);
                    const why = cellWhy(r, c.key);
                    return (
                      <td key={r.key} className={cx(!p.cap && roleAt === r.key && "nx-on")}>
                        <button type="button" role="checkbox" aria-checked={on} data-cell={`${r.key}|${c.key}`} tabIndex={r.key === roleAt && c.key === capAt ? 0 : -1} aria-disabled={why ? true : undefined} data-tip={why ?? undefined}
                          aria-label={`${capLabel(c, g.title)}, ${r.label}: ${on ? (r.scope === "org" ? "whole team" : "own subteam") : "no"}${changed ? ", not saved" : ""}`}
                          onClick={() => press(r, c.key)}>
                          <Dot on={on} team={r.scope === "org"} ring={changed} />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {n > 0 && !saving && (
        <div className="nx-ad-save">
          <span><b className="nx-b6">{plural(n, "change")}</b> <span className="nx-q">not saved</span></span>
          <span className="nx-acts">{buttonOrder(<Button key="s" why={offline} onClick={() => setSaving(true)}>Save...</Button>, <Button key="d" onClick={discard}>Discard</Button>)}</span>
        </div>
      )}
      {saving && (
        <ReachLine commit="Save" busy={busy} error={error} why={offline ?? (n ? null : "Nothing to save.")} status={busy ? "Asking the server" : undefined} onCommit={() => void save()} onClose={() => setSaving(false)}
          extra={<ul className="nx-ad-chg nx-scroll">{changes.map((c) => <ChangeRow key={c.role.key} c={c} />)}</ul>}>
          {n ? <>At once, for {(() => { const ids = new Set(changes.flatMap((c) => holdersOf(a.people, c.role.key).map((x) => x.user_id))); return a.people ? plural(ids.size, "person", "people") : "everyone who holds these roles"; })()}.</> : <>What could not be saved is below.</>}
        </ReachLine>
      )}
      {p.adding && <NewRole onClose={() => p.setAdding(false)} onMade={p.onRole} />}
    </div>
  );
}

function ChangeRow({ c }: { c: ReturnType<typeof roleChanges>[number] }) {
  const words = useCapWords();
  return (
    <li>
      <span className="nx-b5">{c.role.label}</span>
      <span>
        {c.add.length > 0 && <>can {words.ofKeys(c.add, 20)}</>}{c.add.length > 0 && c.remove.length > 0 && "; "}{c.remove.length > 0 && <>can no longer {words.ofKeys(c.remove, 20)}</>}
      </span>
    </li>
  );
}

function NewRole({ onClose, onMade }: { onClose: () => void; onMade: (key: string) => void }) {
  const a = useAdmin();
  const client = useSupabaseClient();
  const offline = useOffline();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"subteam" | "org">("subteam");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // The line gives the keyboard to its button; a name is typed first.
  useEffect(() => {
    const t = setTimeout(() => box.current?.querySelector("input")?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  const why = name.trim() ? whyNotNewRole(name, a.roles ?? []) : "Give it a name.";
  const go = async () => {
    if (why || offline || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Saving under a key that exists replaces that role: look at the server's list, not at ours.
      const clash = whyNotNewRole(name, await fetchRolesWithCaps(client));
      if (clash) throw new Error(clash);
      const r = await a.mut.upsertRole(roleSlug(name), name.trim(), TAG, scope, []);
      if (!r.ok) throw new Error(r.error ?? "");
      a.refresh();
      a.note.show({ text: `${name.trim()} is made. It can do nothing yet.` });
      onMade(roleSlug(name));
      onClose();
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ReachLine commit="Make it" busy={busy} error={error} why={offline ?? why} status={name.trim() && why ? why : undefined} onCommit={() => void go()} onClose={onClose}
      extra={
        <div ref={box} className="nx-ad-newrole" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); void go(); } }}>
          <TextField label="Name" placeholder="Name" value={name} onChange={setName} maxLength={40} />
          <RadioList label="Given" value={scope} onChange={setScope} options={[{ id: "subteam", label: "Given in one subteam" }, { id: "org", label: "Given for the whole team" }]} />
        </div>
      }>
      A new role. It starts with nothing; press its dots, then save.
    </ReachLine>
  );
}

/* ---------- details ---------- */

const SWATCH: [string, string][] = [["#ffc627", "Gold"], ["#34d399", "Green"], ["#22d3ee", "Cyan"], ["#60a5fa", "Blue"], ["#a78bfa", "Violet"], ["#f472b6", "Pink"], ["#fb923c", "Orange"], ["#94a3b8", "Gray"], ["#6b7280", "Dark gray"]];

export function AccessPane({ drafts, role, cap, onPerson, onGone, foot }: { drafts: RoleDrafts; role: string | null; cap: string | null; onPerson: (id: string) => void; onGone: () => void; foot?: boolean }) {
  const a = useAdmin();
  const client = useSupabaseClient();
  const offline = useOffline();
  const roles = a.roles ?? [];
  const footEl = foot ? <NoteBar note={a.note.note} onClear={a.note.clear} /> : null;
  if (cap) {
    const c = a.capByKey.get(cap);
    if (!c) return <Inspector foot={footEl}>{null}</Inspector>;
    const with_ = roles.filter((r) => hasCap(drafts, r, cap));
    const who = (a.people ?? []).filter((p) => p.roles.some((r) => with_.some((x) => x.key === r.role)));
    const whole = who.filter((p) => p.roles.some((r) => r.subteam_id === null && with_.some((x) => x.key === r.role)));
    const own = who.filter((p) => !whole.includes(p));
    return (
      <Inspector label={plain(c.label)} foot={footEl}>
        <div className="nx-sec nx-ad-head"><h2 className="nx-h-obj">{capLabel(c)}</h2>{c.description && <p className="nx-q">{plain(c.description)}.</p>}{a.people && <p className="nx-q">{plural(who.length, "person", "people")} can{whole.length ? `, ${whole.length} for the whole team` : ""}</p>}</div>
        <div className="nx-ad-pad"><TeamBar people={who} /></div>
        <Section title="Roles"><p>{with_.length ? with_.map((r) => r.label).join(", ") : <span className="nx-q">No role has this.</span>}</p></Section>
        {whole.length > 0 && <Section title="Whole team" count={whole.length}><PersonRows people={whole} max={20} onOpen={(p) => onPerson(p.user_id)} fact={(p) => p.roles.find((r) => r.subteam_id === null && with_.some((x) => x.key === r.role))?.label} /></Section>}
        {own.length > 0 && <Section title="Own subteam" count={own.length}><PersonRows people={own} max={30} onOpen={(p) => onPerson(p.user_id)} fact={(p) => [...new Set(p.roles.filter((r) => r.subteam_id && with_.some((x) => x.key === r.role)).map((r) => a.subteamName(r.subteam_id!)))].join(", ")} /></Section>}
      </Inspector>
    );
  }
  const r = roles.find((x) => x.key === role) ?? roles[0];
  if (!r) return <Inspector foot={footEl}>{null}</Inspector>;
  const hs = holdersOf(a.people, r.key);
  const canManage = a.can("org.manage_roles");
  const locked = whyLocked(r, canManage, a.can);
  const draftNow = roleChanges(drafts, roles).find((c) => c.role.key === r.key);
  const can = a.caps.filter((c) => hasCap(drafts, r, c.key)).map((c) => capLabel(c));
  const cannot = a.caps.filter((c) => !hasCap(drafts, r, c.key)).map((c) => capLabel(c));
  // A rename sends the whole set too, so it sends the server's set, not the one on screen.
  const write = async (label: string, tag: string): Promise<string | null> => {
    try {
      const now = (await fetchRolesWithCaps(client)).find((x) => x.key === r.key);
      if (!now) return `${r.label} is gone. Someone deleted it.`;
      const why = whyLocked(now, canManage, a.can);
      if (why) return why;
      const x = await a.mut.upsertRole(now.key, label, tag, now.scope, now.capabilities);
      return x.ok ? null : say(x.error);
    } catch (e) {
      return say(e);
    }
  };
  const put = async (label: string, tag: string) => {
    const before = { label: r.label, tag: r.tag ?? TAG };
    const err = await write(label, tag);
    if (err) return a.note.show({ text: `Not saved. ${err}`, tone: "error" });
    a.refresh();
    const wrote = { label, tag };
    const look = async () => {
      const x = (await fetchRolesWithCaps(client)).find((y) => y.key === r.key);
      return x ? { label: x.label, tag: x.tag ?? TAG } : null;
    };
    a.sayUndo("Saved.", () => putFieldsBack<{ label: string; tag: string }>(look, wrote, before, (patch, now) => write(patch.label ?? String(now.label), patch.tag ?? String(now.tag)), (k) => (k === "tag" ? "color" : "name")));
  };
  const remove = async () => {
    const x = await a.mut.deleteRole(r.key);
    if (!x.ok) return a.note.show({ text: `Not deleted. ${say(x.error)}`, tone: "error" });
    a.refresh();
    onGone();
    a.sayUndo(`${r.label} is deleted.`, async () => {
      let again: boolean;
      try { again = (await fetchRolesWithCaps(client)).some((y) => y.key === r.key); } catch { return NOT_LOOKED; }
      if (again) return "Somebody made a role with that key again.";
      const u = await a.mut.upsertRole(r.key, r.label, r.tag ?? TAG, r.scope, r.capabilities);
      return u.ok ? null : say(u.error);
    }, `${r.label} is back, at the end of the list.`);
  };
  const menu = (): MenuItem[] => [
    { label: "Copy what it can do", run: () => void navigator.clipboard?.writeText(`${r.label}: ${can.join(", ")}`).catch(() => {}) },
    "-",
    { label: "Delete role", why: offline ?? locked ?? (draftNow ? "Save or discard its changes first." : !a.people ? "Who holds it is not known." : hs.length ? `${plural(hs.length, "person holds", "people hold")} it. Take it from them first.` : null), run: () => void remove() },
  ];
  const tag = (r.tag ?? TAG).toLowerCase();
  const sw = (c: string) => <i className="nx-ad-sw" style={{ background: c }} />;
  return (
    <Inspector label={r.label} foot={footEl}>
      <div className="nx-sec nx-ad-who" onContextMenu={(e) => openContextMenu(e, menu())}>
        <div className="nx-ad-nm"><h2 className="nx-h-obj nx-cut">{r.label}</h2><span className="nx-q">{r.scope === "org" ? "For the whole team" : "Given in one subteam"}{a.people ? `, ${plural(hs.length, "person", "people")}` : ""}</span></div>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, menu(), { align: "end", label: "More" })} />
      </div>
      {locked && <div className="nx-sec"><p className="nx-q">{locked}</p></div>}
      <div className="nx-ad-pad"><TeamBar people={hs} /></div>
      <Section title="Can"><p className="nx-ad-can">{can.length ? `${cap1(listText(can, 60))}.` : <span className="nx-q">Nothing yet.</span>}</p></Section>
      {cannot.length > 0 && <Section title="Cannot"><p className="nx-ad-can nx-q">{cap1(listText(cannot, 60))}.</p></Section>}
      {!locked && (
        <Section title="Name and color">
          <div className="nx-ad-form">
            <span className="nx-q">Name</span>
            <DraftField key={r.key} small label="Role name" value={r.label} disabled={!!offline || !!draftNow} validate={(v) => (v.trim() ? null : "It needs a name.")} onCommit={(v) => void put(v.trim(), r.tag ?? TAG)} />
            <span className="nx-q">Color</span>
            <Popup small label="Color" value={tag} why={offline ?? (draftNow ? "Save or discard its changes first." : null)} options={[...(SWATCH.some(([c]) => c === tag) ? [] : [{ id: tag, label: tag, lead: sw(tag) }]), ...SWATCH.map(([c, l]) => ({ id: c, label: l, lead: sw(c) }))]} onChange={(c) => void put(r.label, c)} />
          </div>
          <p className="nx-q nx-s12 nx-ad-whyline">The color shows in the classic look.</p>
        </Section>
      )}
      {a.people && <Section title="Held by" count={hs.length}>{hs.length ? <PersonRows people={hs} max={40} onOpen={(p) => onPerson(p.user_id)} fact={(p) => p.roles.filter((x) => x.role === r.key && x.subteam_id).map((x) => a.subteamName(x.subteam_id!)).join(", ") || (p.home ? a.subteamName(p.home) : "")} /> : <p className="nx-q">Nobody.</p>}</Section>}
    </Inspector>
  );
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
