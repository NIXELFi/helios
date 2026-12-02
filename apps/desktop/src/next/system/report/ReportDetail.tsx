import { useEffect, useState, type ReactNode } from "react";
import { IconBug, IconBulb, IconPhotoOff } from "@tabler/icons-react";
import { useHeliosAuth } from "../../../auth/AuthShell";
import { REPORT_BUCKET } from "../../../shell/report/useSubmitReport";
import type { ReportRow } from "../../../shell/report/types";
import { Facts, Face, Icon, Quote, cx, dateText, timeText } from "../../kit";
import { placeLabel } from "../../shell";
import { STATUS_WORDS, severityWord } from "../words";

export const kindIcon = (k: ReportRow["kind"]) => (k === "bug" ? IconBug : IconBulb);

/** A link to the picture that works for five minutes; asked for again when the report is opened again. */
function useShot(path: string | null): { url: string | null; failed: boolean } {
  const { client } = useHeliosAuth();
  const [st, set] = useState<{ path: string | null; url: string | null; failed: boolean }>({ path: null, url: null, failed: false });
  useEffect(() => {
    if (!path || !client) return;
    let live = true;
    set({ path, url: null, failed: false });
    client.storage
      .from(REPORT_BUCKET)
      .createSignedUrl(path, 300)
      .then((r: { data?: { signedUrl?: string } | null }) => live && set({ path, url: r?.data?.signedUrl ?? null, failed: !r?.data?.signedUrl }))
      .catch(() => live && set({ path, url: null, failed: true }));
    return () => {
      live = false;
    };
  }, [path, client]);
  return st.path === path ? st : { url: null, failed: false };
}

/** Sent, looked at, fixed: where a report is. */
export function ReportSteps({ status }: { status: ReportRow["status"] }) {
  const at = status === "fixed" ? 2 : status === "triaged" ? 1 : 0;
  return (
    <ol className="nx-sys-track" aria-label={`Status: ${STATUS_WORDS[status]}`}>
      {(["new", "triaged", "fixed"] as const).map((k, i) => (
        <li key={k} className={cx(i <= at && "nx-on")} aria-current={i === at ? "step" : undefined}><i aria-hidden />{STATUS_WORDS[k]}</li>
      ))}
    </ol>
  );
}

export function ReportDetail({ r, mine, note, tools }: { r: ReportRow; mine?: boolean; note?: ReactNode; tools?: ReactNode }) {
  const shot = useShot(r.screenshot_path);
  const who = r.reporter_name?.trim() || "Unknown";
  return (
    <div className="nx-sys-rd">
      {r.screenshot_path && (
        <div className="nx-stage nx-sys-rdshot">
          {shot.url ? <img src={shot.url} alt="Picture sent with the report" draggable={false} /> : shot.failed ? <span className="nx-q"><Icon as={IconPhotoOff} /> The picture cannot be read.</span> : <span className="nx-q">Reading the picture</span>}
        </div>
      )}
      <div className="nx-sys-rdbody">
        <h2 className="nx-h-obj nx-seltext">{r.title}</h2>
        <ReportSteps status={r.status} />
        {!mine && <Quote face={<Face name={who} size={24} />} text={[r.what_doing, r.details].filter(Boolean).join("\n\n") || "No more words."} who={[who, r.reporter_subteam].filter(Boolean).join(", ")} when={dateText(r.created_at, { time: true })} />}
        {mine && (r.what_doing || r.details) && <p className="nx-seltext nx-sys-pre">{[r.what_doing, r.details].filter(Boolean).join("\n\n")}</p>}
        {note ?? (r.admin_note && <div className="nx-sys-answer"><div className="nx-b6">What was done</div><p className="nx-seltext nx-sys-pre">{r.admin_note}</p></div>)}
        {tools}
        <Facts
          rows={[
            ["Kind", r.kind === "bug" ? "Wrong" : "Missing"],
            ["How bad", severityWord(r.severity)],
            ["Where", r.module ? placeLabel(r.module) : null],
            ["Helios", r.app_version],
            ["System", r.os],
            !mine && ["Email", r.reporter_email],
            mine && ["Sent", dateText(r.created_at, { time: true })],
            ["Last error", r.last_error?.message],
          ]}
        />
        {!mine && r.breadcrumbs?.length > 0 && (
          <details className="nx-sys-crumbs">
            <summary>{`Last ${r.breadcrumbs.length} steps`}</summary>
            <ul className="nx-s12 nx-seltext">{r.breadcrumbs.map((b, i) => <li key={i}><span className="nx-q nx-num">{timeText(b.t)}</span> {b.message}</li>)}</ul>
          </details>
        )}
      </div>
    </div>
  );
}
