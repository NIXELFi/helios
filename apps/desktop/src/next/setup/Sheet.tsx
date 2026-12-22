/* The setup sheet: every version side by side. Works like a spreadsheet, and copies to and from one. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { IconCopy, IconPlus } from "@tabler/icons-react";
import { getParamValue, startSDM26, type ParamDef, type ParamValue, type Setup } from "@helios/setup";
import { ModuleBar } from "../shell";
import { Button, Checkbox, Empty, ToolButton, cx, dateText, openContextMenu, plural } from "../kit";
import { Frame } from "./Frame";
import { nameOf, useHub } from "./hub";
import { setupMenu, useCarMenu } from "./menus";
import { LapStrip } from "./LapStrip";
import { SetupSide } from "./Side";
import { changeList, differs, limitsOf, norm, parse, rowsOf, type Row } from "./rows";

interface Cell { r: number; c: number }
const paramAt = (row: Row | undefined, side: number): ParamDef | null => (row?.kind === "one" ? row.p : row?.kind === "pair" ? (side ? row.r : row.l) : null);

export function SheetScreen() {
  const hub = useHub();
  const { mine, rr, links } = hub;
  const carMenu = useCarMenu();
  const [only, setOnly] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState<Cell>({ r: 1, c: Math.max(0, (mine.length - 1) * 2) });
  const [to, setTo] = useState<Cell | null>(null);
  const [typing, setTyping] = useState<{ text: string; fresh: boolean } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  // Moving focus back to the sheet blurs the field, which must not save again.
  const closing = useRef(false);

  const rows = useMemo(() => {
    const f = q.trim().toLowerCase();
    const varies = (row: Row) => row.kind === "head" || (row.kind === "calc" ? new Set(mine.map((s) => row.text(s))).size > 1 : [paramAt(row, 0), paramAt(row, 1)].some((p) => p && new Set(mine.map((s) => norm(getParamValue(s, p)))).size > 1));
    const all = rowsOf(rr, links, mine).filter((r) => (r.kind === "head" || !f || r.label.toLowerCase().includes(f)) && (!only || varies(r)));
    return all.filter((r, i) => r.kind !== "head" || (all[i + 1] && all[i + 1]!.kind !== "head"));
  }, [rr, links, mine, only, q]);

  const end = to ?? at;
  const box = { r0: Math.min(at.r, end.r), r1: Math.max(at.r, end.r), c0: Math.min(at.c, end.c), c1: Math.max(at.c, end.c) };
  const cur = mine[Math.min(mine.length - 1, Math.floor(end.c / 2))] ?? null;
  // One value takes both halves of its column.
  const inBox = (r: number, c: number, wide: boolean) => r >= box.r0 && r <= box.r1 && (wide ? c + 1 >= box.c0 && c <= box.c1 : c >= box.c0 && c <= box.c1);

  useEffect(() => { grid.current?.querySelector(`[data-cell="${end.r}:${end.c}"], [data-cell="${end.r}:${end.c - (end.c % 2)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [end.r, end.c, mine.length]);

  const write = (cells: { s: Setup; p: ParamDef; v: ParamValue }[], many?: string) => {
    const by = new Map<string, { now: Record<string, ParamValue>; was: Record<string, ParamValue> }>();
    for (const { s, p, v } of cells) {
      if (norm(getParamValue(s, p)) === norm(v)) continue;
      const e = by.get(s.id) ?? { now: {}, was: {} };
      e.now[p.path] = v; e.was[p.path] = getParamValue(s, p);
      by.set(s.id, e);
    }
    for (const [id, e] of by) hub.edit("setups", id, e.now);
    if (many && by.size) hub.note.show({ text: many, action: { label: "Undo", run: () => { for (const [id, e] of by) hub.edit("setups", id, e.was); } } });
  };
  const move = (dr: number, dc: number, grow = false) => {
    const from = grow ? end : at;
    let r = from.r + dr;
    while (rows[r]?.kind === "head") r += dr || 1;
    if (!rows[r]) r = from.r;
    const step = rows[r]?.kind === "pair" ? 1 : 2;
    const c = Math.max(0, Math.min(mine.length * 2 - 1, step === 2 && dc ? (Math.floor(from.c / 2) + dc) * 2 : from.c + dc));
    if (grow) setTo({ r, c }); else { setAt({ r, c }); setTo(null); }
  };
  const close = () => {
    setTyping(null);
    closing.current = true;
    grid.current?.focus({ preventScroll: true });
    closing.current = false;
  };
  const commit = (dr: number, dc: number) => {
    const p = paramAt(rows[at.r], at.c % 2), s = mine[Math.floor(at.c / 2)];
    if (typing && p && s) {
      const v = parse(p, typing.text);
      if (v === undefined) { const l = limitsOf(p); hub.note.show({ tone: "error", text: l ? `That goes from ${l[0]} to ${l[1]}.` : "That needs a number." }); return; }
      write([{ s, p, v }]);
    }
    if (dr || dc) move(dr, dc);
    close();
  };
  const begin = (text?: string) => {
    const p = paramAt(rows[at.r], at.c % 2), s = mine[Math.floor(at.c / 2)];
    if (!p || !s) return;
    setTo(null);
    setTyping({ text: text ?? String(getParamValue(s, p) ?? ""), fresh: text !== undefined });
  };
  const clear = () => {
    const cells: { s: Setup; p: ParamDef; v: ParamValue }[] = [];
    for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) { const p = paramAt(rows[r], c % 2), s = mine[Math.floor(c / 2)]; if (p && s) cells.push({ s, p, v: p.kind === "text" ? "" : null }); }
    write(cells, cells.length > 1 ? "Cleared." : undefined);
  };
  const onKey = (e: KeyboardEvent) => {
    if (typing || !mine.length) return;
    const k = e.key;
    const go: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (go[k] && !e.ctrlKey && !e.metaKey && !e.altKey) move(go[k]![0], go[k]![1], e.shiftKey);
    else if (k === "Enter" || k === "F2") begin();
    else if (k === "Delete" || k === "Backspace") clear();
    else if (k === "Escape" && to) setTo(null);
    else if (k.length === 1 && k !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) begin(k);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // Tabs and line breaks, so a block goes to and from Excel.
  const copy = () => {
    const out: string[] = [];
    for (let r = box.r0; r <= box.r1; r++) {
      const row = rows[r]!;
      if (row.kind === "head") continue;
      const line: string[] = [];
      for (let c = box.c0; c <= box.c1; c++) { const s = mine[Math.floor(c / 2)], p = paramAt(row, c % 2); line.push(!s ? "" : row.kind === "pair" ? String(getParamValue(s, p!) ?? "") : c % 2 && c > box.c0 ? "" : row.kind === "calc" ? row.text(s) : String(getParamValue(s, p!) ?? "")); }
      out.push(line.join("\t"));
    }
    return out.join("\n");
  };
  const paste = (text: string) => {
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    const one = lines.length === 1 && lines[0]!.length === 1;
    const cells: { s: Setup; p: ParamDef; v: ParamValue }[] = [];
    let bad = 0;
    const add = (r: number, c: number, t: string) => {
      const p = paramAt(rows[r], c % 2), s = mine[Math.floor(c / 2)];
      if (!p || !s || (rows[r]!.kind === "one" && c % 2 && c > box.c0)) return;
      const v = parse(p, t);
      if (v === undefined) bad++; else cells.push({ s, p, v });
    };
    if (one) for (let r = box.r0; r <= box.r1; r++) for (let c = box.c0; c <= box.c1; c++) add(r, c, lines[0]![0]!);
    else { let r = box.r0; for (const l of lines) { while (rows[r]?.kind === "head") r++; l.forEach((t, i) => add(r, box.c0 + i, t)); r++; } }
    write(cells, `${plural(cells.length, "value")} pasted.${bad ? ` ${plural(bad, "value")} did not fit and ${bad === 1 ? "was" : "were"} left out.` : ""}`);
  };
  const down = (r: number, c: number) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (typing) commit(0, 0);
    if (e.shiftKey) setTo({ r, c }); else { setAt({ r, c }); setTo(null); }
    drag.current = true;
    window.addEventListener("pointerup", () => { drag.current = false; }, { once: true });
  };

  const bar = (
    <ModuleBar title={hub.car?.name ?? "Setup"} titleMenu={carMenu} sub={mine.length ? plural(mine.length, "setup") : "No setups yet"}
      commands={<><ToolButton icon={IconPlus} label="New empty setup" why={hub.car ? null : "Add a car first"} onClick={() => void hub.addSetup()} /><ToolButton icon={IconCopy} label="New version from this one" why={cur ? null : "Pick a setup"} onClick={() => cur && void hub.addSetup(cur).then((s) => { if (s) setAt({ r: at.r, c: mine.length * 2 }); })} /></>}
      filter={{ value: q, onChange: setQ, placeholder: "Filter rows", onLeave: () => grid.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
  );
  if (!mine.length) return <>{bar}<Frame body={<Empty note={hub.car ? "Each version of the car's setup is a column here, next to the one it came from." : "That adds the car, its springs, wings and drivetrain from the standard sheet, and the 2026 autocross course. What the sheet leaves open stays empty."}
    action={hub.car ? <Button kind="filled" icon={IconPlus} onClick={() => void hub.addSetup()}>New setup</Button> : <Button kind="filled" onClick={() => void startSDM26().then(hub.setCar)}>Start from the SDM26 sheet</Button>}>No setups yet.</Empty>} /></>;

  return (
    <>
      {bar}
      <Frame
        body={<>
          <div ref={grid} className="nx-su-sheet nx-scroll" role="grid" aria-label={`Setup sheet, ${hub.car!.name}`} aria-rowcount={rows.length} aria-colcount={mine.length * 2 + 1} aria-multiselectable tabIndex={0} aria-activedescendant={`su-${end.r}-${rows[end.r]?.kind === "pair" ? end.c : end.c - (end.c % 2)}`}
            onKeyDown={onKey} onCopy={(e) => { if (typing) return; e.clipboardData.setData("text/plain", copy()); e.preventDefault(); }} onPaste={(e) => { if (typing) return; e.preventDefault(); paste(e.clipboardData.getData("text/plain")); }}>
            <table>
              <colgroup><col style={{ width: 234 }} />{mine.flatMap((s) => [<col key={`${s.id}l`} style={{ width: 66 }} />, <col key={`${s.id}r`} style={{ width: 66 }} />])}<col /></colgroup>
              <thead><tr>
                <th scope="col"><span className="nx-q">Version</span></th>
                {mine.map((s, i) => { const ref = hub.refOf(s), n = changeList(s, ref).length; return (
                  <th key={s.id} scope="col" colSpan={2} className={cx(cur?.id === s.id && "nx-on")}>
                    <button type="button" onClick={() => { setAt({ r: at.r, c: i * 2 }); setTo(null); grid.current?.focus(); }} onDoubleClick={() => hub.go({ at: "setup", id: s.id })} onContextMenu={(e) => openContextMenu(e, setupMenu(hub, s))}>
                      <span className="nx-b6 nx-cut">{nameOf(s)}</span>
                      <span className="nx-q nx-s12 nx-cut">{hub.pinned === s.id ? "Compared with" : ref ? (n ? `${plural(n, "change")}` : "No changes") : dateText(s.created_at)}{s.ready ? ", ready" : ""}</span>
                    </button>
                  </th>); })}
                <th aria-hidden />
              </tr></thead>
              <tbody>
                {rows.map((row, r) => row.kind === "head"
                  ? <tr key={row.id} className="nx-su-head"><th scope="rowgroup">{row.label}</th><td aria-hidden colSpan={mine.length * 2 + 1} /></tr>
                  : <tr key={row.id}>
                    <th scope="row"><span className="nx-cut">{row.label}</span>{row.unit && <span className="nx-q nx-s12">{row.unit}</span>}</th>
                    {mine.flatMap((s, i) => {
                      const ref = hub.refOf(s);
                      return (row.kind === "pair" ? [0, 1] : [0]).map((side) => {
                        const c = i * 2 + side, p = paramAt(row, side), wide = row.kind !== "pair";
                        const now = row.kind === "calc" ? row.text(s) : String(getParamValue(s, p!) ?? "");
                        const was = !ref ? null : row.kind === "calc" ? row.text(ref) : String(getParamValue(ref, p!) ?? "");
                        const diff = row.kind === "calc" ? !!was && !!now && was !== now : differs(s, ref, p!);
                        const editing = typing && at.r === r && (wide ? Math.floor(at.c / 2) === i : at.c === c);
                        const lead = end.r === r && (wide ? Math.floor(end.c / 2) === i : end.c === c);
                        return (
                          <td key={c} id={`su-${r}-${c}`} role="gridcell" data-cell={`${r}:${c}`} colSpan={wide ? 2 : 1} aria-selected={inBox(r, c, wide)} aria-readonly={row.kind === "calc"} className={cx(diff && "nx-su-diff", side === 0 && "nx-su-first", inBox(r, c, wide) && "nx-su-in", lead && "nx-su-at", row.kind === "calc" && "nx-q")}
                            data-tip={diff ? `Was ${was || "empty"}` : undefined}
                            onPointerDown={down(r, c)} onPointerEnter={() => { if (drag.current) setTo({ r, c }); }} onDoubleClick={() => begin()}>
                            {editing ? <input autoFocus aria-label={`${row.label}, ${nameOf(s)}`} value={typing.text} onFocus={(e) => { if (!typing.fresh) e.target.select(); }} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setTyping({ text: e.target.value, fresh: true })} onBlur={() => typing && !closing.current && commit(0, 0)}
                              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") commit(e.shiftKey ? -1 : 1, 0); else if (e.key === "Tab") { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); } else if (e.key === "Escape") close(); }} /> : <span className="nx-cut">{now}</span>}
                          </td>);
                      });
                    })}
                    <td aria-hidden />
                  </tr>)}
              </tbody>
            </table>
            {!rows.some((r) => r.kind !== "head") && <Empty note={only ? "Every value is the same in all of them." : undefined} action={<Button onClick={() => { setQ(""); setOnly(false); }}>Show all rows</Button>}>{q ? "No row is called that." : "These setups are the same."}</Empty>}
          </div>
          <div className="nx-bn-foot nx-su-foot"><Checkbox checked={only} onChange={(v) => { setOnly(v); setAt({ r: 1, c: at.c }); setTo(null); }}>Only rows that differ</Checkbox><span className="nx-q nx-s12">Bold is changed from {hub.pinned ? nameOf(mine.find((s) => s.id === hub.pinned)!) : "the version before"}. Left and right as seen from the driver's seat.</span></div>
        </>}
        side={cur ? <SetupSide key={cur.id} s={cur} brief /> : undefined}
        strip={<LapStrip value={cur?.id ?? null} onPick={(id) => { setAt({ r: at.r, c: Math.max(0, mine.findIndex((s) => s.id === id)) * 2 }); setTo(null); }} />}
      />
    </>
  );
}
