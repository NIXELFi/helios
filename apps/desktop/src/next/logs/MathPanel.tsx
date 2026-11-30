import { useEffect, useMemo, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
import { MATH_BUILTINS } from "@helios/lib";
import { Button, DraftField, NumberField, Section, TextArea, ToolButton, TextField, cx, openContextMenu, openMenu, openPopover } from "../kit";
import { useBusy } from "../shell";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { formatRefForExpr, useMathDraft } from "../../lib/logs/math-draft";
import { MAX_EXPRESSION_LENGTH, MAX_MATH_CHANNELS, checkExpression, defaultMathChannel, isValidMathChannelId, normalizeChannelId, type MathChannel } from "../../lib/math-channels";
import { LAP_OPS, VECTOR_OPS } from "../../lib/vector-ops";
import { channelName, unitOf } from "./names";
import { paneId } from "./layouts";
import { addPane, currentLayout, did, setUi, useUi, type Pair } from "./model";

export function openMath(id: string): void {
  const i = logs.get().mathChannels.findIndex((c) => c.id === id);
  setUi({ panel: true, panelTab: "math", mathAt: i >= 0 ? i : null });
}

export function newMath(): void {
  const list = logs.get().mathChannels;
  if (list.length >= MAX_MATH_CHANNELS) return;
  logs.setMath([...list, defaultMathChannel(list.map((c) => c.id))]);
  setUi({ panel: true, panelTab: "math", mathAt: list.length });
}

/** What an expression asks for that is not there. Earlier math channels are there. */
export function unknownRefs(refs: readonly string[], sourceIds: readonly string[], earlier: readonly string[]): string[] {
  const have = new Set([...sourceIds, ...earlier].flatMap((id) => [id, normalizeChannelId(id)]));
  return refs.filter((r) => !have.has(r) && !have.has(normalizeChannelId(r)) && !MATH_BUILTINS.constants.includes(r));
}

export function MathPanel({ pair }: { pair: Pair }) {
  const committed = useLogs((s) => s.mathChannels);
  const errors = useLogs((s) => (pair.run ? s.mathErrors.get(pair.run.id) : undefined));
  const at = useUi((s) => s.mathAt);
  const { channels, change, flush } = useMathDraft(committed, logs.setMath);
  const cur = at !== null ? channels[at] : undefined;
  useBusy("logs:math", channels !== committed ? "A math channel is being edited" : null);

  const remove = (i: number) => {
    const before = channels;
    const gone = channels[i]!;
    change(channels.filter((_, k) => k !== i), true);
    setUi({ mathAt: channels.length > 1 ? Math.max(0, Math.min(channels.length - 2, i)) : null });
    did(`Removed ${gone.display_name || gone.id}.`, () => { logs.setMath(before); setUi({ mathAt: i }); });
  };
  const move = (i: number, d: number) => {
    const list = [...channels];
    const [c] = list.splice(i, 1);
    list.splice(i + d, 0, c!);
    change(list, true);
    setUi({ mathAt: i + d });
  };
  const full = channels.length >= MAX_MATH_CHANNELS;
  return (
    <div className="nx-logs-math" onBlur={flush}>
      <Section title="Math channels" count={channels.length} command={<ToolButton icon={IconPlus} label="New math channel" why={full ? `At most ${MAX_MATH_CHANNELS}` : null} onClick={() => { flush(); newMath(); }} />}>
        {channels.length === 0 && <p className="nx-q">None. A math channel is worked out from others, such as brake balance, and is on every run on this computer.</p>}
        <div className="nx-logs-mlist nx-scroll" role="listbox" aria-label="Math channels">
          {channels.map((c, i) => (
            <button key={i} type="button" role="option" aria-selected={i === at} className={cx("nx-logs-mrow", i === at && "nx-on")} onClick={() => setUi({ mathAt: i === at ? null : i })}
              onContextMenu={(e) => openContextMenu(e, [
                { label: "Show in the traces", run: () => showInTraces(c) },
                { label: "Duplicate", why: full ? `At most ${MAX_MATH_CHANNELS}` : null, run: () => { const d = { ...c, ...pickId(c, channels) }; change([...channels.slice(0, i + 1), d, ...channels.slice(i + 1)], true); setUi({ mathAt: i + 1 }); } },
                "-",
                { label: "Move up", why: i ? null : "It is the first", run: () => move(i, -1) },
                { label: "Move down", why: i < channels.length - 1 ? null : "It is the last", run: () => move(i, 1) },
                "-",
                { label: "Remove", run: () => remove(i) },
              ])}>
              <span className="nx-cut">{c.display_name || c.id}</span>
              <span className={cx("nx-s12", errors?.has(c.id) ? "nx-b5" : "nx-q")}>{errors?.has(c.id) ? "Not computed" : c.units}</span>
            </button>
          ))}
        </div>
      </Section>
      {cur && at !== null && (
        <MathEditor key={at} channel={cur} at={at} all={channels} pair={pair} error={errors?.get(cur.id)} onChange={(c, now) => change(channels.map((x, k) => (k === at ? c : x)), now)} onRemove={() => remove(at)} />
      )}
    </div>
  );
}

const pickId = (c: MathChannel, all: readonly MathChannel[]) => {
  const ids = new Set(all.map((x) => x.id));
  let n = 2;
  while (ids.has(`${c.id}_${n}`)) n++;
  return { id: `${c.id}_${n}`, display_name: `${c.display_name} ${n}` };
};

function showInTraces(c: MathChannel): void {
  const has = currentLayout().panes.some((p) => p.kind === "trace" && p.channels.includes(c.id));
  if (!has) addPane({ id: paneId(), kind: "trace", channels: [c.id], h: 96 }, `Added ${c.display_name || c.id}.`);
}

function MathEditor({ channel: c, at, all, pair, error, onChange, onRemove }: { channel: MathChannel; at: number; all: readonly MathChannel[]; pair: Pair; error: string | undefined; onChange: (c: MathChannel, now?: boolean) => void; onRemove: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const sources = useMemo(() => (pair.run?.store.list() ?? []).filter((m) => m.source !== "math"), [pair.run, pair.run?.store.revision]);
  const earlier = all.slice(0, at).map((x) => x.id);
  const check = useMemo(() => checkExpression(c.expression), [c.expression]);
  const missing = check.ok ? unknownRefs(check.refs, sources.map((m) => m.id), earlier) : [];
  const later = check.ok ? check.refs.filter((r) => all.slice(at).some((x) => x.id === r)) : [];
  const set = <K extends keyof MathChannel>(k: K, v: MathChannel[K], now = false) => onChange({ ...c, [k]: v }, now);
  const onScreen = currentLayout().panes.some((p) => p.kind === "trace" && p.channels.includes(c.id));
  const insert = (text: string) => {
    const t = area.current;
    const a = t?.selectionStart ?? c.expression.length;
    const b = t?.selectionEnd ?? c.expression.length;
    const next = (c.expression.slice(0, a) + text + c.expression.slice(b)).slice(0, MAX_EXPRESSION_LENGTH);
    set("expression", next);
    setTimeout(() => {
      area.current?.focus();
      area.current?.setSelectionRange(a + text.length, a + text.length);
    }, 0);
  };
  const otherIds = new Set(all.filter((_, i) => i !== at).map((x) => x.id));
  const sourceIds = new Set(sources.map((m) => m.id));
  return (
    <>
      <Section title="Expression">
        <TextArea ref={area} value={c.expression} rows={3} maxRows={10} label="Expression" placeholder="derivative(engine.rpm)" spellCheck={false} maxLength={MAX_EXPRESSION_LENGTH} onChange={(v) => set("expression", v)}
          onDragOver={(e) => e.preventDefault()} />
        <div className="nx-logs-ins">
          <Button small onClick={(e) => openInsert(e.currentTarget, sources.map((m) => ({ id: m.id, name: channelName(m), unit: unitOf(m) })), all.slice(0, at).map((x) => ({ id: x.id, name: x.display_name || x.id, unit: x.units })), insert)}>Channel...</Button>
          <Button small aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [
            { label: "Functions", items: MATH_BUILTINS.functions.map((f) => ({ label: `${f}( )`, run: () => insert(`${f}(`) })) },
            { label: "Over time", items: [...VECTOR_OPS].map((f) => ({ label: `${f}(${SIG[f] ?? "x"})`, run: () => insert(`${f}(`) })) },
            { label: "Over a lap", items: [...LAP_OPS].map((f) => ({ label: `${f}( )`, run: () => insert(`${f}(`) })) },
            { label: "Operators", items: ["+", "-", "*", "/", "%", "^", "<", ">", "<=", ">=", "==", "!=", "&&", "||", "!", "? :"].map((o) => ({ label: o, run: () => insert(o === "? :" ? " ?  : " : ` ${o} `) })) },
            { label: "Constants", items: MATH_BUILTINS.constants.map((k) => ({ label: k, run: () => insert(k) })) },
          ])}>Insert</Button>
          <Button small why={onScreen ? "It is on screen" : null} onClick={() => showInTraces(c)}>Show in the traces</Button>
        </div>
        {!check.ok && <p className="nx-danger nx-s12" role="alert">{plainErr(check.error)}</p>}
        {check.ok && error && <p className="nx-s12 nx-b5" role="alert">{plainErr(error)}</p>}
        {check.ok && later.length > 0 && <p className="nx-s12 nx-q">{later.join(", ")} comes after this one. Channels are worked out in order, so move it up.</p>}
        {check.ok && missing.filter((m) => !later.includes(m)).length > 0 && <p className="nx-s12 nx-q">Not in this run: {missing.filter((m) => !later.includes(m)).map(formatRefForExpr).join(", ")}.</p>}
        {check.ok && !error && missing.length === 0 && check.refs.length > 0 && <p className="nx-s12 nx-q">Uses {check.refs.map(formatRefForExpr).join(", ")}.</p>}
      </Section>
      <Section title="Written as">
        <div className="nx-logs-form">
          <label>Name</label><TextField small label="Name" value={c.display_name} onChange={(v) => set("display_name", v)} />
          <label>Id</label>
          <DraftField small label="Id" value={c.id} validate={(v) => (!isValidMathChannelId(v) ? "Letters, digits, dots and underscores, starting with a letter" : otherIds.has(v) ? "Another math channel has this id" : sourceIds.has(v) ? "A logged channel has this id" : null)} onCommit={(v) => set("id", v, true)} />
          <label>Unit</label><TextField small label="Unit" value={c.units} onChange={(v) => set("units", v)} />
          <label>Decimals</label><NumberField small label="Decimals" value={c.decimals} min={0} max={6} onCommit={(v) => v !== null && set("decimals", Math.round(v), true)} />
          <label>Group</label><TextField small label="Group" value={c.group} onChange={(v) => set("group", v)} />
        </div>
      </Section>
      <Section title="Scale and limits">
        <div className="nx-logs-form">
          {(["min", "max", "warn", "alarm"] as const).map((k) => [
            <label key={`${k}l`}>{{ min: "Lowest", max: "Highest", warn: "Warn", alarm: "Alarm" }[k]}</label>,
            <NumberField key={k} small allowEmpty label={k} value={c[k] ?? null} onCommit={(v) => { const n = { ...c }; if (v === null) delete n[k]; else n[k] = v; onChange(n, true); }} />,
          ])}
        </div>
        <p className="nx-q nx-s12">An alarm under the warn value means the low side.</p>
      </Section>
      <div className="nx-logs-foot2"><Button onClick={onRemove}>Remove</Button></div>
    </>
  );
}

const plainErr = (s: string) => s.replace(/[\u2013\u2014]/g, ",").replace(/[^\x20-\x7e]/g, "");
const SIG: Record<string, string> = { shift: "x, dt", smooth: "x, n", lowpass: "x, fc", highpass: "x, fc", previous_sample: "x, default", edge_delay: "x, s", flip_flop: "set, reset" };

type Pick = { id: string; name: string; unit: string };
function openInsert(at: Element, sources: Pick[], math: Pick[], insert: (t: string) => void): void {
  openPopover(at, (close) => <InsertChannel list={[...math, ...sources]} onPick={(id) => { close(); insert(formatRefForExpr(id)); }} />, { label: "Insert a channel", width: 340, align: "start" });
}
function InsertChannel({ list, onPick }: { list: Pick[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const rows = list.filter((c) => !q || `${c.name} ${c.id}`.toLowerCase().includes(q.toLowerCase()));
  useEffect(() => setAt(0), [q]);
  return (
    <div className="nx-logs-find">
      <TextField value={q} onChange={setQ} placeholder="Channel" data-autofocus onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((x) => Math.max(0, Math.min(rows.length - 1, x + (e.key === "ArrowDown" ? 1 : -1)))); }
        else if (e.key === "Enter" && rows[at]) { e.preventDefault(); e.stopPropagation(); onPick(rows[at]!.id); }
      }} />
      <div className="nx-logs-res nx-scroll">
        {rows.map((r, i) => (
          <button key={r.id} type="button" className={cx("nx-logs-rr", i === at && "nx-on")} tabIndex={-1} onPointerMove={() => i !== at && setAt(i)} onClick={() => onPick(r.id)}>
            <span className="nx-cut">{r.name}</span><span className="nx-q nx-s12 nx-cut">{r.id}</span><span className="nx-q nx-s12 nx-logs-ru">{r.unit}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="nx-q nx-logs-p">Nothing named that.</p>}
      </div>
    </div>
  );
}
