import { lazy } from "react";
import type { NextModule } from "../shell";
import { AgoraProvider } from "./Provider";

/*
 * Agora: requests, votes, orders, budgets and the books.
 * `open("agora", place)` from another module takes:
 *   { item: itemId }                       the part, in the place where it can be acted on
 *   { new: true }                          the request form
 *   { place: "votes" | "order" | "requests" | "orders" | "budgets" | "paid" | "news" | "all" }
 *   { txn: ledgerLineId }                  the ledger line
 * Data: `useAgora()` from next/agora/services (null before signed in). One load for the window.
 */
export const module: NextModule = {
  id: "agora",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: AgoraProvider,
  rank: 30,
};
