import { Suspense, lazy } from "react";
import type { NextModule, ProviderProps } from "../shell/registry";
import { useShell } from "../shell/context";
import { useSearchWoken } from "../search/wake";
import { useAgoraPublished } from "./data/useAgora";

const Runtime = lazy(() => import("./Runtime"));
const AgoraFeed = lazy(() => import("./AgoraFeed"));

function TodayProvider({ enabled, visited, active, children }: ProviderProps) {
  const agora = useAgoraPublished();
  const searched = useSearchWoken();
  const { s } = useShell();
  const uid = enabled ? s.user?.id : undefined;
  return (
    <>
      {children}
      {uid && (
        <Suspense fallback={null}>
          <Runtime key={uid} uid={uid} />
          {!agora && (visited.has("today") || searched) && <AgoraFeed key={`a${uid}`} here={active === "today"} />}
        </Suspense>
      )}
    </>
  );
}

/** Place: `{ on: string | null }`, the thing on the stage (a vault file id, `car`, or `log:<path>`). */
export const module: NextModule = {
  id: "today",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: TodayProvider,
  rank: 80,
};
