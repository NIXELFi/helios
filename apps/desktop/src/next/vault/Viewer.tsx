import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { IconX } from "@tabler/icons-react";
import { Button, Facts, Segmented, ToolButton, dateText, grow, leave, shrink, sizeText, useLayer } from "../kit";
import { CamLink, PartStage, PartView } from "../part3d";
import { useFileProperties } from "../../modules/vault/data/useFileProperties";
import type { VaultFile, Version } from "../../modules/vault/data/types";
import { useBrowser } from "./ctx";
import { noteLine, type FileState } from "./state";
import { factLine } from "./words";
import { usePictureDiff, type PictureDiff } from "./pictureDiff";
import { HERE } from "./VersionStrip";
import { saidProp } from "./FileInspector";
import { rowEl } from "./ListPane";

/** The picture fills the window. Space or Esc goes back; the arrows still walk the list behind. */
export function PartViewer({ file, st, shown, from, onClose }: { file: VaultFile; st: FileState; shown: Version | null; from: DOMRect | null; onClose: () => void }) {
  const b = useBrowser();
  const box = useRef<HTMLDivElement>(null);
  const id = useRef(file.id);
  id.current = file.id;
  useLayer(true, "line", onClose);
  useLayoutEffect(() => {
    const g = grow(from, box.current);
    const el = box.current;
    return () => {
      g.cancel();
      // Whatever closed it: back to the row or tile of what is on it now.
      const to = rowEl(id.current)?.getBoundingClientRect();
      const pane = el?.parentElement?.getBoundingClientRect();
      shrink(el, to && pane && to.bottom > pane.top && to.top < pane.bottom ? to : null);
    };
    // Only when it opens and closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const old = shown && shown.id !== file.latest_version_id ? shown : null;
  return (
    <div ref={box} className="nx-vault-viewer" role="region" aria-label={file.name}>
      <PartStage
        key={file.id}
        path={old ? null : (st.local?.absolutePath ?? null)}
        sha={old ? old.sha256 : (st.local?.sha256 ?? file.latest?.sha256 ?? null)}
        name={file.name}
        height="100%"
        title={
          <>
            <h2 className="nx-h-obj nx-vault-break">{file.name}</h2>
            <p className="nx-q">{old ? `v${old.version_num}, ${dateText(old.created_at)}${old.author_id ? `, ${b.v.nameOf(old.author_id)}` : ""}` : factLine(file, st, b.v.nameOf)}</p>
          </>
        }
      />
      <span className="nx-vault-viewerx"><ToolButton icon={IconX} label="Close" keys="Escape" onClick={onClose} /></span>
    </div>
  );
}

interface Side {
  label: string;
  when: string;
  who: string | null;
  note: string | null;
  size: number | null;
  sha: string | null;
  path: string | null;
  version: Version | null;
}

function sideOf(id: string, file: VaultFile, st: FileState, versions: readonly Version[], nameOf: (id: string) => string): Side | null {
  if (id === HERE) {
    if (!st.local) return null;
    return { label: "Yours", when: st.baseNum !== null ? `edited from v${st.baseNum}` : "on this computer", who: null, note: null, size: st.local.sizeBytes, sha: st.local.sha256, path: st.local.absolutePath, version: null };
  }
  const x = versions.find((y) => y.id === id);
  if (!x) return null;
  const local = st.local && st.local.sha256.toLowerCase() === x.sha256.toLowerCase() ? st.local.absolutePath : null;
  return { label: `v${x.version_num}`, when: dateText(x.created_at, { time: true }), who: x.author_id ? nameOf(x.author_id) : null, note: noteLine(x.comment), size: x.size_bytes, sha: x.sha256, path: local, version: x };
}

type How = "side" | "slider" | "marks";
const HOWS = [
  { id: "side" as const, label: "Side by side" },
  { id: "slider" as const, label: "Slider" },
  { id: "marks" as const, label: "What changed" },
];

/** `0.2 MB larger`, `the same size`, or null when one is not known. Pure. */
export function sizeChange(from: number | null, to: number | null): string | null {
  if (from === null || to === null) return null;
  if (sizeText(from) === sizeText(to)) return "the same size";
  return `${sizeText(Math.abs(to - from))} ${to > from ? "larger" : "smaller"}`;
}

/** `7075-T6, added`, `6061, removed`, `482 g to 476 g`. Pure. */
export function changeText(from: string, to: string): string {
  if (!from) return `${to}, added`;
  if (!to) return `${from}, removed`;
  return `${from} to ${to}`;
}

type Props = readonly { name: string; value: string }[] | null;
/**
 * What differs in the properties. Null unless both sides are known: a side nobody
 * read has no properties, and that is not the same as having lost them. Pure.
 */
export function propChanges(older: Props, newer: Props): { name: string; text: string }[] | null {
  if (!older?.length || !newer?.length) return null;
  const val = (ps: NonNullable<Props>, n: string) => ps.find((p) => p.name === n)?.value ?? "";
  const names = [...new Set([...older, ...newer].map((p) => p.name))];
  return names.flatMap((name) => {
    const a = val(older, name);
    const b = val(newer, name);
    return a === b ? [] : [{ name, text: changeText(a, b) }];
  });
}

/** Both in one frame: wiped across, or with what moved in color. */
function Overlay({ diff, how, older, newer }: { diff: PictureDiff; how: "slider" | "marks"; older: string; newer: string }) {
  const [at, setAt] = useState(50);
  /** The line goes to the pointer, anywhere on the picture. */
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width) setAt(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1000) / 10);
  };
  const wipe = how !== "slider" ? {} : {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as Element).closest(".nx-vault-cmprange")) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag(e);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) drag(e);
    },
  };
  return (
    <div className="nx-stage nx-vault-cmpone">
      <div className="nx-vault-cmpframe" data-wipe={how === "slider" || undefined} {...wipe} style={{ "--at": `${at}%` } as CSSProperties}>
        <img src={how === "marks" ? diff.b : diff.a} alt={how === "marks" ? newer : older} draggable={false} />
        {how === "slider" ? <img className="nx-vault-cmpover" src={diff.b} alt={newer} draggable={false} /> : <img className="nx-vault-cmpmask" src={diff.mask} alt="What changed" draggable={false} />}
        {how === "slider" && <i className="nx-vault-cmpline" aria-hidden />}
      {how === "slider" && (
        // As wide as the picture plus half a knob at each end, so the knob is always under the line.
        <label className="nx-vault-cmprange"><input type="range" min={0} max={100} step="any" value={at} data-t="cmp-range" aria-label={`${older} to ${newer}`} onChange={(e) => setAt(Number(e.target.value))} /><span className="nx-q">{older}</span><span className="nx-q">{newer}</span></label>
      )}
      </div>
    </div>
  );
}

/** Two versions next to each other, and what differs in their properties. */
export function Compare({ file, st, versions, a, b: bid, onClose }: { file: VaultFile; st: FileState; versions: readonly Version[]; a: string; b: string; onClose: () => void }) {
  const br = useBrowser();
  useLayer(true, "line", onClose);
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => close.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    const el = box.current;
    return () => leave(el);
  }, []);
  const newer = sideOf(a, file, st, versions, br.v.nameOf);
  const older = sideOf(bid, file, st, versions, br.v.nameOf);
  const pa = useFileProperties(newer?.version ?? null, newer?.path ?? null, file.name);
  const pb = useFileProperties(older?.version ?? null, older?.path ?? null, file.name);
  const link = useMemo(() => new CamLink(), [a, bid]); // eslint-disable-line react-hooks/exhaustive-deps
  const diff = usePictureDiff(older, newer, file.name, "full");
  const [how, setHow] = useState<How>("side");
  if (!newer || !older) return null;
  const said = (ps: typeof pa.props) => ps?.map(saidProp) ?? null;
  const known = { older: older.version ? said(pb.props) : null, newer: newer.version ? said(pa.props) : null };
  const changes = propChanges(known.older, known.newer);
  const lone = changes ? null : known.older?.length ? { label: older.label, props: known.older } : known.newer?.length ? { label: newer.label, props: known.newer } : null;
  const unread = [older, newer].filter((s, i) => s.version && !(i === 0 ? pb : pa).loading && !(i === 0 ? known.older : known.newer)?.length).map((s) => s.label);
  const same = !!older.sha && !!newer.sha && older.sha.toLowerCase() === newer.sha.toLowerCase();
  const size = sizeChange(older.size, newer.size);
  const view: How = diff && !diff.same ? how : "side";
  const words = same ? "The same file."
    : diff ? (diff.same ? `No visible change${size ? `, ${size}` : ""}.` : `${diff.share > 0.4 ? "Most of the picture is different" : view === "marks" ? "The picture is different where it is marked" : "The picture is different"}${size ? `, ${size}` : ""}.`)
    : size ? `${size[0]!.toUpperCase()}${size.slice(1)}.` : "";
  const noPic = !diff && !same ? "One of them has no picture on this computer, so Helios cannot mark what changed." : null;
  return (
    <div ref={box} className="nx-vault-viewer nx-vault-compare" role="region" aria-label={`Compare ${older.label} with ${newer.label}`}>
      <header>
        <h2 className="nx-h-pane nx-cut">{file.name}</h2>
        {diff && !diff.same && <Segmented label="How to compare" value={view} onChange={setHow} items={HOWS} />}
        <Button ref={close} onClick={onClose}>Done</Button>
      </header>
      {words && <p className="nx-vault-cmpsay" role="status"><span className="nx-b5">{words}</span></p>}
      <div className="nx-vault-cmp" data-how={view}>
        {view !== "side" && diff && <Overlay diff={diff} how={view} older={older.label} newer={newer.label} />}
        {[older, newer].map((s, i) => (
          <section key={i} aria-label={s.label}>
            {view === "side" && <div className="nx-stage nx-vault-cmpstage"><PartView path={s.path} sha={s.sha} name={file.name} wheel="focus" link={link} rest={false} /></div>}
            <div className="nx-vault-cmptext">
              <span className="nx-b6">{s.label}</span> <span className="nx-q">{[s.when, s.who].filter(Boolean).join(", ")}</span>
              <p className="nx-cut">{s.note ?? (s.version ? <span className="nx-q">No note</span> : <span className="nx-q">Not in the vault</span>)}</p>
            </div>
          </section>
        ))}
      </div>
      <div className="nx-vault-cmpfacts nx-scroll">
        <Facts
          rows={[
            ["Size", older.size === null || newer.size === null ? null : sizeText(older.size) === sizeText(newer.size) ? sizeText(newer.size) : `${sizeText(older.size)} to ${sizeText(newer.size)}`],
            ...(changes ?? []).map((c) => [c.name, c.text] as const),
            ...(lone?.props ?? []).map((p) => [p.name, `${p.value || "empty"}, in ${lone!.label}`] as const),
          ]}
        />
        {changes && !changes.length && <p className="nx-q">The recorded properties are the same.</p>}
        {newer.version && older.version && unread.length > 0 && <p className="nx-q">{unread.length === 2 ? "No properties were recorded for these versions." : `No properties are known for ${unread[0]}, so they cannot be compared.`}</p>}
        {(!newer.version || !older.version) && <p className="nx-q">Helios does not read the properties of a copy that is not checked in, so they are not compared.</p>}
        {noPic && <p className="nx-q nx-s12">{noPic}</p>}
      </div>
    </div>
  );
}
