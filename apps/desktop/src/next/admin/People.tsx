import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconDots } from "@tabler/icons-react";
import {
  Button, Command, DataList, Empty, Face, NO_SELECTION, ReachLine, RowButton, SubteamGlyph, ToolButton, coldSelection, cx, dateText, handSelection, only, openContextMenu, openMenu, plural, subteamColor, toDate, useSize,
  type Column, type DataListHandle, type ListGroup, type MenuItem,
} from "../kit";
import { useAdmin, useOffline } from "./data";
import { DeletePerson, lastHere, type PersonLine } from "./PersonPane";
import { GrantLine, notMoved } from "./GrantLine";
import { afterGrant, putRolesBack } from "./undo";
import { matchPerson, roleText, say, wall, type AdminPerson, type WallTeam } from "./model";

export interface PeopleProps {
  mode: "team" | "list";
  filter: string;
  hereOnly: boolean;
  here: ReadonlyMap<string, string> | null;
  selected: string | null;
  cold: boolean;
  onSelect: (id: string) => void;
  /** Enter or a double press: their details. */
  onOpen: () => void;
  onLine: (id: string, line: PersonLine) => void;
  onClear: () => void;
  onSubteam: (id: string) => void;
  focusRef: React.MutableRefObject<(() => void) | null>;
  strip: boolean;
}

export function People(p: PeopleProps) {
  const a = useAdmin();
  const people = a.people!;
  const shown = useMemo(() => people.filter((x) => !x.waiting && matchPerson(x, p.filter, a.subteamName) && (!p.hereOnly || p.here?.has(x.user_id) || x.ops?.online)), [people, p.filter, p.hereOnly, p.here, a.subteamName]);
  const waiting = useMemo(() => people.filter((x) => x.waiting && matchPerson(x, p.filter, a.subteamName)), [people, p.filter, a.subteamName]);
  const teams = useMemo(() => wall(shown, a.subteams, a.roles ?? []).filter((t) => t.people.length > 0 || (!p.filter && !p.hereOnly && t.subteam)), [shown, a.subteams, a.roles, p.filter, p.hereOnly]);
  const narrowed = !!p.filter.trim() || p.hereOnly;
  const total = people.filter((x) => !x.waiting).length;

  return (
    <div className="nx-ad-main">
      {p.mode === "team" ? (
        <div className="nx-ad-scroll nx-scroll" data-pane tabIndex={-1}>
          {!p.hereOnly && waiting.length > 0 && <Waiting people={waiting} onSelect={p.onSelect} selected={p.selected} />}
          {narrowed && <FilterLine n={shown.length} of={total} words={[p.hereOnly ? "here now" : "", p.filter.trim() ? `filtered by ${p.filter.trim()}` : ""]} onClear={p.onClear} />}
          {shown.length ? <Wall {...p} teams={teams} /> : <Nobody narrowed={narrowed} onClear={p.onClear} waiting={waiting.length} />}
        </div>
      ) : (
        <>
          {!p.hereOnly && waiting.length > 0 && <Waiting people={waiting} onSelect={p.onSelect} selected={p.selected} short />}
          {narrowed && <FilterLine n={shown.length} of={total} words={[p.hereOnly ? "here now" : "", p.filter.trim() ? `filtered by ${p.filter.trim()}` : ""]} onClear={p.onClear} />}
          <PeopleList {...p} teams={teams} narrowed={narrowed} />
        </>
      )}
      {p.strip && a.opsKnown && people.some((x) => !x.waiting && x.ops && Date.now() - Date.parse(x.ops.created_at) < DAYS * 864e5) && <Joined people={people.filter((x) => !x.waiting)} selected={p.selected} onSelect={p.onSelect} />}
    </div>
  );
}

function FilterLine({ n, of, words, onClear }: { n: number; of: number; words: string[]; onClear: () => void }) {
  return (
    <div className="nx-ad-line" role="status">
      <span className="nx-q nx-cut">{n} of {of}{words.filter(Boolean).map((w) => `, ${w}`)}</span>
      <Command onClick={onClear}>Show everyone</Command>
    </div>
  );
}

function Nobody({ narrowed, onClear, waiting }: { narrowed: boolean; onClear: () => void; waiting: number }) {
  if (narrowed) return <div className="nx-ad-none"><Empty action={<Button onClick={onClear}>Show everyone</Button>}>Nobody matches.</Empty></div>;
  return <div className="nx-ad-none"><Empty>{waiting ? "Nobody has a role yet." : "No accounts yet."}</Empty></div>;
}

/* ---------- waiting to come in ---------- */

const waitKey = (p: AdminPerson) => (p.home ? 0 : 1);

function Waiting({ people, onSelect, selected, short }: { people: AdminPerson[]; onSelect: (id: string) => void; selected: string | null; short?: boolean }) {
  const a = useAdmin();
  const offline = useOffline();
  const [line, setLine] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [bulk, setBulk] = useState<{ id: string; text: string; bad?: boolean }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<AdminPerson | null>(null);
  const list = useMemo(() => [...people].sort((x, y) => waitKey(x) - waitKey(y) || (y.ops?.created_at ?? "").localeCompare(x.ops?.created_at ?? "") || x.name.localeCompare(y.name)), [people]);
  const engineer = a.roles?.find((r) => r.key === "engineer" && r.scope === "subteam") ?? null;
  const mine = (p: AdminPerson) => !!p.home && a.grants.grantableSubteams.some((s) => s.id === p.home);
  // Everyone whose subteam this account may let them into.
  const ready = engineer ? list.filter((p) => mine(p) && a.grants.inScope(engineer, p.home)) : [];
  const canAny = a.grants.rolesFor(null).length > 0;
  const limit = short ? 3 : 5;
  const rows = all ? list : list.slice(0, limit);

  const letAll = async () => {
    setBusy(true);
    const out: { id: string; text: string; bad?: boolean }[] = [];
    for (const p of ready) {
      const err = (await notMoved(a, p, [p.home, null])) ?? (await a.runSteps(p.user_id, [{ do: "grant", role: engineer!.key, subteamId: p.home }]));
      out.push({ id: p.user_id, text: err ?? "Let in", bad: !!err });
      setBulk([...out]);
    }
    setBusy(false);
    const ok = ready.filter((p) => !out.find((o) => o.id === p.user_id)?.bad);
    a.refresh();
    if (out.every((o) => !o.bad)) {
      setLine(null);
      setBulk(null);
    }
    if (ok.length)
      a.sayUndo(`${plural(ok.length, "person", "people")} let in${ok.length < out.length ? `, ${out.length - ok.length} not` : ""}.`, () => putRolesBack(a.io, ok.map((p) => ({ userId: p.user_id, name: p.name, stood: [{ subteamId: p.home, roles: afterGrant(p, engineer!.key, p.home) }], steps: [{ do: "revoke" as const, role: engineer!.key, subteamId: p.home }] })), "each"));
  };
  const menu = (p: AdminPerson): MenuItem[] => [
    { label: "Let in...", why: offline ?? (canAny ? null : "You cannot give any role."), run: () => setLine(p.user_id) },
    { label: "Copy email", why: p.email ? null : "There is no email.", run: () => void navigator.clipboard?.writeText(p.email ?? "").catch(() => {}) },
    "-",
    { label: "Delete account...", why: offline ?? (a.can("org.grant_roles") || a.legacyAdmin ? null : "Admins delete accounts."), run: () => setDeleting(p) },
  ];
  return (
    <section className="nx-ad-wait" data-band aria-label="Waiting to come in">
      <h2 className="nx-ad-h"><span className="nx-b6">Waiting to come in</span><span className="nx-q">{list.length}</span>
        {ready.length > 1 && <span className="nx-gcmd"><Command why={offline} busy={busy} onClick={() => setLine("*")}>Let {ready.length} in...</Command></span>}
      </h2>
      {line === "*" && engineer && (
        <AllLine ready={ready} role={engineer.label} busy={busy} results={bulk} onCommit={() => void letAll()} onClose={() => { setLine(null); setBulk(null); }} />
      )}
      {rows.map((p) => {
        const s = p.home ? a.subteamById.get(p.home) : null;
        return (
          <div key={p.user_id}>
            <div className={cx("nx-ad-wr", selected === p.user_id && "nx-sel")} data-w={p.user_id} onClick={() => onSelect(p.user_id)} onContextMenu={(e) => openContextMenu(e, menu(p))}>
              <Face name={p.name} size={32} />
              <span className="nx-ad-nm">
                <span className="nx-cut nx-b5" data-tip={p.name}>{p.name}</span>
                <span className="nx-q nx-s12 nx-cut">{p.email}</span>
              </span>
              <span className="nx-ad-wt">{s ? <><SubteamGlyph code={s.code} /><span className="nx-cut">{s.name}</span></> : <span className="nx-q nx-cut">{p.signup_subteam?.trim() || "No subteam chosen"}</span>}</span>
              <span className="nx-q nx-ad-wd">{p.ops ? dateText(p.ops.created_at) : ""}</span>
              <RowButton testId="letin" why={offline ?? (canAny ? null : "You cannot give any role.")} onClick={(e) => { e.stopPropagation(); setLine(line === p.user_id ? null : p.user_id); }}>Let in...</RowButton>
              <ToolButton icon={IconDots} label={`More for ${p.name}`} menu onClick={(e) => { e.stopPropagation(); openMenu(e.currentTarget, menu(p), { align: "end" }); }} />
            </div>
            {line === p.user_id && <GrantLine person={p} defaults={{ subteamId: p.home }} commit="Let in" onClose={() => setLine(null)} />}
          </div>
        );
      })}
      {list.length > limit && <div className="nx-ad-wmore"><Command onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</Command></div>}
      {deleting && <DeletePerson p={deleting} onClose={() => setDeleting(null)} />}
    </section>
  );
}

function AllLine({ ready, role, busy, results, onCommit, onClose }: { ready: AdminPerson[]; role: string; busy: boolean; results: { id: string; text: string; bad?: boolean }[] | null; onCommit: () => void; onClose: () => void }) {
  const a = useAdmin();
  const offline = useOffline();
  return (
    <ReachLine commit={`Let ${ready.length} in`} why={offline} busy={busy} status={busy ? `${results?.length ?? 0} of ${ready.length}` : undefined} onCommit={onCommit} onClose={onClose}
      extra={
        <ul className="nx-ad-bulk nx-scroll">
          {ready.map((p) => {
            const r = results?.find((x) => x.id === p.user_id);
            return (
              <li key={p.user_id}>
                <Face name={p.name} size={20} /><span className="nx-cut">{p.name}</span>
                <span className="nx-q nx-cut">{role}, {a.subteamName(p.home!)}</span>
                <span className={cx("nx-ad-r nx-cut", r?.bad ? "nx-danger" : "nx-q")}>{r?.text ?? ""}</span>
              </li>
            );
          })}
        </ul>
      }>
      {plural(ready.length, "person gets", "people get")} in, each as {role} in the subteam they signed up with.
    </ReachLine>
  );
}

/* ---------- the team as a picture ---------- */

function Wall(p: PeopleProps & { teams: WallTeam[] }) {
  const a = useAdmin();
  const box = useRef<HTMLDivElement>(null);
  const first = p.teams.find((t) => t.people.length)?.people[0]?.user_id ?? null;
  const onWall = p.selected && p.teams.some((t) => t.people.some((x) => x.user_id === p.selected)) ? p.selected : null;
  const [drop, setDrop] = useState<string | null>(null);

  useEffect(() => {
    p.focusRef.current = () => box.current?.querySelector<HTMLElement>('.nx-ad-f[tabindex="0"]')?.focus({ preventScroll: true });
  }, [p.focusRef]);
  // Opened from elsewhere: bring them into view.
  useLayoutEffect(() => {
    if (onWall && !box.current?.contains(document.activeElement)) box.current?.querySelector(`[data-p="${CSS.escape(onWall)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [onWall]);

  const onKeyDown = (e: RKeyboardEvent) => {
    const tiles = [...(box.current?.querySelectorAll<HTMLElement>(".nx-ad-f") ?? [])];
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const go = (el?: HTMLElement) => {
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      p.onSelect(el.dataset.p!);
      el.focus();
      el.scrollIntoView({ block: "nearest" });
    };
    if (e.key === "ArrowRight") go(tiles[at + 1]);
    else if (e.key === "ArrowLeft") go(tiles[at - 1]);
    else if (e.key === "Home") go(tiles[0]);
    else if (e.key === "End") go(tiles[tiles.length - 1]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const r = tiles[at]!.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const down = e.key === "ArrowDown";
      let best: HTMLElement | undefined, score = Infinity;
      for (const t of tiles) {
        const q = t.getBoundingClientRect();
        const dy = down ? q.top - r.bottom : r.top - q.bottom;
        if (dy < -8 || t === tiles[at]) continue;
        const s = Math.max(0, dy) * 3 + Math.abs(q.left + q.width / 2 - x);
        if (s < score) (score = s), (best = t);
      }
      go(best);
    } else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      go([...tiles.slice(at + 1), ...tiles].find((t) => (t.dataset.name ?? "").toLowerCase().startsWith(e.key.toLowerCase())));
    }
  };
  const onDrop = (t: WallTeam, id: string, fromTeam: string) => {
    const person = a.people?.find((x) => x.user_id === id);
    if (!person || !t.subteam || fromTeam === t.id) return;
    const from = person.roles.find((r) => r.subteam_id === fromTeam) ?? null;
    p.onSelect(id);
    p.onLine(id, { kind: "grant", defaults: { subteamId: t.id, role: from?.role ?? null, from } });
  };
  return (
    <div ref={box} className="nx-ad-wall" role="group" aria-label="The team" onKeyDown={onKeyDown}>
      {p.teams.map((t) => {
        const lead = t.people.some((x) => x.roles.some((r) => r.role === "lead" && r.subteam_id === t.id));
        const may = !!t.subteam && a.grants.grantableSubteams.some((s) => s.id === t.id);
        return (
          <section key={t.id} className={cx("nx-ad-team", drop === t.id && "nx-ad-drop")} role="group" aria-label={t.title}
            onDragOver={may ? (e) => { e.preventDefault(); if (drop !== t.id) setDrop(t.id); } : undefined}
            onDragLeave={may ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); } : undefined}
            onDrop={may ? (e) => { e.preventDefault(); e.stopPropagation(); setDrop(null); const [id, from] = (e.dataTransfer.getData("application/x-helios-person") || "").split("|"); if (id) onDrop(t, id, from ?? ""); } : undefined}>
            <h3 className="nx-ad-th">
              {t.subteam ? <button type="button" onClick={() => p.onSubteam(t.id)}><SubteamGlyph code={t.subteam.code} /><span className="nx-b6 nx-cut">{t.title}</span></button> : <span className="nx-b6">{t.title}</span>}
              <span className="nx-q">{t.people.length}</span>
              {t.subteam && !lead && a.roles && <span className="nx-q nx-ad-nolead">No lead</span>}
            </h3>
            <div className="nx-ad-fs" role={t.people.length ? "listbox" : undefined} aria-orientation={t.people.length ? "horizontal" : undefined} aria-label={t.people.length ? t.title : undefined}>
              {t.people.map((x) => {
                const rs = x.roles.filter((r) => (t.subteam ? r.subteam_id === t.id : true));
                const isLead = rs.some((r) => r.role === "lead" && r.subteam_id === t.id);
                const sel = x.user_id === p.selected;
                const words = `${x.name}. ${x.roles.map((r) => roleText(r, a.subteamName)).join("; ") || "No role"}${p.here?.has(x.user_id) ? `. In ${p.here.get(x.user_id)} now` : ""}`;
                return (
                  <button key={x.user_id} type="button" role="option" aria-selected={sel} aria-label={words} data-tip={words} data-p={x.user_id} data-name={x.name}
                    className={cx("nx-ad-f", sel && "nx-sel", sel && p.cold && "nx-cold", isLead && "nx-ad-lead")}
                    tabIndex={x.user_id === (onWall ?? first) ? 0 : -1} draggable
                    onDragStart={(e) => { e.dataTransfer.setData("application/x-helios-person", `${x.user_id}|${t.id}`); e.dataTransfer.effectAllowed = "move"; }}
                    onClick={() => p.onSelect(x.user_id)}
                    onContextMenu={(e) => { p.onSelect(x.user_id); openContextMenu(e, [{ label: "Add a role...", why: a.grants.rolesFor(null).length ? null : "You cannot give any role.", run: () => p.onLine(x.user_id, { kind: "grant" }) }, t.subteam ? { label: `Show ${t.title}`, run: () => p.onSubteam(t.id) } : null, { label: "Copy email", why: x.email ? null : "There is no email.", run: () => void navigator.clipboard?.writeText(x.email ?? "").catch(() => {}) }]); }}>
                    <Face name={x.name} size={44} />
                    <span className="nx-ad-fw"><span className="nx-cut">{x.name}</span><span className="nx-cut nx-s12 nx-q">{roleWord(x, t)}</span></span>
                  </button>
                );
              })}
              {t.people.length === 0 && <span className="nx-q nx-s12">Nobody yet</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Under the name: what they are here, the lead first; for people of no subteam, what they are at all. */
const roleWord = (x: AdminPerson, t: WallTeam): string => {
  const here = x.roles.filter((r) => (t.subteam ? r.subteam_id === t.id : true));
  const rs = here.length ? here : x.roles;
  return [...rs].sort((a, b) => Number(b.role === "lead") - Number(a.role === "lead")).map((r) => r.label).filter((l, i, all) => all.indexOf(l) === i).join(", ") || "No role";
};

/* ---------- the team as a list ---------- */

interface Row {
  id: string;
  p: AdminPerson;
  team: string;
}

function PeopleList(p: PeopleProps & { teams: WallTeam[]; narrowed: boolean }) {
  const a = useAdmin();
  const list = useRef<DataListHandle>(null);
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState<{ id: string; dir: "asc" | "desc" } | null>(null);
  useEffect(() => {
    p.focusRef.current = () => list.current?.focus();
  }, [p.focusRef]);

  const groups = useMemo<ListGroup<Row>[]>(() => {
    const cmp = (x: Row, y: Row): number => {
      const d = !sort ? 0 : sort.id === "name" ? x.p.name.localeCompare(y.p.name)
        : sort.id === "seen" ? (y.p.ops?.last_active ?? "").localeCompare(x.p.ops?.last_active ?? "")
        : sort.id === "joined" ? (y.p.ops?.created_at ?? "").localeCompare(x.p.ops?.created_at ?? "") : 0;
      return sort?.dir === "desc" ? -d : d;
    };
    if (sort) {
      const seen = new Set<string>();
      const flat = p.teams.flatMap((t) => t.people.map((x) => ({ id: x.user_id, p: x, team: t.id }))).filter((r) => !seen.has(r.id) && (seen.add(r.id), true)).sort(cmp);
      return [{ id: "all", items: flat }];
    }
    return p.teams.map((t) => ({
      id: t.id, count: t.people.length, collapsed: !!shut[t.id],
      title: <span className="nx-ad-ght">{t.subteam && <SubteamGlyph code={t.subteam.code} />}{t.title}</span>,
      items: t.people.map((x) => ({ id: `${t.id}:${x.user_id}`, p: x, team: t.id })),
    }));
  }, [p.teams, sort, shut]);
  const columns = useMemo<Column<Row>[]>(() => [
    { id: "name", head: "Name", width: "flex", grow: 1.3, min: 160, sortable: true, cell: (r) => <><Face name={r.p.name} size={20} /><span className="nx-cut" data-tip={r.p.name}>{r.p.name}</span></> },
    { id: "role", head: "Role", width: "flex", grow: 1.2, min: 120, cell: (r) => <span className="nx-cut">{r.p.roles.map((x) => (x.subteam_id && x.subteam_id !== r.team ? `${x.label}, ${a.subteamName(x.subteam_id)}` : x.label)).join("; ")}</span> },
    { id: "email", head: "Email", width: "flex", grow: 1.2, min: 120, hideBelow: 820, cell: (r) => <span className="nx-cut nx-q">{r.p.email}</span> },
    ...(a.opsKnown || p.here ? [{ id: "seen", head: "Last here", width: 132, winWidth: 148, hideBelow: 560, sortable: a.opsKnown, cell: (r: Row) => <span className="nx-cut nx-q">{lastHere(r.p, p.here).replace(/^Last here (today, )?/, "")}</span> }] : []),
    ...(a.opsKnown ? [{ id: "joined", head: "Joined", width: 80, winWidth: 92, align: "end" as const, hideBelow: 700, sortable: true, cell: (r: Row) => <span className="nx-q">{r.p.ops ? dateText(r.p.ops.created_at, { column: true }) : ""}</span> }] : []),
  ], [a.opsKnown, a.subteamName, p.here]);
  const rows = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const picked = useRef<string | null>(null);
  const selId = rows.find((r) => r.id === picked.current && r.p.user_id === p.selected)?.id ?? rows.find((r) => r.p.user_id === p.selected)?.id ?? null;
  const selection = useMemo(() => (selId ? (p.cold ? coldSelection(selId) : handSelection(selId)) : NO_SELECTION), [selId, p.cold]);
  return (
    <DataList<Row>
      ref={list} label="People" groups={groups} columns={columns} getId={(r) => r.id} getLabel={(r) => r.p.name} persist="admin.people"
      describe={(r) => r.p.roles.map((x) => roleText(x, a.subteamName)).join(", ")}
      selection={selection}
      onSelect={(s) => { const id = only(s); const r = rows.find((x) => x.id === id); if (r) { picked.current = r.id; p.onSelect(r.p.user_id); } }}
      onOpen={p.onOpen}
      onToggleGroup={(id, c) => setShut((x) => ({ ...x, [id]: c }))}
      sort={sort} onSort={(id) => setSort(sort?.id !== id ? { id, dir: "asc" } : sort.dir === "asc" ? { id, dir: "desc" } : null)}
      menu={(r) => [{ label: "Add a role...", why: a.grants.rolesFor(null).length ? null : "You cannot give any role.", run: () => p.onLine(r.p.user_id, { kind: "grant" }) }, { label: "Copy email", why: r.p.email ? null : "There is no email.", run: () => void navigator.clipboard?.writeText(r.p.email ?? "").catch((e) => a.note.show({ text: say(e), tone: "error" })) }]}
      empty={<Nobody narrowed={p.narrowed} onClear={p.onClear} waiting={0} />}
    />
  );
}

/* ---------- when they came ---------- */

const DAYS = 105;

/** Everyone, on the day their account was made. Only admins can read that. */
function Joined({ people, selected, onSelect }: { people: AdminPerson[]; selected: string | null; onSelect: (id: string) => void }) {
  const a = useAdmin();
  const [box, size] = useSize<HTMLDivElement>();
  const pic = useMemo(() => {
    const W = size.w - 48;
    if (W < 360) return null;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - DAYS);
    const t0 = start.getTime(), t1 = now.getTime() + 2 * 864e5;
    const known = people.filter((p) => p.ops);
    const old = known.filter((p) => toDate(p.ops!.created_at).getTime() < t0).sort((x, y) => (x.home ?? "").localeCompare(y.home ?? ""));
    const neu = known.filter((p) => toDate(p.ops!.created_at).getTime() >= t0).sort((x, y) => x.ops!.created_at.localeCompare(y.ops!.created_at));
    const step = 10, tall = 5;
    const cols = Math.ceil(old.length / tall);
    const x0 = old.length ? Math.min(Math.max(150, cols * step + 40), W * 0.4) : 0;
    const ostep = old.length ? Math.min(step, (x0 - 40) / Math.max(1, cols)) : step;
    const sx = (t: number) => x0 + ((t - t0) / (t1 - t0)) * (W - x0 - 8);
    const bins = new Map<number, number>();
    const dots = [
      ...old.map((p, i) => ({ p, x: 6 + Math.floor(i / tall) * ostep, y: 62 - (i % tall) * step })),
      ...neu.map((p) => {
        const b = Math.round(sx(toDate(p.ops!.created_at).getTime()) / step);
        const n = bins.get(b) ?? 0;
        bins.set(b, n + 1);
        const c = Math.floor(n / 6);
        return { p, x: b * step + c * 4.6, y: 62 - (n % 6) * step - (c % 2 ? 5 : 0) };
      }),
    ];
    const months: { x: number; label: string }[] = [];
    for (let m = new Date(start.getFullYear(), start.getMonth() + 1, 1); m.getTime() < now.getTime(); m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) months.push({ x: sx(m.getTime()), label: dateText(m, { column: true }) });
    return { W, x0, dots, months, today: sx(now.getTime()), old: old.length, neu: neu.length, since: dateText(start, { column: true }) };
  }, [people, size.w]);
  return (
    <div ref={box} className="nx-ad-strip" data-pane tabIndex={-1}>
      {pic && (
        <>
          <div className="nx-ad-sh"><span className="nx-b6">Joined</span><span className="nx-q">{pic.neu} since {pic.since}</span></div>
          <svg width={pic.W} height={90} viewBox={`0 0 ${pic.W} 90`} role="img" aria-label={`When each person joined. ${pic.old} before ${pic.since}, ${pic.neu} since.`}>
            <path d={`${pic.old ? `M0 70.5H${(pic.x0 - 28).toFixed(1)}` : ""}M${pic.x0.toFixed(1)} 70.5H${pic.W}`} stroke="var(--nx-line2)" fill="none" />
            {pic.months.filter((m) => pic.today - m.x > 30).map((m) => <g key={m.label}><path d={`M${m.x.toFixed(1)} 70v5`} stroke="var(--nx-line2)" /><text x={m.x} y={86} textAnchor="middle" className="nx-ad-px">{m.label}</text></g>)}
            {pic.old > 0 && <text x={0} y={86} className="nx-ad-px">Before {pic.since}, {pic.old}</text>}
            <path d={`M${pic.today.toFixed(1)} 4V76`} stroke="var(--nx-accent)" strokeWidth={2} />
            <text x={pic.today - 6} y={13} textAnchor="end" className="nx-ad-px nx-b6">Today</text>
            {pic.dots.map(({ p, x, y }) => {
              const code = p.home ? a.subteamById.get(p.home)?.code : null;
              const sel = p.user_id === selected;
              return (
                <g key={p.user_id} onClick={() => onSelect(p.user_id)} data-tip={`${p.name}${p.home ? `, ${a.subteamName(p.home)}` : ""}, ${dateText(p.ops!.created_at)}`}>
                  <rect x={x - 5} y={y - 5} width={10} height={10} fill="transparent" />
                  {sel && <circle cx={x} cy={y} r={7.5} fill="var(--nx-insp)" stroke="var(--nx-ring)" strokeWidth={2} />}
                  <circle cx={x} cy={y} r={sel ? 4.4 : 4} fill={code ? subteamColor(code) : "var(--nx-glyph)"} />
                </g>
              );
            })}
          </svg>
        </>
      )}
    </div>
  );
}
