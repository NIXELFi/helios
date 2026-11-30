import { Suspense, lazy } from "react";
import type { NextModule, ProviderProps } from "../shell";
import { useSearchWoken } from "./wake";

const Sources = lazy(() => import("./Sources"));

/** What Search can find. Nothing loads until the panel was opened once. */
function SearchProvider({ enabled, children }: ProviderProps) {
  const woken = useSearchWoken();
  return (
    <>
      {children}
      {woken && (
        <Suspense fallback={null}>
          <Sources enabled={enabled} />
        </Suspense>
      )}
    </>
  );
}

export const module: NextModule = { Provider: SearchProvider, rank: 90 };
