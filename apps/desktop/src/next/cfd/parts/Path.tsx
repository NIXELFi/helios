/* The gas path on a stage: drawn to scale, its dimensions over it, each one typed over where it stands. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, cx, tokens, useCanvas, useSize } from "../../kit";
import { IconAlertCircle } from "@tabler/icons-react";
import { FIELDS, pipeFields, readTyped, setPipes, type Field, type Raw } from "../model/fields";
import { gasPath, type Dim, type GasPath, type SegId } from "../model/gaspath";
import { setAt } from "../../../modules/cfd/editor/lib/path-helpers";
import { boxes, drawPath, layout, type Box, type PathOptions } from "./draw";

export const isDark = (): boolean => document.documentElement.getAttribute("data-theme") === "dark" || !!document.querySelector('[data-theme="dark"]');

export function usePathCanvas(path: GasPath | null, opts: { ref?: GasPath | null; others?: readonly GasPath[]; hot?: SegId | null; mini?: boolean; room?: number; padL?: number; padR?: number; cw?: number; dims?: number | null; ky?: number; y?: (h: number) => number; field?: PathOptions["field"]; cylinder?: PathOptions["cylinder"]; deps?: readonly unknown[] }) {
  return useCanvas(
    (g, w, h) => {
      if (!path) return;
      // A picture fits the whole engine: the plenum over the line, the cylinder under it.
      const ky = opts.mini && opts.ky === undefined ? Math.min(1.04, (h - 10) / 186) : opts.ky;
      const L = layout([path, ...(opts.ref ? [opts.ref] : []), ...(opts.others ?? [])], w, h, { room: opts.room, padL: opts.padL, padR: opts.padR, cw: opts.mini ? Math.max(14, 46 * (ky ?? 1)) : opts.cw, ky, y: opts.mini ? 5 + 64 * (ky ?? 1) : opts.y?.(h) });
      const t = tokens(g.canvas, ["ink", "ring", "glyph"]);
      drawPath(g, path, L, { dark: isDark(), ...t, ref: opts.ref, hot: opts.hot, mini: opts.mini, dims: opts.dims ?? null, field: opts.field, cylinder: opts.cylinder });
    },
    [path, opts.ref, opts.hot, opts.mini, opts.room, opts.padL, opts.padR, opts.cw, opts.dims, opts.field, opts.cylinder, ...(opts.deps ?? [])],
  );
}

/** A design as a picture, for tiles and tables. */
export function PathPicture({ raw, others, room = 20, cw = 26, padL = 26, padR = 26, ky, className }: { raw: Raw | null; others?: readonly (Raw | null)[]; room?: number; cw?: number; padL?: number; padR?: number; ky?: number; className?: string }) {
  const path = useMemo(() => gasPath(raw), [raw]);
  const rest = useMemo(() => (others ?? []).map(gasPath).filter((p): p is GasPath => !!p), [others]);
  const { ref } = usePathCanvas(path, { mini: true, others: rest, room, cw, padL, padR, ky, deps: [rest] });
  return <canvas ref={ref} className={cx("nx-cf-pathpic", className)} aria-hidden />;
}

/** The line stands so the plenum clears the words over it and the cylinder clears the caption under it. */
const BAND = 34;
const TOP = 84;
const kyOf = (h: number): number | undefined => (h ? Math.min(1, Math.max(0.5, (h - TOP - BAND) / 186)) : undefined);
const midOf = (h: number): number => { const k = kyOf(h) ?? 1; return TOP + 66 * k + Math.max(0, h - TOP - BAND - 186 * k) / 2; };

const DIM_FIELD: Record<string, Field> = {};
function fieldFor(d: Dim): Field | null {
  if (!d.edit) return null;
  if ("path" in d.edit) return FIELDS.find((f) => f.path === (d.edit as { path: string }).path) ?? null;
  const key = `${d.edit.pipes}.${d.edit.sub}`;
  const sub = d.edit.sub;
  return (DIM_FIELD[key] ??= { ...pipeFields().find((f) => f.path === sub)!, label: d.label, required: true });
}

export function PathStage({ raw, refRaw, title, sub, right, height, onEdit, hot, onHot, field, cylinder, tools, deps, readOnly }: {
  raw: Raw | null;
  refRaw?: Raw | null;
  title?: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  height?: number;
  onEdit?: (next: Raw, say: string) => void;
  hot?: SegId | null;
  onHot?: (id: SegId | null) => void;
  field?: PathOptions["field"];
  cylinder?: PathOptions["cylinder"];
  tools?: ReactNode;
  deps?: readonly unknown[];
  readOnly?: string | null;
}) {
  const [box, size] = useSize<HTMLDivElement>();
  const path = useMemo(() => gasPath(raw), [raw]);
  const was = useMemo(() => gasPath(refRaw ?? null), [refRaw]);
  const dimY = 64;
  const { ref } = usePathCanvas(path, { ref: was, hot, room: 112, dims: dimY, y: midOf, ky: kyOf(size.h), field, cylinder, deps });
  const [editing, setEditing] = useState<SegId | null>(null);
  useEffect(() => setEditing(null), [raw === null, readOnly]);

  const spots = useMemo(() => {
    if (!path || !size.w) return [];
    const L = layout([path, ...(was ? [was] : [])], size.w, size.h, { room: 112, y: midOf(size.h), ky: kyOf(size.h) });
    const B = boxes(path, L);
    const at = (id: SegId) => B.find((b) => b.id === id)!;
    const want = path.dims.map((d) => ({ d, b: at(d.id), x: (at(d.id).x0 + at(d.id).x1) / 2, w: Math.max(56, Math.max(d.label.length * 6.6, (d.value.length + d.unit.length) * 7.6) + 16) }));
    // Words never lie on each other: push right, then back from the edge.
    for (let i = 1; i < want.length; i++) want[i]!.x = Math.max(want[i]!.x, want[i - 1]!.x + (want[i - 1]!.w + want[i]!.w) / 2);
    const last = want[want.length - 1];
    if (last) last.x = Math.min(last.x, size.w - last.w / 2 - 6);
    for (let i = want.length - 2; i >= 0; i--) want[i]!.x = Math.min(want[i]!.x, want[i + 1]!.x - (want[i]!.w + want[i + 1]!.w) / 2);
    return want;
  }, [path, was, size.w, size.h]);

  const oldText = (d: Dim): string | null => {
    const o = was?.dims.find((x) => x.id === d.id);
    return o && o.full !== d.full ? o.value : null;
  };

  return (
    <section ref={box} className="nx-stage nx-onstage nx-cf-stage" style={height ? { height } : undefined} aria-label="Gas path">
      <canvas ref={ref} className="nx-cf-fill" role="img" aria-label={path ? path.dims.map((d) => `${d.label} ${d.value} ${d.unit}`).join(", ") : "No gas path"} />
      {!path && raw && <p className="nx-cf-nopath nx-q">This design has no runner or primary, so there is nothing to draw.</p>}
      {spots.map(({ d, x }) => {
        const f = onEdit && !readOnly ? fieldFor(d) : null;
        if (editing === d.id && f)
          return (
            <DimEdit key={d.id} d={d} f={f} x={x} onDone={(v, note) => {
              setEditing(null);
              if (v === undefined || !raw) return;
              const e = d.edit!;
              const next = "path" in e ? setAt(raw, e.path, v) : setPipes(raw, e.pipes, e.sub, v);
              onEdit!(next, `${d.label} ${d.value} to ${note ?? ""}`.trim());
            }} />
          );
        return (
          <button
            key={d.id}
            type="button"
            className={cx("nx-cf-dim", hot === d.id && "nx-cf-hot")}
            style={{ left: x }}
            aria-label={`${d.label}, ${d.value} ${d.unit}${f ? "" : readOnly ? `, ${readOnly}` : ""}`}
            aria-disabled={!f || undefined}
            data-tip={f ? (d.full !== d.value ? `${d.full} ${d.unit}` : undefined) : readOnly ?? (d.edit ? undefined : "The pipes differ. Change them in Inputs.")}
            onPointerEnter={() => onHot?.(d.id)}
            onPointerLeave={() => onHot?.(null)}
            onFocus={() => onHot?.(d.id)}
            onBlur={() => onHot?.(null)}
            onClick={() => f && setEditing(d.id)}
          >
            <span>{d.label}</span>
            <b className="nx-num">{d.value} <i>{d.unit}</i></b>
            {oldText(d) && <span className="nx-cf-was nx-num">was {oldText(d)}</span>}
          </button>
        );
      })}
      {(title || sub) && <div className="nx-cf-cap">{title && <span className="nx-b6">{title}</span>}{sub && <span className="nx-q nx-cut">{sub}</span>}</div>}
      <div className="nx-cf-scale">{right ?? "Pipe lengths to scale, bores drawn wider"}</div>
      {tools && <div className="nx-stagetools">{tools}</div>}
    </section>
  );
}

function DimEdit({ d, f, x, onDone }: { d: Dim; f: Field; x: number; onDone: (v: number | null | undefined, text?: string) => void }) {
  const [t, setT] = useState(d.full);
  const [err, setErr] = useState<string | null>(null);
  const el = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useLayoutEffect(() => el.current?.select(), []);
  const commit = () => {
    if (over.current) return;
    if (t === d.full) { over.current = true; return onDone(undefined); }
    const r = readTyped(t, f);
    if (!r.ok) return setErr(r.why);
    over.current = true;
    onDone(r.value, `${t.trim()}${/[a-z"]$/i.test(t.trim()) ? "" : ` ${d.unit}`}${r.note ? `. ${r.note}` : ""}`);
  };
  return (
    <div className="nx-cf-edit" style={{ left: x }}>
      <label className="nx-field nx-sm">
        <input ref={el} value={t} aria-label={`${d.label}, ${d.unit}`} aria-invalid={err ? true : undefined} spellCheck={false} autoComplete="off"
          onChange={(e) => { setT(e.target.value); setErr(null); }}
          onBlur={() => (err ? (over.current = true, onDone(undefined)) : commit())}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); over.current = true; onDone(undefined); }
            else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              const n = Number(t);
              if (!Number.isFinite(n) || t.trim() === "") return;
              e.preventDefault();
              const step = (d.unit === "L" ? 0.05 : 1) * (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
              setT(String(Number((n + step).toPrecision(12))));
              setErr(null);
            }
          }} />
        <span className="nx-q nx-unit">{d.unit}</span>
      </label>
      {err && <span className="nx-cf-err" role="alert"><Icon as={IconAlertCircle} size={14} />{err}. {d.full} {d.unit} still holds.</span>}
    </div>
  );
}

export type { Box };
