import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent } from "react";
import { IconChevronDown, IconChevronUp, IconX } from "@tabler/icons-react";
import type { Attachments } from "../../modules/amethyst/data/useAttachments";
import { buildOutline, embedNames, resolveTarget, slugify } from "../../modules/amethyst/data/parse";
import { hlTerms, useNoteFind, useScrollSpy } from "../../modules/amethyst/components/useNoteFind";
import { renderMarkdown } from "../../modules/amethyst/render/markdown";
import { figureCount } from "../../modules/amethyst/data/facets";
import type { KbNote, KbVault } from "../../modules/amethyst/types";
import { Command, Face, Facts, Inspector, Portal, Section, SubteamGlyph, TextField, ToolButton, cx, dateText, plural, reducedMotion, useLayer } from "../kit";
import { useModuleKeys } from "../shell";
import { teamCode } from "../system/teams";
import { NotePicture, useFirstFigure } from "./Figure";
import { NearGraph } from "./GraphCanvas";
import { NoteRow } from "./Home";
import { untitled } from "./untitled";
import { authorOf, carOf, factOf, onEveryCar, pathOf, teamOf, typeOf } from "./words";

export interface NotePageProps {
  note: KbNote;
  vault: KbVault;
  att: Attachments;
  heading: string | null;
  /** Words brought from a search. */
  find: string | null;
  onClearFind: () => void;
  onRead: (id: string, heading?: string) => void;
  onMissing: (target: string) => void;
  onHeading: (slug: string | null) => void;
  scrollRef: React.RefObject<HTMLDivElement>;
}

/** A note as it was written. The first figure stands above it when it has one. */
export function NotePage({ note, vault, att, heading, find, onClearFind, onRead, onMissing, onHeading, scrollRef }: NotePageProps) {
  const content = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const [term, setTerm] = useState("");
  const [figure, setFigure] = useState<{ src: string; caption: string } | null>(null);
  const hero = useFirstFigure(note, att);
  useEffect(() => {
    const names = embedNames(note.body);
    if (names.length) att.ensure(names);
  }, [note.id, note.body, att]);

  const marked = finding ? term : (find ?? "");
  const html = useMemo(
    () =>
      renderMarkdown(untitled(note.body, note.title), {
        resolveWiki: (t) => {
          const n = resolveTarget(t, vault.resolve);
          return { id: n?.id ?? null, exists: !!n };
        },
        resolveEmbed: (n) => att.resolve(n),
        highlight: marked ? hlTerms(marked) : undefined,
        missingAttr: "data-tip",
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.id, note.body, vault.resolve, att.version, marked],
  );
  const { count, index, jump } = useNoteFind({ scroll: scrollRef, content, html, term: marked, noteId: note.id, smooth: !reducedMotion() });
  useScrollSpy({ scroll: scrollRef, content, html, onHeading, edge: 60 });

  // A new note starts at its top, or at the heading the link named.
  useEffect(() => {
    setFinding(false);
    setTerm("");
    const at = heading ? content.current?.querySelector(`[id="${CSS.escape(slugify(heading))}"]`) : null;
    if (at) at.scrollIntoView({ block: "start" });
    else if (!find) scrollRef.current?.scrollTo?.({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, heading]);

  const openFind = useCallback(() => {
    setFinding(true);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
  }, []);
  const closeFind = () => {
    setFinding(false);
    setTerm("");
    if (find) onClearFind();
    scrollRef.current?.focus({ preventScroll: true });
  };
  useModuleKeys({
    "Mod+F": [openFind, { inFields: true }],
    "Mod+G": [() => jump(1), { inFields: true }],
    "Shift+Mod+G": [() => jump(-1), { inFields: true }],
    Escape: finding || find ? closeFind : null,
  });

  const onClick = (e: RMouseEvent) => {
    const el = e.target as HTMLElement;
    const img = el.closest("img.kb-embed") as HTMLImageElement | null;
    if (img) {
      const p = img.closest("p")?.nextElementSibling;
      const cap = p?.tagName === "P" && p.querySelector("em") ? p.textContent?.trim() : null;
      return setFigure({ src: img.src, caption: cap || (img.getAttribute("alt") ?? "") });
    }
    const a = el.closest("a") as HTMLAnchorElement | null;
    if (!a) return;
    const wiki = a.getAttribute("data-wiki");
    if (wiki !== null) {
      e.preventDefault();
      const hash = a.getAttribute("data-wiki-hash") ?? undefined;
      if (!wiki && hash) return content.current?.querySelector(`[id="${CSS.escape(slugify(hash))}"]`)?.scrollIntoView({ block: "start" });
      const id = a.getAttribute("data-wiki-id") ?? resolveTarget(wiki, vault.resolve)?.id;
      if (id) onRead(id, hash);
      else onMissing(wiki);
      return;
    }
    const href = a.getAttribute("href") ?? "";
    if (/^(https?|mailto):/i.test(href)) return; // the app opens these outside
    // A plain link to a file beside the note. The web view must not follow it.
    e.preventDefault();
    if (href.startsWith("#")) return content.current?.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ block: "start" });
    const n = resolveTarget(decodeURIComponent(href).replace(/^(\.\.?\/)+/, ""), vault.resolve);
    if (n) onRead(n.id);
    else onMissing(href);
  };

  const team = teamOf(note);
  const author = authorOf(note);
  const bar = finding || (!!find && count > 0);
  return (
    <div className="nx-nt-page">
      {bar && (
        <div className="nx-nt-find" role="search">
          {finding ? (
            <TextField ref={field} small value={term} onChange={setTerm} placeholder="Find in this note" onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); jump(e.shiftKey ? -1 : 1); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(); }
            }} />
          ) : (
            <span className="nx-cut">{find}</span>
          )}
          <span className="nx-q nx-num">{marked ? (count ? `${index + 1} of ${count}` : "None") : ""}</span>
          <ToolButton icon={IconChevronUp} label="The one before" keys="Shift+Mod+G" onClick={() => jump(-1)} />
          <ToolButton icon={IconChevronDown} label="Next" keys="Mod+G" onClick={() => jump(1)} />
          <ToolButton icon={IconX} label="Close" keys="Escape" onClick={closeFind} />
        </div>
      )}
      <div ref={scrollRef} className="nx-nt-read nx-scroll" data-pane tabIndex={0} aria-label={note.title}>
        {hero ? (
          <div className="nx-stage nx-onstage nx-nt-notestage">
            <button type="button" className="nx-nt-heroimg" aria-label="Open the figure" onClick={() => setFigure({ src: hero, caption: embedNames(note.body)[0] ?? "" })}><img src={hero} alt="" draggable={false} /></button>
            <Title note={note} team={team} author={author} />
          </div>
        ) : (
          <div className="nx-nt-plainhead"><Title note={note} team={team} author={author} /></div>
        )}
        <div ref={content} className="nx-nt-prose nx-seltext" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <Cars note={note} vault={vault} att={att} onRead={onRead} />
      {figure && <Figure {...figure} onClose={() => setFigure(null)} />}
    </div>
  );
}

function Title({ note, team, author }: { note: KbNote; team: string | null; author: string | null }) {
  return (
    <div className="nx-nt-title">
      <h1 className="nx-h-big nx-seltext">{note.title}</h1>
      <div className="nx-q nx-nt-by">
        {author && <><Face name={author} size={18} /><span>{author}</span></>}
        {!author && teamCode(team) && <SubteamGlyph code={teamCode(team)} />}
        <span>{[carOf(note), team, typeOf(note), typeof note.frontmatter.status === "string" ? note.frontmatter.status : null, note.mtimeMs ? dateText(note.mtimeMs) : null].filter(Boolean).join(", ")}</span>
      </div>
    </div>
  );
}

/** The same note for the other cars, side by side. */
function Cars({ note, vault, att, onRead }: { note: KbNote; vault: KbVault; att: Attachments; onRead: (id: string) => void }) {
  const same = useMemo(() => onEveryCar(vault, note), [vault, note]);
  if (!same.length) return null;
  return (
    <div className="nx-nt-cars">
      <div className="nx-b6">{note.basename} on every car</div>
      <div className="nx-nt-carrow">
        {same.map((n) => (
          <button key={n.id} type="button" aria-current={n.id === note.id ? "true" : undefined} className={cx(n.id === note.id && "nx-on")} onClick={() => onRead(n.id)}>
            <NotePicture note={n} att={att} />
            <span><b className="nx-b6 nx-block">{carOf(n)}</b><span className="nx-q nx-s12 nx-block">{n.mtimeMs ? dateText(n.mtimeMs) : ""}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A figure in the full window. Esc or a press anywhere puts it back. */
function Figure({ src, caption, onClose }: { src: string; caption: string; onClose: () => void }) {
  return (
    <Portal>
      <FigureBody src={src} caption={caption} onClose={onClose} />
    </Portal>
  );
}
function FigureBody({ src, caption, onClose }: { src: string; caption: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(true, "panel", onClose);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => back?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={caption || "Figure"} tabIndex={-1} className="nx-nt-full" onClick={onClose} onKeyDown={(e) => { if (e.key === "Escape" || e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <img src={src} alt={caption} draggable={false} />
      {caption && <div className="nx-seltext" onClick={(e) => e.stopPropagation()}>{caption}</div>}
      <ToolButton className="nx-nt-fullx" icon={IconX} label="Close" keys="Escape" onClick={onClose} />
    </div>
  );
}

export function NoteSide({ note, vault, heading, onHeading, onRead, onTag, onFacet, onReveal, reveal }: {
  note: KbNote;
  vault: KbVault;
  heading: string | null;
  onHeading: (slug: string) => void;
  onRead: (id: string) => void;
  onTag: (tag: string) => void;
  onFacet: (key: "car" | "subteam" | "type", v: string) => void;
  onReveal: () => void;
  reveal: string;
}) {
  const outline = useMemo(() => buildOutline(note.body).filter((o) => o.level < 4), [note.body]);
  const to = note.links.map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n);
  const from = (vault.backlinks.get(note.id) ?? []).map((id) => vault.resolve.get(id.toLowerCase())).filter((n): n is KbNote => !!n);
  const str = (k: string) => (typeof note.frontmatter[k] === "string" ? (note.frontmatter[k] as string) : null);
  const facet = (k: "car" | "subteam" | "type") => { const v = str(k); return v ? <Command onClick={() => onFacet(k, v)}>{v}</Command> : null; };
  const top = outline.length ? Math.min(...outline.map((o) => o.level)) : 1;
  return (
    <Inspector label="About this note">
      {(to.length > 0 || from.length > 0) && <div className="nx-stage nx-nt-nearstage"><NearGraph vault={vault} note={note} onPick={onRead} /></div>}
      {outline.length > 1 && (
        <Section title="On this page">
          <div className="nx-nt-outline">
            {outline.map((o) => <button key={o.slug} type="button" aria-current={o.slug === heading ? "location" : undefined} style={{ paddingLeft: 12 + (o.level - top) * 12 }} onClick={() => onHeading(o.slug)}>{o.text}</button>)}
          </div>
        </Section>
      )}
      {from.length > 0 && <Section title="Linked from" count={from.length}><div className="nx-nt-links">{from.slice(0, 30).map((n) => <NoteRow key={n.id} note={n} fact={factOf(n)} onRead={onRead} />)}</div></Section>}
      {to.length > 0 && <Section title="Links to" count={to.length}><div className="nx-nt-links">{to.slice(0, 30).map((n) => <NoteRow key={n.id} note={n} fact={factOf(n)} onRead={onRead} />)}</div></Section>}
      <Section title="About">
        <Facts
          rows={[
            ["Car", facet("car")],
            ["Subteam", facet("subteam")],
            ["Kind", facet("type")],
            ["Status", str("status")],
            ["Pages", str("pages")],
            ["Figures", figureCount(note) || null],
            ["Folder", note.dir ? pathOf(note.dir) : null],
            ["Changed", note.mtimeMs ? dateText(note.mtimeMs, { time: true }) : null],
          ]}
        />
        {note.tags.length > 0 && <div className="nx-nt-tags">{note.tags.slice(0, 16).map((t) => <Command key={t} tip={`Notes that say ${t}`} onClick={() => onTag(t)}>{`#${t}`}</Command>)}{note.tags.length > 16 && <span className="nx-q">{plural(note.tags.length - 16, "more", "more")}</span>}</div>}
        <div className="nx-nt-acts"><Command onClick={onReveal}>{reveal}</Command></div>
      </Section>
    </Inspector>
  );
}
