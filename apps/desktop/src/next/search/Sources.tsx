import { beginDrag } from "../../modules/vault/data/drag-out";
import { toast } from "../../modules/vault/data/toast";
import { IS_WINDOWS } from "../../lib/platform";
import { dragFile } from "../vault/dragOut";
import { vaultStore } from "../vault/services/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconBook, IconFolder, IconShoppingBag } from "@tabler/icons-react";
import type { TaskRow } from "@helios/pm-ui";
import { Face, Icon, PartPicture, TaskRing, dateText, dueText, moneyText, plural, sizeText } from "../kit";
import { matchScore, useSearchSource, useShell, type SearchHit } from "../shell";
import { usePresenceRoster } from "../../shell/presenceStore";
import { placeInfo } from "../shell/places";
import { WIKI_INDEX, loadAllPages, type WikiPage } from "../../help/pages";
import { usePmStore } from "../../modules/pm/lib/pmStore";
import { itemCost, STATUS_LABEL, type Item } from "../../modules/purchasing/lib/api";
import { parseSearchQuery } from "../../modules/vault/lib/propertySearch";
import { setVaultSurface } from "../vault/services";
import { wakeProjects } from "../projects/wake";
import { useTodayAgora } from "../today/data/useAgora";
import { useTodayPm } from "../today/data/usePm";
import { useTodayVault, useVaultProps } from "../today/data/useVault";
import { filmWords, shortName, stageWords, type TodayFile } from "../today/model/files";
import { isMine, openBefore, ringState } from "../today/model/tasks";
import { FilePreview, PersonPreview, PlainPreview, TaskPreview } from "./previews";
import { apart, hay, rank } from "./rank";
import { useSearchOpen } from "./wake";

/** Every real thing Search can find. Mounted when the panel was opened once; each reads the one copy its module keeps. */
export default function Sources({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (enabled) wakeProjects();
  }, [enabled]);
  const open = useSearchOpen();
  // While the panel is up the vault counts as looked at; closed, it may rest.
  useEffect(() => {
    if (!enabled) return;
    setVaultSurface("search", open);
    return () => setVaultSurface("search", false);
  }, [enabled, open]);
  return (
    <>
      {enabled && <Files />}
      {enabled && <Tasks />}
      {enabled && <Purchases />}
      <Help />
    </>
  );
}

const MAX = 24;

/** A file out of the results. What is in the way is said in the Vault, where it can be got. */
export function searchDrag(id: string, show: () => void): SearchHit["drag"] {
  if (!IS_WINDOWS) return undefined;
  return {
    draggable: true,
    onDragStart: (e) => {
      const v = vaultStore.get();
      const f = v?.fileById.get(id);
      const st = v?.states.get(id);
      const here = v && f && st ? [dragFile(f, st)] : [];
      void beginDrag(e, {
        files: here, root: v?.root ?? null, mayMove: false,
        say: (s) => {
          toast(s.text, s.error ? "error" : "info");
          if (s.error) show();
        },
        get: () => show(),
      });
    },
  };
}

function Files() {
  const { open } = useShell();
  const v = useTodayVault(useSearchOpen());
  const [wantProps, setWantProps] = useState(false);
  const props = useVaultProps(wantProps);
  const hays = useMemo(() => v.files.map((f) => hay(f, f.name, [f.where, f.note, f.by], (f.holder?.me ? 25 : 0) + (f.local ? 8 : 0) + (/\.sldprt$/i.test(f.name) ? 24 : /\.sldasm$/i.test(f.name) ? 22 : /\.slddrw$/i.test(f.name) ? 12 : 0), shortName(f.name))), [v.files]);
  const whereOf = useMemo(() => { const m = new Map(v.files.map((f) => [f.id, f.where])); return (id: string) => m.get(id) ?? ""; }, [v.files]);
  const propsNow = useRef(props);
  propsNow.current = props;
  const folders = useMemo(() => v.folders.map((f) => hay(f, f.name, [f.where], 8)), [v.folders]);
  const hit = (f: TodayFile, score: number, extra?: string | null, value?: string): SearchHit => {
    return {
      id: f.id, kind: "file", title: f.name, fact: value ?? (f.state === "behind" && f.local?.num ? `${f.local.num} / ${f.version}` : f.state === "current" || f.state === "unknown" ? (f.version ? `v${f.version}` : "") : f.state === "mineUnsaved" ? "Unsaved" : filmWords(f)), score,
      picture: <PartPicture path={f.local?.path ?? null} sha={f.local?.sha ?? f.latestSha} name={f.name} mini dashed={f.state === "draft"} />,
      preview: () => <FilePreview file={f} words={f.state === "draft" ? "Private to you until you check it in." : stageWords({ ...f, note: null }, { now: new Date() }) || (f.size ? sizeText(f.size) : "")} extra={extra ? `Property ${extra}` : null} />,
      open: () => open("vault", { kind: "file", fileId: f.id }),
      drag: searchDrag(f.id, () => open("vault", { kind: "file", fileId: f.id })),
    };
  };
  useSearchSource({
    id: "s-files", label: "Files", reading: v.status === "loading" ? "Files" : null, scope: v.offlineSince ? "On this computer only" : undefined,
    search: async (q, signal) => {
      const parsed = parseSearchQuery(q);
      if (parsed.propFilters.length) {
        setWantProps(true);
        // Read once, the first time somebody asks for a property. The panel says it is searching.
        for (let i = 0; !propsNow.current && i < 100 && !signal.aborted; i++) await new Promise((r) => setTimeout(r, 120));
        const props = propsNow.current;
        if (!props || signal.aborted) return [];
        const out: SearchHit[] = [];
        for (const f of v.files) {
          const p = props.get(f.id);
          if (!p) continue;
          const found = parsed.propFilters.map((want) => p.find((x) => x.name.toLowerCase().includes(want.key) && x.value.toLowerCase().includes(want.value)));
          if (found.some((x) => !x)) continue;
          const s = parsed.text ? matchScore(parsed.text, f.name) : 50;
          if (s > 0) out.push(hit(f, s, `${found[0]!.name} is ${found[0]!.value}`, found[0]!.value));
          if (out.length >= MAX * 2) break;
        }
        return apart(out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, MAX), whereOf);
      }
      return apart(rank(hays, q, MAX).map((r) => hit(r.item, r.score)), whereOf);
    },
  });
  useSearchSource({
    id: "s-folders", label: "Folders",
    search: (q) => rank(folders, q, 6).map((r) => ({
      id: r.item.id, kind: "folder", title: r.item.name, fact: r.item.where.split(" / ").slice(-2).join(" / "), picture: <Icon as={IconFolder} />, score: r.score,
      preview: () => <PlainPreview icon={IconFolder} title={r.item.name} lines={[r.item.where]} />,
      open: () => open("vault", { kind: "folder", folderId: r.item.id }),
    })),
  });
  return null;
}

function Tasks() {
  const { open, s } = useShell();
  const pm = useTodayPm(useSearchOpen());
  const v = useTodayVault(useSearchOpen());
  const comments = usePmStore((x) => x.comments);
  const projectData = usePmStore((x) => x.projectData);
  const roster = usePresenceRoster(s.presenceStore);
  const others = useMemo(() => pm.elsewhere.length || Object.keys(projectData).length > 1 ? Object.entries(projectData).filter(([id]) => id !== pm.project?.id).flatMap(([, d]) => d.tasks ?? []) : [], [projectData, pm.project, pm.elsewhere]);
  const byTask = useMemo(() => {
    const m = new Map<string, typeof comments>();
    for (const c of [...comments].sort((a, b) => b.created_at.localeCompare(a.created_at))) m.set(c.task_id, [...(m.get(c.task_id) ?? []), c]);
    return m;
  }, [comments]);
  const byId = useMemo(() => new Map(pm.tasks.map((t) => [t.id, t])), [pm.tasks]);
  const names = (id: string | null) => pm.users.find((u) => u.id === id)?.name ?? null;
  const hays = useMemo(() => {
    const one = (t: TaskRow, away: boolean) =>
      hay({ t, away }, t.title, [t.subteam?.name, t.owner?.name, t.description, ...(byTask.get(t.id) ?? []).map((c) => c.body)], (isMine(t, pm.uid) ? 25 : 0) - (t.status === "done" ? 60 : 0) - (away ? 30 : 0));
    return [...pm.tasks.map((t) => one(t, false)), ...others.map((t) => one(t, true))];
  }, [pm.tasks, others, byTask, pm.uid]);
  const projectName = (id: string) => pm.users && usePmStore.getState().projects.find((p) => p.id === id)?.name;
  useSearchSource({
    id: "s-tasks", label: "Tasks", reading: pm.ready ? null : pm.ws.phase === "error" ? null : "Tasks and people", scope: pm.ws.source === "cache" && pm.ws.offlineSince ? "From this computer" : undefined,
    search: (q) => rank(hays, q, MAX).map(({ item: { t, away }, score }) => ({
      id: t.id, kind: "task", title: t.title, fact: t.status === "done" ? "Done" : away ? (projectName(t.project_id) ?? "Another car") : t.due_date ? dueText(t.due_date) : (t.owner?.name ?? "No owner"), score,
      picture: <TaskRing state={ringState(t.status)} code={t.subteam?.code} />,
      preview: () => <TaskPreview task={t} before={openBefore(t, pm.deps, byId)} comments={byTask.get(t.id) ?? []} uid={pm.uid} names={names} />,
      open: () => {
        if (away) usePmStore.getState().setActiveProject(t.project_id);
        open("pm", { task: t.id });
      },
    })),
  });
  const people = useMemo(() => pm.users.map((u) => hay(u, u.name, [u.email, ...pm.subteams.filter((t) => (u.subteam_ids ?? []).includes(t.id)).map((t) => t.name)], 4)), [pm.users, pm.subteams]);
  useSearchSource({
    id: "s-people", label: "People",
    search: (q) => rank(people, q, 8).map(({ item: u, score }) => {
      const teams = pm.subteams.filter((t) => (u.subteam_ids ?? []).includes(t.id));
      const here = s.canSeePresence ? roster.find((r) => r.userId === u.id) : undefined;
      return {
        id: u.id, kind: "person", title: u.name, fact: teams[0]?.name ?? "", score, picture: <Face name={u.name} size={20} />,
        preview: () => (
          <PersonPreview user={u} teams={teams} where={here ? `In ${placeInfo(here.module).label} now` : null}
            tasks={pm.tasks.filter((t) => t.status !== "done" && isMine(t, u.id)).sort((a, b) => (a.due_date ?? "9").localeCompare(b.due_date ?? "9"))}
            held={v.files.filter((f) => f.holder?.id === u.id && f.state !== "draft")} onTask={(id) => open("pm", { task: id })} onFile={(f) => open("vault", { kind: "file", fileId: f.id })} />
        ),
        // Their open tasks, on every subteam.
        open: () => open("pm", { scope: "car", view: "table", who: u.id }),
      };
    }),
  });
  return null;
}

function Purchases() {
  const { open } = useShell();
  const a = useTodayAgora();
  const items = a?.data.items;
  const hays = useMemo(() => (items ?? []).map((i) => hay(i, i.title, [i.code, i.vendor, i.part_number, i.requester_name, i.justification, i.notes, i.vendor_order_id, i.tracking_number], i.status === "CANCELLED" || i.status === "DENIED" ? -30 : i.status === "RECONCILED" ? -15 : 0)), [items]);
  useSearchSource(a ? {
    id: "s-purchases", label: "Purchases",
    search: (q) => rank(hays, q, 12).map(({ item: i, score }) => ({
      id: i.id, kind: "purchase", title: i.title, fact: STATUS_LABEL[i.status], score, picture: <Icon as={IconShoppingBag} />,
      preview: () => <PlainPreview icon={IconShoppingBag} title={i.title} lines={purchaseLines(i)} />,
      open: () => open("agora", { item: i.id }),
    })),
  } : null);
  return null;
}
function purchaseLines(i: Item): (string | null)[] {
  const cost = itemCost(i);
  return [
    [i.code, STATUS_LABEL[i.status]].filter(Boolean).join(", "),
    [i.quantity ? plural(i.quantity, "piece") : null, cost ? moneyText(cost) : null].filter(Boolean).join(", ") || null,
    i.vendor,
    `${i.requester_name}, ${dateText(i.created_at)}`,
    i.est_delivery && i.status === "SHIPPED" ? `Arrives ${dateText(i.est_delivery, { column: true })}` : null,
    i.justification || null,
  ];
}

function Help() {
  const { openHelp } = useShell();
  const [pages, setPages] = useState<WikiPage[] | null>(null);
  useSearchSource({
    id: "s-help", label: "Help",
    search: async (q, signal) => {
      let all = pages;
      if (!all && q.trim().length > 2) {
        all = await loadAllPages().catch(() => null);
        if (signal.aborted) return [];
        if (all) setPages(all);
      }
      const out: SearchHit[] = [];
      // This look's own pages and words first: the manual was written for the classic look.
      if (q.trim().length > 1) {
        const { searchHelp } = await import("../system/help/search");
        if (signal.aborted) return [];
        for (const h of searchHelp(q, 6).filter((x) => x.kind === "topic" || (x.kind === "word" && x.topic))) {
          out.push({ id: `nh:${h.kind}:${h.id}`, kind: "help", title: h.title, fact: "Help", score: 40 + Math.round(h.score * 20), picture: <Icon as={IconBook} />, preview: () => <PlainPreview icon={IconBook} title={h.title} lines={["Help", h.line]} />, open: () => openHelp(h.id) });
        }
      }
      for (const m of WIKI_INDEX) {
        const page = all?.find((p) => p.slug === m.slug);
        const title = page?.title ?? m.title;
        const t = matchScore(q, title);
        const line = page ? lineWith(page.content, q) : null;
        const score = t > 0 ? t : line ? 18 : 0;
        if (score > 0) out.push({ id: m.slug, kind: "help", title, fact: "Help", score: score - 12, picture: <Icon as={IconBook} />, preview: () => <PlainPreview icon={IconBook} title={title} lines={["Help", line]} />, open: () => openHelp(m.slug) });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, 5);
    },
  });
  return null;
}
/** The first line that holds the whole phrase, cleaned of Markdown. */
export function lineWith(content: string, q: string): string | null {
  const want = q.trim().toLowerCase();
  if (want.length < 3) return null;
  for (const raw of content.split("\n")) {
    const line = raw.replace(/[#>*`_|]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s*[\u2013\u2014]\s*/g, ", ").trim();
    if (line.length > 3 && line.toLowerCase().includes(want)) return line.length > 160 ? `${line.slice(0, 157)}...` : line;
  }
  return null;
}
