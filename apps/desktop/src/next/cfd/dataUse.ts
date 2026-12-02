/* How much the saved waves take on this computer. Measured when a run ends and after a clear. */
import { useCallback, useEffect, useState } from "react";
import { useCfd } from "../../modules/cfd/state/CfdContext";

export function useDataUse() {
  const { bridge, state } = useCfd();
  const [bytes, setBytes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const live = Object.values(state.studies).filter((s) => s.status === "running" || s.status === "cancelling").length;
  const measure = useCallback(() => {
    bridge.dataUsageBytes().then((n) => { setBytes(n); setError(null); }).catch(() => setError("The size of the saved waves could not be read"));
  }, [bridge]);
  useEffect(measure, [measure, live]);
  const clear = useCallback(async () => {
    setClearing(true);
    setClearError(null);
    try {
      await bridge.clearAllData();
      measure();
      return true;
    } catch (e) {
      setClearError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setClearing(false);
    }
  }, [bridge, measure]);
  return { bytes, error, again: measure, clear, clearing, clearError };
}
