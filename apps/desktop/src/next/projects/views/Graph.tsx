import { memo, useEffect, useMemo, useRef, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";
import type { Subteam, TaskType } from "@helios/pm-ui";
import type { TaskColorProperty } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { GRAPH_LAYOUTS, GRAPH_LAYOUT_LABEL, recallGraphSettings, rememberGraphSettings, type GraphLayout, type GraphSettings } from "@pm/lib/graphSettings";
import { TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { Command, ToolButton, handSelection, type MenuItem } from "../../kit";
import { EMPTY_GRAPH_FILTERS, GRAPH_SORT_LABEL, GraphViewClient, type GraphEmbed, type GraphFilters, type GraphSort } from "@pm/views/GraphViewClient";
import { NEW_LOOK_NODES } from "./GraphNodes";
import { addWaiting } from "../actions";
import { useUi } from "../state";
import { Bar, KeyButton, KeyGroup, KeyRow, LiveTicks, Pick, PickMany, manyWord } from "../parts/Bar";
import { PropKey, fillWord, outlineWord } from "../parts/Key";
import { TeamGlyph } from "../parts/TeamGlyph";

const PROPS: TaskColorProperty[] = ["status", "priority", "subteam", "owner"];
/** The small map cannot read a token: these are the light theme's status tones, mid enough for both grounds. */
const MINI: Record<string, string> = { not_started: "#A39B94", in_progress: "#3F86DC", needs_review: "#C08A2B", blocked: "#D3513F", done: "#3F9A5C" };
/** Classic's layouts and orders, in plain words. */
const LAYOUT_WORD: Partial<Record<GraphLayout, string>> = { lanes: "Subteam lanes", clusters: "Clusters", legacy: "By dependency" };
const SORT_WORD: Record<GraphSort, string> = { criticality: "Most critical first", upcoming: "Soonest due first", subteam_asc: "Subteams A to Z", subteam_desc: "Subteams Z to A" };

const flip = <T,>(s: ReadonlySet<T>, x: T): Set<T> => { const n = new Set(s); if (n.has(x)) n.delete(x); else n.add(x); return n; };

/**
 * Classic's dependency graph engine (layout, pins, authoring edges, clusters) under
 * the new look's own toolbar, filter chips and key. The engine draws only the canvas.
 */
export const Graph = memo(function Graph({ subteam }: { subteam: Subteam | null }) {
  const slug = subteam?.slug ?? null;
  const subteams = usePmStore((s) => s.subteams);
  const [colors, setColors] = useState<GraphSettings>(() => recallGraphSettings(slug));
  const [sort, setSort] = useState<GraphSort>("criticality");
  const [highlight, setHighlight] = useState(false);
  const [filters, setFilters] = useState<GraphFilters>(EMPTY_GRAPH_FILTERS);
  const filtersNow = useRef(filters);
  filtersNow.current = filters;
  const [reset, setReset] = useState(0);
  const [key, setKey] = useState(false);
  const [primary, setPrimary] = usePrimaryOnly();
  useEffect(() => rememberGraphSettings(slug, colors), [slug, colors]);
  // Classic's nodes open its own sheet through the store; here the pick goes to the details pane.
  useEffect(() => {
    const unsub = usePmStore.subscribe((s, p) => {
      if (s.selectedTaskId && s.selectedTaskId !== p.selectedTaskId) {
        const id = s.selectedTaskId;
        usePmStore.getState().selectTask(null);
        useUi.getState().select(handSelection(id));
        useUi.getState().setPrefs({ details: true });
      }
    });
    return () => { unsub(); usePmStore.getState().selectTask(null); };
  }, []);
  const embed = useMemo<GraphEmbed>(() => ({ colors, sort, highlight, filters, reset, connect: addWaiting, nodeTypes: NEW_LOOK_NODES, miniColor: (t) => (t ? (MINI[t.status] ?? "transparent") : "transparent") }), [colors, sort, highlight, filters, reset]);
  const on = filters.subteamIds.size + filters.types.size > 0;
  return (
    <div className="nx-pj-graphwrap">
      <Bar
        label="Graph"
        testId="graph-bar"
        right={
          <>
            {on && <Command onClick={() => setFilters(EMPTY_GRAPH_FILTERS)}>Show all</Command>}
            <KeyButton width={340}>
              {() => (
                <>
                  <PropKey role="Fill" prop={colors.bgProperty} as="fill" />
                  <PropKey role="Outline" prop={colors.outlineProperty} as="edge" />
                  <KeyGroup title="Lines">
                    <KeyRow swatch={<i className="nx-pj-edgekey" />}>Waits on, same subteam</KeyRow>
                    <KeyRow swatch={<i className="nx-pj-edgekey nx-pj-edgex" />}>Waits on, another subteam</KeyRow>
                    <KeyRow swatch={<i className="nx-pj-edgekey nx-pj-edgec" />}>The chain picked, or the critical path</KeyRow>
                  </KeyGroup>
                  <p className="nx-pj-keynote">Faded boxes belong to another subteam. Press a box to follow its chain, its title for the details. Drag from the dot on one box to the dot on another to make it wait.</p>
                </>
              )}
            </KeyButton>
            <span className="nx-pj-fbt"><ToolButton icon={IconRefresh} size={14} label="Put the boxes back" tip="Put the boxes back where the layout had them" onClick={() => setReset(reset + 1)} /></span>
          </>
        }
      >
        <Pick name="Layout" testId="layout" value={LAYOUT_WORD[colors.layout] ?? GRAPH_LAYOUT_LABEL[colors.layout]} items={() => GRAPH_LAYOUTS.map((l): MenuItem => ({ label: LAYOUT_WORD[l] ?? GRAPH_LAYOUT_LABEL[l], checked: colors.layout === l, run: () => setColors({ ...colors, layout: l as GraphLayout }) }))} />
        <Pick name="Order" testId="sort-by" on={sort !== "criticality"} value={SORT_WORD[sort]} items={() => (Object.keys(GRAPH_SORT_LABEL) as GraphSort[]).map((k): MenuItem => ({ label: SORT_WORD[k], checked: sort === k, run: () => setSort(k) }))} />
        <Pick name="Fill" testId="fill-by" value={fillWord(colors.bgProperty)} items={() => PROPS.map((p): MenuItem => ({ label: fillWord(p), checked: colors.bgProperty === p, run: () => setColors({ ...colors, bgProperty: p }) }))} />
        <Pick name="Outline" testId="outline-by" value={outlineWord(colors.outlineProperty)} items={() => PROPS.map((p): MenuItem => ({ label: outlineWord(p), checked: colors.outlineProperty === p, run: () => setColors({ ...colors, outlineProperty: p }) }))} />
        {!subteam && (
          <PickMany
            name="Subteam" testId="filter-subteam" on={filters.subteamIds.size > 0} width={272}
            value={manyWord([...filters.subteamIds], "Every subteam", (id) => subteams.find((x) => x.id === id)?.name ?? "A subteam", "subteams")}
            list={() => <LiveTicks name="Subteam" none="Every subteam" get={() => [...filtersNow.current.subteamIds]} ticks={subteams.map((x) => ({ id: x.id, label: x.name, lead: <TeamGlyph code={x.code} size={14} /> }))} onToggle={(id) => setFilters((f) => ({ ...f, subteamIds: flip(f.subteamIds, id) }))} onNone={() => setFilters((f) => ({ ...f, subteamIds: new Set() }))} />}
          />
        )}
        <PickMany
          name="Type" testId="filter-type" on={filters.types.size > 0}
          value={manyWord([...filters.types], "Any type", (t) => TYPE_WORD[t as keyof typeof TYPE_WORD] ?? t, "types")}
          list={() => <LiveTicks name="Type" none="Any type" get={() => [...filtersNow.current.types]} ticks={TYPE_ORDER.map((t) => ({ id: t, label: TYPE_WORD[t], lead: <i className="nx-pj-dot" data-type={t} /> }))} onToggle={(id) => setFilters((f) => ({ ...f, types: flip(f.types, id as TaskType) }))} onNone={() => setFilters((f) => ({ ...f, types: new Set() }))} />}
        />
        {on && <Pick name="Other tasks" testId="others" on={filters.mode === "hide"} value={filters.mode === "hide" ? "Others hidden" : "Others dimmed"} items={() => [{ label: "Dim others", checked: filters.mode !== "hide", run: () => setFilters({ ...filters, mode: "dim" }) }, { label: "Hide others", checked: filters.mode === "hide", run: () => setFilters({ ...filters, mode: "hide" }) }]} />}
        <Pick
          name="Show" testId="show" on={highlight || (!!subteam && primary)}
          value={[highlight && "Critical path", subteam && primary && `Led by ${subteam.name}`].filter(Boolean).join(", ") || "Show"}
          items={() => [
            { label: "Highlight the critical path", checked: highlight, run: () => setHighlight(!highlight) },
            subteam && { label: `Only tasks led by ${subteam.name}`, checked: primary, run: () => setPrimary(!primary) },
          ]}
        />
      </Bar>
      <div className="nx-pj-graph" data-t="graph">
        <GraphViewClient key={slug ?? "all"} teamSlug={slug} embed={embed} />
      </div>
    </div>
  );
});
