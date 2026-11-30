import { useEffect, useRef } from "react";
import { usePurchasing } from "../../modules/purchasing/lib/usePurchasing";
import { useShell } from "../shell";
import { putOwnAgora } from "./data/useAgora";

const STALE_MS = 5 * 60_000;

/** One read for the votes, the orders and what arrived. No polling: Today may be left open all day. */
export default function AgoraFeed({ here }: { here: boolean }) {
  const { s } = useShell();
  const { data, loading, error, reload } = usePurchasing(s.client, false);
  const at = useRef(Date.now());
  useEffect(() => {
    // Null caps means the first load never answered: nothing is known, so nothing is said.
    putOwnAgora(!loading && data.caps ? data : null);
  }, [data, loading, error]);
  useEffect(() => () => putOwnAgora(null), []);
  useEffect(() => {
    if (!here || Date.now() - at.current < STALE_MS) return;
    at.current = Date.now();
    void reload();
  }, [here, reload]);
  // The shell's own minute poll saw something new: that is when the list is worth another read.
  const seen = useRef(s.agoraUnread);
  useEffect(() => {
    if (s.agoraUnread === seen.current) return;
    seen.current = s.agoraUnread;
    at.current = Date.now();
    void reload();
  }, [s.agoraUnread, reload]);
  return null;
}
