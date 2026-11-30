import { makeStore } from "./services/store";

/** Set when the engine itself failed: the view says so instead of loading for ever. */
export const engineDead = makeStore<{ message: string; again: () => void } | null>(null);
