import { useMemo } from "react";
import { quickNotes } from "../../modules/amethyst/data/facets";
import type { Attachments } from "../../modules/amethyst/data/useAttachments";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { Button, Face, Inspector, Section, SubteamGlyph, count, dateText, subteamColor } from "../kit";
import { teamCode } from "../system/teams";
import { NoteGlyph, NotePicture, useFirstFigure } from "./Figure";
import { untitled } from "./untitled";
import { GraphCanvas } from "./GraphCanvas";
import { authorOf, factOf, folderFact, matrixOf, typesOf } from "./words";

/** What the folder holds: how it hangs together, what was read and written lately, and what nobody wrote down. */
export function Home({ vault, att, recent, onRead, onGraph, onFind, onType }: {
  vault: KbVault;
  att: Attachments;
  recent: readonly string[];
  onRead: (id: string) => void;
  onGraph: () => void;
  onFind: (car: string, team: string) => void;
  onType: (type: string) => void;
}) {
  const m = useMemo(() => matrixOf(vault), [vault]);
  const types = useMemo(() => typesOf(vault), [vault]);
  const read = recent.map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n && recent.includes(n.id)).slice(0, 6);
  const linked = vault.notes.some((n) => n.links.length > 0);
  const last = useMemo(() => vault.notes.filter((n) => n.mtimeMs > 0).sort((a, b) => b.mtimeMs - a.mtimeMs)[0] ?? null, [vault.notes]);
  const random = () => onRead(vault.notes[Math.floor(Math.random() * vault.notes.length)]!.id);
  return (
    <div className="nx-nt-home nx-scroll" data-pane tabIndex={-1}>
      <div className="nx-stage nx-onstage nx-nt-herobox"><div className="nx-nt-hero">
        <div className="nx-stagetitle">
          <h1 className="nx-h-big">What the team knows</h1>
          <div className="nx-q">{folderFact(vault)}</div>
          <div className="nx-actions">
            {linked && <Button onClick={onGraph}>Open graph</Button>}
            <Button onClick={random}>Random note</Button>
          </div>
        </div>
        <div className="nx-nt-heropicbox">{linked && <GraphCanvas vault={vault} active={null} still />}</div>
        {last && <Latest note={last} att={att} onRead={onRead} />}
      </div></div>
      {read.length > 0 && (
        <section className="nx-nt-sec">
          <h2 className="nx-h-pane">Read lately</h2>
          <div className="nx-nt-lately">
            {read.map((n) => (
              <button key={n.id} type="button" onClick={() => onRead(n.id)}>
                <NotePicture note={n} att={att} />
                <span className="nx-nt-latename">{n.title}</span>
                <span className="nx-q nx-s12 nx-cut nx-block">{factOf(n)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {m && (
        <section className="nx-nt-sec">
          <h2 className="nx-h-pane">Written down, by car</h2>
          <div className="nx-nt-matwrap nx-scroll">
            <table className="nx-nt-mat" style={{ minWidth: 190 + m.cars.length * 72 }}>
              <thead>
                <tr><th scope="col">Subteam</th>{m.cars.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
              </thead>
              <tbody>
                {m.rows.map((r) => {
                  const code = teamCode(r.team);
                  return (
                    <tr key={r.team}>
                      <th scope="row">{code ? <SubteamGlyph code={code} /> : <span className="nx-nt-noglyph" />}<span className="nx-cut">{r.team}</span></th>
                      {r.counts.map((n, i) => (
                        <td key={m.cars[i]}>
                          {n > 0 ? (
                            <button type="button" aria-label={`${r.team}, ${m.cars[i]}, ${n}`} onClick={() => onFind(m.cars[i]!, r.team)}>
                              <span className="nx-nt-cells" aria-hidden style={{ color: code ? subteamColor(code, "solid") : "var(--nx-glyph)" }}>
                                {m.max <= 12 ? Array.from({ length: n }, (_, k) => <i key={k} />) : <i style={{ width: Math.max(4, Math.round((n / m.max) * 72)) }} />}
                              </span>
                              <span className="nx-num">{n}</span>
                            </button>
                          ) : (
                            <span className="nx-nt-none" data-tip={`No note of ${r.team} for ${m.cars[i]}`}>none</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {types.length > 1 && (
        <section className="nx-nt-sec">
          <h2 className="nx-h-pane">By kind</h2>
          <div className="nx-nt-kinds">
            {types.slice(0, 8).map((t) => (
              <button key={t.type} type="button" onClick={() => onType(t.type)}>
                <span className="nx-cut">{t.type}</span>
                <span className="nx-nt-kindbar" aria-hidden><i style={{ width: `${(t.n / types[0]!.n) * 100}%` }} /></span>
                <span className="nx-num nx-q">{count(t.n)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** The first words of a note, without its marks. */
export function firstWords(n: KbNote, max = 340): string {
  const t = untitled(n.body, n.title)
    .replace(/```[\s\S]*?```/g, " ").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/^\s*\|.*$/gm, " ").replace(/[*_`]{1,3}/g, "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}...` : t;
}

/** What was written last, as a page: its figure, or how it starts. */
function Latest({ note, att, onRead }: { note: KbNote; att: Attachments; onRead: (id: string) => void }) {
  const url = useFirstFigure(note, att);
  const words = firstWords(note);
  return (
    <button type="button" className="nx-nt-latest" onClick={() => onRead(note.id)}>
      <span className="nx-nt-latehead"><NoteGlyph note={note} /><b className="nx-b6 nx-cut">{note.title}</b></span>
      <span className="nx-q nx-s12">{["Written last", authorOf(note), dateText(note.mtimeMs)].filter(Boolean).join(", ")}</span>
      {url ? <span className="nx-nt-latefig"><img src={url} alt="" draggable={false} /></span> : words ? <span className="nx-nt-latewords">{words}</span> : <span className="nx-q">It has no words yet.</span>}
    </button>
  );
}

export function HomeSide({ vault, onRead }: { vault: KbVault; onRead: (id: string) => void }) {
  const quick = useMemo(() => quickNotes(vault.notes), [vault.notes]);
  const lately = useMemo(() => vault.notes.filter((n) => n.mtimeMs > 0).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 8), [vault.notes]);
  const skipped = vault.skipped ?? [];
  return (
    <Inspector label="Start here">
      {quick.length > 0 && (
        <Section title="Start here">
          <div className="nx-nt-links">{quick.map((q) => <NoteRow key={q.note.id} note={q.note} fact={q.note.summary || factOf(q.note)} onRead={onRead} />)}</div>
        </Section>
      )}
      {lately.length > 0 && (
        <Section title="Written lately">
          <div className="nx-nt-links">{lately.map((n) => <NoteRow key={n.id} note={n} fact={[authorOf(n), dateText(n.mtimeMs)].filter(Boolean).join(", ")} face={authorOf(n)} onRead={onRead} />)}</div>
        </Section>
      )}
      {skipped.length > 0 && (
        <Section title="Not read" count={skipped.length}>
          <p className="nx-q nx-s12">Linked folders are not followed, and these could not be opened.</p>
          <ul className="nx-nt-skip nx-s12 nx-seltext">{skipped.slice(0, 12).map((s) => <li key={s}>{s}</li>)}{skipped.length > 12 && <li className="nx-q">and {count(skipped.length - 12)} more</li>}</ul>
        </Section>
      )}
    </Inspector>
  );
}

export function NoteRow({ note, fact, face, onRead }: { note: KbNote; fact?: string; face?: string | null; onRead: (id: string) => void }) {
  return (
    <button type="button" className="nx-nt-linkrow" onClick={() => onRead(note.id)}>
      <span className="nx-nt-linklead">{face ? <Face name={face} size={20} /> : <NoteGlyph note={note} />}</span>
      <span>
        <span className="nx-cut nx-block">{note.title}</span>
        {fact && <span className="nx-q nx-s12 nx-cut nx-block">{fact}</span>}
      </span>
    </button>
  );
}
