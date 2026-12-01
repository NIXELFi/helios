import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconActivity, IconBug, IconDeviceGamepad2, IconLayoutGrid, IconList, IconPlus, IconRefresh, IconShieldLock, IconSitemap, IconUserCheck, IconUsers } from "@tabler/icons-react";
import { useReports } from "../../shell/report/useReports";
import type { RangeDays } from "../../modules/org/pulse/pulse-lib";
import { Button, Empty, ErrorBlock, Inspector, LoadingRows, NoteBar, PaneEdge, Segmented, ToolButton, plural, staleText, timeText, onRowPress, useMedia, usePaneSize, useStored } from "../kit";
import { ModuleBar, ModulePlaces, Place, useCommands, useModuleActive, useModuleKeys, useModulePlace, useShell } from "../shell";
import { Access, AccessPane } from "./Access";
import { AdminContext, useAdmin, useAdminData } from "./data";
import { NO_DRAFTS, say, type RoleDrafts } from "./model";
import { PersonPane, useHereNow, type PersonLine } from "./PersonPane";
import { People } from "./People";
import { readPlace, type AdminPlace, type AdminView as View } from "./place";
import { Pulse, type PulseShare } from "./Pulse";
import { Reports, statusOf, type ReportFilter } from "./Reports";
import { SubteamPane, Subteams } from "./Subteams";
import "./admin.css";

export function AdminView() {
  const data = useAdminData();
  return (
    <AdminContext.Provider value={data}>
      <Admin />
    </AdminContext.Provider>
  );
}

const RANGES = [{ id: "30", label: "30 days" }, { id: "90", label: "90 days" }, { id: "365", label: "Year" }] as const;

function Admin() {
  const a = useAdmin();
  const { s } = useShell();
  const active = useModuleActive();
  const [raw, go, cold0] = useModulePlace<AdminPlace>("org", { view: "people" });
  const asked = readPlace(raw);
  const allowed: Record<View, boolean> = { people: a.seesPeople, subteams: true, access: true, pulse: a.legacyAdmin, reports: a.seesReports };
  const place: AdminPlace = allowed[asked.view] ? asked : a.capsLoading ? asked : { view: "subteams" };
  const view = place.view;
  // Asked for by Search before it knew the role.
  const refused = !a.capsLoading && !allowed[asked.view] ? asked.view : null;
  const { show } = a.note;
  useEffect(() => {
    if (!refused || refused === "people") return;
    // The vault role may still be on its way.
    const t = setTimeout(() => show({ text: refused === "pulse" ? "Pulse is for owners and admins." : "Reports are for who triages them: admins and leads.", tone: "error" }), 2500);
    return () => clearTimeout(t);
  }, [refused, show]);
  const here = useHereNow();

  const [mode, setMode] = useStored<"team" | "list">("helios.next.admin.mode", "team");
  const [details, setDetails] = useStored("helios.next.admin.details", true);
  const [range, setRange] = useStored<RangeDays>("helios.next.admin.range", 90);
  const [filters, setFilters] = useState<Partial<Record<View, string>>>({});
  const filter = filters[view] ?? "";
  const setFilter = useCallback((q: string) => setFilters((f) => ({ ...f, [view]: q })), [view]);
  const [hereOnly, setHereOnly] = useState(false);
  const [games, setGames] = useState(false);
  // The open line belongs to one person: shown over another it would change them.
  const [lineOf, setLineOf] = useState<{ person: string; line: PersonLine } | null>(null);
  const [drafts, setDrafts] = useState<RoleDrafts>(NO_DRAFTS);
  const [cap, setCap] = useState<string | null>(null);
  const [adding, setAdding] = useState<View | null>(null);
  const [repFilter, setRepFilter] = useState<ReportFilter>("open");
  const [pulse, setPulse] = useState<PulseShare | null>(null);
  const focusRef = useRef<(() => void) | null>(null);
  const reports = useReports();
  // Hidden Admin asks for nothing; coming back after a minute catches up.
  const repAt = useRef(Date.now());
  const { refetch: refetchReports } = reports;
  useEffect(() => {
    if (!active || Date.now() - repAt.current < 60_000) return;
    repAt.current = Date.now();
    void refetchReports();
  }, [active, view, refetchReports]);
  const newReports = reports.loadedAt ? reports.reports.filter((r) => statusOf(r) === "new").length : null;

  const { clear } = a.note;
  const goView = useCallback((v: View) => {
    setLineOf(null);
    setAdding(null);
    clear();
    go({ view: v });
  }, [go, clear]);
  const person = view === "people" ? ((place as { person?: string | null }).person ?? null) : null;
  const subteam = view === "subteams" ? ((place as { subteam?: string | null }).subteam ?? null) : null;
  const role = view === "access" ? ((place as { role?: string | null }).role ?? null) : null;
  const report = view === "reports" ? ((place as { report?: string | null }).report ?? null) : null;
  const sel = useMemo(() => (person ? (a.people?.find((p) => p.user_id === person) ?? null) : null), [a.people, person]);
  // Back, Forward and Search change the person as well.
  useEffect(() => setLineOf((l) => (l && l.person !== person ? null : l)), [person]);
  const line = lineOf && lineOf.person === sel?.user_id ? lineOf.line : null;
  const subSel = subteam ? (a.subteamById.get(subteam) ?? null) : null;

  const pickPerson = useCallback((id: string) => {
    setLineOf(null);
    go({ view: "people", person: id }, { replace: true });
  }, [go]);
  const openPerson = useCallback((id: string) => {
    setLineOf(null);
    clear();
    if (!a.seesPeople) return;
    setDetails(true);
    go({ view: "people", person: id });
  }, [go, clear, a.seesPeople, setDetails]);
  const openSubteam = useCallback((id: string) => {
    clear();
    setDetails(true);
    go({ view: "subteams", subteam: id });
  }, [go, clear, setDetails]);
  const onLine = useCallback((id: string, l: PersonLine) => {
    setDetails(true);
    go({ view: "people", person: id }, { replace: true });
    setLineOf({ person: id, line: l });
  }, [go, setDetails]);

  const showDetails = useCallback(() => setDetails(true), [setDetails]);
  const focus = useCallback(() => focusRef.current?.(), []);
  useModuleKeys({
    "Mod+R": () => { a.refresh(); void refetchReports(); pulse?.refresh(); },
    F5: () => { a.refresh(); void refetchReports(); pulse?.refresh(); },
    "Mod+1": view === "people" ? () => setMode("team") : null,
    "Mod+2": view === "people" ? () => setMode("list") : null,
  });
  useEffect(() => {
    if (!active) return;
    const el = document.activeElement;
    if (!el || el === document.body) requestAnimationFrame(focus);
  }, [active, view, focus]);

  const canRoles = a.can("org.manage_roles");
  const canStructure = a.can("org.manage_structure");
  useCommands(() => [
    a.seesPeople && { id: "admin.people", title: "Show the team", also: "people roles access let in", module: "org", run: () => { s.activate("org"); goView("people"); } },
    { id: "admin.subteams", title: "Subteams", also: "leads cars builds", module: "org", run: () => { s.activate("org"); goView("subteams"); } },
    { id: "admin.access", title: "Who can do what", also: "roles permissions capabilities", module: "org", run: () => { s.activate("org"); goView("access"); } },
    canRoles && { id: "admin.newrole", title: "New role...", module: "org", run: () => { s.activate("org"); goView("access"); setAdding("access"); } },
    canStructure && { id: "admin.newsub", title: "Add a subteam...", module: "org", run: () => { s.activate("org"); goView("subteams"); setAdding("subteams"); } },
    a.legacyAdmin && { id: "admin.pulse", title: "Pulse", also: "numbers activity health", module: "org", run: () => { s.activate("org"); goView("pulse"); } },
    a.seesReports && { id: "admin.reports", title: "Reports from the team", also: "bugs problems", module: "org", run: () => { s.activate("org"); goView("reports"); } },
  ], [a.seesPeople, canRoles, canStructure, a.legacyAdmin, a.seesReports, goView]);

  /* ---------- sizes ---------- */
  const under = useMedia("(max-width: 1099px)");
  const short = useMedia("(max-height: 799px)");
  const big = useMedia("(min-width: 1800px)");
  const small = useMedia("(max-width: 1300px)");
  const wideDefault = big ? 420 : small ? 304 : 340;
  const [paneW, setPaneW] = usePaneSize("admin.details", wideDefault, 272, 520);
  const [plain, setPlain] = useState(false);
  const [paneH, setPaneH] = usePaneSize("admin.detailsH", 280, 180, 520);

  /* ---------- words ---------- */
  const inside = a.people?.filter((p) => !p.waiting).length ?? 0;
  const waiting = a.people ? a.people.length - inside : 0;
  const title = { people: "People", subteams: "Subteams", access: "Access", pulse: "Pulse", reports: "Reports" }[view];
  const stalePeople = a.people && a.peopleError ? staleText(a.peopleAt) : "";
  const roleN = a.roles?.length ?? 0;
  const sub =
    view === "people" ? (a.people ? [plural(inside, "person", "people"), waiting ? `${waiting} waiting` : "", stalePeople].filter(Boolean).join(", ") : "")
    : view === "subteams" ? (a.projectsQ.loaded ? a.projects.map((p) => p.name).join(", ").replace(/, (?=[^,]*$)/, " and ") : "")
    : view === "access" ? (a.capsQ.loaded && a.roles ? `${plural(a.caps.length, "thing")}, ${plural(roleN, "role")}` : "")
    : view === "pulse" ? (pulse?.refreshedAt ? `Updated ${timeText(pulse.refreshedAt)}` : "")
    : reports.loadedAt ? [newReports ? `${newReports} new` : "", (() => { const n = reports.reports.filter((r) => statusOf(r) === "triaged").length; return n ? `${n} looking` : ""; })()].filter(Boolean).join(", ") || plural(reports.reports.length, "report") : "";

  const noteInPane = details && !under;
  const side = (() => {
    if (view === "people") return sel ? <PersonPane key={sel.user_id} p={sel} here={here} line={line} setLine={(l) => setLineOf(l && { person: sel.user_id, line: l })} onSubteam={openSubteam} foot={noteInPane || undefined} /> : a.people ? <TeamSummary waiting={waiting} inside={inside} foot={noteInPane} /> : null;
    if (view === "subteams") return subSel ? <SubteamPane key={subSel.id} s={subSel} onPerson={openPerson} onGone={() => go({ view: "subteams" }, { replace: true })} foot={noteInPane || undefined} /> : null;
    if (view === "access" && a.roles && a.capsQ.loaded) return <AccessPane drafts={drafts} role={role} cap={cap} onPerson={openPerson} onGone={() => go({ view: "access" }, { replace: true })} foot={noteInPane || undefined} />;
    return null;
  })();
  const showSide = details && !!side && (view === "people" || view === "subteams" || view === "access");

  const main = (() => {
    if (view === "people") {
      if (!a.people) {
        if (a.peopleError && !a.peopleLoading) return <div className="nx-ad-main"><ErrorBlock page detail={say(a.peopleError)} onRetry={a.refresh}>The people did not load.</ErrorBlock></div>;
        return <div className="nx-ad-main"><LoadingRows rows={16} label="Reading the team" /></div>;
      }
      return <People mode={mode} filter={filter} hereOnly={hereOnly} here={here} selected={sel?.user_id ?? null} cold={cold0} onSelect={pickPerson} onOpen={showDetails} onLine={onLine} onClear={() => { setFilter(""); setHereOnly(false); }} onSubteam={openSubteam} focusRef={focusRef} strip={!short && !under} />;
    }
    if (view === "subteams") return <Subteams filter={filter} selected={subteam} cold={cold0} onSelect={(id) => go({ view: "subteams", subteam: id }, { replace: true })} onOpen={showDetails} adding={adding === "subteams"} setAdding={(v) => setAdding(v ? "subteams" : null)} focusRef={focusRef} onClear={() => setFilter("")} />;
    if (view === "access") return <Access drafts={drafts} setDrafts={setDrafts} role={role} cap={cap} onRole={(k) => { setCap(null); go({ view: "access", role: k }, { replace: true }); }} onCap={setCap} adding={adding === "access"} setAdding={(v) => setAdding(v ? "access" : null)} focusRef={focusRef} />;
    if (view === "pulse") return <Pulse range={range} games={games} details={details && !under} onPerson={openPerson} onSubteam={openSubteam} onReports={() => goView("reports")} newReports={newReports} publish={setPulse} />;
    return <Reports q={reports} filter={repFilter} words={filter} selected={report} cold={cold0} onSelect={(id) => go({ view: "reports", report: id }, { replace: true })} onOpen={showDetails} onAll={() => { setRepFilter("all"); setFilter(""); }} details={details} onPlain={setPlain} focusRef={focusRef} />;
  })();

  const commands =
    view === "people" ? (here ? <ToolButton icon={IconUserCheck} label="Here now" tip="Only people here now" on={hereOnly} onClick={() => setHereOnly(!hereOnly)} /> : null)
    : view === "subteams" ? <Button icon={IconPlus} why={canStructure ? null : "Only someone who manages the structure adds one."} onClick={() => setAdding("subteams")}>Add a subteam...</Button>
    : view === "access" ? <Button icon={IconPlus} why={canRoles ? null : "Only someone who manages roles makes one."} onClick={() => setAdding("access")}>New role...</Button>
    : view === "pulse" ? <><ToolButton icon={IconDeviceGamepad2} label="Count games too" on={games} onClick={() => setGames(!games)} /><ToolButton icon={IconRefresh} label="Read again" keys="Mod+R" busy={!!pulse?.loading} onClick={() => pulse?.refresh()} /></>
    : null;
  const hasFilter = view === "people" || view === "subteams" || view === "reports";
  const noteHere = !(showSide && noteInPane) && !(view === "reports" && details);

  return (
    <>
      <ModuleBar
        title={title}
        sub={sub || undefined}
        titleMenu={() => [{ label: "People", why: a.seesPeople ? null : "Only someone who gives roles sees this.", run: () => goView("people") }, { label: "Subteams", run: () => goView("subteams") }, { label: "Access", run: () => goView("access") }, ...(a.legacyAdmin ? [{ label: "Pulse", run: () => goView("pulse") }] : []), ...(a.seesReports ? [{ label: "Reports", run: () => goView("reports") }] : [])]}
        center={
          view === "people" ? <Segmented label="View" value={mode} onChange={setMode} items={[{ id: "team", label: "Team", icon: IconLayoutGrid, keys: "Mod+1" }, { id: "list", label: "List", icon: IconList, keys: "Mod+2" }]} />
          : view === "pulse" ? <Segmented label="Range" value={String(range) as "30" | "90" | "365"} onChange={(v) => setRange(Number(v) as RangeDays)} items={RANGES} />
          : view === "reports" ? <Segmented label="Show" value={repFilter} onChange={setRepFilter} items={[{ id: "open", label: "Open" }, { id: "fixed", label: "Fixed" }, { id: "all", label: "All" }]} />
          : undefined
        }
        commands={commands}
        filter={hasFilter ? { value: filter, onChange: setFilter, placeholder: `Filter ${title.toLowerCase()}`, onLeave: focus } : undefined}
        inspector={(view === "pulse" && under) || (view === "reports" && plain) || ((view === "people" || view === "subteams" || view === "access") && !side) ? undefined : { shown: details, onChange: setDetails }}
      />
      <ModulePlaces label="Admin">
        {a.seesPeople && <Place icon={IconUsers} label="People" count={a.people ? inside : undefined} current={view === "people"} onOpen={() => goView("people")} />}
        <Place icon={IconSitemap} label="Subteams" count={a.subteamsQ.loaded ? a.subteams.length : undefined} current={view === "subteams"} onOpen={() => goView("subteams")} />
        <Place icon={IconShieldLock} label="Access" count={a.roles ? roleN : undefined} current={view === "access"} onOpen={() => goView("access")} />
        {a.legacyAdmin && <Place icon={IconActivity} label="Pulse" current={view === "pulse"} onOpen={() => goView("pulse")} />}
        {a.seesReports && <Place icon={IconBug} label="Reports" count={newReports || undefined} current={view === "reports"} onOpen={() => goView("reports")} />}
      </ModulePlaces>
      <div className="nx-ad" data-view={view}>
        <div className="nx-ad-g" onClick={details || view === "pulse" ? undefined : onRowPress(showDetails, PRESSED)} style={showSide ? (under ? { gridTemplateRows: `minmax(0,1fr) ${paneH}px` } : { gridTemplateColumns: `minmax(0,1fr) ${paneW}px` }) : undefined}>
          {main}
          {showSide && (
            <div className="nx-ad-sidepane">
              {under ? <PaneEdge side="top" value={paneH} onChange={setPaneH} min={180} max={520} label="Details height" reset={280} /> : <PaneEdge side="start" value={paneW} onChange={setPaneW} min={272} max={520} label="Details width" reset={wideDefault} />}
              {side}
            </div>
          )}
        </div>
        {noteHere && <NoteBar note={a.note.note} onClear={a.note.clear} />}
      </div>
    </>
  );
}

/** A row, a face, someone waiting or on the joined line; the name of a role, or of what a role may do. */
const PRESSED = "[data-id], [data-p], .nx-ad-wr, .nx-ad-strip g, [data-role], .nx-ad-mx th[scope=row] button";

/** Nobody selected: what there is to do. */
function TeamSummary({ waiting, inside, foot }: { waiting: number; inside: number; foot: boolean }) {
  const a = useAdmin();
  const noLead = a.roles ? a.subteams.filter((s) => !a.people!.some((p) => p.roles.some((r) => r.role === "lead" && r.subteam_id === s.id))) : [];
  return (
    <Inspector label="The team" foot={foot && <NoteBar note={a.note.note} onClear={a.note.clear} />}>
      <div className="nx-sec nx-ad-head"><h2 className="nx-h-obj">The team</h2><p className="nx-q">{plural(inside, "person", "people")} in {plural(a.subteams.length, "subteam")}{waiting ? `, ${waiting} waiting` : ""}</p></div>
      {noLead.length > 0 && <div className="nx-sec"><h3 className="nx-b6 nx-ad-h3">No lead</h3><p>{noLead.map((s) => s.name).join(", ")}</p></div>}
      {inside === 0 && <Empty>Nobody has a role yet.</Empty>}
      <div className="nx-sec"><p className="nx-q">Select someone to see and change what they can do. Drag a face to another subteam to move them.</p></div>
    </Inspector>
  );
}
