import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useStored, type MenuItem } from "../kit";
import { matchScore, useCommands, useModulePlace, usePublishTools, useSearchSource, useShell, type ProviderProps, type ToolRow } from "../shell";
import { isHere, factLine } from "./model";
import { readPlace } from "./place";
import { PluginMini, rowIcon } from "./art";
import { dropSessions, marketStore, readBundled, useItems, useMarket } from "./store";

// The frame loads this file. The reads come with Runtime, once someone is signed in.
const Runtime = lazy(() => import("./Runtime"));
const PIN = "helios.next.tools.pinned";

export function MarketProvider({ enabled, visited, active, children }: ProviderProps) {
  const { s } = useShell();
  const uid = enabled ? s.user?.id : undefined;
  // The rows under Tools are not worth slowing the first paint for.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      readBundled();
      setIdle(true);
    }, 1200);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (uid) return;
    marketStore.set(null);
    dropSessions();
  }, [uid]);
  return (
    <>
      {children}
      {(idle || visited.has("marketplace")) && (
        <>
          <ToolRows on={active === "marketplace"} />
          {!visited.has("marketplace") && <ColdCommands />}
          {uid && s.client && (
            <Suspense fallback={null}>
              <Runtime key={uid} onScreen={active === "marketplace"} />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}

/** Its places before Market was opened. Afterwards the module says what it can do itself. */
function ColdCommands() {
  const { open } = useShell();
  const m = useMarket();
  const publish = !!m?.canAnywhere("marketplace.publish");
  const review = !!m?.canAnywhere("marketplace.review");
  useCommands(() => [
    { id: "market.browse", title: "Find more plugins", also: "market store install tools", module: "marketplace", run: () => open("marketplace", { view: "browse" }) },
    { id: "market.here", title: "Plugins on this computer", also: "market installed tools", module: "marketplace", run: () => open("marketplace", { view: "browse", list: "here" }) },
    publish && { id: "market.submit", title: "Send a plugin for review...", also: "publish submit", module: "marketplace", run: () => open("marketplace", { view: "submit" }) },
    publish && { id: "market.yours", title: "Your plugins", also: "market published", module: "marketplace", run: () => open("marketplace", { view: "yours" }) },
    review && { id: "market.review", title: "Review plugins", module: "marketplace", run: () => open("marketplace", { view: "review" }) },
  ], [open, publish, review]);
  return null;
}

/** What is on this computer, one click away, with no store visit. */
function ToolRows({ on }: { on: boolean }) {
  const { open } = useShell();
  const items = useItems();
  const [raw] = useModulePlace<unknown>("marketplace", null);
  const place = readPlace(raw);
  const running = on && place.view === "run" ? place.id : null;
  const [pins, setPins] = useStored<string[]>(PIN, []);
  const rows = useMemo<ToolRow[]>(
    () =>
      items.filter(isHere).sort((a, b) => a.name.localeCompare(b.name)).map((i) => {
        const pinned = pins.includes(i.id);
        const go = () => open("marketplace", { view: "run", id: i.id });
        const menu = (): MenuItem[] => [
          { label: `Open ${i.name}`, run: go },
          { label: "Show in Market", run: () => open("marketplace", { view: "browse", plugin: i.id }) },
          "-",
          { label: pinned ? "Keep it under Tools" : "Keep it above Tools", run: () => setPins(pinned ? pins.filter((x) => x !== i.id) : [...pins, i.id]) },
        ];
        return { id: i.id, label: i.preview ? `${i.name}, preview` : i.name, icon: rowIcon(i.code), dot: i.update, current: running === i.id, pinned, open: go, menu };
      }),
    [items, running, pins, setPins, open],
  );
  usePublishTools(rows);
  useSearchSource({
    id: "plugins", label: "In Market",
    // What is here is already found as a row under Tools.
    search: (q) =>
      items.filter((i) => !isHere(i)).flatMap((i) => {
        const score = Math.max(matchScore(q, i.name), matchScore(q, `${i.name} ${i.team ?? ""} plugin`) * 0.8, matchScore(q, i.about) * 0.4);
        return score > 0 ? [{ id: i.id, kind: "plugin", title: i.name, fact: factLine(i), picture: <PluginMini item={i} />, score, open: () => open("marketplace", { view: "browse", plugin: i.id }) }] : [];
      }),
  });
  return null;
}
