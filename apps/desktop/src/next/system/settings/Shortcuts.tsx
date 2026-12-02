import { useMemo, useState } from "react";
import { OS, cx } from "../../kit";
import { Keys } from "../Panel";
import { KEY_GROUPS, chordsText, isRange, shownRows, type KeyRow } from "./keyRows";

/** A plain keyboard, so a key can be found by where it is. Widths are in key units. */
const MAC_LAST: [string, number][] = [["Fn", 1], ["Control", 1], ["Option", 1], ["Cmd", 1.25], ["Space", 5.25], ["Cmd", 1.25], ["Option", 1], ["Left", 1], ["Up", 1], ["Down", 1], ["Right", 1]];
const WIN_LAST: [string, number][] = [["Ctrl", 1.25], ["Win", 1], ["Alt", 1.25], ["Space", 5.75], ["Alt", 1.25], ["Ctrl", 1.25], ["Left", 1], ["Up", 1], ["Down", 1], ["Right", 1]];
const ones = (s: string): [string, number][] => s.split(" ").map((c) => [c, 1]);
const BOARD: [string, number][][] = [
  [["Esc", 1.5], ...ones("F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12"), ["Delete", 1.25]],
  [...ones("` 1 2 3 4 5 6 7 8 9 0 - ="), [OS === "mac" ? "Delete" : "Backspace", 1.75]],
  [["Tab", 1.5], ...ones("Q W E R T Y U I O P [ ]"), ["\\", 1.25]],
  [["Caps", 1.75], ...ones("A S D F G H J K L ; '"), ["Enter", 2]],
  [["Shift", 2.25], ...ones("Z X C V B N M , . /"), ["Shift", 2.5]],
  OS === "mac" ? MAC_LAST : WIN_LAST,
];
if (OS === "mac") BOARD[0] = [["Esc", 1.5], ...ones("F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12"), ["", 1.25]];

/** The caps a chord presses. `?` is Shift and the slash key. */
export function capsOf(r: KeyRow): Set<string> {
  const out = new Set<string>();
  const texts = chordsText(r);
  for (const t of texts) for (const part of t.split(" ")) {
    if (part === "?") {
      out.add("Shift");
      out.add("/");
    } else out.add(part.length === 1 ? part.toUpperCase() : part);
  }
  if (isRange(r)) {
    const a = Number(texts[0]!.slice(-1));
    const b = Number(texts[1]!.slice(-1));
    for (let i = a; i <= b; i++) out.add(String(i));
  }
  return out;
}

export function Shortcuts() {
  const [lit, setLit] = useState<KeyRow | null>(null);
  const used = useMemo(() => {
    const s = new Set<string>();
    for (const g of KEY_GROUPS) for (const r of g.rows) for (const c of capsOf(r)) s.add(c);
    return s;
  }, []);
  const on = useMemo(() => (lit ? capsOf(lit) : null), [lit]);
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-stage nx-sys-kbstage">
        <div className="nx-sys-kb" aria-hidden>
          {BOARD.map((row, i) => (
            <div key={i}>
              {row.map(([cap, w], j) => (
                <span key={j} style={{ flexGrow: w, flexBasis: `${w * 10}px` }} className={cx(!cap && "nx-sys-nokey", used.has(cap) && "nx-sys-used", on?.has(cap) && "nx-sys-lit")}>
                  {cap === "Space" ? "" : cap}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="nx-sys-body nx-scroll">
      <div className="nx-sys-keycols">
        {KEY_GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="nx-h-pane">{g.title}</h3>
            <ul>
              {shownRows(g).map((r) => {
                const t = chordsText(r);
                return (
                  <li key={r.act} onPointerEnter={() => setLit(r)} onPointerLeave={() => setLit(null)}>
                    <span>{r.act}</span>
                    {isRange(r) ? <Keys text={`${t[0]} to ${t[1]!.slice(-1)}`} /> : <span className="nx-sys-keyset">{t.map((x) => <Keys key={x} text={x} />)}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <p className="nx-q nx-s12 nx-sys-foot">Keys of a module work while it is on screen, and never while you type.</p>
      </div>
    </>
  );
}
