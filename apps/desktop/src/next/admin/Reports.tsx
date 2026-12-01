import { useEffect, useMemo, useRef, useState } from "react";
import { IconBug, IconBulb, IconCopy, IconDots, IconZoomIn, IconZoomOut } from "@tabler/icons-react";
import { useHeliosAuth } from "../../auth/AuthShell";
import type { ReportRow } from "../../shell/report/types";
import { REPORT_BUCKET } from "../../shell/report/useSubmitReport";
import type { useReports } from "../../shell/report/useReports";
import { Button, ConfirmDialog, Empty, ErrorBlock, Face, Facts, Icon, Inspector, LoadingRows, NoteBar, OS, Popup, Section, TextArea, ToolButton, coldSelection, cx, DataList, dateText, handSelection, NO_SELECTION, only, openMenu, readDraft, useDraft, writeDraft, type Column, type DataListHandle, type ListGroup, type MenuItem } from "../kit";
import { PLACES, TOOL_PLACES, useBusy } from "../shell";
import { useAdmin, useOffline } from "./data";
import { plain, say } from "./model";
import { useSticky } from "./sticky";
import { putFieldsBack, type UndoEnd } from "./undo";

type Status = ReportRow["status"];
const STATUS: { id: Status; label: string }[] = [{ id: "new", label: "New" }, { id: "triaged", label: "Looking" }, { id: "fixed", label: "Fixed" }];
/** A status an older client wrote reads as new. */
export const statusOf = (r: Pick<ReportRow, "status">): Status => (STATUS.some((s) => s.id === r.status) ? r.status : "new");
/** The report as the server has it now. Null: gone, or not this person's to read. */
function useReportNow() {
  const { client } = useHeliosAuth();
  return async (id: string): Promise<Record<string, unknown> | null> => {
    if (!client) throw new Error("Not signed in.");
    const { data, error } = await (client as any).schema("support").from("reports").select("status,admin_note").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ?? null;
  };
}

const SEV: Record<string, string> = { blocker: "Blocks work", annoying: "Annoying", minor: "Minor", important: "Important", "nice-to-have": "Nice to have" };

export function StatusMark({ s }: { s: Status }) {
  return (
    <svg className="nx-mk" width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      {s === "new" ? <circle cx="7" cy="7" r="4.5" fill="currentColor" /> : s === "triaged" ? <><circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M7 3.4a3.6 3.6 0 0 1 0 7.2z" fill="currentColor" /></> : <path d="M2.5 7.4l3 3l6-6.6" fill="none" stroke="var(--nx-ok)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

export type ReportFilter = "open" | "fixed" | "all";
export interface ReportsProps {
  q: ReturnType<typeof useReports>;
  filter: ReportFilter;
  words: string;
  selected: string | null;
  cold: boolean;
  onSelect: (id: string) => void;
  onOpen: () => void;
  onAll: () => void;
  details: boolean;
  /** Nothing stands beside the report (it has no picture): there is no pane to show or hide. */
  onPlain: (v: boolean) => void;
  focusRef: React.MutableRefObject<(() => void) | null>;
}

export function Reports(p: ReportsProps) {
  const { q } = p;
  const a = useAdmin();
  const list = useRef<DataListHandle>(null);
  const [deleting, setDeleting] = useState<ReportRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [kind, setKind] = useState<"all" | "bug" | "feature">("all");
  const reportNow = useReportNow();
  const [just, setJust] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    p.focusRef.current = () => list.current?.focus();
  }, [p.focusRef]);
  useEffect(() => setJust(new Set()), [p.filter]);
  const w = p.words.trim().toLowerCase();
  const rows = useMemo(() => q.reports.filter((r) => {
    const s = statusOf(r);
    // A row just marked fixed stays until the list is left.
    const inF = p.filter === "all" || (p.filter === "fixed" ? s === "fixed" : s !== "fixed") || just.has(r.id);
    return inF && (kind === "all" || r.kind === kind) && (!w || `${r.title} ${r.details ?? ""} ${r.what_doing ?? ""} ${r.reporter_name ?? ""} ${r.module ?? ""}`.toLowerCase().includes(w));
  }), [q.reports, p.filter, kind, w, just]);
  const groups = useMemo<ListGroup<ReportRow>[]>(() => STATUS.map((s) => ({ id: s.id, title: s.label, items: rows.filter((r) => statusOf(r) === s.id) })).filter((g) => g.items.length).map((g) => ({ ...g, count: g.items.length })), [rows]);
  const order = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const stuck = useSticky(p.selected, useMemo(() => order.map((r) => r.id), [order]));
  const one = order.find((r) => r.id === stuck) ?? null;

  const columns = useMemo<Column<ReportRow>[]>(() => [{
    id: "r", head: "", width: "flex", min: 120,
    cell: (r) => (
      <span className="nx-ad-rr"><StatusMark s={statusOf(r)} /><span className="nx-ad-nm"><span className="nx-cut" data-tip={r.title}>{r.title}</span><span className="nx-q nx-s12 nx-cut">{[r.reporter_name?.trim().split(/\s+/)[0] || "Unknown", where(r), dateText(r.created_at)].filter(Boolean).join(", ")}</span></span><Icon as={r.kind === "feature" ? IconBulb : IconBug} size={14} /></span>
    ),
  }], []);

  const plain = !one?.screenshot_path;
  const { onPlain } = p;
  useEffect(() => { onPlain(plain); }, [plain, onPlain]);
  if (!q.loadedAt) return <div className="nx-ad-main">{q.error && !q.loading ? <ErrorBlock page detail={say(q.error)} onRetry={() => void q.refetch()}>The reports did not load.</ErrorBlock> : <LoadingRows rows={12} rowHeight={44} label="Reading the reports" />}</div>;

  const set = async (r: ReportRow, s: Status) => {
    const before = statusOf(r);
    p.onSelect(r.id);
    setJust((x) => new Set([...x, r.id]));
    const err = await q.update(r.id, { status: s });
    if (err) return a.note.show({ text: `Not changed. ${say(err)}`, tone: "error" });
    a.sayUndo(`Marked ${STATUS.find((x) => x.id === s)!.label.toLowerCase()}. ${r.reporter_name ?? "Who reported it"} can see that.`, (): Promise<UndoEnd> => putFieldsBack<{ status: Status }>(() => reportNow(r.id), { status: s }, { status: before }, async (patch) => {
      const e = await q.update(r.id, patch);
      return e ? say(e) : null;
    }));
  };
  const menu = (r: ReportRow): MenuItem[] => [
    ...STATUS.map((s) => ({ label: s.label, checked: statusOf(r) === s.id, run: () => statusOf(r) !== s.id && void set(r, s.id) })),
    "-",
    { label: "Copy as text", run: () => void navigator.clipboard?.writeText(asText(r)).catch(() => {}) },
    "-",
    { label: "Delete report...", run: () => setDeleting(r) },
  ];
  return (
    <div className="nx-ad-rp" data-details={p.details} data-plain={(!!one && !one.screenshot_path) || undefined}>
      <div className="nx-ad-rl">
        <div className="nx-ad-rlh">
          <Popup small label="Kind" value={kind} onChange={setKind} options={[{ id: "all", label: "Problems and ideas" }, { id: "bug", label: "Problems" }, { id: "feature", label: "Ideas" }]} />
        </div>
        {q.error && <div className="nx-ad-line nx-ad-bad" role="alert"><span className="nx-cut">{say(q.error)}</span><Button small onClick={() => void q.refetch()}>Try again</Button></div>}
        <div className="nx-ad-fill">
          <DataList<ReportRow> ref={list} label="Reports" head={false} rowHeight={44} groups={groups} columns={columns} getId={(r) => r.id} getLabel={(r) => r.title} describe={(r) => STATUS.find((s) => s.id === statusOf(r))!.label}
            selection={one ? (p.cold || p.selected !== one.id ? coldSelection(one.id) : handSelection(one.id)) : NO_SELECTION} onSelect={(s) => { const id = only(s); if (id) p.onSelect(id); }} onOpen={p.onOpen} menu={menu}
            empty={<Empty action={p.filter !== "all" || kind !== "all" ? <Button onClick={() => { setKind("all"); p.onAll(); }}>Show all reports</Button> : undefined}>{q.reports.length === 0 ? "Nobody has reported anything." : w ? "No report has those words." : p.filter === "open" ? "Nothing is open." : "None here."}</Empty>} />
        </div>
      </div>
      {/* Without a picture there is nothing to stage: the report is the page. */}
      {one ? (one.screenshot_path ? <Shot key={`s${one.id}`} r={one} /> : null) : <div className="nx-ad-fill" />}
      {(p.details || !one?.screenshot_path) && one && <ReportPane key={`p${one.id}`} r={one} q={q} onSet={(s) => void set(one, s)} menu={menu} />}
      {deleting && (
        <ConfirmDialog title="Delete this report" confirm="Delete report" destructive busy={busy} error={delErr} onClose={() => { setDeleting(null); setDelErr(null); }}
          onConfirm={() => {
            setBusy(true);
            void q.remove(deleting.id, deleting.screenshot_path).then((ok) => {
              setBusy(false);
              if (!ok) return setDelErr("The server did not delete it.");
              a.note.show({ text: "The report is deleted." });
              setDeleting(null);
            });
          }} list={[deleting.title]}>
          <p>{deleting.screenshot_path ? "Its screenshot goes too. " : ""}{deleting.reporter_name ?? "Who sent it"} can no longer see it either.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

const where = (r: ReportRow): string | null => (r.module ? ([...PLACES, ...TOOL_PLACES].find((x) => x.id === r.module)?.label ?? r.module) : null);

function asText(r: ReportRow): string {
  return [r.title, r.what_doing && `Doing: ${r.what_doing}`, r.details, `${r.reporter_name ?? "Unknown"}, ${r.module ?? ""}, Helios ${r.app_version ?? "?"}, ${r.os ?? ""}, ${r.created_at}`, ...(r.breadcrumbs ?? []).map((b) => `${b.t} ${b.category}: ${b.message}`), r.last_error ? `Last error: ${r.last_error.label}: ${r.last_error.message}` : ""].filter(Boolean).join("\n");
}

/** The screen as it was. The address is short lived, so it is asked for again when it stops working. */
function Shot({ r }: { r: ReportRow }) {
  const { client } = useHeliosAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!r.screenshot_path || !client) return;
    let on = true;
    setBad(null);
    client.storage.from(REPORT_BUCKET).createSignedUrl(r.screenshot_path, 300).then((res) => {
      if (!on) return;
      if (res.data?.signedUrl) setUrl(res.data.signedUrl);
      else setBad(res.error?.message ?? "");
    }).catch((e: unknown) => on && setBad(say(e)));
    return () => {
      on = false;
    };
  }, [client, r.screenshot_path, tries]);
  return (
    <div className="nx-stage nx-ad-shot" data-pane tabIndex={-1}>
      {bad !== null ? (
        <ErrorBlock detail={bad ? say(bad) : null} onRetry={() => setTries((t) => t + 1)}>The screenshot did not load.</ErrorBlock>
      ) : (
        <div className={cx("nx-ad-shotbox nx-scroll", zoom && "nx-ad-zoom")}>{url && <img src={url} alt={`Screen sent with: ${r.title}`} draggable={false} onError={() => (tries < 2 ? setTries((t) => t + 1) : setBad(""))} onDoubleClick={() => setZoom(!zoom)} />}</div>
      )}
      {url && bad === null && <div className="nx-stagetools"><ToolButton icon={zoom ? IconZoomOut : IconZoomIn} label={zoom ? "Fit" : "Full size"} onClick={() => setZoom(!zoom)} /></div>}
    </div>
  );
}

function ReportPane({ r, q, onSet, menu }: { r: ReportRow; q: ReportsProps["q"]; onSet: (s: Status) => void; menu: (r: ReportRow) => MenuItem[] }) {
  const a = useAdmin();
  const offline = useOffline();
  const saved = r.admin_note ?? "";
  const dkey = `report:${r.id}`;
  // No draft: start from what is saved.
  const [draft, setDraft] = useDraft(dkey);
  const started = useRef(!!readDraft(dkey));
  const [touched, setTouched] = useState(started.current);
  /** The note this typing started from: another admin's newer one is not overwritten unread. */
  const base = useRef<string | null>(null);
  if (touched && base.current === null) base.current = saved;
  const [clash, setClash] = useState<string | null>(null);
  const reportNow = useReportNow();
  const text = touched ? draft : saved;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = touched && draft.trim() !== saved.trim();
  useBusy(`admin:report:${r.id}`, dirty ? "A report note is not saved" : null);
  const save = async () => {
    setBusy(true);
    setError(null);
    // What the note was when the typing began, and what the server has now.
    const before = base.current ?? saved;
    let now: Record<string, unknown> | null;
    try { now = await reportNow(r.id); } catch { setBusy(false); return setError("Could not look first, so nothing was saved."); }
    if (!now) { setBusy(false); return setError("The report is gone."); }
    const theirs = String(now.admin_note ?? "");
    if (theirs.trim() !== before.trim() && theirs.trim() !== draft.trim()) {
      setBusy(false);
      base.current = theirs;
      setClash(theirs);
      void q.refetch();
      return;
    }
    const sent = draft.trim() || null;
    const err = await q.update(r.id, { admin_note: sent });
    setBusy(false);
    if (err) return setError(say(err));
    writeDraft(dkey, "");
    setTouched(false);
    base.current = null;
    setClash(null);
    a.sayUndo("Note saved.", () => putFieldsBack<{ admin_note: string | null }>(() => reportNow(r.id), { admin_note: sent }, { admin_note: theirs || null }, async (patch) => {
      const e = await q.update(r.id, patch);
      return e ? say(e) : null;
    }));
  };
  const s = statusOf(r);
  const crumbs = r.breadcrumbs ?? [];
  return (
    <Inspector label={r.title} foot={<NoteBar note={a.note.note} onClear={a.note.clear} />}>
      <div className="nx-sec nx-ad-who">
        <div className="nx-ad-nm"><h2 className="nx-h-obj nx-seltext nx-ad-wrap">{r.title}</h2></div>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, menu(r), { align: "end", label: "More" })} />
      </div>
      <div className="nx-sec nx-ad-quote">
        <Face name={r.reporter_name?.trim() || "?"} size={24} />
        <div className="nx-seltext">
          {r.details?.trim() ? <p className="nx-ad-pre">{r.details.trim()}</p> : null}
          {r.what_doing?.trim() ? <p className="nx-ad-pre"><span className="nx-q">Was doing: </span>{r.what_doing.trim()}</p> : null}
          {!r.details?.trim() && !r.what_doing?.trim() && <p className="nx-q">No words, only the title.</p>}
          <p className="nx-q nx-s12">{[r.reporter_name?.trim() || "Unknown", r.reporter_subteam?.trim()].filter(Boolean).join(", ")}, {dateText(r.created_at, { time: true })}{r.screenshot_path ? "" : ". No screenshot"}</p>
        </div>
      </div>
      <div className="nx-sec nx-actions">
        <Popup label="Status" value={s} why={offline} options={STATUS.map((x) => ({ id: x.id, label: x.label, lead: <StatusMark s={x.id} /> }))} onChange={onSet} />
        <Button icon={IconCopy} onClick={() => void navigator.clipboard?.writeText(asText(r)).then(() => a.note.show({ text: "Copied." })).catch(() => {})}>Copy</Button>
      </div>
      <Section title={`Note for ${r.reporter_name?.trim().split(/\s+/)[0] || "who sent it"}`}>
        <TextArea label="Note" onKeyDown={(e) => { if (e.key !== "Enter" || !(OS === "mac" ? e.metaKey : e.ctrlKey)) return; e.preventDefault(); e.stopPropagation(); if (dirty && !busy && !offline) void save(); }} placeholder="What it is, what was done" rows={3} value={text} onChange={(v) => { setTouched(true); setDraft(v); }} readOnly={busy} />
        {clash !== null && <p className="nx-b5" role="status">Somebody changed this note: {clash.trim() || "it is empty now"}. Save again to replace it.</p>}
        {error && <p className="nx-danger" role="alert">{error}</p>}
        <div className="nx-ad-noteacts"><span className="nx-q nx-s12">They can read it.</span>{dirty && <span className="nx-actions"><Button small onClick={() => { writeDraft(dkey, ""); setTouched(false); base.current = null; setClash(null); setError(null); }}>Discard</Button><Button small busy={busy} why={offline} onClick={() => void save()}>Save note</Button></span>}</div>
      </Section>
      <Section title="About">
        <Facts rows={[
          ["Kind", r.kind === "feature" ? "Idea" : "Problem"],
          ["How bad", SEV[r.severity] ?? (r.severity ? r.severity.charAt(0).toUpperCase() + r.severity.slice(1) : null)],
          ["Where", where(r)], ["Helios", r.app_version], ["On", r.os], ["Email", r.reporter_email],
        ]} />
      </Section>
      {(crumbs.length > 0 || r.last_error) && (
        <section className="nx-sec">
          <details className="nx-ad-log">
            <summary>What Helios saw</summary>
            {r.last_error && <p className="nx-seltext nx-danger nx-ad-wrap">{r.last_error.label}: {r.last_error.message}</p>}
            <ul className="nx-seltext">{crumbs.map((b, i) => <li key={i}><span className="nx-q nx-num">{dateText(b.t, { time: true })}</span> <span className="nx-ad-wrap">{plain(`${b.category}: ${b.message}`)}</span></li>)}</ul>
          </details>
        </section>
      )}
    </Inspector>
  );
}
