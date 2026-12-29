// Which panel sections are open. Remembered per section (not per item), so a
// section someone opens stays open as they move between plots, fits and models.

import { useSyncExternalStore } from "react";
import { loadPref, storePref } from "../host";

const PREF = "tirelab.folds";
let state: Record<string, boolean> = {};
let loaded = false;
const ls = new Set<() => void>();
const tell = () => ls.forEach((l) => l());

function load(): void {
  if (loaded) return;
  loaded = true;
  void loadPref<Record<string, boolean>>(PREF).then((v) => {
    if (v && typeof v === "object") {
      state = { ...v, ...state };
      tell();
    }
  });
}

export function setFold(id: string, open: boolean): void {
  state = { ...state, [id]: open };
  tell();
  void storePref(PREF, state);
}

export function useFold(id: string, defaultOpen: boolean): [boolean, (open: boolean) => void] {
  load();
  const v = useSyncExternalStore(
    (cb) => {
      ls.add(cb);
      return () => ls.delete(cb);
    },
    () => state[id],
  );
  return [v ?? defaultOpen, (o) => setFold(id, o)];
}
