import { Suspense, lazy } from "react";
import type { ProviderProps } from "../../shell";

/** Its words and code wait until Helios has drawn: a menu opened before then just has no "What's this?". */
const Engine = lazy(() => import("./WhatsThis"));

/** Always in the tree, under everything the new look draws. */
export function HelpHost({ children, enabled, active }: ProviderProps) {
  return (
    <>
      {children}
      {enabled && (
        <Suspense fallback={null}>
          <Engine active={active} />
        </Suspense>
      )}
    </>
  );
}
