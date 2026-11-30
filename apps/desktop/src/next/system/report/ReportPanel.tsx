import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { IconChevronRight, IconPhoto } from "@tabler/icons-react";
import { Button, Command, Icon, Segmented, TextArea, TextField, announce, buttonOrder, cx, keyText, plural, timeText } from "../../kit";
import { placeLabel, useBusy, useShell, type SlotProps } from "../../shell";
import { SEVERITIES, DEFAULT_SEVERITY, SHOT_TYPES, shotProblem, snapshotDiagnostics } from "../../../shell/report/reportForm";
import { useSubmitReport } from "../../../shell/report/useSubmitReport";
import type { ReportKind } from "../../../shell/report/types";
import { Panel, PanelClose } from "../Panel";
import { authWords, severityWord } from "../words";
import { drawMarks, hasDraft, keepDraft, readDraft, titleFrom, type Rect, type ReportDraftState } from "./draft";
import "../system.css";

/** Report a problem. What is typed stays if the panel is closed; what is sent is shown first. */
export function ReportPanel({ s, onClose }: SlotProps) {
  const { openHelp } = useShell();
  const me = s.user?.id ?? null;
  const [d, setD] = useState<ReportDraftState>(() => readDraft(s.reportKind ?? "bug", me));
  const set = (p: Partial<ReportDraftState>) =>
    setD((was) => {
      const now = { ...was, ...p };
      keepDraft(now, me);
      return now;
    });
  const [diag] = useState(() => snapshotDiagnostics(s.active === "today" ? "today" : s.active, s.appVersion));
  const [sent, setSent] = useState(false);
  const [sends, setSends] = useState(false);
  const [shotError, setShotError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { submit, submitting, error } = useSubmitReport();
  useBusy("report", submitting ? "A report is being sent" : !sent && hasDraft(d) ? "A report is half written" : null);
  const file = useRef<HTMLInputElement>(null);
  const out = !s.user;
  const title = titleFrom(d.text);
  const why = out ? "Sign in to send it" : !title ? "Say what happened first" : null;

  const pick = (f: Blob | null | undefined) => {
    if (!f) return;
    const bad = shotProblem(f);
    if (bad) {
      setShotError(bad === "type" ? "A picture is a PNG, JPEG, WebP or GIF." : "That picture is over 10 MB.");
      return;
    }
    setShotError(null);
    set({ shot: f, marks: [] });
  };
  const onPaste = (e: ClipboardEvent) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
    if (!f) return;
    e.preventDefault();
    pick(f);
  };
  const onDrop = (e: DragEvent) => {
    const f = e.dataTransfer.files[0];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    pick(f);
  };
  const send = async () => {
    if (why || submitting) return;
    const shot = d.shot ? await drawMarks(d.shot, d.marks).catch(() => d.shot) : null;
    // One box for the words; the server keeps a title, what led up to it, and the rest.
    const details = d.text.trim() !== title ? d.text : "";
    const ok = await submit({ kind: d.kind, severity: d.severity, title, what_doing: d.doing, details }, { ...diag, module: diag.module === "today" ? "pm" : diag.module }, shot);
    if (!ok) return;
    keepDraft(null, me);
    setSent(true);
    announce("Report sent.");
  };
  const copy = () => {
    const lines = [`${d.kind === "bug" ? "Problem" : "Missing"}: ${title || "(no title)"}`, `Severity: ${severityWord(d.severity)}`, d.text && `\n${d.text}`, d.doing && `\nWhat led up to it: ${d.doing}`, `\nHelios ${diag.app_version}, ${diag.os}, ${diag.module}`, diag.last_error && `Last error: ${diag.last_error.message}`, ...diag.breadcrumbs.map((b) => `${b.t.slice(11, 19)} ${b.category}: ${b.message}`)].filter(Boolean);
    void navigator.clipboard.writeText(lines.join("\n")).then(() => setCopied(true)).catch(() => setCopied(false));
  };

  if (sent)
    return (
      <Panel label="Report sent" size="small" onClose={onClose}>
        <div className="nx-sys-form" role="status">
          <h2 className="nx-h-pane">Sent</h2>
          <p className="nx-q">You can follow it under My reports in Help. What was done about it is written there.</p>
          <div className="nx-acts">
            {buttonOrder(
              <Button key="ok" kind="filled" data-autofocus onClick={onClose}>Done</Button>,
              <Button key="my" onClick={() => { onClose(); openHelp("my-reports"); }}>My reports</Button>,
            )}
          </div>
        </div>
      </Panel>
    );

  const sev = SEVERITIES[d.kind];
  return (
    <Panel label="Report a problem" size="card" onClose={onClose} hold={submitting ? "It is being sent" : null} className="nx-sys-report">
      <div
        className="nx-sys-reportbody"
        onPaste={onPaste}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
          e.preventDefault();
          void send();
        }}
      >
        {d.shot ? (
          <Shot shot={d.shot} marks={d.marks} onMarks={(marks) => set({ marks })} onRemove={() => { setShotError(null); set({ shot: null, marks: [] }); }} />
        ) : (
          <button type="button" className="nx-stage nx-sys-noshot" onClick={() => file.current?.click()}>
            <Icon as={IconPhoto} size={24} stroke={1.5} />
            <span className="nx-b5">Add a picture</span>
            <span className="nx-q nx-s12">Choose one, drop it here, or paste it with {keyText("Mod+V")}.</span>
          </button>
        )}
        <input ref={file} type="file" accept={SHOT_TYPES.join(",")} hidden aria-label="Picture" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="nx-sys-reportform nx-scroll">
          {shotError && <p className="nx-danger" role="alert">{shotError}</p>}
          <div className="nx-sys-reporthead">
            <h2 className="nx-h-pane">{d.kind === "bug" ? "Report a problem" : "Ask for something"}</h2>
            <Segmented<ReportKind> label="Kind" value={d.kind} onChange={(kind) => set({ kind, severity: DEFAULT_SEVERITY[kind] })} items={[{ id: "bug", label: "Wrong" }, { id: "feature", label: "Missing" }]} />
          </div>
          {out && (
            <div className="nx-sys-trouble">
              <span>Reports are sent with your account. Sign in first, or copy this and send it yourself. What you typed is kept.</span>
              <Button small onClick={() => { onClose(); s.setAuthModalOpen(true); }}>Sign in</Button>
            </div>
          )}
          <TextArea label={d.kind === "bug" ? "What happened?" : "What is missing?"} placeholder={d.kind === "bug" ? "What happened?" : "What is missing?"} rows={4} maxRows={12} value={d.text} onChange={(text) => set({ text })} data-autofocus readOnly={submitting} />
          <TextField value={d.doing} onChange={(doing) => set({ doing })} label="What led up to it" placeholder={`What led up to it, in ${placeLabel(diag.module)}`} readOnly={submitting} />
          <div className="nx-sys-reportrow">
            <Segmented label="How bad" value={d.severity} onChange={(severity) => set({ severity })} items={sev.map((x) => ({ id: x, label: severityWord(x) }))} />
          </div>
          <div>
            <button type="button" className="nx-sys-upmore" aria-expanded={sends} onClick={() => setSends(!sends)}>
              <span className={cx("nx-twist", sends && "nx-sys-open")}><Icon as={IconChevronRight} size={12} /></span>
              What it sends
            </button>
            {sends && (
              <div className="nx-sys-sends nx-scroll nx-s12 nx-seltext">
                {title && <p>Title: {title}</p>}
                <p>{s.userLabel ? `${s.userLabel}${s.userSubteamLabel ? `, ${s.userSubteamLabel}` : ""}, ${s.user?.email ?? ""}.` : ""}</p>
                <p>Helios {diag.app_version}, {diag.os}, {placeLabel(diag.module)}.</p>
                {diag.last_error && <p>Last error: {diag.last_error.message}</p>}
                <p>{diag.breadcrumbs.length ? `Your last ${plural(diag.breadcrumbs.length, "step")}:` : "No steps recorded."}</p>
                <ul>{diag.breadcrumbs.map((b, i) => <li key={i}><span className="nx-q nx-num">{timeText(b.t)}</span> {b.message}</li>)}</ul>
              </div>
            )}
          </div>
          {error && <Failed text={error} />}
        </div>
      </div>
      <div className="nx-sys-reportacts nx-acts">
        <span className="nx-sp"><Command onClick={copy}>{copied ? "Copied" : "Copy it instead"}</Command></span>
        {buttonOrder(
          <Button key="send" busy={submitting} why={why} keys="Mod+Enter" onClick={() => void send()}>Send report</Button>,
          <Button key="no" why={submitting ? "It is being sent" : null} onClick={onClose}>Close</Button>,
        )}
      </div>
      {why && hasDraft(d) && !out && <p className="nx-q nx-s12 nx-sys-why">{why}.</p>}
      <PanelClose onClose={onClose} why={submitting ? "It is being sent" : null} />
    </Panel>
  );
}

function Failed({ text }: { text: string }) {
  const w = authWords(text);
  return (
    <div className="nx-danger" role="alert">
      {w.away ? "It did not go: the Helios server does not answer. Nothing is lost, send it again later." : `It did not go: ${text}`}
    </div>
  );
}

/** The picture, with the parts that matter marked by dragging on it. */
function Shot({ shot, marks, onMarks, onRemove }: { shot: Blob; marks: readonly Rect[]; onMarks: (m: Rect[]) => void; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(shot), [shot]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; rect: Rect } | null>(null);
  const at = (e: RPointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  return (
    <div className="nx-stage nx-onstage nx-sys-shot">
      <div
        ref={box}
        className="nx-sys-shotbox"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = at(e);
          setDrag({ ...p, rect: { ...p, w: 0, h: 0 } });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = at(e);
          setDrag({ ...drag, rect: { x: Math.min(p.x, drag.x), y: Math.min(p.y, drag.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) } });
        }}
        onPointerUp={() => {
          if (drag && drag.rect.w > 0.01 && drag.rect.h > 0.01) onMarks([...marks, drag.rect]);
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <img src={url} alt="The picture you send" draggable={false} />
        {[...marks, ...(drag ? [drag.rect] : [])].map((m, i) => <i key={i} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />)}
      </div>
      <div className="nx-sys-shottools">
        {marks.length === 0 && <span className="nx-q nx-s12">Drag on it to mark a part</span>}
        {marks.length > 0 && <Button small onClick={() => onMarks(marks.slice(0, -1))}>Undo mark</Button>}
        <Button small onClick={onRemove}>Remove</Button>
      </div>
    </div>
  );
}
