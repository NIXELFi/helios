import { useCallback, useEffect, useMemo, useState } from "react";
import { IconCircleArrowDown, IconChecklist, IconDeviceDesktop, IconPackage, IconUpload, IconUser } from "@tabler/icons-react";
import { SubteamGlyph } from "../kit";
import { ModulePlaces, Place, PlaceHead, useCommands, useModulePlace, useShell } from "../shell";
import { Browse } from "./Browse";
import { isHere } from "./model";
import { readPlace, type MarketPlace } from "./place";
import { RunView } from "./Run";
import { closeSession, readBundled, runItem, sessionOf, useItems, useMarket, useSessions } from "./store";
import { Review } from "./Review";
import { Submit } from "./Submit";
import { Yours } from "./Yours";
import type { HelpTopic } from "../../modules/marketplace/authoring/helpContent";
import "./market.css";

export function MarketView() {
  const m = useMarket();
  const { s } = useShell();
  const items = useItems();
  const sessions = useSessions();
  const [raw, go, cold] = useModulePlace<MarketPlace>("marketplace", { view: "browse" });
  const asked = readPlace(raw);
  useEffect(readBundled, []);

  const canPublish = !!m?.canAnywhere("marketplace.publish");
  const canReview = !!m?.canAnywhere("marketplace.review");
  const known = !!m && !m.capsLoading;
  const place: MarketPlace = (asked.view === "review" && known && !canReview) || ((asked.view === "yours" || asked.view === "submit") && known && !canPublish) ? { view: "browse" } : asked;

  // A row under Tools, Search or a button: the place names it, so it starts.
  const runId = place.view === "run" ? place.id : null;
  const runItemNow = runId ? items.find((i) => i.id === runId) : undefined;
  useEffect(() => {
    if (runItemNow && isHere(runItemNow) && !sessionOf(runItemNow.id)) runItem(runItemNow);
  }, [runItemNow]);

  const myTeams = useMemo(() => {
    const mine = new Set<string>();
    const want = s.userSubteamLabel?.trim().toLowerCase();
    for (const t of m?.teams ?? []) if (t.name.toLowerCase() === want) mine.add(t.id);
    return mine;
  }, [m?.teams, s.userSubteamLabel]);
  const teamsWith = useMemo(() => (m?.teams ?? []).map((t) => ({ t, n: items.filter((i) => i.teamId === t.id).length })).filter((x) => x.n > 0), [m?.teams, items]);
  const here = items.filter(isHere).length;
  const newer = items.filter((i) => i.update).length;
  const list = place.view === "browse" ? (place.list ?? "all") : null;
  const [queueN, setQueueN] = useState<number | null>(null);
  const [yoursN, setYoursN] = useState<number | null>(null);
  const [topic, setTopic] = useState<HelpTopic>("getting-started");

  const openRun = useCallback((id: string) => go({ view: "run", id }), [go]);
  const help = useCallback((t: HelpTopic) => {
    setTopic(t);
    go({ view: "submit" });
  }, [go]);

  useCommands(() => [
    { id: "market.browse", title: "Find more plugins", also: "market store install tools", module: "marketplace", run: () => { s.activate("marketplace"); go({ view: "browse" }); } },
    canPublish && { id: "market.submit", title: "Send a plugin for review...", also: "publish submit", module: "marketplace", run: () => { s.activate("marketplace"); go({ view: "submit" }); } },
    canReview && { id: "market.review", title: "Review plugins", module: "marketplace", run: () => { s.activate("marketplace"); go({ view: "review" }); } },
  ], [canPublish, canReview, go]);

  return (
    <>
      <ModulePlaces label="Market">
        <Place icon={IconPackage} label="All plugins" count={m?.loaded || !s.user ? items.length : undefined} current={list === "all"} onOpen={() => go({ view: "browse", list: "all" })} />
        <Place icon={IconDeviceDesktop} label="On this computer" count={here} current={list === "here"} onOpen={() => go({ view: "browse", list: "here" })} />
        {newer > 0 && <Place icon={IconCircleArrowDown} label="Newer" count={newer} current={list === "newer"} onOpen={() => go({ view: "browse", list: "newer" })} />}
        {(canPublish || canReview) && (
          <>
            <PlaceHead>For authors</PlaceHead>
            {canPublish && <Place icon={IconUser} label="Yours" count={yoursN || undefined} current={place.view === "yours"} onOpen={() => go({ view: "yours" })} />}
            {canPublish && <Place icon={IconUpload} label="Send a plugin" current={place.view === "submit"} onOpen={() => go({ view: "submit" })} />}
            {canReview && <Place icon={IconChecklist} label="Review" count={queueN || undefined} current={place.view === "review"} onOpen={() => go({ view: "review" })} />}
          </>
        )}
        {teamsWith.length > 0 && (
          <>
            <PlaceHead>Subteams</PlaceHead>
            {teamsWith.map(({ t, n }) => <Place key={t.id} lead={<SubteamGlyph code={t.code} />} label={t.name} count={n} current={list === t.id} onOpen={() => go({ view: "browse", list: t.id })} />)}
          </>
        )}
      </ModulePlaces>

      <Browse on={place.view === "browse"} list={list ?? "all"} selected={place.view === "browse" ? (place.plugin ?? null) : null} cold={cold} myTeams={myTeams} onSelect={(id) => go({ view: "browse", list: list ?? "all", plugin: id }, { replace: true })} onList={(l) => go({ view: "browse", list: l })} onRun={openRun} />
      {m && canPublish && <Yours on={place.view === "yours"} selected={place.view === "yours" ? (place.at ?? null) : null} cold={cold} onSelect={(at) => go({ view: "yours", at }, { replace: true })} onSend={() => go({ view: "submit" })} onHelp={help} onCount={setYoursN} />}
      {m && canPublish && <Submit on={place.view === "submit"} topic={topic} setTopic={setTopic} onYours={() => go({ view: "yours" })} />}
      {m && canReview && <Review on={place.view === "review"} selected={place.view === "review" ? (place.at ?? null) : null} cold={cold} onSelect={(at) => go({ view: "review", at }, { replace: true })} onRun={openRun} onCount={setQueueN} onHelp={help} />}

      {/* Every plugin that is running keeps its frame, hidden when elsewhere. */}
      {sessions.map((x) => (
        <RunView key={x.id} on={runId === x.id} s={x} item={items.find((i) => i.id === x.id) ?? null} onClose={() => { closeSession(x.id); go({ view: "browse", plugin: x.id }); }} onShow={() => go({ view: "browse", plugin: x.id })} />
      ))}
      {runId && !sessions.some((x) => x.id === runId) && <RunView on s={null} item={runItemNow ?? null} waiting={!!s.user && !m?.loaded} onClose={() => go({ view: "browse", plugin: runId })} onShow={() => go({ view: "browse", plugin: runId })} />}
    </>
  );
}
