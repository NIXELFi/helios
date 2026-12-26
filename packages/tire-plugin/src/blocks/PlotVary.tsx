// The part of the plot panel that decides which curves are drawn and how they
// are told apart: the tires, the variation points (load, camber…) and the
// conditions held fixed. Each variation carries its own values and look.

import { useRef, useState, type ReactNode } from "react";
import { IconPlus, IconX } from "@tabler/icons-react";
import { DASH_PATTERN, type DashStyle } from "../charts/plotSpec";
import { cssColor, shade } from "../lib/color";
import { defaultCustom } from "../lib/customPlot";
import { useFold } from "../lib/folds";
import { dashOfValue, hueOf, levelOf, renameLookKey, withLook, withoutLook, type Vary } from "../lib/looks";
import { baseColor, candidateValues, curveVars, customCandidates, customVarsFor, isVaried, offeredVars, pressureLocked, resolvedValues, valText, valueKey } from "../lib/plotSeries";
import { ColorPicker } from "../nx/ColorPicker";
import { Check, Cmd, cx, FoldHead, Icon, NumField, Popup, Sec, Tb } from "../nx/kit";
import type { CurveVar, CurveVarId, InputId, PlotItem, TireProject, VaryBy, VaryColor, VaryLook } from "../project/types";
import { MenuButton, type MenuItem } from "../shell/Menu";

export type Edit = (fn: (pl: PlotItem) => PlotItem, what: string) => void;

const MAX_TIRES = 4;

const INPUT_META: Record<InputId, { name: string; unit: string }> = {
  FZ: { name: "Load", unit: "N" },
  IA: { name: "Camber", unit: "°" },
  P: { name: "Pressure", unit: "kPa" },
  SA: { name: "Slip angle", unit: "°" },
  SL: { name: "Slip ratio", unit: "" },
  V: { name: "Speed", unit: "km/h" },
};
const nameOf = (by: VaryBy) => (by === "model" ? "Tire" : INPUT_META[by].name);

// ── curve variable access (standard kinds: plot.curves; custom: custom.vars) ──

const isCurveVar = (v: InputId): v is CurveVarId => v === "FZ" || v === "IA" || v === "P";

function getVar(plot: PlotItem, v: InputId): CurveVar {
  if (plot.kind === "custom") return plot.custom?.vars[v] ?? { vary: false, values: [] };
  return isCurveVar(v) ? curveVars(plot)[v] : { vary: false, values: [] };
}

function setVar(pl: PlotItem, v: InputId, cv: CurveVar): PlotItem {
  if (pl.kind === "custom") {
    const c = pl.custom ?? defaultCustom();
    return { ...pl, custom: { ...c, vars: { ...c.vars, [v]: cv } } };
  }
  return isCurveVar(v) ? { ...pl, curves: { ...curveVars(pl), [v]: cv } } : pl;
}

/** Old plots (no userValues) draw an empty varied list as "every set point": pin those values so editing doesn't make the curves jump. */
function materialise(p: TireProject, pl: PlotItem): PlotItem {
  if (pl.userValues || pl.kind === "custom") return pl;
  const curves = { ...curveVars(pl) };
  for (const v of offeredVars(pl.kind)) if (isVaried(p, pl, v)) curves[v] = { vary: true, values: resolvedValues(p, pl, v) };
  return { ...pl, curves, userValues: true };
}

const clean10 = (x: number) => Number(x.toPrecision(10));

/** "200, 400 600" and "200:200:1000" (from:step:to) → numbers. */
function parseValues(text: string): { values: number[] } | { error: string } {
  const out: number[] = [];
  for (const tok of text.split(/[\s,;]+/).filter(Boolean)) {
    if (tok.includes(":")) {
      const parts = tok.split(":").map(Number);
      if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return { error: `“${tok}” isn't from:step:to` };
      const [a, s, b] = parts;
      if (s === 0 || (b - a) * s < 0) return { error: `“${tok}”: the step doesn't reach the end value` };
      const n = Math.floor((b - a) / s + 1e-9) + 1;
      if (n > 200) return { error: `“${tok}” makes ${n} values (max 200)` };
      for (let i = 0; i < n; i++) out.push(clean10(a + i * s));
    } else {
      const n = Number(tok);
      if (!Number.isFinite(n)) return { error: `“${tok}” isn't a number` };
      out.push(n);
    }
  }
  return { values: out };
}

const mergeValues = (a: number[], b: number[]) => [...new Set([...a, ...b].map(clean10))].sort((x, y) => x - y);

/** Whether this plot draws curve families (carpets, heat maps and channel plots don't). */
const hasFamilies = (plot: PlotItem) => plot.kind !== "carpet" && plot.kind !== "channels" && !(plot.kind === "custom" && (plot.custom ?? defaultCustom()).type !== "xy");

const inputsOf = (plot: PlotItem): InputId[] => (plot.kind === "custom" ? customVarsFor(plot.custom ?? defaultCustom()) : offeredVars(plot.kind));

// ── look editors ───────────────────────────────────────────────────────────

const COLOR_WORD: Record<VaryColor, string> = { hue: "Hue", sat: "Saturation", light: "Luminosity", none: "Same colour" };
const DASHES: { value: DashStyle; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dash", label: "Dash" },
  { value: "dot", label: "Dot" },
  { value: "dashdot", label: "Dash-dot" },
  { value: "longdash", label: "Long dash" },
];

const lookWords = (v: Vary) => [v.color !== "none" ? COLOR_WORD[v.color].toLowerCase() : "", v.line ? "line type" : ""].filter(Boolean).join(" + ") || "same look";

function DashPick({ value, onChange, label }: { value: DashStyle; onChange: (d: DashStyle) => void; label: string }) {
  return (
    <span className="tl-vp-dash" title={label}>
      <svg width="28" height="8" aria-hidden>
        <line x1="0" y1="4" x2="28" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray={DASH_PATTERN[value].join(" ") || undefined} />
      </svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as DashStyle)}>
        {DASHES.map((d) => (
          <option key={d.value} value={d.value}>
            {d.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Saturation / luminosity of one value. Previews while dragging, commits on release. */
function Level({ v, i, base, onCommit }: { v: Vary; i: number; base: string; onCommit: (x: number) => void }) {
  const saved = levelOf(v, i);
  const [drag, setDrag] = useState<number | null>(null);
  const x = drag ?? saved;
  const at = (n: number) => cssColor(shade(base, v.color === "sat" ? { s: n } : { l: n }));
  const release = () => {
    if (drag !== null && drag !== saved) onCommit(drag);
    setDrag(null);
  };
  return (
    <>
      <i className="tl-vp-sw" style={{ background: at(x) }} />
      <input
        type="range"
        className="tl-vp-lv"
        min={v.color === "sat" ? 0 : 10}
        max={v.color === "sat" ? 100 : 92}
        value={x}
        aria-label={`${COLOR_WORD[v.color]} ${x}%`}
        title={`${COLOR_WORD[v.color]} ${x}%`}
        style={{ background: `linear-gradient(to right, ${at(v.color === "sat" ? 0 : 10)}, ${at(50)}, ${at(v.color === "sat" ? 100 : 92)})` }}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
    </>
  );
}

/** One value of a variation: its look, what it is, and a remove button. */
function ValueRow({ v, i, base, label, setLook, onRemove, children }: { v: Vary; i: number; base: string; label: string; setLook: (patch: Partial<VaryLook>, what: string) => void; onRemove: () => void; children: ReactNode }) {
  const k = v.keys[i];
  const without = <T,>(r: Record<string, T> | undefined, x: T | undefined) => {
    const next = { ...r };
    if (x === undefined) delete next[k];
    else next[k] = x;
    return next;
  };
  return (
    <div className="tl-vp-row">
      {v.color === "hue" && <ColorPicker value={v.look.colors?.[k]} defaultColor={hueOf(v, i)} label={`Colour of ${label}`} onChange={(c) => setLook({ colors: without(v.look.colors, c) }, "curve colour")} />}
      {children}
      {(v.color === "sat" || v.color === "light") && <Level v={v} i={i} base={base} onCommit={(x) => setLook({ levels: without(v.look.levels, x) }, COLOR_WORD[v.color].toLowerCase())} />}
      {v.line && <DashPick value={dashOfValue(v, i)} label={`Line type of ${label}`} onChange={(d) => setLook({ dashes: without(v.look.dashes, d) }, "line type")} />}
      <Tb icon={IconX} label={`Remove ${label}`} onClick={onRemove} />
    </div>
  );
}

/** "Told apart by": which colour property and / or line type a variation uses. */
function LookControls({ v, all, setLook }: { v: Vary; all: Vary[]; setLook: (patch: Partial<VaryLook>, what: string) => void }) {
  const user = (c: VaryColor) => all.find((o) => o.by !== v.by && o.color === c);
  const own = [v.look.colors, v.look.levels, v.look.dashes].some((r) => r && Object.keys(r).length > 0);
  const lineUser = all.find((o) => o.by !== v.by && o.line);
  return (
    <>
      <div className="tl-row">
        <Popup<VaryColor>
          sm
          width={132}
          title="What tells these curves apart"
          value={v.color}
          onChange={(c) => setLook({ color: c, line: v.line, levels: undefined }, "curve colours")}
          options={(["hue", "sat", "light", "none"] as VaryColor[]).map((c) => {
            const o = c === "none" ? undefined : user(c);
            return { value: c, label: o ? `${COLOR_WORD[c]} (swap with ${nameOf(o.by).toLowerCase()})` : COLOR_WORD[c] };
          })}
        />
        <Check checked={v.line} title={lineUser ? `Takes line type over from ${nameOf(lineUser.by).toLowerCase()}` : "Give each value its own line type"} onChange={(on) => setLook({ color: v.color, line: on }, "line types")}>
          Line type
        </Check>
        {own && (
          <span style={{ marginLeft: "auto" }}>
            <Cmd title="Back to the automatic colours and line types" onClick={() => setLook({ colors: undefined, levels: undefined, dashes: undefined }, "curve look reset")}>
              Reset
            </Cmd>
          </span>
        )}
      </div>
      {v.color === "none" && !v.line && <span className="tl-pl-err">These curves will look the same. Pick a colour property or line type.</span>}
    </>
  );
}

// ── tires ──────────────────────────────────────────────────────────────────

export function TiresSection({ p, plot, vs, edit }: { p: TireProject; plot: PlotItem; vs: Vary[]; edit: Edit }) {
  const single = !hasFamilies(plot);
  const chosen = plot.modelIds.map((id) => p.models.find((m) => m.id === id)).filter((m) => !!m);
  const shown = single ? chosen.slice(0, 1) : chosen;
  const v = vs.find((x) => x.by === "model");
  const base = baseFor(plot, vs);
  const noHue = !vs.some((x) => x.color === "hue");
  const setLook = (patch: Partial<VaryLook>, what: string) => edit((pl) => withLook(pl, vs, "model", patch), what);
  const setBase = (c: string | undefined) => edit((pl) => ({ ...pl, style: { ...pl.style, baseColor: c } }), "curve colour");
  const remove = (id: string) => edit((pl) => ({ ...pl, modelIds: pl.modelIds.filter((x) => x !== id) }), "tires");
  const others = p.models.filter((m) => !shown.includes(m));
  const full = !single && shown.length >= MAX_TIRES;
  const items: MenuItem[] = p.models.length
    ? others.length
      ? others.map((m) => ({ label: m.name, onClick: () => edit((pl) => ({ ...pl, modelIds: single ? [m.id] : [...pl.modelIds.filter((x) => p.models.some((k) => k.id === x)), m.id] }), "tires") }))
      : [{ head: "Every model is on this plot" }]
    : [{ head: "No models in this project yet" }];
  return (
    <Sec title={single ? "Tire" : "Tires"} fold="plot.tires" defaultOpen summary={shown.map((m) => m.name).join(", ") || "none"}>
      <div className="tl-vp-rows">
        {shown.map((m) => {
          const i = v ? v.keys.indexOf(m.id) : -1;
          const name = (
            <span className="tl-vp-name nx-cut" title={m.name}>
              {m.name}
            </span>
          );
          return v && i >= 0 ? (
            <ValueRow key={m.id} v={v} i={i} base={base} label={m.name} setLook={setLook} onRemove={() => remove(m.id)}>
              {name}
            </ValueRow>
          ) : (
            <div key={m.id} className="tl-vp-row">
              {!single && noHue && <ColorPicker value={plot.style?.baseColor} defaultColor={baseColor(plot)} label="Curve colour" onChange={setBase} />}
              {name}
              <Tb icon={IconX} label={`Remove ${m.name}`} onClick={() => remove(m.id)} />
            </div>
          );
        })}
        {v && <LookControls v={v} all={vs} setLook={setLook} />}
        {v && noHue && (
          <div className="tl-row">
            <span className="tl-lab0">Curve colour</span>
            <ColorPicker value={plot.style?.baseColor} defaultColor={baseColor(plot)} label="Curve colour" onChange={setBase} />
          </div>
        )}
        {!full && <AddButton label={single && shown.length ? "Change tire" : "Add tire"} items={items} />}
      </div>
    </Sec>
  );
}

/** The colour shades are shown on: the hue variation's first hue, or the plot's curve colour. */
const baseFor = (plot: PlotItem, vs: Vary[]): string => {
  const h = vs.find((x) => x.color === "hue");
  return h ? hueOf(h, 0) : baseColor(plot);
};

export function AddButton({ label, items, right }: { label: string; items: MenuItem[]; right?: boolean }) {
  return (
    <span>
      <MenuButton
        label={label}
        className="nx-btn nx-sm"
        right={right}
        trigger={
          <>
            <Icon as={IconPlus} />
            {label}
          </>
        }
        items={items}
      />
    </span>
  );
}

// ── variation points ───────────────────────────────────────────────────────

export function VariationsSection({ p, plot, vs, edit }: { p: TireProject; plot: PlotItem; vs: Vary[]; edit: Edit }) {
  if (!hasFamilies(plot)) return null;
  const inputs = inputsOf(plot);
  const locked = (v: InputId) => plot.kind !== "custom" && v === "P" && pressureLocked(p, plot);
  const on = inputs.filter((v) => getVar(plot, v).vary && !locked(v));
  const add = (v: InputId) =>
    edit((pl) => {
      const m = materialise(p, pl);
      // A value the user had fixed becomes the first one compared.
      return setVar(m, v, { vary: true, values: getVar(m, v).values.slice(0, 1) });
    }, `${INPUT_META[v].name.toLowerCase()} variation`);
  return (
    <Sec title="Variation points" fold="plot.variations" defaultOpen summary={on.map((v) => INPUT_META[v].name.toLowerCase()).join(", ") || "none"}>
      <div className="tl-block">
        {on.map((v) => (
          <VariationCard key={v} p={p} plot={plot} by={v} vs={vs} edit={edit} />
        ))}
        {on.length < inputs.length && (
          <AddButton
            label="Add variation"
            items={inputs.filter((v) => !on.includes(v)).map((v) => ({ label: INPUT_META[v].name, disabled: locked(v), hint: locked(v) ? "not in MF 5.2" : undefined, onClick: () => add(v) }))}
          />
        )}
      </div>
    </Sec>
  );
}

function VariationCard({ p, plot, by, vs, edit }: { p: TireProject; plot: PlotItem; by: InputId; vs: Vary[]; edit: Edit }) {
  const [open, setOpen] = useFold(`plot.vary.${by}`, true);
  const { name, unit } = INPUT_META[by];
  const cv = getVar(plot, by);
  const v = vs.find((x) => x.by === by);
  // Old plots: an empty list means every set point, shown here as the values it stands for.
  const values = cv.values.length ? [...cv.values].sort((a, b) => a - b) : plot.userValues || !isCurveVar(by) ? [] : resolvedValues(p, plot, by);
  const cands = plot.kind === "custom" ? customCandidates(p, plot, by) : isCurveVar(by) ? candidateValues(p, plot, by) : [];
  const fnomin = by === "FZ" ? (p.models.find((m) => plot.modelIds.includes(m.id)) ?? p.models[0])?.model.coeffs.FNOMIN : undefined;
  const base = baseFor(plot, vs);

  const setValues = (fn: (cur: number[]) => number[], after: (pl: PlotItem) => PlotItem = (x) => x) =>
    edit((pl) => {
      const m = materialise(p, pl);
      return after(setVar(m, by, { vary: true, values: fn(getVar(m, by).values) }));
    }, `${name.toLowerCase()} values`);
  const addValues = (xs: number[]) => setValues((cur) => mergeValues(cur, xs));
  const setLook = (patch: Partial<VaryLook>, what: string) => edit((pl) => withLook(materialise(p, pl), vs, by, patch), what);
  const removeAll = () => edit((pl) => withoutLook(setVar(materialise(p, pl), by, { vary: false, values: by === "IA" || by === "SL" ? [0] : [] }), by), `${name.toLowerCase()} variation`);

  const has = (x: number) => values.some((y) => valueKey(by, y) === valueKey(by, x));
  const quick: MenuItem[] = [
    ...(fnomin ? [{ label: `Nominal load (${valText("FZ", fnomin)})`, disabled: has(fnomin), onClick: () => addValues([fnomin]) }] : []),
    ...(cands.length ? [{ label: `All ${cands.length} set points`, disabled: cands.every(has), onClick: () => addValues(cands.filter((x) => !has(x))) }, "sep" as const] : []),
    ...cands.map((x) => ({ label: valText(by, x), disabled: has(x), onClick: () => addValues([x]) })),
  ];

  return (
    <div className={cx("tl-vp", !open && "tl-closed")}>
      <div className="tl-vp-head">
        <FoldHead open={open} onToggle={() => setOpen(!open)} summary={values.length ? `${values.length} value${values.length === 1 ? "" : "s"}${v ? ` · ${lookWords(v)}` : ""}` : "no values"}>
          <h3 className="nx-s12 nx-b6">{name}</h3>
        </FoldHead>
        <Tb icon={IconX} label={`Remove the ${name.toLowerCase()} variation`} onClick={removeAll} />
      </div>
      {open && (
        <>
          {values.length > 0 && v && (
            <div className="tl-vp-rows">
              {values.map((x, i) => (
                <ValueRow key={x} v={v} i={i} base={base} label={valText(by, x)} setLook={setLook} onRemove={() => setValues((cur) => cur.filter((y) => y !== x))}>
                  <NumField
                    value={x}
                    unit={unit || undefined}
                    width={84}
                    onCommit={(n) => n !== null && setValues((cur) => mergeValues(cur.filter((y) => y !== x), [n]), (pl) => renameLookKey(pl, by, valueKey(by, x), valueKey(by, n)))}
                  />
                </ValueRow>
              ))}
            </div>
          )}
          <div className="tl-row" style={{ flexWrap: "nowrap" }}>
            <NewValue onAdd={addValues} />
            {quick.length > 0 && <AddButton right label="Set point" items={quick} />}
          </div>
          {v && values.length > 1 && <LookControls v={v} all={vs} setLook={setLook} />}
        </>
      )}
    </div>
  );
}

/** Adds typed values; stays focused after Enter so several can be typed in a row. */
function NewValue({ onAdd }: { onAdd: (xs: number[]) => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const commit = () => {
    if (!text.trim()) return setErr(null);
    const r = parseValues(text);
    if ("error" in r) return setErr(r.error);
    setErr(null);
    setText("");
    onAdd(r.values);
  };
  return (
    <span className="tl-lab tl-grow">
      <label className="nx-field nx-sm" title="One value, several separated by commas, or from:step:to">
        <input
          ref={input}
          value={text}
          placeholder="New Value"
          onChange={(e) => {
            setText(e.target.value);
            setErr(null);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") (setText(""), setErr(null));
          }}
        />
      </label>
      {err && <span className="tl-pl-err">{err}</span>}
    </span>
  );
}

// ── fixed conditions ───────────────────────────────────────────────────────

export function FixedSection({ p, plot, edit }: { p: TireProject; plot: PlotItem; edit: Edit }) {
  if (plot.kind === "channels") return null;
  const families = hasFamilies(plot);
  const locked = (v: InputId) => plot.kind !== "custom" && v === "P" && pressureLocked(p, plot);
  const held = inputsOf(plot).filter((v) => locked(v) || !families || !getVar(plot, v).vary);
  const fn = (p.models.find((m) => plot.modelIds.includes(m.id)) ?? p.models[0])?.model.coeffs.FNOMIN ?? 1100;
  const slip = plot.kind === "fy-alpha" || plot.kind === "mz-alpha" ? { name: "Slip ratio", unit: "%", title: "0 = pure cornering" } : plot.kind === "fx-kappa" ? { name: "Slip angle", unit: "°", title: "0 = pure drive / brake" } : null;
  if (!held.length && !slip) return null;
  const dflt = (v: InputId) => (v === "FZ" ? `${Math.round(fn)} N` : v === "IA" ? "0°" : v === "P" && held.length === 1 ? "nominal pressure" : "");
  const summary = [...held.map((v) => (getVar(plot, v).values.length ? valText(v, getVar(plot, v).values[0]) : dflt(v))), slip && plot.otherSlip !== 0 ? `${slip.name.toLowerCase()} ${plot.otherSlip}${slip.unit}` : ""].filter(Boolean).join(" · ");
  return (
    <Sec title="Fixed conditions" fold="plot.fixed" summary={summary}>
      <div className="tl-block tl-tightblock">
        {held.map((v) => {
          const cv = getVar(plot, v);
          const zero = v === "IA" || v === "SL";
          return (
            <div key={v} className="tl-row" style={{ minHeight: 28 }}>
              <span className="tl-lab0">{INPUT_META[v].name}</span>
              <NumField
                value={cv.values[0] ?? (zero ? 0 : null)}
                allowEmpty={!zero}
                placeholder={v === "FZ" ? `nominal (${Math.round(fn)})` : locked(v) ? "any" : v === "P" ? "nominal" : "model default"}
                unit={INPUT_META[v].unit || undefined}
                width={150}
                onCommit={(x) => edit((pl) => setVar(materialise(p, pl), v, { vary: false, values: x === null ? [] : [x] }), INPUT_META[v].name.toLowerCase())}
                title={locked(v) ? "MF 5.2 / PAC2002 has no pressure terms: this only filters the test data" : undefined}
              />
            </div>
          );
        })}
        {slip && (
          <div className="tl-row" style={{ minHeight: 28 }}>
            <span className="tl-lab0">{slip.name}</span>
            <NumField value={plot.otherSlip} unit={slip.unit} width={150} title={slip.title} onCommit={(x) => x !== null && edit((pl) => ({ ...pl, otherSlip: x }), slip.name.toLowerCase())} />
          </div>
        )}
      </div>
    </Sec>
  );
}
