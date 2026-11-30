import { useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { IconArrowLeft, IconBook, IconBug, IconMessage2, IconSearch } from "@tabler/icons-react";
import { renderMarkdown } from "../../../help/markdown";
import { HOME_SLUG, WIKI_INDEX, getLoadedPage, loadAllPages, loadPage, type WikiPage } from "../../../help/pages";
import { useReports } from "../../../shell/report/useReports";
import { openExternal } from "../../../lib/external-links";
import { Button, Command, Empty, ErrorBlock, Icon, LoadingRows, TextField, useIsDark } from "../../kit";
import { useShell, type SlotProps } from "../../shell";
import { Panel, PanelClose, SideList, type SideEntry } from "../Panel";
import { ReportDetail } from "../report/ReportDetail";
import { ReportRowButton } from "../report/ReportsPanel";
import { MiniWindow } from "../settings/MiniWindow";
import { plainDashes, plainManual } from "../words";
import { PAGES, type HelpPage } from "./pages";
import { takeWanted, useWantTick } from "./want";
import "../system.css";

const MINE = "my-reports";
const isWiki = (id: string) => WIKI_INDEX.some((w) => w.slug === id);

/** Help: short pages about this look, the manual, and what you reported. */
export function HelpPanel({ s, onClose }: SlotProps) {
  const { open } = useShell();
  const tick = useWantTick();
  const [id, setId] = useState<string>("start");
  const [q, setQ] = useState("");
  const [all, setAll] = useState<WikiPage[] | null>(null);
  useEffect(() => {
    const w = takeWanted();
    if (w && (w === MINE || isWiki(w) || PAGES.some((p) => p.id === w))) setId(w);
  }, [tick]);
  useEffect(() => {
    let live = true;
    void loadAllPages().then((p) => live && setAll(p));
    return () => {
      live = false;
    };
  }, []);
  const mine = useReports({ mine: true });

  const titles = useMemo(() => new Map((all ?? []).map((p) => [p.slug, p.title])), [all]);
  const want = q.trim().toLowerCase();
  const hit = (...t: (string | undefined)[]) => !want || t.some((x) => x?.toLowerCase().includes(want));
  const pages = PAGES.filter((p) => hit(p.title, p.text));
  const wiki = WIKI_INDEX.filter((m) => hit(titles.get(m.slug) ?? m.title, all?.find((p) => p.slug === m.slug)?.content));
  const inManual = isWiki(id);
  const items: SideEntry<string>[] = [
    ...(inManual && !want ? [{ id: "start", label: "Back to the guide", icon: IconArrowLeft }] : pages.map((p) => ({ id: p.id, label: p.title, icon: p.icon }))),
    ...(s.user && !want && !inManual ? [{ head: "You sent" }, { id: MINE, label: "My reports", icon: IconMessage2, count: mine.loadedAt ? mine.reports.length : null }] : []),
    // The classic manual is one row with its own list, so twelve old pages do not stand beside this look's own.
    ...(wiki.length && !want && !inManual ? [{ head: "Written for the classic look" }, { id: HOME_SLUG, label: "The manual", icon: IconBook, count: WIKI_INDEX.length }] : []),
    ...(wiki.length && (want || inManual) ? [{ head: "The manual" }] : []),
    ...(want || inManual ? wiki : []).map((m) => ({ id: m.slug, label: plainDashes(m.slug === HOME_SLUG ? "What Helios is" : (titles.get(m.slug) ?? m.title)), icon: IconBook })),
  ];
  const page = PAGES.find((p) => p.id === id);
  const at = PAGES.findIndex((p) => p.id === id);
  const next = at >= 0 ? PAGES[at + 1] : undefined;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
  }, [id]);
  const report = () => {
    onClose();
    s.setReportKind("bug");
  };
  return (
    <Panel label="Help" onClose={onClose}>
      <SideList label="Help" items={items} value={id} onChange={setId}>
        <div className="nx-sys-sidefield">
          <TextField soft icon={IconSearch} value={q} onChange={setQ} placeholder="Search help" onKeyDown={(e) => { if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }} />
        </div>
        {want && pages.length + wiki.length === 0 && <p className="nx-q nx-sys-nohit">Nothing about that.</p>}
      </SideList>
      <div className="nx-sys-main">
        <PanelClose onClose={onClose} />
        <div ref={box} className="nx-sys-page nx-scroll" role="region" aria-label="Page" tabIndex={-1}>
          {id === MINE ? (
            <Mine q={mine} onReport={report} />
          ) : page ? (
            <Short page={page} onOpen={page.place ? () => { onClose(); open(page.place!.id); } : undefined} />
          ) : (
            <Manual slug={id} onGo={setId} />
          )}
          {id !== MINE && (
            <footer className="nx-sys-helpfoot">
              {next ? <Command onClick={() => setId(next.id)}>Next: {next.title}</Command> : <span />}
              <Command onClick={report}>This did not help...</Command>
            </footer>
          )}
        </div>
      </div>
    </Panel>
  );
}

function Short({ page, onOpen }: { page: HelpPage; onOpen?: () => void }) {
  const dark = useIsDark();
  return (
    <>
      <div className="nx-stage nx-onstage nx-sys-helpstage">
        <div>
          <h2 className="nx-h-obj">{page.title}</h2>
          {onOpen && <div className="nx-actions"><Button onClick={onOpen}>{page.place!.label}</Button></div>}
        </div>
        {page.picture ? <span className="nx-sys-helppic"><MiniWindow kind={page.picture} theme={dark ? "dark" : "light"} /></span> : <span className="nx-sys-helpicon"><Icon as={page.icon} size={56} stroke={1.25} /></span>}
      </div>
      <div className="nx-sys-prose">{page.body() as ReactNode}</div>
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
