import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent } from "react";
import {
  IconAbc, IconArrowLeft, IconBook, IconBug, IconBulb, IconChecklist, IconHelp, IconKeyboard, IconMessage2, IconQuestionMark, IconSearch, IconSparkles, type TablerIcon,
} from "@tabler/icons-react";
import { renderMarkdown } from "../../../help/markdown";
import { HOME_SLUG, WIKI_INDEX, getLoadedPage, loadPage, type WikiPage } from "../../../help/pages";
import { useReports } from "../../../shell/report/useReports";
import { openExternal } from "../../../lib/external-links";
import { Button, Command, Empty, ErrorBlock, Icon, LoadingRows, TextField, cx } from "../../kit";
import { nav, placeInfo, useShell, type ShellPlace, type SlotProps } from "../../shell";
import { Panel, PanelClose, SideList, type SideEntry } from "../Panel";
import { ReportDetail } from "../report/ReportDetail";
import { ReportRowButton } from "../report/ReportsPanel";
import { plainManual } from "../words";
import { Blocks, Text } from "./Blocks";
import { MODULE_WORD, type HelpModule, type HelpTopic } from "./model";
import { setWhatsThis } from "./mode";
import { GLOSSARY, relatedOf, topicForPlace, topicOf, topicsOf } from "./registry";
import { searchHelp, type HelpHit } from "./search";
import { takeWanted, useWantTick } from "./want";
import { loadReleases, type Release } from "./whatsNew";
import "../system.css";
import "./help.css";

const MINE = "my-reports";
const WORDS_PAGE = "words";
const NEW_PAGE = "whats-new";
const isWiki = (id: string) => WIKI_INDEX.some((w) => w.slug === id);
/** Pages of the first Help, so links to them still land. */
const OLD: Record<string, string> = { marks: "vault-marks", checkout: "vault-checkout", two: "vault-two", plan: "pm-timeline", run: "logs", buy: "agora-request", away: "offline" };
const MODULES: readonly ShellPlace[] = ["today", "pm", "agora", "logs", "vault", "cfd", "paddock", "setup", "sim", "amethyst", "games", "marketplace", "org"];

const KIND_ICON: Record<HelpTopic["kind"], TablerIcon> = { start: IconBulb, task: IconChecklist, idea: IconQuestionMark, place: IconHelp };
const iconOf = (t: HelpTopic): TablerIcon => (t.kind === "place" && t.module !== "general" && t.module !== "search" && t.module !== "shell" ? placeInfo(t.module).icon : KIND_ICON[t.kind]);

/** A page id Help can show: a topic, a word list, a manual page, your reports. */
export function resolvePage(w: string | null): string | null {
  if (!w) return null;
  const id = OLD[w] ?? w;
  if (id === MINE || id === WORDS_PAGE || id === NEW_PAGE || isWiki(id) || topicOf(id)) return id;
  const word = GLOSSARY.find((g) => g.id === id);
  return word ? WORDS_PAGE : null;
}

/** Help: what this place is, how to do things, the words, the keys, what changed. Opens on where you are. */
export function HelpPanel({ s, onClose }: SlotProps) {
  const { open, openSearch } = useShell();
  const tick = useWantTick();
  const here: HelpModule | null = (s.active as HelpModule | undefined) ?? null;
  const [id, setId] = useState<string>(() => {
    const cur = nav.current();
    return topicForPlace(here, cur && cur.module === here ? cur.place : undefined).id;
  });
  const [q, setQ] = useState("");
  const [word, setWord] = useState<string | null>(null);
  useEffect(() => {
    const raw = takeWanted();
    const w = resolvePage(raw);
    if (w) {
      setId(w);
      setQ("");
      if (w === WORDS_PAGE && raw && raw !== WORDS_PAGE) setWord(raw);
    }
  }, [tick]);
  const mine = useReports({ mine: true });

  const go = (to: string) => {
    setId(to);
    setQ("");
  };
  const inManual = isWiki(id);
  const near = here && here !== "search" && here !== "shell" ? topicsOf(here) : [];
  const items: SideEntry<string>[] = inManual
    ? [{ id: "start", label: "Back to Help", icon: IconArrowLeft }, { head: "The manual" }, ...WIKI_INDEX.map((m) => ({ id: m.slug, label: m.slug === HOME_SLUG ? "What Helios is" : m.title, icon: IconBook }))]
    : [
        ...(near.length ? [{ head: `Here, in ${MODULE_WORD[here!]}` }, ...near.map((t) => ({ id: t.id, label: t.title, icon: iconOf(t) }))] : []),
        { head: "Everywhere" },
        ...topicsOf("general").map((t) => ({ id: t.id, label: t.title, icon: iconOf(t) })),
        { id: WORDS_PAGE, label: "Words", icon: IconAbc, count: GLOSSARY.length },
        { id: NEW_PAGE, label: "What's new", icon: IconSparkles },
        { head: "Every place" },
        ...MODULES.filter((m) => m !== here).map((m) => topicOf(topicForPlace(m).id)!).filter((t) => t.module !== "general").map((t) => ({ id: t.id, label: MODULE_WORD[t.module as HelpModule], icon: iconOf(t) })),
        ...(s.user ? [{ head: "You sent" }, { id: MINE, label: "My reports", icon: IconMessage2, count: mine.loadedAt ? mine.reports.length : null }] : []),
        { head: "Written for the classic look" },
        { id: HOME_SLUG, label: "The manual", icon: IconBook, count: WIKI_INDEX.length },
      ];
  const topic = topicOf(id);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
  }, [id, q]);
  const report = () => {
    onClose();
    s.setReportKind("bug");
  };
  const hits = useMemo(() => searchHelp(q), [q]);
  const pick = (h: HelpHit) => {
    if (h.kind === "word") {
      setWord(h.id);
      go(WORDS_PAGE);
    } else if (h.topic) go(h.topic);
  };
  const onSearchKey = (e: RKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && q) {
      e.preventDefault();
      e.stopPropagation();
      setQ("");
    } else if (e.key === "Enter" && hits[0]) {
      e.preventDefault();
      pick(hits[0]);
    } else if (e.key === "ArrowDown" && hits.length) {
      e.preventDefault();
      box.current?.querySelector<HTMLElement>("[data-hit]")?.focus();
    }
  };
  const trying = (t: HelpTopic) => {
    const tr = t.try;
    if (!tr) return undefined;
    return () => {
      onClose();
      if (tr.kind === "search") openSearch(tr.query);
      else if (tr.kind === "whatsthis") setTimeout(() => setWhatsThis(true), 0);
      else if (tr.kind === "settings") s.setSettingsTab("shortcuts");
      else s.setReportKind("bug");
    };
  };

  return (
    <Panel label="Help" onClose={onClose}>
      <SideList label="Help" items={items} value={q ? "" : id} onChange={go}>
        <div className="nx-sys-sidefield">
          <TextField soft icon={IconSearch} value={q} onChange={setQ} placeholder="Search help" aria-label="Search help" onKeyDown={onSearchKey} data-autofocus="" />
        </div>
      </SideList>
      <div className="nx-sys-main">
        <PanelClose onClose={onClose} />
        <div ref={box} className="nx-sys-page nx-scroll" role="region" aria-label={q ? "Found" : "Page"} tabIndex={-1}>
          {q ? (
            <Hits q={q} hits={hits} onPick={pick} />
          ) : id === MINE ? (
            <Mine q={mine} onReport={report} />
          ) : id === WORDS_PAGE ? (
            <Words lit={word} onGo={go} />
          ) : id === NEW_PAGE ? (
            <WhatsNew />
          ) : topic ? (
            <TopicPage
              t={topic}
              onGo={go}
              onShow={topic.show ? () => { onClose(); open(topic.show!.module, topic.show!.place); } : undefined}
              onTry={trying(topic)}
            />
          ) : (
            <Manual slug={id} onGo={go} />
          )}
          {!q && id !== MINE && (
            <footer className="nx-sys-helpfoot">
              <span className="nx-q nx-s12">Right-click anything, then What's this? Or press <Text text="[[Shift+F1]]" />.</span>
              <Command onClick={report}>This did not help...</Command>
            </footer>
          )}
        </div>
      </div>
    </Panel>
  );
}

const KIND_WORD: Record<HelpHit["kind"], string> = { topic: "Page", word: "Word", action: "In a menu", key: "Key", mark: "Mark" };

function Hits({ q, hits, onPick }: { q: string; hits: readonly HelpHit[]; onPick: (h: HelpHit) => void }) {
  if (!hits.length) {
    return (
      <div className="nx-sys-prose nx-hp-pad">
        <p>Nothing in Help about "{q.trim()}".</p>
        <p className="nx-q">Try fewer words, or the name of a place like Vault or Agora.</p>
      </div>
    );
  }
  const move = (e: RKeyboardEvent<HTMLButtonElement>) => {
    const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const all = [...(e.currentTarget.closest(".nx-hp-hits")?.querySelectorAll<HTMLElement>("[data-hit]") ?? [])];
    all[all.indexOf(e.currentTarget) + d]?.focus();
  };
  return (
    <ul className="nx-hp-hits" aria-label={`${hits.length} found`}>
      {hits.map((h) => {
        const where = h.module && h.module !== "general" ? MODULE_WORD[h.module] : null;
        const goes = h.kind === "word" || !!h.topic;
        return (
          <li key={`${h.kind}:${h.id}`}>
            <button type="button" data-hit="" className={cx("nx-hp-hit", !goes && "nx-hp-still")} onClick={() => goes && onPick(h)} onKeyDown={move} aria-disabled={!goes || undefined}>
              <span className="nx-hp-hitkind nx-q nx-s12">{KIND_WORD[h.kind]}{where ? `, ${where}` : ""}</span>
              <b className="nx-b6">{h.title}</b>
              <span className="nx-hp-hitline"><Text text={h.line} /></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TopicPage({ t, onGo, onShow, onTry }: { t: HelpTopic; onGo: (id: string) => void; onShow?: () => void; onTry?: () => void }) {
  const related = relatedOf(t);
  const where = t.module === "general" ? "Everywhere" : MODULE_WORD[t.module];
  return (
    <article aria-labelledby="nx-hp-title">
      <div className="nx-stage nx-onstage nx-sys-helpstage nx-hp-stage">
        <div>
          <p className="nx-q nx-s12 nx-hp-where">{where}</p>
          <h2 className="nx-h-obj" id="nx-hp-title">{t.title}</h2>
          <p className="nx-hp-summary"><Text text={t.summary} /></p>
          {(onShow || onTry) && (
            <div className="nx-actions">
              {onShow && <Button onClick={onShow}>{t.show!.label}</Button>}
              {onTry && <Button onClick={onTry}>{t.try!.label}</Button>}
            </div>
          )}
        </div>
        <span className="nx-sys-helpicon"><Icon as={iconOf(t)} size={56} stroke={1.25} /></span>
      </div>
      <div className="nx-sys-prose"><Blocks blocks={t.body} /></div>
      {related.length > 0 && (
        <nav className="nx-sys-prose nx-hp-related" aria-label="Also">
          <h3>Also</h3>
          <ul>
            {related.map((r) => (
              <li key={r.id}><Command onClick={() => onGo(r.id)}>{r.title}</Command></li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}

function Words({ lit, onGo }: { lit: string | null; onGo: (id: string) => void }) {
  const sorted = useMemo(() => [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term)), []);
  const ref = useRef<HTMLDListElement>(null);
  useEffect(() => {
    if (lit) ref.current?.querySelector(`[data-word="${CSS.escape(lit)}"]`)?.scrollIntoView?.({ block: "center" });
  }, [lit]);
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-helpstage nx-hp-stage">
        <div>
          <h2 className="nx-h-obj">Words</h2>
          <p className="nx-hp-summary">What the words on the buttons and marks mean.</p>
        </div>
        <span className="nx-sys-helpicon"><Icon as={IconAbc} size={56} stroke={1.25} /></span>
      </div>
      <dl ref={ref} className="nx-sys-prose nx-hp-words">
        {sorted.map((g) => (
          <div key={g.id} data-word={g.id} className={cx(lit === g.id && "nx-hp-lit")}>
            <dt className="nx-b6">{g.term}</dt>
            <dd>
              <Text text={g.text} />
              {g.topic && topicOf(g.topic) && <> <Command onClick={() => onGo(g.topic!)}>More</Command></>}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function WhatsNew() {
  const [list, setList] = useState<Release[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadReleases().then((r) => live && setList(r), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);
  if (failed) return <ErrorBlock>What changed did not load.</ErrorBlock>;
  if (!list) return <LoadingRows rows={8} />;
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-helpstage nx-hp-stage">
        <div>
          <h2 className="nx-h-obj">What's new</h2>
          <p className="nx-hp-summary">What changed in the last few versions.</p>
        </div>
        <span className="nx-sys-helpicon"><Icon as={IconSparkles} size={56} stroke={1.25} /></span>
      </div>
      <div className="nx-sys-prose nx-hp-new">
        {list.map((r) => (
          <section key={r.version} aria-label={`Version ${r.version}`}>
            <h2>{r.version}{r.date ? <span className="nx-q nx-s12"> {r.date}</span> : null}</h2>
            {r.groups.filter((g) => g.items.length).map((g) => (
              <div key={g.title}>
                <h3>{g.title}</h3>
                <ul>{g.items.map((i, n) => <li key={n}>{i}</li>)}</ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

function Manual({ slug, onGo }: { slug: string; onGo: (slug: string) => void }) {
  const [page, setPage] = useState<WikiPage | null>(() => getLoadedPage(slug) ?? null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void loadPage(slug).then((p) => {
      if (!live) return;
      if (p) setPage(p);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [slug, again]);
  const html = useMemo(() => (page ? renderMarkdown(plainManual(page.content)) : ""), [page]);
  const onClick = (e: RMouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const wiki = a.getAttribute("data-wiki-link");
    const repo = a.getAttribute("data-repo-link");
    if (wiki) {
      e.preventDefault();
      const to = wiki.replace(/^#/, "").replace(/\.md.*$/, "").split("/").pop() ?? "";
      if (isWiki(to)) onGo(to);
    } else if (repo) {
      e.preventDefault();
      openExternal(`https://github.com/NIXELFi/helios/blob/main/${repo.replace(/^\.\.\//, "")}`);
    }
  };
  if (failed) return <ErrorBlock onRetry={() => setAgain((n) => n + 1)}>That page did not open.</ErrorBlock>;
  if (!page) return <LoadingRows rows={8} />;
  return (
    <>
      <p className="nx-q nx-s12 nx-sys-manualnote">Written for the classic look. What it says about files, channels and math holds here; places and buttons can differ.</p>
      <div className="nx-sys-prose nx-sys-manual nx-seltext" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}

function Mine({ q, onReport }: { q: ReturnType<typeof useReports>; onReport: () => void }) {
  const [id, setId] = useState<string | null>(null);
  const row = q.reports.find((r) => r.id === id) ?? q.reports[0] ?? null;
  if (!q.loadedAt) return q.error ? <ErrorBlock detail={q.error} onRetry={() => void q.refetch()} busy={q.loading}>Your reports did not load.</ErrorBlock> : <LoadingRows rows={4} rowHeight={44} />;
  if (!row) return <Empty action={<Button icon={IconBug} onClick={onReport}>Report a problem...</Button>}>You have not reported anything.</Empty>;
  return (
    <div className="nx-sys-mine">
      <div className="nx-sys-rrows nx-scroll" role="listbox" aria-label="My reports">
        {q.reports.map((r) => <ReportRowButton key={r.id} r={r} on={r.id === row.id} first={false} onPick={() => setId(r.id)} mine />)}
      </div>
      <div className="nx-scroll"><ReportDetail key={row.id} r={row} mine /></div>
    </div>
  );
}
