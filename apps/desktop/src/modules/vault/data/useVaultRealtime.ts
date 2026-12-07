import { useEffect, useId, useRef } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { VaultId } from "./types";
import { keepChannel } from "../../../lib/realtime-channel";
import { publishVaultEvent, subscribeVaultEvents, type VaultEventTable } from "./vault-events";

const FEED_TABLES: VaultEventTable[] = ["versions", "locks", "files", "folders"];

/**
 * THE vault's realtime connection: one Supabase channel per vault, mounted once
 * (VaultHome). Every `postgres_changes` payload for the pdm tables that drive
 * the vault UI is published to the vault-events bus, and everything that used
 * to open its own channel — the file lists (useVaultRealtime) and the
 * notification feed (useNotifications) — subscribes to the bus instead.
 *
 * RLS gates which rows we receive; the subscription mirrors what the user can
 * SELECT. Cross-vault events are filtered out by the consumers via vaultId
 * checks where relevant.
 */
export function useVaultRealtimeFeed(vaultId: VaultId | undefined): void {
  const client = useSupabaseClient();

  // Per-hook-instance suffix. Supabase realtime topics are keyed by name, so
  // two feeds using the same `vault:<id>` name would collide on one shared
  // topic — events meant for one could be misrouted, and tearing one down can
  // drop the other. A stable, instance-unique id keeps each feed's channel
  // distinct even if two Vault trees are ever mounted at once.
  const instanceId = useId();

  useEffect(() => {
    if (!vaultId) return;
    // One channel, kept open: backoff, fresh session before each rejoin, quick
    // retry on wake (lib/realtime-channel). No-op when a test mock has no realtime.
    return keepChannel(client, {
      label: "[vault realtime]",
      name: `vault:${vaultId}:${instanceId}`,
      build: (ch) => {
        for (const table of FEED_TABLES) {
          ch = ch.on("postgres_changes", { event: "*", schema: "pdm", table }, (payload: unknown) => {
            publishVaultEvent(vaultId, table, payload);
          });
        }
        return ch;
      },
    });
  }, [client, vaultId, instanceId]);
}

/**
 * Subscribe to the vault's realtime events by table. Same callback API as
 * before, but the events now arrive over the in-process bus fed by
 * `useVaultRealtimeFeed` instead of a second Supabase channel of this hook's
 * own — two channels per vault were 2× the realtime subscriptions for no extra
 * information (load audit 2026-09-09, finding 10).
 */
export function useVaultRealtime(
  vaultId: VaultId | undefined,
  cb: {
    // The supabase-js postgres_changes payload is forwarded so callers can apply
    // the change incrementally (FULL replica identity → full new/old row). Typed
    // as unknown here to keep this hook dependency-light; callers cast to the
    // RowEvent shape from apply-events.ts.
    onVersion?: (payload?: unknown) => void;
    onLock?: (payload?: unknown) => void;
    onFile?: (payload?: unknown) => void;
    onFolder?: (payload?: unknown) => void;
  },
) {
  // Keep the callbacks in a ref so inline arrow functions from callers don't
  // tear down + recreate the subscription on every render. The ref must be
  // updated in an effect, not during render — mutating a ref during render
  // violates React's purity model and can land an intermediate value into the
  // ref if a render is discarded (concurrent rendering).
  const cbRef = useRef(cb);
  useEffect(() => { cbRef.current = cb; });

  useEffect(() => {
    if (!vaultId) return;
    return subscribeVaultEvents(vaultId, (table, payload) => {
      const c = cbRef.current;
      if (table === "versions") c.onVersion?.(payload);
      else if (table === "locks") c.onLock?.(payload);
      else if (table === "files") c.onFile?.(payload);
      else if (table === "folders") c.onFolder?.(payload);
    });
  }, [vaultId]);
}
