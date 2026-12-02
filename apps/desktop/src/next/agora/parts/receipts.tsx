import { useEffect, useRef, useState } from "react";
import { IconFileTypePdf, IconPaperclip, IconPhoto, IconX } from "@tabler/icons-react";
import type { SupabaseClient } from "@helios/auth";
import { Button, Command, Icon, ToolButton, cx, sizeText } from "../../kit";
import { RECEIPT_MAX_BYTES, RECEIPT_TYPES, documentUrl, openExternal, receiptUrl, type Receipt } from "../../../modules/purchasing/finance/api";
import { errText, say } from "../act";
import { Slip, type SlipData } from "./bits";

/** Links last a few minutes, so they are asked for again when they are old. */
const urls = new Map<string, { url: string; at: number }>();
const FRESH = 240_000;
function useUrl(key: string | null, get: () => Promise<string>): { url: string | null; error: boolean } {
  const [s, set] = useState<{ key: string; url: string | null; error: boolean }>({ key: "", url: null, error: false });
  useEffect(() => {
    if (!key) return;
    const c = urls.get(key);
    if (c && Date.now() - c.at < FRESH) { set({ key, url: c.url, error: false }); return; }
    let on = true;
    get().then((url) => { urls.set(key, { url, at: Date.now() }); if (on) set({ key, url, error: false }); }, () => on && set({ key, url: null, error: true }));
    return () => { on = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return s.key === key ? s : { url: null, error: false };
}
const isPicture = (type: string) => type.startsWith("image/") && !type.includes("hei");

/** The receipt itself when it is a picture, otherwise the slip of what was asked. */
export function ReceiptStage({ client, receipts, slip }: { client: SupabaseClient; receipts: readonly Receipt[]; slip: SlipData }) {
  const pic = receipts.find((r) => isPicture(r.content_type)) ?? null;
  const { url } = useUrl(pic ? `r:${pic.object_path}` : null, () => receiptUrl(client, pic!));
  const [bad, setBad] = useState<string | null>(null);
  if (pic && url && bad !== url) return <button type="button" className="nx-ag-recpic" aria-label={`Open ${pic.file_name}`} onClick={() => openReceipt(client, pic)}><img src={url} alt={`Receipt, ${pic.file_name}`} onError={() => setBad(url)} /></button>;
  return <Slip d={slip} />;
}
export const openReceipt = (client: SupabaseClient, r: Receipt): void => { receiptUrl(client, r).then(openExternal, (e: unknown) => say(errText(e), "error")); };
export const openDocument = (client: SupabaseClient, path: string): void => { documentUrl(client, path).then(openExternal, (e: unknown) => say(errText(e), "error")); };

export function ReceiptRows({ client, receipts, onRemove, off }: { client: SupabaseClient; receipts: readonly Receipt[]; onRemove?: (r: Receipt) => void; off?: string | null }) {
  if (!receipts.length) return <p className="nx-q">No receipt attached.</p>;
  return (
    <ul className="nx-ag-recs">
      {receipts.map((r) => (
        <li key={r.id}>
          <button type="button" className="nx-ag-rec" onClick={() => openReceipt(client, r)} data-tip="Open"><Icon as={r.content_type === "application/pdf" ? IconFileTypePdf : IconPhoto} /><span className="nx-cut">{r.file_name}</span><span className="nx-q nx-s12">{sizeText(r.size_bytes)}</span></button>
          {onRemove && <ToolButton icon={IconX} size={14} label={`Remove ${r.file_name}...`} why={off} onClick={() => onRemove(r)} />}
        </li>
      ))}
    </ul>
  );
}

/** Photos or PDFs, 10 MB each. What is not one is named, not dropped in silence. */
export function FilePick({ files, setFiles, label = "Receipt", types = RECEIPT_TYPES, compact }: { files: File[]; setFiles: (f: File[]) => void; label?: string; types?: string[]; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const add = (list: FileList | null) => {
    if (!list) return;
    const ok: File[] = [], no: string[] = [];
    for (const f of Array.from(list)) {
      if (!types.includes(f.type)) no.push(`${f.name} is not a photo or a PDF`);
      else if (f.size > RECEIPT_MAX_BYTES) no.push(`${f.name} is over 10 MB`);
      else ok.push(f);
    }
    setBad(no.length ? `${no.join(". ")}.` : null);
    if (ok.length) setFiles([...files, ...ok]);
  };
  return (
    <div className={cx("nx-ag-fp", over && "nx-on", compact && "nx-compact")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); add(e.dataTransfer.files); }}>
      <div className="nx-ag-fpb"><Button small={compact} icon={IconPaperclip} onClick={() => input.current?.click()}>{compact ? "Add a receipt..." : `Attach ${label.toLowerCase()}...`}</Button>{!compact && <span className="nx-q nx-s12">or drop it here</span>}</div>
      <input ref={input} type="file" multiple hidden accept={types.join(",")} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      {bad && <p className="nx-danger nx-s12" role="alert">{bad}</p>}
      {files.length > 0 && <ul className="nx-ag-recs">{files.map((f, k) => <li key={k}><span className="nx-ag-rec"><Icon as={f.type === "application/pdf" ? IconFileTypePdf : IconPhoto} /><span className="nx-cut">{f.name}</span><span className="nx-q nx-s12">{sizeText(f.size)}</span></span><Command aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== k))}>Remove</Command></li>)}</ul>}
    </div>
  );
}
