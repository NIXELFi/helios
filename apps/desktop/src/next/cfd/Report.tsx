/* The engineering report: choose the results, then print or save it. */
import { useEffect, useMemo, useState } from "react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { buildMasterReportHtml } from "../../modules/cfd/lib/export/masterReport";
import { printHtml } from "../../modules/cfd/lib/export/printReport";
import { fileTimestamp, saveTextFile } from "../../modules/cfd/lib/export/io";
import { basename } from "../../modules/cfd/lib/cfdPath";
import type { Study } from "../../modules/cfd/state/types";
import { Button, Checkbox, Command, Sheet, buttonOrder, dateText, plural } from "../kit";
import { useHub } from "./hub";
import { designName, runNumbers } from "./model/runs";

const EVENT = "helios-cfd-report";
/** Null is everything. */
export const openReport = (ids: string[] | null): void => void window.dispatchEvent(new CustomEvent(EVENT, { detail: ids }));

export function ReportHost() {
  const [ask, setAsk] = useState<{ ids: string[] | null } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setAsk({ ids: (e as CustomEvent<string[] | null>).detail });
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return ask ? <ReportSheet ids={ask.ids} onClose={() => setAsk(null)} /> : null;
}

function ReportSheet({ ids, onClose }: { ids: string[] | null; onClose: () => void }) {
  const hub = useHub();
  const cfd = useCfd();
  const all = useMemo(() => [...hub.studies].sort((a, b) => b.startedAt - a.startedAt), [hub.studies]);
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(ids ?? all.map((s) => s.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const numbers = useMemo(() => new Map(hub.designs.flatMap((d) => [...runNumbers(d.runs)])), [hub.designs]);
  const label = (s: Study) => s.name ?? (s.kind === "optimization" ? `Study of ${plural(s.params.tunables.length, "input")}` : `Run ${numbers.get(s.id)}`);
  const html = () => buildMasterReportHtml({ generatedAt: new Date().toISOString(), studies: cfd.state.studies, vehicleConfig: cfd.state.vehicleConfig, referenceBaseline: cfd.state.referenceBaseline, only: on.size === all.length ? undefined : [...on] });
  const go = async (how: "print" | "save") => {
    setBusy(true);
    setError(null);
    try {
      if (how === "print") await printHtml(html());
      else {
        const p = await saveTextFile(`helios-cfd-report-${fileTimestamp()}`, "html", html());
        if (!p) return;
        hub.note.show({ text: `Saved ${basename(p)}` });
      }
      onClose();
    } catch (e) {
      setError(how === "print" ? "Printing did not open. Save it as a page and print that." : `Not saved. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const why = on.size ? null : "Choose at least one";
  return (
    <Sheet
      title="Report"
      onClose={onClose}
      width={520}
      actions={
        <>
          <Command onClick={() => setOn(on.size === all.length ? new Set() : new Set(all.map((s) => s.id)))}>{on.size === all.length ? "None" : "All"}</Command>
          <span className="nx-cf-sp" />
          {buttonOrder(<Button key="p" kind="filled" why={why} busy={busy} onClick={() => void go("print")}>Print...</Button>, <Button key="c" onClick={onClose}>Cancel</Button>)}
          <Button why={why} busy={busy} onClick={() => void go("save")}>Save as a page...</Button>
        </>
      }
    >
      <p className="nx-q">Peaks, curves, events and the comparison of {on.size === all.length ? "everything" : plural(on.size, "result")}. Print it to PDF.</p>
      <div className="nx-cf-replist">
        {all.map((s) => (
          <Checkbox key={s.id} checked={on.has(s.id)} onChange={(v) => { const n = new Set(on); if (v) n.add(s.id); else n.delete(s.id); setOn(n); }}>
            <span className="nx-cf-reprow"><span className="nx-cut">{label(s)}</span><span className="nx-q nx-cut">{designName(s.configPath)}, {dateText(s.startedAt, { time: true })}</span></span>
          </Checkbox>
        ))}
      </div>
      {error && <p className="nx-danger" role="alert">{error}</p>}
    </Sheet>
  );
}
