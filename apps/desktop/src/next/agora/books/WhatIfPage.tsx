import { useEffect, useRef, useState } from "react";
import { IconArrowDown, IconArrowUp, IconCopy, IconPlus, IconX } from "@tabler/icons-react";
import { Button, Checkbox, Command, Empty, Inspector, Popup, Section, TextField, ToolButton, cx, moneyText, useSize } from "../../kit";
import { ModuleBar } from "../../shell";
import { blankWhatIf, useWhatIf } from "../../../modules/purchasing/finance/useWhatIf";
import { whatIfText, type PaidFrom, type WhatIfLine } from "../../../modules/purchasing/finance/whatif";
import type { BudgetRow } from "../../../modules/purchasing/lib/api";
import type { PageProps } from "../View";
import { copyWord, say } from "../act";
import { Frame } from "../parts/Frame";
import { OverMark } from "../parts/bits";
import { CentsField } from "../parts/fields";
import { StripHead } from "../parts/charts";
import { roundMoney, signedMoney } from "../model/words";

/** A scratch list: what big expenses would do. On this computer only, never in the books. */
export function WhatIfPage({ a, stale, shown, setShown }: PageProps) {
  const w = useWhatIf({ fin: a.fin, pur: a.pur });
  const [sel, setSel] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => { if (fresh) { box.current?.querySelector<HTMLInputElement>(`[data-line="${fresh}"] input`)?.focus(); setFresh(null); } }, [fresh]);
  const add = () => { const l = blankWhatIf(); w.setLines((ls) => [...ls, l]); setSel(l.id); setFresh(l.id); };
  const remove = (l: WhatIfLine) => { const before = w.lines; w.setLines((ls) => ls.filter((x) => x.id !== l.id)); say(`Took out ${l.label || "a line"}.`, "plain", { label: "Undo", run: () => w.setLines(() => before) }); };
  const clear = () => { const before = w.lines; w.setLines(() => []); say("The list is empty.", "plain", { label: "Undo", run: () => w.setLines(() => before) }); };
  const budgets = Object.entries(w.start.budgets);
  const line = w.lines.find((l) => l.id === sel) ?? w.lines[0] ?? null;
  const step = line ? w.stepOf(line.id) : undefined;
  const after = w.totalAfter;
  return (
    <>
      <ModuleBar title="What if" sub={stale ?? "On this computer only"} commands={<>{w.lines.length > 0 && <Button icon={IconPlus} onClick={add}>Add a line</Button>}<ToolButton icon={IconCopy} label="Copy as text" why={w.lines.length ? null : "Nothing to copy"} onClick={() => copyWord(whatIfText(w.start, w.steps))} /></>} inspector={{ shown: shown && !!line, onChange: setShown }} />
      <Frame
        shown={shown} stripId="whatif" stripHeight={176}
        list={
          <div className="nx-ag-col">
            <div className="nx-ag-shead">
              <div className="nx-ag-bigm"><b className={(after ?? 0) < 0 ? "nx-danger" : ""}>{after === null ? "Not known yet" : moneyText(Math.abs(after))}</b><span className="nx-q">{after === null ? "Enter a bank balance first" : after < 0 ? "short, after all of it" : "left after all of it"}</span></div>
              <p className="nx-q nx-num nx-ag-ssum">{w.totalNow !== null ? `${moneyText(w.totalNow)} free now${after !== null && after !== w.totalNow ? `, ${signedMoney(after - w.totalNow)}` : ""}.` : ""}</p>
              <label className="nx-ag-asof"><span className="nx-q">Keep back</span><span className="nx-ag-keep"><CentsField cents={w.cushion || null} label="Keep back" onCommit={(c) => w.setCushion(c ?? 0)} /></span></label>
            </div>
            <SeasonBar budgets={a.pur.budgets} lines={w.lines} sel={line?.id ?? null} pick={setSel} />
            <div ref={box} className="nx-ag-wi nx-scroll" tabIndex={0} data-pane>
              {w.lines.length === 0 && <Empty action={<Button onClick={add}>Add a line</Button>}>Add the big things you are weighing up.</Empty>}
              {w.lines.map((l, i) => {
                const s = w.stepOf(l.id);
                const bad = s?.warnings.some((x) => /can't afford|short|over/.test(x));
                return (
                  <div key={l.id} data-line={l.id} className={cx("nx-ag-wl", line?.id === l.id && "nx-sel", !l.on && "nx-offl")} onFocusCapture={() => setSel(l.id)} onPointerDown={() => setSel(l.id)}>
                    <Checkbox checked={l.on} label={`Count ${l.label || "this line"}`} onChange={(on) => w.patch(l.id, { on })} />
                    <TextField value={l.label} placeholder="New engine, trailer, entry fee" label="What" onChange={(label) => w.patch(l.id, { label })} />
                    <Popup label="Way" value={l.direction} options={[{ id: "out", label: "Spend" }, { id: "in", label: "Money in" }]} onChange={(direction) => w.patch(l.id, { direction, budgetLine: direction === "in" ? null : l.budgetLine })} />
                    <CentsField cents={l.cents || null} label="Amount" onCommit={(c) => w.patch(l.id, { cents: c ?? 0 })} />
                    <span className="nx-ag-wafter">{s ? <>{bad && <OverMark size={13} />}<span className={cx("nx-num", bad && "nx-danger nx-b6")}>{s.account ? (s.account.balance === null ? "Not known" : moneyText(s.account.balance)) : s.available === null ? "Not known" : moneyText(s.available)}</span></> : <span className="nx-q">{l.on ? "" : "Not counted"}</span>}</span>
                    <span className="nx-ag-wacts"><ToolButton icon={IconArrowUp} size={14} label="Earlier" why={i === 0 ? "It is first" : null} onClick={() => w.move(l.id, -1)} /><ToolButton icon={IconArrowDown} size={14} label="Later" why={i === w.lines.length - 1 ? "It is last" : null} onClick={() => w.move(l.id, 1)} /><ToolButton icon={IconX} size={14} label="Take out" onClick={() => remove(l)} /></span>
                  </div>
                );
              })}
              {w.lines.length > 0 && <div className="nx-ag-wfoot"><Command onClick={clear}>Clear all</Command></div>}
            </div>
          </div>
        }
        insp={line ? (
          <Inspector label={line.label || "Line"}>
            <div className="nx-ag-head nx-ag-headtop"><h2 className="nx-h-obj">{line.label || "No name yet"}</h2><p className="nx-ag-bigm"><b>{line.cents ? `${line.direction === "out" ? "-" : "+"}${moneyText(line.cents)}` : "No amount"}</b></p></div>
            <div className="nx-ag-body nx-ag-fields">
              <label className="nx-ag-f"><span className="nx-ag-fl">{line.direction === "out" ? "Paid from" : "Lands in"}</span><Popup label="Paid from" value={line.paidFrom} width="100%" options={w.sources.map(([id, label]) => ({ id, label: label.replace(" ...", " ") }))} onChange={(v) => w.patch(line.id, { paidFrom: v as PaidFrom })} /></label>
              {line.direction === "out" && <label className="nx-ag-f"><span className="nx-ag-fl">Budget <span className="nx-q">optional</span></span><Popup label="Budget" value={line.budgetLine ?? "none"} width="100%" options={[{ id: "none", label: "None" }, ...budgets.map(([id, b]) => ({ id, label: b.name }))]} onChange={(v) => w.patch(line.id, { budgetLine: v === "none" ? null : v })} /></label>}
              {step && (
                <Section title="After it" className="nx-ag-sec">
                  <div className="nx-ag-sums nx-ag-where">
                    <div><span>{w.d.checking?.name ?? "Bank account"}, free</span><span /><span className={cx("nx-num", (step.available ?? 0) < 0 && "nx-danger")}>{step.available === null ? "Not known" : moneyText(step.available)}</span></div>
                    {step.card && <div><span className="nx-cut">{step.card.name.replace(" ...", " ")}, this cycle</span><span /><span className={cx("nx-num", step.card.remaining < 0 && "nx-danger")}>{moneyText(step.card.remaining)}</span></div>}
                    {step.account && <div><span className="nx-cut">{step.account.name}</span><span /><span className={cx("nx-num", (step.account.balance ?? 0) < 0 && "nx-danger")}>{step.account.balance === null ? "Not known" : moneyText(step.account.balance)}</span></div>}
                    {step.budget && <div><span className="nx-cut">{step.budget.name}</span><span /><span className={cx("nx-num", step.budget.remaining < 0 && "nx-danger")}>{moneyText(step.budget.remaining)}</span></div>}
                  </div>
                </Section>
              )}
              {step?.warnings.map((x) => <p key={x} className={cx("nx-b5 nx-ag-line", /can't afford|short|over/.test(x) && "nx-danger")}>{/can't afford|short|over/.test(x) && <OverMark />}<span>{x[0]!.toUpperCase() + x.slice(1).replace(/ \.\.\./g, " ")}.</span></p>)}
              {step && step.warnings.length === 0 && <p className="nx-q">It fits.</p>}
            </div>
          </Inspector>
        ) : undefined}
        strip={w.start.available !== null && w.lines.length > 0 ? <Steps w={w} sel={line?.id ?? null} pick={setSel} /> : undefined}
      />
    </>
  );
}

/** Every budget of the season in one bar, and the lines of this list standing in what is left of it. */
function SeasonBar({ budgets, lines, sel, pick }: { budgets: readonly BudgetRow[]; lines: readonly WhatIfLine[]; sel: string | null; pick: (id: string) => void }) {
  const sum = (k: "budget_cents" | "spent_cents" | "committed_cents" | "planned_cents") => budgets.reduce((n, b) => n + Math.max(0, b[k]), 0);
  const total = sum("budget_cents"), spent = sum("spent_cents"), order = sum("committed_cents"), listed = sum("planned_cents");
  const cars = new Set(budgets.map((b) => b.project_id).filter(Boolean)).size;
  if (!total) return null;
  const added = lines.filter((l) => l.on && l.direction === "out" && l.cents > 0);
  const mine = added.reduce((n, l) => n + l.cents, 0);
  const used = spent + order + listed + mine;
  const left = total - used;
  const scale = Math.max(total, used);
  const at = (v: number) => `${(v / scale) * 100}%`;
  let x = spent + order + listed;
  const facts: [string, number, string][] = [["nx-spd", spent, "Spent"], ["nx-com", order, "On order"], ["nx-pln", listed, "On the list"]];
  let y = 0;
  return (
    <div className="nx-ag-sbar">
      <div className="nx-ag-btop">
        <span className="nx-b6">The season's budgets</span><span className="nx-q nx-num nx-cut">{moneyText(total)}{cars > 1 ? ", both cars" : ""}</span>
        <span className={cx("nx-ag-bafter", left < 0 && "nx-danger")}>{left < 0 && <OverMark />}<b>{moneyText(Math.abs(left))}</b> {left < 0 ? "over" : "left"}{mine > 0 ? " with these" : ""}</span>
      </div>
      <div className="nx-ag-lb nx-ag-sbarb" role="group" aria-label={`${moneyText(total)} budgeted, ${moneyText(used)} used, ${moneyText(Math.abs(left))} ${left < 0 ? "over" : "left"}`}>
        {facts.map(([c, v, name]) => { const l = y; y += v; return v > 0 && <i key={c} className={c} style={{ left: at(l), width: at(v) }} data-tip={`${name}, ${moneyText(v)}`} />; })}
        {added.map((l) => { const s = x; x += l.cents; return <button key={l.id} type="button" tabIndex={-1} className={cx("nx-add", sel === l.id && "nx-sel")} style={{ left: at(s), width: at(l.cents) }} aria-label={`${l.label || "No name"}, ${moneyText(l.cents)}`} data-tip={`${l.label || "No name"}, ${moneyText(l.cents)}`} onClick={() => pick(l.id)} />; })}
        {left < 0 && <i className="nx-ovr" style={{ left: at(total), width: at(-left) }} />}
        <i className="nx-end" style={{ left: at(total) }} />
      </div>
      <p className="nx-ag-skey nx-s12">
        {facts.map(([c, v, name]) => <span key={c}><i className={c} />{name} <span className="nx-num nx-q">{moneyText(v)}</span></span>)}
        <span><i className="nx-add" />This list <span className="nx-num nx-q">{moneyText(mine)}</span></span>
      </p>
    </div>
  );
}

/** What is free, as one running line: it steps down where a line spends and up where money comes in. */
function Steps({ w, sel, pick }: { w: ReturnType<typeof useWhatIf>; sel: string | null; pick: (id: string) => void }) {
  const at = [{ id: "now", label: "Now", v: w.start.available!, note: "" }, ...w.steps.filter((s) => !s.account).map((s) => ({ id: s.line.id, label: s.line.label || "No name", v: s.available ?? 0, note: signedMoney((s.line.direction === "out" ? -1 : 1) * s.line.cents) }))];
  const keep = w.cushion;
  const [box, size] = useSize<HTMLDivElement>();
  const hi = Math.max(1, keep, ...at.map((b) => b.v)), lo = Math.min(0, ...at.map((b) => b.v));
  const H = Math.max(30, size.h - 42);
  const y = (v: number) => 10 + (1 - (v - lo) / (hi - lo || 1)) * (H - 20);
  const cw = Math.min(180, Math.max(72, (size.w - 8) / Math.max(1, at.length)));
  const W = Math.max(size.w, cw * at.length);
  const x = (i: number) => cw * i + 8;
  const line = at.map((b, i) => `${i ? `V${y(b.v)}` : `M${x(0)} ${y(b.v)}`}H${i === at.length - 1 && at.length > 1 ? x(i + 1) - 12 : at.length === 1 ? W - 12 : x(i + 1)}`).join("");
  return (
    <div className="nx-ag-chart">
      <StripHead title={`${w.d.checking?.name ?? "Bank account"}, free after each`} note={keep ? `${moneyText(keep)} kept back` : undefined} />
      <div ref={box} className="nx-ag-run nx-scroll">
        {size.w > 0 && (
          <div style={{ width: W, position: "relative", height: "100%" }}>
            <svg width={W} height={H} role="img" aria-label={at.map((b) => `${b.label} ${moneyText(b.v)}`).join(", ")}>
              <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="nx-ag-runzero" />
              {keep > 0 && <line x1={0} x2={W} y1={y(keep)} y2={y(keep)} className="nx-ag-runkeep" />}
              <path d={line} className="nx-ag-runline" />
              {at.map((b, i) => <circle key={b.id} cx={x(i)} cy={y(b.v)} r={sel === b.id ? 4.5 : 3} className={cx("nx-ag-rundot", b.v < 0 && "nx-neg")} />)}
            </svg>
            {at.map((b, i) => (
              <button type="button" key={b.id} className={cx("nx-ag-runat", sel === b.id && "nx-sel")} style={{ left: x(i) - 6, width: cw }} onClick={() => b.id !== "now" && pick(b.id)} data-tip={`${b.label}${b.note ? `, ${b.note}` : ""}: ${moneyText(b.v)}`}>
                <span className="nx-cut nx-s12">{b.label}</span>
                <span className={cx("nx-num nx-s12", b.v < 0 ? "nx-danger nx-b6" : "nx-q")}>{b.v < 0 && <OverMark size={11} />} {roundMoney(b.v)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
