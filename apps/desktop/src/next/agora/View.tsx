import "./agora.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconAdjustmentsHorizontal, IconBell, IconBook2, IconChartPie, IconCheckbox, IconFileImport, IconHelp, IconListDetails, IconPackage, IconReceipt2, IconScale,
  IconShoppingBag, IconTable, IconTruckDelivery, IconChecklist, IconChartAreaLine, IconUserDollar,
} from "@tabler/icons-react";
import { ErrorBlock, LoadingRows, SubteamGlyph, staleText, useStored, readStored, writeStored } from "../kit";
import { ModuleBar, ModulePlaces, Place, useCommands, useModuleActive, useModulePlace, useShell } from "../shell";
import { ON_THE_WAY } from "../../modules/purchasing/lib/api";
import { groupOrders } from "../../modules/purchasing/lib/orders";
import { allEvidence, discrepancies } from "../../modules/purchasing/finance/compute";
import { looseEnds } from "../../modules/purchasing/finance/looseEnds";
import { whereLabel } from "../../modules/purchasing/finance/views/shared";
import { useAgora, type AgoraServices } from "./services";
import { BOOKS, homePlace, placeWhy, readPlace, splitTeams, type Place as P, type PlaceId } from "./place";
import { closeUi, setUi, useUi } from "./ui";
import { clearNote, say } from "./act";
import { letGo } from "./votes/ballot";
import { DONE, PartsPage } from "./PartsPage";
import { SheetPage } from "./sheet/SheetPage";
import { PastePage } from "./sheet/PastePage";
import { OrderSheet } from "./order/OrderSheet";
import { BudgetsPage } from "./budgets/BudgetsPage";
import { PaidPage } from "./books/PaidPage";
import { NewsPage } from "./NewsPage";
import { GuidePage } from "./GuidePage";
import { SeasonPage } from "./books/SeasonPage";
import { LedgerPage } from "./books/LedgerPage";
import { ReimbursePage } from "./books/ReimbursePage";
import { LoosePage } from "./books/LoosePage";
import { BalancesPage } from "./books/BalancesPage";
import { WhatIfPage } from "./books/WhatIfPage";
import { FilesPage } from "./books/FilesPage";

/** What every page gets. */
export interface PageProps {
  a: AgoraServices;
  place: P;
  go: (p: P, o?: { replace?: boolean }) => void;
  /** The place came from storage and nobody touched it yet: nothing is armed. */
  cold: boolean;
  /** `From 2:06 PM` when the last read failed. */
  stale: string | null;
  shown: boolean;
  setShown: (v: boolean) => void;
}

export function View() {
  const a = useAgora();
  if (!a || (a.purAt === null && !a.purError)) return <Plain><LoadingRows rowHeight={44} label="Reading Agora" /></Plain>;
  if (a.purAt === null) return <Plain><ErrorBlock page detail={a.purError} busy={a.loading} onRetry={() => void a.reload()}>{a.off ? "Agora cannot be reached." : "Agora could not be read."}</ErrorBlock></Plain>;
  return <Agora a={a} />;
}

function Plain({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ModuleBar title="Agora" />
      <div className="nx-ag-plain">{children}</div>
    </>
  );
}

const LAST = "helios:next:agora:place";

function Agora({ a }: { a: AgoraServices }) {
  const [raw, goRaw, coldPlace] = useModulePlace<unknown>("agora", null);
  const { open } = useShell();
  const active = useModuleActive();
  // Where nothing was remembered is decided once: a list that empties must not move the window.
  const home = useRef<P | null>(null);
  const place = useMemo<P>(() => {
    if (raw !== null) return readPlace(raw, a);
    home.current ??= readPlace(readStored<unknown>(LAST, null) ?? homePlace(a), a);
    return placeWhy(a, home.current.at) ? homePlace(a) : home.current;
    // The place follows what it was told, not every refresh of the lists; a new item id may be waiting for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, a.can.approve, a.can.order, a.can.books, a.pur.subteams.length, typeof (raw as { item?: unknown } | null)?.item === "string" ? a.purAt : 0]);
  const go = useCallback((p: P, o?: { replace?: boolean }) => {
    goRaw(p, o);
    writeStored(LAST, { at: p.at, team: p.team, view: p.view });
  }, [goRaw]);
  // Asked for by Search before it knew the role: the place it fell back to says why.
  const told = useRef<unknown>(null);
  useEffect(() => {
    if (raw === told.current) return;
    told.current = raw;
    const at = raw && typeof raw === "object" ? (raw as { at?: unknown }).at : null;
    const why = typeof at === "string" && at in TITLE ? placeWhy(a, at as PlaceId) : null;
    // After the effect that clears the note of the place before.
    if (why) setTimeout(() => say(`${why}.`), 0);
  }, [raw]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shown, setShown] = useStored<boolean>("helios:next:agora:details", true);
  const ui = useUi();
  const key = place.at + (place.team ?? "") + (place.view ?? "");
  const before = useRef(key);
  useEffect(() => {
    if (before.current === key) return;
    before.current = key;
    setUi({ line: null, edit: null, back: null });
    clearNote();
    if (place.at !== "votes") letGo();
  }, [key, place.at]);
  useEffect(() => () => closeUi(), []);
  // Copy to a new request opens the form where requests are.
  const seeded = useRef(ui.seed);
  useEffect(() => {
    if (ui.seed && ui.seed !== seeded.current) go({ at: place.at === "team" ? "team" : "requests", team: place.team, form: true });
    seeded.current = ui.seed;
  }, [ui.seed]); // eslint-disable-line react-hooks/exhaustive-deps
  const newRequest = useCallback(() => { setUi({ seed: null, edit: null, line: null }); go({ at: place.at === "team" ? "team" : "requests", team: place.team, form: true }); }, [go, place.at, place.team]);

  useCommands(() => [
    { id: "agora-new", module: "agora" as const, title: "Request a part...", also: "buy order purchase", why: a.can.ask.length ? null : "Needs a role in a subteam", run: () => { open("agora"); newRequest(); } },
    { id: "agora-requests", module: "agora" as const, title: "Your requests", also: "purchases parts asked", run: () => open("agora", { at: "requests" }) },
    { id: "agora-all", module: "agora" as const, title: "All parts", also: "sheet", run: () => open("agora", { at: "all" }) },
    ...(a.can.approve ? [{ id: "agora-votes", module: "agora" as const, title: "Votes", also: "approvals approve", run: () => open("agora", { at: "votes" }) }] : []),
    ...(a.can.order ? [{ id: "agora-order", module: "agora" as const, title: "To order", run: () => open("agora", { at: "order" }) }] : []),
    ...(["orders", "budgets", "news"] as const).flatMap((at) => (placeWhy(a, at) ? [] : [{ id: `agora-${at}`, module: "agora" as const, title: { orders: "Orders", budgets: "Budgets", news: "Agora news" }[at], also: at === "news" ? "inbox" : undefined, run: () => open("agora", { at }) }])),
    ...(a.can.books ? BOOKS.map((at) => ({ id: `agora-${at}`, module: "agora" as const, title: TITLE[at], also: at === "reimburse" ? "books finance reimburse reimbursement receipt" : "books finance", run: () => open("agora", { at }) })) : []),
    { id: "agora-paid", module: "agora" as const, title: "Ask to be paid back...", also: "reimburse reimbursement receipt", run: () => open("agora", { at: "paid", form: true }) },
  ], [a.can.approve, a.can.order, a.can.books, a.can.ask.length, newRequest, open]);

  const stale = a.purError ? staleText(a.purAt ? new Date(a.purAt) : null) : null;
  const props: PageProps = { a, place, go, cold: coldPlace && raw !== null, stale, shown, setShown };

  let page: JSX.Element;
  if (ui.paste && (place.at === "all" || place.at === "requests" || place.at === "team")) page = <PastePage {...props} paste={ui.paste} />;
  else if (place.at === "all") page = <SheetPage {...props} onNew={newRequest} />;
  else if (place.at === "budgets") page = <BudgetsPage {...props} />;
  else if (place.at === "paid") page = <PaidPage {...props} />;
  else if (place.at === "news") page = <NewsPage {...props} />;
  else if (place.at === "guide") page = <GuidePage {...props} />;
  else if (BOOKS.includes(place.at)) {
    page = a.finAt === null
      ? <><ModuleBar title={TITLE[place.at]} /><div className="nx-ag-plain">{a.finError ? <ErrorBlock detail={a.finError} onRetry={() => void a.reload()}>The books could not be read.</ErrorBlock> : <LoadingRows rowHeight={44} label="Reading the books" />}</div></>
      : place.at === "season" ? <SeasonPage {...props} />
      : place.at === "ledger" ? <LedgerPage {...props} />
      : place.at === "reimburse" ? <ReimbursePage {...props} />
      : place.at === "loose" ? <LoosePage {...props} />
      : place.at === "balances" ? <BalancesPage {...props} />
      : place.at === "whatif" ? <WhatIfPage {...props} />
      : <FilesPage {...props} />;
  } else page = <PartsPage key={place.at + (place.team ?? "")} {...props} onNew={newRequest} />;

  return (
    <>
      {active && <Places a={a} place={place} go={go} />}
      {page}
      {ui.order && <OrderSheet a={a} ids={ui.order.ids} asOrder={ui.order.asOrder} />}
    </>
  );
}

export const TITLE: Record<PlaceId, string> = {
  requests: "Your requests", team: "", all: "All parts", votes: "Votes", order: "To order", orders: "Orders", budgets: "Budgets", paid: "Paid by you", news: "News", guide: "How it works",
  season: "Season", ledger: "Ledger", reimburse: "Reimbursements", loose: "Loose ends", balances: "Balances", whatif: "What if", files: "Bring in files",
};

/** Counts for the books: worked out from what is loaded, never stored. */
export function useBookCounts(a: AgoraServices): { loose: number; flags: number; toReview: number } {
  return useMemo(() => {
    if (!a.can.books || a.finAt === null) return { loose: 0, flags: 0, toReview: 0 };
    const ev = allEvidence(a.fin, a.pur.items, whereLabel(a.pur));
    const resolved = new Set(a.fin.resolutions.map((r) => r.key));
    return { loose: looseEnds(a.fin.txns, ev, resolved).length, flags: discrepancies(a.fin, ev).open.length, toReview: a.fin.reimbursements.filter((r) => r.status === "requested").length };
  }, [a.fin, a.pur, a.can.books, a.finAt]);
}

function Places({ a, place, go }: { a: AgoraServices; place: P; go: PageProps["go"] }) {
  const [books, setBooks] = useStored<boolean>("helios:next:agora:books", true);
  const c = useBookCounts(a);
  const mine = a.pur.items.filter((i) => i.requester_id === a.uid && ["PLANNED", "READY", "APPROVED", "ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status)).length;
  const waiting = a.pur.items.filter((i) => i.status === "READY").length;
  const toOrder = a.pur.items.filter((i) => i.status === "APPROVED").length;
  const orders = useMemo(() => groupOrders(a.pur.items, ON_THE_WAY).length, [a.pur.items]);
  const unread = a.pur.notifications.filter((n) => !n.read_at).length;
  const owed = a.fin.reimbursements.filter((r) => r.user_id === a.uid && (r.status === "requested" || r.status === "owed")).length;
  const on = (at: PlaceId) => place.at === at;
  const n = (x: number) => (x > 0 ? x : null);
  const teams = splitTeams(a.can.mine);
  const [more, setMore] = useState(false);
  // The open subteam is never folded away.
  const moreOpen = more || (place.at === "team" && teams.more.some((s) => s.id === place.team));
  const team = (s: (typeof a.can.mine)[number], level: 0 | 1 = 0) => (
    <Place key={s.id} level={level} label={s.name} lead={<SubteamGlyph code={s.code} />} current={place.at === "team" && place.team === s.id} count={n(a.pur.items.filter((i) => i.item_allocations.some((x) => x.subteam_id === s.id) && !DONE.has(i.status)).length)} onOpen={() => go({ at: "team", team: s.id })} />
  );
  const row = (at: PlaceId, icon: Parameters<typeof Place>[0]["icon"], count: number | null = null, level: 0 | 1 = 0) =>
    <Place key={at} label={TITLE[at]} icon={icon} count={count} level={level} current={on(at)} testId={`agora-${at}`} onOpen={() => go({ at })} />;
  return (
    <ModulePlaces label="Agora">
      {row("requests", IconShoppingBag, n(mine))}
      {teams.shown.map((s) => team(s))}
      {teams.more.length > 0 && (
        <>
          <Place level={1} label={`More, ${teams.more.length}`} expanded={moreOpen} onToggle={setMore} onOpen={() => setMore(!moreOpen)} testId="agora-more-teams" />
          {moreOpen && teams.more.map((s) => team(s, 1))}
        </>
      )}
      {row("all", IconTable)}
      {a.can.approve && row("votes", IconCheckbox, n(waiting))}
      {a.can.order && row("order", IconPackage, n(toOrder))}
      {a.can.order && row("orders", IconTruckDelivery, n(orders))}
      {row("budgets", IconChartPie)}
      {row("paid", IconReceipt2, n(owed))}
      {row("news", IconBell, n(unread))}
      {row("guide", IconHelp)}
      {a.can.books && (
        <>
          <Place label="Books" icon={IconBook2} expanded={books} onToggle={setBooks} onOpen={() => setBooks(!books)} />
          {books && (
            <>
              {row("season", IconChartAreaLine, null, 1)}
              {row("ledger", IconListDetails, null, 1)}
              {row("reimburse", IconUserDollar, n(c.toReview), 1)}
              {row("loose", IconChecklist, n(c.loose), 1)}
              {row("balances", IconScale, null, 1)}
              {row("whatif", IconAdjustmentsHorizontal, null, 1)}
              {row("files", IconFileImport, null, 1)}
            </>
          )}
        </>
      )}
    </ModulePlaces>
  );
}
