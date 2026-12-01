import { useEffect, useSyncExternalStore } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import { useVaultFolder } from "../modules/vault/data/useVaultFolder";
import { carBook, type CarBook, type CarsState } from "./car-pictures";

/** The cars and their pictures, read while `on`. `again` asks once more when it changes. */
export function useCarPictures(on: boolean, again?: unknown): CarsState & { book: CarBook; root: string | null } {
  const client = useSupabaseClient();
  const uid = useUser()?.id ?? null;
  const { root } = useVaultFolder(null);
  const book = carBook(client);
  const state = useSyncExternalStore(book.subscribe, book.get);
  useEffect(() => {
    book.forUser(uid);
    if (on && uid) void book.refresh(true);
  }, [book, uid, on, again]);
  return { ...state, book, root };
}

const OLD_MS = 10 * 60_000;
/** A moment after the page is up: its own reads go first. */
const SETTLE_MS = 4000;

/** While `on`, a car that lacks the picture of its newest version gets it from this computer, if it has it. */
export function useCarHealing(on: boolean, manages: boolean): void {
  const client = useSupabaseClient();
  const uid = useUser()?.id ?? null;
  const { root } = useVaultFolder(null);
  useEffect(() => {
    if (!on || !uid) return;
    const book = carBook(client);
    book.forUser(uid);
    let live = true;
    const t = setTimeout(() => void (async () => {
      await book.refreshIfOld(OLD_MS);
      if (live) await book.heal(root, manages);
    })(), SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [client, uid, on, manages, root]);
}
