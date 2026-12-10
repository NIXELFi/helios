import "./search.css";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { IconChartLine, IconCornerDownRight, IconDiamond, IconFile, IconFolder, IconHelp, IconPuzzle, IconSearch, IconSettings, IconShoppingBag, type TablerIcon } from "@tabler/icons-react";
import { Command as CommandButton, Icon, KEYS, Portal, keyText, openContextMenu, splitName, useLate, useLayer } from "../kit";
import { useCommandList, useSearchSources, matchScore, type SearchHit, type SearchSource } from "../shell/commands";
import { useShell } from "../shell/context";
import { useToolRows } from "../shell/status";
import { PLACES, TOOL_PLACES } from "../shell/places";
import { placeWhy } from "../shell/Sidebar";
import { useModalA11y } from "../../lib/use-modal-a11y";
import { PlainPreview } from "./previews";
import { marks } from "./rank";
import { pushRecent, readRecent, type Recent } from "./recent";
import { setSearchOpen } from "./wake";
import { settingsRows } from "./settingsRows";

interface Row {
  key: string;
  group: string;
  kind: string;
  title: string;
  fact?: string;
  why?: string | null;
  keys?: string;
  icon?: TablerIcon;
  picture?: ReactNode;
  preview?: () => ReactNode;
  run: () => void;
  score: number;
  drag?: SearchHit["drag"];
}

const THINGS = "things";
/** For a hit whose source draws no picture. */
const KIND_ICON: Record<string, TablerIcon> = { run: IconChartLine, note: IconDiamond, folder: IconFolder, purchase: IconShoppingBag };

/**
 * Search and commands. Things come as one list, best first: the picture and the
 * fact say what each is. It never takes a lock and never acts on other people;
 * a command that does opens its line at the object.
 */
export function SearchPanel({ query, onClose }: { query: string | null; onClose: () => void }) {
  const open = query !== null;
  useEffect(() => {
    if (!open) return;
    setSearchOpen(true);
    return () => setSearchOpen(false);
  }, [open]);
  if (query === null) return null;
  return (
    <Portal>
      <Open initial={query} onClose={onClose} />
    </Portal>
  );
}

/** Search's own sources are `s-files`, `s-tasks`... A module that registers `files` itself beats ours. */
export function pickSources(list: readonly SearchSource[]): SearchSource[] {
  const ids = new Set(list.map((s) => s.id));
  return list.filter((s) => !(s.id.startsWith("s-") && ids.has(s.id.slice(2))));
}

/** Things by score in one run, then the commands and places that match. Pure. */
export function arrange(things: readonly Row[], places: readonly Row[], cmds: readonly Row[], max = 48): Row[] {
  const t = [...things].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, max);
  const c = [...cmds, ...places].sort((a, b) => b.score - a.score);
  // `settings`, `new task`, `vault`: a command or a place that is meant goes first.
  const best = t[0]?.score ?? 0;
  const lead = c.filter((r) => r.score >= 200 && r.score > best + 20).slice(0, 3);
  const rest = c.filter((r) => !lead.includes(r)).slice(0, 10);
  return [...lead, ...t, ...rest];
}

/** Typed exactly as people call it. */
const named = (also: string | undefined, query: string): boolean => !!also && query.length > 1 && also.toLowerCase().split(/\s+/).includes(query.toLowerCase());

function Open({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { s, open, openHelp } = useShell();
  const commands = useCommandList();
  const allSources = useSearchSources();
  const sources = useMemo(() => pickSources(allSources), [allSources]);
  const reading = useMemo(() => sources.flatMap((x) => (x.reading ? [x.reading] : [])), [sources]);
  const tools = useToolRows();
  const [q, setQ] = useState(initial);
  const [at, setAt] = useState(0);
  const [hits, setHits] = useState<Record<string, SearchHit[]>>({});
  const [busy, setBusy] = useState(0);
  const [answered, setAnswered] = useState("");
  const [recent, setRecent] = useState<{ r: Recent; hit: SearchHit }[]>([]);
  const slow = useLate(busy > 0, 400);
  const list = useRef<HTMLDivElement>(null);
  const box = useModalA11y(true, onClose);
  useLayer(true, "panel", onClose);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;

  useEffect(() => {
    const ctl = new AbortController();
    if (!q.trim()) {
      setHits({});
      setBusy(0);
      return;
    }
    const t = setTimeout(() => {
      setBusy(sources.length);
      const next: Record<string, SearchHit[]> = {};
      let left = sources.length;
      // Sync sources land together, so the list is set once and does not reshuffle.
      const put = (id: string, r: SearchHit[]) => {
        next[id] = r;
        left--;
        if (left === 0) {
          setHits({ ...next });
          setAnswered(q);
        }
      };
      if (left === 0) setAnswered(q);
      for (const src of sources) {
        Promise.resolve()
          .then(() => src.search(q, ctl.signal))
          .then((r) => !ctl.signal.aborted && put(src.id, r))
          .catch((e) => {
            if (ctl.signal.aborted) return;
            console.error(`search ${src.id} failed`, e);
            put(src.id, []);
          })
          .finally(() => !ctl.signal.aborted && setBusy((n) => n - 1));
      }
      // A slow source must not hold the rest for long.
      setTimeout(() => {
        if (ctl.signal.aborted || left === 0) return;
        setHits({ ...next });
      }, 160);
    }, 60);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, sources]);

  // Recent things are looked up again, so a deleted one is not offered and a picture is of now.
  useEffect(() => {
    const ctl = new AbortController();
    const want = readRecent();
    void Promise.all(want.map(async (r) => {
      const i = r.key.indexOf(":");
      const src = sources.find((x) => x.id === r.key.slice(0, i));
      const id = r.key.slice(i + 1);
      if (!src) return null;
      try {
        const hit = (await src.search(r.title, ctl.signal)).find((h) => h.id === id);
        return hit ? { r, hit } : null;
      } catch {
        return null;
      }
    })).then((list) => !ctl.signal.aborted && setRecent(list.filter((x): x is { r: Recent; hit: SearchHit } => !!x).slice(0, 6)));
    return () => ctl.abort();
  }, [sources]);

  const rows = useMemo<Row[]>(() => {
    const query = q.trim();
    const places: Row[] = [
      ...[...PLACES, ...TOOL_PLACES.filter((p) => p.id !== "org" || s.orgEnabled)].map((p, i): Row => ({
        key: `place:${p.id}`, group: "Go to", kind: "place", title: p.label, icon: p.icon, keys: i < PLACES.length ? KEYS.module(i + 1) : undefined, why: placeWhy(s, p.id),
        run: () => open(p.id), score: Math.max(matchScore(query, p.label), named(p.also, query) ? 600 : matchScore(query, p.also ?? "") * 0.5),
      })),
      ...tools.map((t): Row => ({ key: `tool:${t.id}`, group: "Go to", kind: "place", title: t.label, icon: t.icon ?? IconPuzzle, fact: "Plugin", run: t.open, score: matchScore(query, t.label) })),
    ];
    const own: Row[] = [
      { key: "cmd:settings", group: "Commands", kind: "command", title: "Settings...", icon: IconSettings, keys: "Mod+,", run: () => s.setSettingsTab("general"), score: matchScore(query, "Settings preferences") },
      { key: "cmd:help", group: "Commands", kind: "command", title: "Help", icon: IconHelp, keys: "F1", run: () => openHelp(), score: matchScore(query, "Help") },
      { key: "cmd:report", group: "Commands", kind: "command", title: "Report a problem...", icon: IconHelp, run: () => s.setReportKind("bug"), score: matchScore(query, "Report a problem bug") },
    ];
    // Each pane of Settings by name, Check for updates and the themes: found when typed, never listed unasked.
    const prefs: Row[] = query
      ? settingsRows({ setSettingsTab: s.setSettingsTab, updatePrefs: s.updatePrefs, recheck: s.updater.recheck, vault: s.user !== null && !s.noOrgAccess, theme: s.prefs.theme }).map((x): Row => ({
          key: `cmd:${x.key}`, group: "Commands", kind: "command", title: x.title, fact: x.checked ? "Now" : undefined, icon: IconSettings, run: x.run,
          score: Math.max(matchScore(query, x.title), matchScore(query, `${x.title} ${x.also}`) * 0.6),
        }))
      : [];
    const cmds: Row[] = commands.map((c) => ({
      key: `cmd:${c.id}`, group: "Commands", kind: "command", title: c.title, fact: c.fact, why: c.why, keys: c.keys, icon: c.icon ?? IconCornerDownRight,
      // What it does is shown where it happens.
      run: () => { if (c.module && c.module !== s.active) open(c.module); c.run(); },
      score: Math.max(matchScore(query, `${c.title} ${c.fact ?? ""}`), matchScore(query, `${c.title} ${c.also ?? ""}`) * 0.6, named(c.also, query) ? 260 : 0) + (query && c.module === s.active ? 15 : 0),
    }));
    if (!query) {
      const here = cmds.filter((_, i) => !commands[i]!.quiet && (commands[i]!.module === s.active || commands[i]!.module === undefined)).slice(0, 8).map((r) => ({ ...r, group: "Commands here" }));
      return [
        ...recent.map(({ r, hit }): Row => ({ key: r.key, group: "Recent", kind: hit.kind, title: hit.title, fact: hit.fact, icon: hit.picture ? undefined : (KIND_ICON[hit.kind] ?? IconFile), picture: hit.picture, preview: hit.preview, run: hit.open, score: 0, drag: hit.drag })),
        ...here,
        ...places,
        ...own,
      ];
    }
    const things: Row[] = sources.flatMap((src) => (hits[src.id] ?? []).map((h): Row => ({ key: `${src.id}:${h.id}`, group: THINGS, kind: h.kind, title: h.title, fact: h.fact, icon: h.picture ? undefined : (KIND_ICON[h.kind] ?? IconFile), picture: h.picture, preview: h.preview ?? (() => <PlainPreview icon={KIND_ICON[h.kind] ?? IconFile} title={h.title} lines={[h.fact, src.scope]} />), run: h.open, score: h.score, drag: h.drag })));
    return arrange(things, places.filter((r) => r.score > 0), [...cmds, ...own, ...prefs].filter((r) => r.score > (query && r.group === "Commands" ? 16 : 0)));
  }, [q, s, commands, sources, tools, hits, recent, open, openHelp]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  const go = useCallback((r: Row | undefined) => {
    if (!r || r.why) return;
    if (r.kind !== "place" && r.kind !== "command") pushRecent({ key: r.key, title: r.title, fact: r.fact, kind: r.kind });
    onClose();
    r.run();
  }, [onClose]);
  const onKeyDown = (e: RKeyboardEvent) => {
    const k = e.key;
    const last = rows.length - 1;
    if (k === "ArrowDown") setAt((i) => Math.min(last, i + 1));
    else if (k === "ArrowUp") setAt((i) => Math.max(0, i - 1));
    else if (k === "PageDown") setAt((i) => Math.min(last, i + 10));
    else if (k === "PageUp") setAt((i) => Math.max(0, i - 10));
    else if (k === "Enter" && !e.nativeEvent.isComposing) go(rows[Math.min(at, last)]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const cur = rows[Math.min(at, rows.length - 1)];
  const preview = cur?.preview?.();
  const head = (r: Row, i: number): string | null => {
    const p = rows[i - 1];
    if (p && p.group === r.group) return null;
    if (r.group === THINGS) return offline ? "On this computer only" : p ? "Results" : null;
    return i === 0 && q.trim() && r.group !== "Recent" && rows.every((x) => x.group === r.group) ? null : r.group;
  };
  const waiting = busy > 0 || (q.trim() !== "" && answered !== q && rows.length === 0);

  return (
    <div className="nx-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="Search" className="nx-searchpanel nx-sp" onKeyDown={onKeyDown}>
        <label className="nx-searchfield">
          <Icon as={IconSearch} size={18} />
          <input data-t="search-input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files, tasks, people and commands" aria-label="Search" role="combobox" aria-expanded aria-controls="nx-search-list" aria-activedescendant={cur ? `nx-hit-${Math.min(at, rows.length - 1)}` : undefined} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
          {slow && <span className="nx-q nx-s12">Searching</span>}
        </label>
        <div className="nx-searchbody">
          <div ref={list} id="nx-search-list" role="listbox" aria-label="Results" className="nx-searchlist nx-scroll">
            {rows.length === 0 && !waiting && (
              <div className="nx-sp-none">
                <p>{reading.length ? "Nothing named that yet." : "Nothing named that."}</p>
                <p className="nx-q">{reading.length ? readingText(reading) : covered(sources)}</p>
                <div><CommandButton onClick={() => setQ("")}>Clear</CommandButton></div>
              </div>
            )}
            {rows.length > 0 && q.trim() !== "" && reading.length > 0 && <p className="nx-q nx-s12 nx-sp-reading" role="status">{readingText(reading)}</p>}
            {rows.map((r, i) => {
              const h = head(r, i);
              return (
                <div key={r.key} role="presentation">
                  {h && <div className="nx-pg" role="presentation">{h}</div>}
                  <div
                    id={`nx-hit-${i}`}
                    data-at={i}
                    data-t="search-result"
                    role="option"
                    aria-selected={i === Math.min(at, rows.length - 1)}
                    aria-disabled={r.why ? true : undefined}
                    className="nx-hit"
                    data-tip={r.why ?? undefined}
                    onPointerMove={(e) => (e.movementX || e.movementY) && i !== at && setAt(i)}
                    {...(r.drag ?? {})}
                    onClick={() => go(r)}
                    onContextMenu={(e) => openContextMenu(e, [{ label: "Open", keys: "Enter", run: () => go(r), why: r.why }, r.kind !== "place" && r.kind !== "command" && { label: "Copy name", run: () => void navigator.clipboard?.writeText(r.title) }])}
                  >
                    <span className="nx-hitpic">{r.picture ?? (r.icon ? <Icon as={r.icon} /> : null)}</span>
                    <Title text={r.title} q={q} file={r.kind === "file"} />
                    {(r.why ?? r.fact) && <span className="nx-q nx-cut nx-hitfact">{r.why ?? r.fact}</span>}
                    {r.keys && <span className="nx-q nx-s12 nx-hitkey">{keyText(r.keys)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="nx-sp-side">
            {preview ?? (
              cur && cur.icon && <PlainPreview title={cur.title} lines={[cur.fact, cur.why, cur.keys ? keyText(cur.keys) : null]} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const words = (t: string, q: string) => marks(t, q).map((p, j) => (p.on ? <mark key={j}>{p.t}</mark> : p.t));
/** A file's extension is never cut off: a part and its drawing share the rest of the name. */
function Title({ text, q, file }: { text: string; q: string; file: boolean }) {
  const [stem, ext] = file ? splitName(text) : [text, ""];
  return (
    <span className="nx-sp-title">
      <span className="nx-cut">{words(stem, q)}</span>
      {ext && <span>{words(ext, q)}</span>}
    </span>
  );
}

const readingText = (xs: readonly string[]): string => {
  const t = xs.map((x, i) => (i ? x.toLowerCase() : x)).join(", ");
  return `${t} are still being read.`;
};

function covered(sources: readonly SearchSource[]): string {
  const names = [...new Set(sources.map((x) => (/^In /.test(x.label) ? x.label.slice(3) : /^[A-Z]{2,}/.test(x.label) ? x.label : x.label.toLowerCase())))];
  if (names.length === 0) return "Still reading what can be searched.";
  const last = names[names.length - 1];
  return `Looks in ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last}` : last}.`;
}
