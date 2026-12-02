import { usePmStore } from "../../../modules/pm/lib/pmStore";

/**
 * Runs one store write and settles when the server answered. The store stays
 * optimistic and rolls back by itself; this only tells the row which it was.
 * With a task id, another task's failure in the same moment is not blamed on it.
 */
export function settled(run: () => void, taskId?: string): Promise<void> {
  const before = usePmStore.getState().lastWriteError;
  run();
  return new Promise((resolve, reject) => {
    let off = () => {};
    const check = (): boolean => {
      const s = usePmStore.getState();
      const failed = taskId ? (s as { failedWrites?: Record<string, string> }).failedWrites?.[taskId] : undefined;
      const mine = s.lastWriteError && s.lastWriteError !== before && (!taskId || failed !== undefined || !("failedWrites" in s));
      if (mine) {
        off();
        reject(new Error(failed ?? s.lastWriteError!.message));
        return true;
      }
      if (s.inFlightWrites === 0) {
        off();
        resolve();
        return true;
      }
      return false;
    };
    off = usePmStore.subscribe(() => void check());
    check();
  });
}
