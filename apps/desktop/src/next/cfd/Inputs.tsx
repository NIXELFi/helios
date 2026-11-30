/* The inputs of a design: the few that matter beside the curves, and all of them in their own view. */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconChevronDown, IconCopy, IconPlus, IconX } from "@tabler/icons-react";
import { FUELS } from "../../modules/cfd/lib/performance";
import { deriveTopology } from "../../modules/cfd/lib/sdm26Schema";
import { editorReducer, initialEditorState, type PipesKey } from "../../modules/cfd/editor/state/editor-actions";
import { getAt, setAt } from "../../modules/cfd/editor/lib/path-helpers";
import { checkCdMonotonic, validateFiringOrder } from "../../modules/cfd/editor/validation/client-rules";
import { findPreset } from "../../modules/cfd/lib/presets";
import { useModuleKeys } from "../shell";
import { Button, Checkbox, Command, Icon, Inspector, Mark, Popup, Section, TextArea, ToolButton, cx, openMenu, plural, useStored } from "../kit";
import { useHub, type OpenDesign } from "./hub";
import { changes, fieldAt, fieldsOf, pipeFields, pipeValue, presetSets, readTyped, setPipes, shown, valveFields, type Field, type Raw, type ValveKey } from "./model/fields";
import type { SegId } from "./model/gaspath";
import { presetWord } from "./model/setup";
import { PathStage } from "./parts/Path";
import { useFrame } from "./frame";

/* ---------- one field ---------- */

type ValueField = Pick<Field, "unit" | "factor" | "min" | "max" | "required" | "type" | "label">;

/** Shows every digit the file holds and commits only what was typed. Reads other units. */
export function ValueInput({ value, f, onCommit, disabled, bad, onFocus, onBlur, mixed, label }: { value: unknown; f: ValueField; onCommit: (v: number | null, note: string | null) => void; disabled?: string | null; bad?: boolean; onFocus?: () => void; onBlur?: () => void; mixed?: string | null; label?: string }) {
  const now = mixed ?? shown(value, f.factor);
  const [t, setT] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const skip = useRef(false);
  useEffect(() => { setT(null); setErr(null); }, [now]);
  const commit = (): boolean => {
    if (t === null || t === now) { setT(null); setErr(null); return true; }
    const r = readTyped(t, f);
    if (!r.ok) { setErr(r.why); return false; }
    setT(null);
    setErr(null);
    if (r.value !== value || mixed) onCommit(r.value, r.note);
    return true;
  };
  return (
    <span className={cx("nx-cf-fv", (err || bad) && "nx-cf-badv", disabled && "nx-cf-still")} data-tip={disabled ?? undefined}>
      <input
        value={t ?? now}
        aria-label={label ?? f.label}
        aria-invalid={err ? true : undefined}
        readOnly={!!disabled}
        spellCheck={false}
        autoComplete="off"
        inputMode="decimal"
        placeholder={f.required ? "" : "none"}
        onFocus={(e) => { e.currentTarget.select(); onFocus?.(); }}
        onChange={(e) => { setT(e.target.value); setErr(null); }}
        onBlur={() => { if (!skip.current) commit(); skip.current = false; onBlur?.(); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (commit()) { skip.current = true; e.currentTarget.blur(); } }
          else if (e.key === "Escape" && t !== null) { e.preventDefault(); e.stopPropagation(); setT(null); setErr(null); }
        }}
      />
      <span className="nx-cf-u">{f.unit}</span>
      {err && <span className="nx-cf-fmsg" role="alert">{err}. {now || "Nothing"}{now && f.unit ? ` ${f.unit}` : ""} still holds.</span>}
    </span>
  );
}

function Row({ label, children, bad, hint, className }: { label: ReactNode; children: ReactNode; bad?: string | null; hint?: ReactNode; className?: string }) {
  return (
    <div className={cx("nx-cf-in", bad && "nx-cf-bad", className)}>
      <span className="nx-cf-l nx-cut">{label}</span>
      {children}
      {(bad || hint) && <span className="nx-cf-msg">{bad ?? hint}</span>}
    </div>
  );
}

/** Any schema field by its path, against the open draft. */
export function FieldRow({ path, open, onHot, seg }: { path: string; open: OpenDesign; onHot?: (id: SegId | null) => void; seg?: SegId }) {
  const hub = useHub();
  const f = fieldAt(path);
  if (!f) return null;
  const v = getAt(open.draft, path);
  const put = (n: unknown) => hub.edit(setAt(open.draft, path, n));
  const set = presetSets(path, findPreset(hub.prefs.preset).overrides);
  const bad = open.errors[path] ?? null;
  const changed = JSON.stringify(getAt(open.saved, path)) !== JSON.stringify(v);
  const label = <span className={changed ? "nx-cf-chgd" : undefined} data-tip={changed ? `Was ${shown(getAt(open.saved, path), f.factor) || String(getAt(open.saved, path) ?? "none")}` : undefined}>{f.label}</span>;
  if (set !== null) {
    const on = f.type === "boolean" ? (set >= 0.5 ? "On" : "Off") : shown(set, f.factor);
    const file = f.type === "boolean" ? (v === true ? "on" : v === false ? "off" : "not set") : v === undefined || v === null ? "not set" : shown(v, f.factor);
    return <Row label={f.label} hint={`Set by ${presetWord(hub.prefs.preset)} for every run. The file says ${file}.`}><span className="nx-cf-fact nx-num">{on}{f.unit ? ` ${f.unit}` : ""}</span></Row>;
  }
  if (f.type === "boolean") return <Row label={label}><span className="nx-cf-fact"><Checkbox label={f.label} checked={v === true} onChange={put} /></span></Row>;
  if (f.path === "firing_order") return <FiringRow open={open} />;
  if (f.type === "text") return <Row label={label} bad={bad}><TextInput value={typeof v === "string" ? v : ""} label={f.label} onCommit={put} /></Row>;
  return (
    <Row label={label} bad={bad}>
      <ValueInput value={v} f={f} bad={!!bad} onFocus={() => seg && onHot?.(seg)} onBlur={() => seg && onHot?.(null)} onCommit={(n, note) => hub.edit(setAt(open.draft, path, n), note ?? undefined)} />
    </Row>
  );
}

function TextInput({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [t, setT] = useState<string | null>(null);
  useEffect(() => setT(null), [value]);
  const done = () => { if (t !== null && t !== value) onCommit(t); setT(null); };
  return <span className="nx-cf-fv"><input className="nx-cf-txt" aria-label={label} value={t ?? value} spellCheck={false} onChange={(e) => setT(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape" && t !== null) { e.stopPropagation(); e.preventDefault(); setT(null); } }} /></span>;
}

function FiringRow({ open }: { open: OpenDesign }) {
  const hub = useHub();
  const v = getAt(open.draft, "firing_order");
  const now = Array.isArray(v) ? v.join("-") : "";
  const [t, setT] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const commit = () => {
    if (t === null || t === now) return setT(null);
    const list = t.split(/[^0-9]+/).filter(Boolean).map(Number);
    const r = validateFiringOrder(list, Number(getAt(open.draft, "n_cylinders")) || 0);
    if (!r.ok) return setErr(r.message);
    setT(null);
    hub.edit(setAt(open.draft, "firing_order", list));
  };
  return <Row label="Firing order" bad={err}><span className="nx-cf-fv"><input aria-label="Firing order" value={t ?? now} onChange={(e) => { setT(e.target.value); setErr(null); }} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { e.stopPropagation(); setT(null); setErr(null); } }} /></span></Row>;
}

/** One value for every pipe of a kind, or the span and a way to the table. */
function PipeRow({ pipes, sub, label, seg, open, onHot }: { pipes: PipesKey; sub: string; label: string; seg: SegId; open: OpenDesign; onHot?: (id: SegId | null) => void }) {
  const hub = useHub();
  const f = { ...pipeFields().find((x) => x.path === sub)!, label };
  const v = pipeValue(open.draft, pipes, sub);
  const w = pipeValue(open.saved, pipes, sub);
  const shaped = Array.isArray(open.draft[pipes]) && (open.draft[pipes] as Raw[]).some((p) => p.diameter_profile);
  if (!v.n) return null;
  const changed = v.first !== w.first || v.lo !== w.lo || v.hi !== w.hi;
  return (
    <Row label={<span className={changed ? "nx-cf-chgd" : undefined} data-tip={changed ? `Was ${w.same ? shown(w.first, f.factor) : `${shown(w.lo, f.factor)} to ${shown(w.hi, f.factor)}`}` : undefined}>{label}</span>}>
      <ValueInput value={v.first} f={f} mixed={v.same ? null : `${shown(v.lo, f.factor)} to ${shown(v.hi, f.factor)}`} disabled={shaped ? "Its shape is drawn in the file, point by point" : null} onFocus={() => onHot?.(seg)} onBlur={() => onHot?.(null)} onCommit={(n, note) => hub.edit(setPipes(open.draft, pipes, sub, n), v.same ? (note ?? undefined) : `All ${v.n} are ${shown(n, f.factor)} ${f.unit} now`)} />
    </Row>
  );
}

function Joins({ open }: { open: OpenDesign }) {
  const hub = useHub();
  const now = deriveTopology(open.draft);
  return (
    <Row label={<span className={now !== deriveTopology(open.saved) ? "nx-cf-chgd" : undefined}>Joins</span>}>
      <span className="nx-cf-fact">
        <Popup small label="Joins" value={now} options={[{ id: "4-1", label: "4-1" }, { id: "4-2-1", label: "4-2-1" }]} onChange={(t) => {
          const next = editorReducer({ ...initialEditorState, draft: open.draft, savedSnapshot: open.saved }, { type: "changeTopology", topology: t }).draft;
          hub.edit(next as Raw, t === "4-1" ? "Took the secondaries out" : "Added two secondaries");
        }} />
      </span>
    </Row>
  );
}

/** Beside the curves: what a tuner changes. Everything else is one view away. */
export function InputList({ onHot, note }: { onHot?: (id: SegId | null) => void; note?: string }) {
  const hub = useHub();
  const open = hub.open;
  if (!open) return null;
  const two = deriveTopology(open.draft) === "4-2-1";
  const nErr = Object.keys(open.errors).length;
  return (
    <>
      {open.dirty && (
        <div className="nx-cf-banner">
          <Mark name="pencil" />
          <span>{plural(open.edits.length, "change")} not saved{open.example ? ". Examples are saved as a copy." : ""}</span>
          <Command onClick={hub.discard}>Put back</Command>
          <Command why={nErr ? Object.values(open.errors)[0] : null} keys="Mod+S" onClick={() => void (open.example ? hub.saveCopy() : hub.save())}>{open.example ? "Save a copy..." : "Save"}</Command>
        </div>
      )}
      {open.saveError && <p className="nx-danger nx-s12 nx-seltext">{open.saveError}</p>}
      {note && <p className="nx-q nx-s12 nx-cf-pt">{note}</p>}
      {open.warnings.length > 0 && <div className="nx-cf-banner"><span className="nx-seltext">{open.warnings[0]}{open.warnings.length > 1 && <span className="nx-q"> and {open.warnings.length - 1} more</span>}</span></div>}
      <Section title="Intake" command={<Command onClick={() => hub.place.at === "design" && hub.go({ ...hub.place, view: "inputs" })}>All inputs</Command>}>
        <FieldRow path="restrictor.throat_diameter" open={open} onHot={onHot} seg="throat" />
        <FieldRow path="plenum.volume" open={open} onHot={onHot} seg="plenum" />
        <PipeRow pipes="intake_pipes" sub="length" label="Runner" seg="runner" open={open} onHot={onHot} />
        <PipeRow pipes="intake_pipes" sub="diameter" label="Runner, plenum end" seg="runner" open={open} onHot={onHot} />
        <PipeRow pipes="intake_pipes" sub="diameter_out" label="Runner, port end" seg="runner" open={open} onHot={onHot} />
      </Section>
      <Section title="Exhaust">
        <Joins open={open} />
        <PipeRow pipes="exhaust_primaries" sub="length" label="Primary" seg="primary" open={open} onHot={onHot} />
        <PipeRow pipes="exhaust_primaries" sub="diameter" label="Primary bore" seg="primary" open={open} onHot={onHot} />
        {two && <PipeRow pipes="exhaust_secondaries" sub="length" label="Secondary" seg="secondary" open={open} onHot={onHot} />}
        {two && <PipeRow pipes="exhaust_secondaries" sub="diameter" label="Secondary bore" seg="secondary" open={open} onHot={onHot} />}
        <FieldRow path="exhaust_collector.length" open={open} onHot={onHot} seg="collector" />
        <FieldRow path="exhaust_collector.diameter" open={open} onHot={onHot} seg="collector" />
      </Section>
      <Section title="Engine">
        {["cylinder.compression_ratio", "combustion.spark_advance", "combustion.afr_target", "drivetrain_efficiency"].map((p) => <FieldRow key={p} path={p} open={open} />)}
      </Section>
    </>
  );
}

/** The inputs an older run was given. Read only. */
export function RanInputs({ raw, name, onUse, why }: { raw: Raw; name: string; onUse: () => void; why: string | null }) {
  const rows: [string, string][] = [];
  const add = (l: string, v: unknown, f: number, u: string) => { const s = shown(v, f); if (s) rows.push([l, `${s} ${u}`.trim()]); };
  add("Restrictor", getAt(raw, "restrictor.throat_diameter"), 1000, "mm");
  add("Plenum", getAt(raw, "plenum.volume"), 1000, "L");
  const pipe = (k: PipesKey, l: string) => { for (const [s, n] of [["length", l], ["diameter", `${l} bore`]] as const) { const v = pipeValue(raw, k, s); if (v.n) rows.push([n, `${v.same ? shown(v.first, 1000) : `${shown(v.lo, 1000)} to ${shown(v.hi, 1000)}`} mm`]); } };
  pipe("intake_pipes", "Runner");
  rows.push(["Joins", deriveTopology(raw)]);
  pipe("exhaust_primaries", "Primary");
  pipe("exhaust_secondaries", "Secondary");
  add("Collector", getAt(raw, "exhaust_collector.length"), 1000, "mm");
  add("Compression", getAt(raw, "cylinder.compression_ratio"), 1, "");
  add("Spark advance", getAt(raw, "combustion.spark_advance"), 1, "deg");
  return (
    <Section title={`Inputs of ${name.toLowerCase()}`} command={<Command why={why} onClick={onUse}>Use these inputs</Command>}>
      <dl className="nx-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="nx-num nx-seltext">{v}</dd></div>)}</dl>
    </Section>
  );
}

/* ---------- all of them ---------- */

const GROUP_TITLE: Record<string, string> = { "Ambient & drivetrain": "Air and driveline" };

export function InputsView() {
  const hub = useHub();
  const frame = useFrame();
  const [hot, setHot] = useState<SegId | null>(null);
  const [tab, setTab] = useState<"form" | "json">("form");
  const open = hub.open;
  useModuleKeys({
    "Mod+Enter": () => void hub.run(),
    "Mod+S": [() => void (open?.example ? hub.saveCopy() : hub.save()), { inFields: true }],
    "Mod+Shift+S": [() => void hub.saveCopy(), { inFields: true }],
  });
  if (!open) return frame.layout({ body: <div />, side: <Inspector>{null}</Inspector> });
  const two = deriveTopology(open.draft) === "4-2-1";
  const g = (group: string, seg?: (p: string) => SegId | undefined) => (
    <Card title={GROUP_TITLE[group] ?? group} extra={group === "Combustion" ? <Fuel open={open} /> : undefined}>
      {fieldsOf(group).map((f) => <FieldRow key={f.path} path={f.path} open={open} onHot={setHot} seg={seg?.(f.path)} />)}
    </Card>
  );
  const segOf = (p: string): SegId | undefined => (p.startsWith("restrictor") ? "throat" : p.startsWith("plenum") ? "plenum" : p.startsWith("exhaust_collector") ? "collector" : undefined);
  return frame.layout({
    stage: <PathStage raw={open.draft} refRaw={open.dirty ? open.saved : null} hot={hot} onHot={setHot} onEdit={hub.edit} title={open.dirty ? "Edited" : open.file} sub={open.dirty ? "Dashed is the file." : undefined} />,
    body: (
      <div className="nx-cf-inputs nx-scroll">
        <div className="nx-cf-intabs">
          <span className="nx-seg" role="tablist" aria-label="Form or file" onKeyDown={(e) => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); e.stopPropagation(); setTab(e.key === "ArrowLeft" ? "form" : "json"); (e.currentTarget.children[e.key === "ArrowLeft" ? 0 : 1] as HTMLElement).focus(); }}>
            {(["form", "json"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}><span className="nx-seglabel">{k === "form" ? "Form" : "File"}</span></button>)}
          </span>
          {open.example && <span className="nx-q">An example. Changes are saved as a copy.</span>}
          <span className="nx-cf-footr">
            <Command why={open.dirty ? null : "Nothing changed"} onClick={hub.discard}>Put back</Command>
            <Button small onClick={() => void hub.saveCopy()}>Save a copy...</Button>
            {!open.example && <Button small why={!open.dirty ? "Nothing changed" : Object.values(open.errors)[0] ?? null} keys="Mod+S" onClick={() => void hub.save()}>Save</Button>}
          </span>
        </div>
        {tab === "json" ? <JsonPane open={open} /> : (
          <>
            <div className="nx-cf-cols">
              <div>
                {g("Engine")}
                <Valve which="intake_valve" title="Intake valve" open={open} />
                <Valve which="exhaust_valve" title="Exhaust valve" open={open} />
              </div>
              <div>
                {g("Intake", segOf)}
                <Card title="Exhaust"><Joins open={open} />{fieldsOf("Exhaust").map((f) => <FieldRow key={f.path} path={f.path} open={open} onHot={setHot} seg="collector" />)}</Card>
                {g("Combustion")}
              </div>
              <div>
                {g("Physics")}
                {g("Ambient & drivetrain")}
              </div>
            </div>
            <Pipes which="intake_pipes" title="Intake runners" min={1} open={open} />
            <Pipes which="exhaust_primaries" title="Exhaust primaries" min={1} open={open} />
            {two && <Pipes which="exhaust_secondaries" title="Exhaust secondaries" min={2} open={open} />}
          </>
        )}
      </div>
    ),
    side: <DiffPane open={open} />,
  });
}

function Card({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return <section className="nx-cf-card"><div className="nx-sechead"><h3 className="nx-b6">{title}</h3>{extra && <span className="nx-gcmd">{extra}</span>}</div>{children}</section>;
}

/** Fuel energy and both air fuel ratios in one pick. */
function Fuel({ open }: { open: OpenDesign }) {
  const hub = useHub();
  const q = Number(getAt(open.draft, "combustion.q_lhv"));
  const s = Number(getAt(open.draft, "combustion.afr_stoich"));
  const t = Number(getAt(open.draft, "combustion.afr_target"));
  const list = Object.values(FUELS);
  const now = list.find((f) => Math.abs(f.qLhvJkg - q) < 1e5 && Math.abs(f.afrStoich - s) < 0.05 && Math.abs(f.afrTarget - t) < 0.05)?.key ?? null;
  return (
    <Popup small label="Fuel" placeholder="Other fuel" value={now} options={list.map((f) => ({ id: f.key, label: f.label }))} onChange={(k) => {
      const f = list.find((x) => x.key === k)!;
      let d = setAt(open.draft, "combustion.q_lhv", f.qLhvJkg);
      d = setAt(d, "combustion.afr_stoich", f.afrStoich);
      d = setAt(d, "combustion.afr_target", f.afrTarget);
      hub.edit(d, `${f.label}: fuel energy and both air fuel ratios`);
    }} />
  );
}

function Valve({ which, title, open }: { which: ValveKey; title: string; open: OpenDesign }) {
  const hub = useHub();
  const rows = (getAt(open.draft, `${which}.cd_table`) ?? []) as [number, number][];
  const table = Array.isArray(rows) ? rows : [];
  const put = (next: [number, number][], say?: string) => hub.edit(setAt(open.draft, `${which}.cd_table`, next), say);
  const warn = checkCdMonotonic(table);
  const cell: ValueField = { label: "Flow table", unit: "", factor: 1, min: 0, max: 2, required: true, type: "number" };
  return (
    <Card title={title}>
      {valveFields(which).map((f) => {
        const v = getAt(open.draft, f.path);
        const w = getAt(open.saved, f.path);
        return <Row key={f.path} label={<span className={v !== w ? "nx-cf-chgd" : undefined} data-tip={v !== w ? `Was ${shown(w, f.factor)}` : undefined}>{f.label}</span>}><ValueInput label={`${title}, ${f.label}`} value={v} f={f} onCommit={(n, note) => hub.edit(setAt(open.draft, f.path, n), note ?? undefined)} /></Row>;
      })}
      <div className="nx-cf-cd">
        <div className="nx-cf-cdhead nx-q nx-s12"><span>Lift over bore</span><span>Cd</span><span /></div>
        {table.map((r, i) => (
          <div key={i} className="nx-cf-cdrow">
            <ValueInput value={r[0]} f={cell} label={`${title} row ${i + 1}, lift over bore`} onCommit={(n) => n !== null && put(table.map((x, j) => (j === i ? [n, x[1]] : x)))} />
            <ValueInput value={r[1]} f={cell} label={`${title} row ${i + 1}, Cd`} onCommit={(n) => n !== null && put(table.map((x, j) => (j === i ? [x[0], n] : x)))} />
            <ToolButton icon={IconX} size={13} label={`Remove row ${i + 1}`} why={table.length <= 2 ? "Two rows at least" : null} onClick={() => put(table.filter((_, j) => j !== i), `Removed a row of the ${title.toLowerCase()} table`)} />
          </div>
        ))}
        <div className="nx-cf-cdfoot"><Command onClick={() => { const l = table[table.length - 1] ?? [0, 0.1]; put([...table, [Number((l[0] + 0.05).toPrecision(6)), l[1]]]); }}>Add a row</Command>{warn && <span className="nx-q nx-s12">{warn.replace(/≤/g, "<=").replace(/—/g, ",")}</span>}</div>
      </div>
    </Card>
  );
}

function Pipes({ which, title, min, open }: { which: PipesKey; title: string; min: number; open: OpenDesign }) {
  const hub = useHub();
  const rows = (Array.isArray(open.draft[which]) ? open.draft[which] : []) as Raw[];
  const was = (Array.isArray(open.saved[which]) ? open.saved[which] : []) as Raw[];
  const fields = pipeFields();
  const act = (a: { type: "addPipeRow" | "removePipeRow" | "duplicatePipeRow"; index?: number }, say: string) => {
    const base = { ...initialEditorState, draft: open.draft, savedSnapshot: open.saved };
    const next = a.type === "addPipeRow" ? editorReducer(base, { type: "addPipeRow", pipesKey: which }) : editorReducer(base, { type: a.type, pipesKey: which, index: a.index! });
    hub.edit(next.draft as Raw, say);
  };
  return (
    <section className="nx-cf-card nx-cf-pipes">
      <div className="nx-sechead"><h3 className="nx-b6">{title}</h3><span className="nx-q">{rows.length}</span><span className="nx-gcmd"><Command onClick={() => act({ type: "addPipeRow" }, `Added a pipe to ${title.toLowerCase()}`)}><Icon as={IconPlus} size={14} />Add</Command></span></div>
      <div className="nx-cf-ptab nx-scroll">
        <div className="nx-cf-prow nx-cf-phead nx-q nx-s12"><span />{fields.map((f) => <span key={f.path}>{f.label}{f.unit ? `, ${f.unit}` : ""}</span>)}<span /></div>
        {rows.map((r, i) => (
          <div key={i} className="nx-cf-prow">
            <span className="nx-q nx-num">{i + 1}</span>
            {fields.map((f) => f.path === "name" ? (
              <TextInput key="name" label={`${title} ${i + 1}, name`} value={typeof r.name === "string" ? r.name : ""} onCommit={(v) => hub.edit(setAt(open.draft, which, rows.map((x, j) => (j === i ? { ...x, name: v } : x))))} />
            ) : (
              <span key={f.path} className={r[f.path] !== was[i]?.[f.path] && (r[f.path] ?? null) !== (was[i]?.[f.path] ?? null) ? "nx-cf-chgcell" : undefined}>
                <ValueInput label={`${title} ${i + 1}, ${f.label}`} value={r[f.path]} f={{ ...f, unit: "", required: f.required }} disabled={r.diameter_profile && (f.path === "diameter" || f.path === "diameter_out" || f.path === "length") ? "Its shape is drawn in the file, point by point" : null} onCommit={(n) => hub.edit(setAt(open.draft, which, rows.map((x, j) => (j === i ? { ...x, [f.path]: n } : x))))} />
              </span>
            ))}
            <ToolButton icon={IconChevronDown} size={13} label={`Pipe ${i + 1}`} menu onClick={(e) => openMenu(e.currentTarget, [
              { label: "Same for every pipe here", why: rows.length < 2 ? "It is the only one" : null, run: () => hub.edit(setAt(open.draft, which, rows.map((x) => ({ ...r, name: x.name }))), `All ${rows.length} are as pipe ${i + 1} now`) },
              { label: "Duplicate", lead: <Icon as={IconCopy} size={14} />, run: () => act({ type: "duplicatePipeRow", index: i }, `Duplicated pipe ${i + 1}`) },
              { label: "Remove", why: rows.length <= min ? `${min} at least` : null, run: () => act({ type: "removePipeRow", index: i }, `Removed pipe ${i + 1}`) },
            ], { align: "end" })} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** The file itself. Applied in one go, and only when it reads. */
function JsonPane({ open }: { open: OpenDesign }) {
  const hub = useHub();
  const now = useMemo(() => JSON.stringify(open.draft, null, 2), [open.draft]);
  const [t, setT] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setT(null); setErr(null); }, [now]);
  const apply = () => {
    if (t === null) return;
    try {
      const v = JSON.parse(t) as unknown;
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("It must be one object");
      hub.edit(v as Raw, "Applied the file as typed");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="nx-cf-json">
      <TextArea label="The file as JSON" value={t ?? now} onChange={setT} rows={40} maxRows={4000} />
      <div className="nx-actions">
        <Button why={t === null || t === now ? "Nothing typed" : null} onClick={apply}>Apply</Button>
        {t !== null && t !== now && <Command onClick={() => { setT(null); setErr(null); }}>Put back</Command>}
        {err && <span className="nx-danger nx-seltext" role="alert">Not applied. {err}</span>}
      </div>
    </div>
  );
}

/** What is different, against the file or against any other design. */
function DiffPane({ open }: { open: OpenDesign }) {
  const hub = useHub();
  const [other, setOther] = useStored<string | null>("helios.next.cfd.diff", null);
  const others = hub.designs.filter((d) => d.path !== open.path);
  const pick = others.find((d) => d.path === other) ?? null;
  useEffect(() => { if (pick) hub.wantRaw(pick.path); }, [pick, hub]);
  const base = pick ? (hub.rawOf(pick.path)?.raw ?? null) : open.saved;
  const list = useMemo(() => (base ? changes(base, open.draft) : []), [base, open.draft]);
  const err = pick ? hub.rawOf(pick.path)?.error : null;
  const nErr = Object.keys(open.errors).length;
  return (
    <Inspector>
      {nErr > 0 && (
        <Section title="Fix before a run" count={nErr}>
          {Object.entries(open.errors).map(([k, m]) => <div key={k} className="nx-cf-chg"><span className="nx-seltext">{m.replace(/—/g, ",")}</span></div>)}
        </Section>
      )}
      <Section title={pick ? "Different from" : "Changed since the file"} count={list.length} command={
        <Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: "The file", checked: !pick, run: () => setOther(null) }, "-", ...others.map((d) => ({ label: d.name, checked: d.path === pick?.path, run: () => setOther(d.path) }))], { align: "end" })}>{pick ? pick.name : "The file"}</Command>
      }>
        {err && <p className="nx-q nx-s12 nx-seltext">{err}</p>}
        {!err && !list.length && <p className="nx-q">{pick ? "Nothing is different." : "Nothing changed."}</p>}
        {list.map((c) => <div key={c.id} className="nx-cf-chg nx-num"><span className="nx-q nx-cut" data-tip={c.label}>{c.label}</span><span className="nx-cf-chv"><span className="nx-q">{c.from} to</span> <b>{c.to} {c.unit}</b></span></div>)}
      </Section>
      {open.warnings.length > 0 && <Section title="The solver says" count={open.warnings.length}>{open.warnings.map((w) => <p key={w} className="nx-s12 nx-seltext nx-cf-pt">{w}</p>)}</Section>}
      <Section title="File"><p className="nx-seltext nx-cf-pt">{fileOf(open.path)}</p><p className="nx-q nx-s12 nx-seltext nx-cf-path">{breakable(open.path.slice(0, -fileOf(open.path).length))}</p></Section>
    </Inspector>
  );
}

const fileOf = (path: string): string => /[^\\/]*$/.exec(path)![0];
/** A path may break after a separator, never inside a name. */
const breakable = (path: string): ReactNode => path.split(/(?<=[\\/])/).map((p, i) => <Fragment key={i}>{p}<wbr /></Fragment>);
