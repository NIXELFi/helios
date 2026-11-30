import { useIsDark } from "../kit";
import carLight from "../art/car-light.webp";
import carDark from "../art/car-dark.webp";

/** The team's kind of car, drawn. */
export function Car({ className }: { className?: string }) {
  return <img className={className} src={useIsDark() ? carDark : carLight} alt="Drawing of a Formula SAE car" draggable={false} decoding="async" />;
}

const teamArt = import.meta.glob<string>("./art/team-*.webp", { eager: true, query: "?url", import: "default" });
/** A part of the kind this subteam makes, drawn; null when there is no drawing of one. */
export function teamPicture(code: string | null, dark: boolean): string | null {
  return code ? (teamArt[`./art/team-${code}-${dark ? "dark" : "light"}.webp`] ?? null) : null;
}
