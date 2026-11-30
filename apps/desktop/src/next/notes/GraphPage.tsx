import { useMemo, useState } from "react";
import type { Attachments } from "../../modules/amethyst/data/useAttachments";
import { NO_SUBTEAM } from "../../modules/amethyst/data/graph";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { Button, Inspector, ObjectHead, Section, SubteamGlyph, count, cx, dateText, plural } from "../kit";
import { teamCode } from "../system/teams";
import { useFirstFigure } from "./Figure";
import { GraphCanvas } from "./GraphCanvas";
import { graphOf } from "./store";
import { NoteRow } from "./Home";
import { authorOf, carOf, factOf, teamOf } from "./words";

/** All notes and how they link. Picking one says what it is; reading is one press more. */
export function GraphPage({ vault, active, onPick, onRead, onClear }: { vault: KbVault; active: string | null; onPick: (id: string) => void; onRead: (id: string) => void; onClear: () => void }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const teams = useMemo(() => {
    // Islands carry their names on the picture: a key beside it would say it twice.
    if (graphOf(vault).islands) return [];
    const m = new Map<string, number>();
    for (const n of vault.notes) {
      const t = teamOf(n) ?? NO_SUBTEAM;
      m.set(t, (m.get(t) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => (a[0] === NO_SUBTEAM ? 1 : b[0] === NO_SUBTEAM ? -1 : a[0].localeCompare(b[0])));
  }, [vault]);
  const flip = (t: string) => setHidden((was) => {
    const next = new Set(was);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    return next;
  });
  return (
    <div className="nx-stage nx-nt-graphpage" data-pane tabIndex={-1}>
      <GraphCanvas vault={vault} active={active} hidden={hidden} onPick={onPick} onRead={onRead} onClear={onClear} />
      {teams.length > 1 && (
        <div className="nx-nt-legend" role="group" aria-label="Show">
          {teams.map(([t, n]) => {
            const code = teamCode(t);
            const label = t === NO_SUBTEAM ? "Everything else" : t;
            return (
              <button key={t} type="button" className={cx(hidden.has(t) && "nx-nt-off")} aria-pressed={!hidden.has(t)} data-tip={`${label}, ${count(n)}${hidden.has(t) ? ", left out" : ""}`} aria-label={`${label}, ${n}`} onClick={() => flip(t)}>
                {code ? <SubteamGlyph code={code} /> : <i className={t === NO_SUBTEAM ? "nx-nt-sq" : "nx-nt-do"} />}
                {(!code || teams.length <= 4) && <span>{label}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function GraphSide({ note, vault, att, onPick, onRead }: { note: KbNote | null; vault: KbVault; att: Attachments; onPick: (id: string) => void; onRead: (id: string) => void }) {
  const url = useFirstFigure(note, att);
  if (!note) {
    const links = vault.notes.reduce((a, n) => a + n.links.length, 0);
    const back = (n: KbNote) => vault.backlinks.get(n.id)?.length ?? 0;
    const most = vault.notes.filter((n) => back(n) > 0).sort((x, y) => back(y) - back(x) || x.title.localeCompare(y.title)).slice(0, 10);
    return (
      <Inspector label="Graph">
        <Section title="Most linked to">
          {most.length ? <div className="nx-nt-links">{most.map((n) => <NoteRow key={n.id} note={n} fact={plural(back(n), "note")} onRead={onPick} />)}</div> : <p className="nx-q">No note links to another.</p>}
        </Section>
        <Section><p className="nx-q nx-s12">{plural(vault.notes.length, "note")}, {plural(links, "link")}.</p></Section>
      </Inspector>
    );
  }
  const to = note.links.map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n);
  const from = (vault.backlinks.get(note.id) ?? []).map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n);
  return (
    <Inspector label={note.title}>
      {url && <div className="nx-stage nx-nt-gfig"><img src={url} alt="" draggable={false} /></div>}
      <Section>
        <ObjectHead
          name={note.title}
          facts={[carOf(note), teamOf(note)].filter(Boolean).join(", ") + ((authorOf(note) || note.mtimeMs) ? `. ${[authorOf(note), note.mtimeMs ? dateText(note.mtimeMs) : null].filter(Boolean).join(", ")}.` : "")}
          actions={<Button kind="filled" onClick={() => onRead(note.id)}>Read</Button>}
        />
        {note.summary && <p className="nx-nt-sum nx-seltext">{note.summary}</p>}
      </Section>
      {to.length > 0 && <Section title="Links to" count={to.length}><div className="nx-nt-links">{to.slice(0, 40).map((n) => <NoteRow key={n.id} note={n} fact={factOf(n)} onRead={onPick} />)}</div></Section>}
      {from.length > 0 && <Section title="Linked from" count={from.length}><div className="nx-nt-links">{from.slice(0, 40).map((n) => <NoteRow key={n.id} note={n} fact={factOf(n)} onRead={onPick} />)}</div></Section>}
      {to.length + from.length === 0 && <Section><p className="nx-q">Nothing links to it, and it links to nothing.</p></Section>}
    </Inspector>
  );
}
