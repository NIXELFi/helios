import { useEffect, useMemo, useRef, useState } from "react";
import type { ReportRow } from "../../../shell/report/types";
import { useReports } from "../../../shell/report/useReports";
import { Button, ConfirmDialog, Empty, ErrorBlock, Icon, LoadingRows, NoteBar, Segmented, TextArea, cx, dateText, useDraft, useNote } from "../../kit";
import { useBusy, type SlotProps } from "../../shell";
import { Panel, PanelClose } from "../Panel";
import { STATUS_WORDS, severityWord } from "../words";
import { ReportDetail, kindIcon } from "./ReportDetail";
import "../system.css";

type Filter = "open" | "new" | "triaged" | "fixed" | "all";
const keep = (f: Filter, r: ReportRow) => (f === "all" ? true : f === "open" ? r.status !== "fixed" : r.status === f);

/** What people reported, for those who sort it. The server decides who sees any of it. */
export function ReportsPanel({ onClose }: SlotProps) {
  const q = useReports();
  const [filter, setFilter] = useState<Filter>("open");
  const [id, setId] = useState<string | null>(null);
  const [gone, setGone] = useState<ReportRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const note = useNote();
  const rows = useMemo(() => q.reports.filter((r) => keep(filter, r)), [q.reports, filter]);
  const row = rows.find((r) => r.id === id) ?? q.reports.find((r) => r.id === id) ?? null;
  const n = (f: Filter) => q.reports.filter((r) => keep(f, r)).length;

  const setStatus = async (r: ReportRow, status: ReportRow["status"], undo = true) => {
    const was = r.status;
    const failed = await q.update(r.id, { status });
    if (failed) return note.show({ text: `The status is as it was. ${failed}`, tone: "error" });
    if (undo) note.show({ text: `${STATUS_WORDS[status]}: ${r.title}. ${r.reporter_name ?? "The sender"} sees it.`, action: { label: "Undo", run: () => void setStatus({ ...r, status }, was, false) } });
  };
  return (
    <Panel label="Reports from people" onClose={onClose} className="nx-sys-reports">
      <div className="nx-sys-rlist">
        <div className="nx-sys-rhead">
          <h2 className="nx-h-pane">Reports</h2>
          {q.loadedAt && <span className="nx-q">{n("open")} open</span>}
        </div>
        <Segmented<Filter> label="Which" value={filter} onChange={setFilter} items={[{ id: "open", label: "Open" }, { id: "new", label: "New" }, { id: "triaged", label: "Looked at" }, { id: "fixed", label: "Fixed" }, { id: "all", label: "All" }]} />
        <div className="nx-sys-rrows nx-scroll" role="listbox" aria-label="Reports">
          {!q.loadedAt && q.error && <ErrorBlock detail={q.error} onRetry={() => void q.refetch()} busy={q.loading}>The reports did not load.</ErrorBlock>}
          {!q.loadedAt && !q.error && <LoadingRows rows={6} rowHeight={44} />}
          {q.loadedAt && rows.length === 0 && <Empty>{q.reports.length === 0 ? "No reports." : "None here."}</Empty>}
          {rows.map((r, i) => <ReportRowButton key={r.id} r={r} on={r.id === row?.id} first={i === 0 && !row} onPick={() => setId(r.id)} />)}
        </div>
        {q.loadedAt && q.error && <p className="nx-danger nx-s12 nx-sys-rerr" role="alert">{q.error}</p>}
      </div>
      <div className="nx-sys-main">
        <PanelClose onClose={onClose} />
        <div className="nx-sys-page nx-scroll">
          {row ? (
            <ReportDetail
              key={row.id}
              r={row}
              note={<Answer key={row.id} r={row} onSave={(t) => q.update(row.id, { admin_note: t.trim() || null })} />}
              tools={
                <div className="nx-sys-rtools">
                  <Segmented<ReportRow["status"]> label="Status" value={row.status} onChange={(st) => void setStatus(row, st)} items={(["new", "triaged", "fixed"] as const).map((k) => ({ id: k, label: STATUS_WORDS[k] }))} />
                  <Button small className="nx-danger" onClick={() => setGone(row)}>Delete...</Button>
                </div>
              }
            />
          ) : (
            <Empty>{q.loadedAt ? (rows.length ? "Choose one." : "Nothing to read.") : ""}</Empty>
          )}
        </div>
        <NoteBar note={note.note} onClear={note.clear} />
      </div>
      {gone && (
        <ConfirmDialog
          title="Delete this report?"
          confirm="Delete"
          destructive
          busy={deleting}
          error={q.error}
          onClose={() => setGone(null)}
          onConfirm={() => {
            setDeleting(true);
            void q.remove(gone.id, gone.screenshot_path).then((ok) => {
              setDeleting(false);
              if (ok) setGone(null);
            });
          }}
        >
          {gone.title}{gone.screenshot_path ? ", with its picture" : ""}. It goes for everyone, {gone.reporter_name ?? "the sender"} too, and cannot come back.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

export function ReportRowButton({ r, on, first, onPick, mine }: { r: ReportRow; on: boolean; first: boolean; onPick: () => void; mine?: boolean }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={on}
      tabIndex={on || first ? 0 : -1}
      className={cx("nx-sys-rrow", on && "nx-on")}
      onClick={onPick}
      onKeyDown={(e) => {
        const d = e.key === "ArrowDown" ? "nextElementSibling" : e.key === "ArrowUp" ? "previousElementSibling" : null;
        if (!d) return;
        e.preventDefault();
        const n = e.currentTarget[d] as HTMLElement | null;
        n?.focus();
        n?.click();
      }}
    >
      <Icon as={kindIcon(r.kind)} />
      <span>
        <span className="nx-cut nx-block">{r.title}</span>
        <span className="nx-q nx-s12 nx-cut nx-block">{[mine ? null : r.reporter_name, dateText(r.created_at), r.status === "new" && !mine ? severityWord(r.severity) : STATUS_WORDS[r.status]].filter(Boolean).join(", ")}</span>
      </span>
    </button>
  );
}

/** What was done. The sender reads it, so it is saved by hand and says so. */
function Answer({ r, onSave }: { r: ReportRow; onSave: (t: string) => Promise<string | null> }) {
  const [draft, setDraft] = useDraft(`report-note:${r.id}`);
  const saved = r.admin_note ?? "";
  const [text, setText] = useState(draft || saved);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const dirty = text.trim() !== saved.trim();
  // Somebody else answered: show theirs, unless something was typed here.
  const before = useRef(saved);
  useEffect(() => {
    const was = before.current;
    before.current = saved;
    if (was !== saved) setText((t) => (t.trim() === was.trim() ? saved : t));
  }, [saved]);
  useBusy(`report-note:${r.id}`, busy ? "A note on a report is being saved" : null);
  useEffect(() => {
    setDraft(dirty ? text : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, dirty]);
  return (
    <div className="nx-sys-answer">
      <div className="nx-b6">What was done</div>
      <TextArea label="What was done" placeholder={`${r.reporter_name ?? "The sender"} reads this`} rows={2} maxRows={8} value={text} onChange={(v) => { setText(v); setFailed(null); }} readOnly={busy} />
      {failed && <p className="nx-danger nx-s12" role="alert">It was not saved, and your words are kept. {failed}</p>}
      {dirty && (
        <div className="nx-acts">
          <Button small onClick={() => setText(saved)}>Put back</Button>
          <Button small busy={busy} onClick={() => { setBusy(true); void onSave(text).then((why) => { setBusy(false); setFailed(why); }); }}>{`Save, ${r.reporter_name?.split(" ")[0] ?? "the sender"} sees it`}</Button>
        </div>
      )}
    </div>
  );
}
