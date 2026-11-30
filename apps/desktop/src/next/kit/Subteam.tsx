import {
  IconActivity, IconBattery3, IconBolt, IconBoxMultiple, IconDisc, IconEngine, IconFlag, IconPoint,
  IconSettings, IconSteeringWheel, IconStopwatch, IconVectorTriangle, IconWaveSquare, IconWind, type TablerIcon,
} from "@tabler/icons-react";
import type { CSSProperties } from "react";
import { hash } from "./cx";

const CODES = ["AED", "AEM", "BAT", "BRK", "CHA", "DAQ", "DRI", "DRV", "ENG", "HV", "LV", "OPS", "PER", "SUS"] as const;
export type SubteamHue = (typeof CODES)[number];

const GLYPH: Record<string, TablerIcon> = {
  AED: IconWind, AEM: IconBoxMultiple, BAT: IconBattery3, BRK: IconDisc, CHA: IconVectorTriangle, DAQ: IconActivity,
  DRI: IconSteeringWheel, DRV: IconSettings, ENG: IconEngine, HV: IconBolt, LV: IconWaveSquare, OPS: IconFlag, PER: IconStopwatch,
};

/** A code the palette does not know (a new subteam) takes a steady hue from the set. */
export function subteamHue(code: string | null | undefined): SubteamHue {
  const c = (code ?? "").toUpperCase();
  return (CODES as readonly string[]).includes(c) ? (c as SubteamHue) : CODES[hash(c) % CODES.length]!;
}

/** `solid` in progress and late bars, `soft` not started (always with a solid edge), `glyph` 16 px marks and rings. */
export function subteamColor(code: string | null | undefined, part: "solid" | "soft" | "glyph" = "solid"): string {
  const h = subteamHue(code);
  return `var(--nx-t-${h}${part === "solid" ? "" : part === "soft" ? "-s" : "-g"})`;
}

export function SubteamGlyph({ code, size = 16 }: { code: string | null | undefined; size?: number }) {
  const style: CSSProperties = { color: subteamColor(code, "glyph") };
  const c = (code ?? "").toUpperCase();
  if (c === "SUS") {
    return (
      <span className="nx-glyph" style={style}>
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 2.5v3M12 18.5v3M7 5.5h10M7 18.5h10M7.5 8l9 2.2l-9 2.2l9 2.2l-9 2.2" />
        </svg>
      </span>
    );
  }
  const G = GLYPH[c] ?? IconPoint;
  return (
    <span className="nx-glyph" style={style}>
      <G size={size} stroke={1.75} aria-hidden />
    </span>
  );
}

export type TaskState = "todo" | "progress" | "review" | "blocked" | "done";

/** Task ring: shape says status, hue says whose subteam. Blocked has a bar, not only a color. */
export function TaskRing({ state, code, size = 16 }: { state: TaskState; code?: string | null; size?: number }) {
  const label = { todo: "Not started", progress: "In progress", review: "In review", blocked: "Blocked", done: "Done" }[state];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={label} style={{ color: code ? subteamColor(code, "glyph") : "var(--nx-glyph)" }} className="nx-ring">
      <title>{label}</title>
      {state === "done" ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M4.8 8.2l2.2 2.2l4.2-4.6" fill="none" stroke="var(--nx-content)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray={state === "review" ? "3 2.2" : undefined} />
          {state === "progress" && <path d="M8 4.4a3.6 3.6 0 0 1 0 7.2z" fill="currentColor" />}
          {state === "review" && <circle cx="8" cy="8" r="2.4" fill="currentColor" />}
          {state === "blocked" && <path d="M4.9 8h6.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />}
        </>
      )}
    </svg>
  );
}
