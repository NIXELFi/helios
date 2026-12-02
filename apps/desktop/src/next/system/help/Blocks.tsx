import { Fragment } from "react";
import { Mark, keyText } from "../../kit";
import { Keys } from "../Panel";
import { KEY_GROUPS, chordsText, isRange, shownRows, type KeyGroup } from "../settings/keyRows";
import type { Block } from "./model";
import { markHelp, pieces } from "./registry";

/** Words with keys drawn as keys. */
export function Text({ text }: { text: string }) {
  return (
    <>
      {pieces(text).map((p, i) => ("keys" in p ? <Keys key={i} text={keyText(p.keys)} /> : <Fragment key={i}>{p.text}</Fragment>))}
    </>
  );
}

export function KeyTable({ groups }: { groups: readonly KeyGroup[] }) {
  return (
    <div className="nx-hp-keys">
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="nx-h-pane">{g.title}</h3>
          <ul>
            {shownRows(g).map((r) => {
              const t = chordsText(r);
              return (
                <li key={r.act}>
                  <span>{r.act}</span>
                  {isRange(r) ? <Keys text={`${t[0]} to ${t[1]!.slice(-1)}`} /> : <span className="nx-sys-keyset">{t.map((x) => <Keys key={x} text={x} />)}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One topic's body. Every shape a topic can hold. */
export function Blocks({ blocks }: { blocks: readonly Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if ("p" in b) return <p key={i}><Text text={b.p} /></p>;
        if ("h" in b) return <h3 key={i}>{b.h}</h3>;
        if ("note" in b) return <p key={i} className="nx-q nx-hp-note"><Text text={b.note} /></p>;
        if ("steps" in b) return <ol key={i}>{b.steps.map((s, j) => <li key={j}><Text text={s} /></li>)}</ol>;
        if ("list" in b) return <ul key={i}>{b.list.map((s, j) => <li key={j}><Text text={s} /></li>)}</ul>;
        if ("marks" in b) {
          return (
            <dl key={i} className="nx-sys-marks">
              {b.marks.map((n) => {
                const m = markHelp(n);
                if (!m) return null;
                return (
                  <div key={n}>
                    <dt><span className="nx-sys-markbox"><Mark name={n} /></span></dt>
                    <dd><b className="nx-b6">{m.title}</b><span>{m.text}</span></dd>
                  </div>
                );
              })}
            </dl>
          );
        }
        const groups = b.keys === "*" ? KEY_GROUPS : KEY_GROUPS.filter((g) => g.title === b.keys);
        return <KeyTable key={i} groups={groups} />;
      })}
    </>
  );
}
