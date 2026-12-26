import type { AgoraServices } from "./services";
import { ON_THE_WAY, type Item } from "../../modules/purchasing/lib/api";
import { NO_LEDGER_FILTERS, type LedgerFilters } from "../../modules/purchasing/finance/txnForm";
import { canRequestItem } from "../../modules/purchasing/lib/partRules";

export type PlaceId =
  | "requests" | "team" | "all" | "votes" | "order" | "orders" | "budgets" | "paid" | "news" | "guide"
  | "season" | "ledger" | "reimburse" | "loose" | "balances" | "whatif" | "files";

export const BOOKS: readonly PlaceId[] = ["season", "ledger", "reimburse", "loose", "balances", "whatif", "files"];
const ALL: ReadonlySet<string> = new Set<PlaceId>(["requests", "team", "all", "votes", "order", "orders", "budgets", "paid", "news", "guide", ...BOOKS]);

/** Where in Agora. Plain JSON: Back and Forward keep it. */
export interface Place {
  at: PlaceId;
  /** The subteam of `team`. */
  team?: string;
  /** What is selected: an item id, a ledger line, an account, a budget line. */
  sel?: string;
  /** The page inside it (Loose ends: lines or flags; Bring in files: upload, claude, old). */
  view?: string;
  /** The request form is open. */
  form?: boolean;
}

/** Several subteams at once, as the page inside All parts: the ones a shared budget has. */
export const teamsView = (ids: readonly string[]): string => `teams:${ids.join(",")}`;
export const teamsOfView = (view: string | undefined): string[] => (view?.startsWith("teams:") ? view.slice(6).split(",").filter(Boolean) : []);

/** The ledger as it opens for a budget's car and subteams, or for one account. */
export const budgetLines = (car: string | null, ids: readonly string[]): string => `team:${car ?? "team"}:${ids.join(",")}`;
export const accountLines = (id: number): string => `account:${id}`;
export function filtersOfView(view: string | undefined): LedgerFilters | null {
  if (view?.startsWith("account:")) return { ...NO_LEDGER_FILTERS, account: view.slice(8) };
  if (!view?.startsWith("team:")) return null;
  const [, car = "", ids = ""] = view.split(":");
  return { ...NO_LEDGER_FILTERS, car, subteams: ids.split(",").filter(Boolean) };
}

/** Why a place is not for this person, or null. */
export function placeWhy(a: AgoraServices, at: PlaceId): string | null {
  if (at === "votes" && !a.can.approve) return "Execs vote on requests";
  if ((at === "order" || at === "orders") && !a.can.order) return "Execs and the finance team order";
  if (BOOKS.includes(at) && !a.can.books) return "Execs and the finance team see the books";
  return null;
}

export function homePlace(a: AgoraServices): Place {
  if (a.can.approve && a.pur.items.some((i) => i.status === "READY")) return { at: "votes" };
  if (a.can.order && a.pur.items.some((i) => i.status === "APPROVED")) return { at: "order" };
  if (a.pur.items.some((i) => i.requester_id === a.uid)) return { at: "requests" };
  if (a.can.mine[0]) return { at: "team", team: a.can.mine[0].id };
  return { at: "requests" };
}

/** Where a part can be acted on by this person. */
export function placeOfItem(a: AgoraServices, i: Item): Place {
  if (i.status === "READY" && a.can.approve) return { at: "votes", sel: i.id };
  if (i.status === "APPROVED" && a.can.order) return { at: "order", sel: i.id };
  if (i.requester_id === a.uid) return { at: "requests", sel: i.id };
  if (ON_THE_WAY.has(i.status) && a.can.order) return { at: "orders", sel: i.id };
  const team = i.item_allocations.find((x) => a.can.mine.some((m) => m.id === x.subteam_id))?.subteam_id;
  if (team && canRequestItem(a.caps, i)) return { at: "team", team, sel: i.id };
  return { at: "all", sel: i.id };
}

/** Reads a stored or handed place. Anything unknown falls back, nothing throws. */
export function readPlace(raw: unknown, a: AgoraServices): Place {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.item === "string") {
    const i = a.byId.get(r.item);
    return i ? placeOfItem(a, i) : { at: "requests", sel: r.item };
  }
  if (r.new === true) return { at: "requests", form: true };
  if (typeof r.txn === "number") return a.can.books ? { at: "ledger", sel: String(r.txn) } : { at: "requests" };
  const at = typeof r.at === "string" ? r.at : typeof r.place === "string" ? r.place : null;
  if (!at || !ALL.has(at)) return homePlace(a);
  const p: Place = { at: at as PlaceId };
  if (typeof r.team === "string") p.team = r.team;
  if (typeof r.sel === "string") p.sel = r.sel;
  if (typeof r.view === "string") p.view = r.view;
  if (r.form === true) p.form = true;
  if (placeWhy(a, p.at)) return homePlace(a);
  if (p.at === "team" && !a.pur.subteams.some((s) => s.id === p.team)) return a.can.mine[0] ? { at: "team", team: a.can.mine[0].id } : { at: "all" };
  return p;
}

/** The sidebar shows a person's first subteams; the rest fold under one row, so none is lost. */
export const TEAMS_SHOWN = 3;
export function splitTeams<T>(teams: readonly T[]): { shown: T[]; more: T[] } {
  return { shown: teams.slice(0, TEAMS_SHOWN), more: teams.slice(TEAMS_SHOWN) };
}
