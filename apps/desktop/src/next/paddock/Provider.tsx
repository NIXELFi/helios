/* Light: loads with the frame. Finds test days, tires, parts and problems before Paddock was opened. */
import { useMemo } from "react";
import { matchScore, useCommands, useSearchSource, useShell, type ProviderProps, type SearchHit, type SearchSource } from "../shell";
import { dateText } from "../kit/format";

function Source() {
  const { open } = useShell();
  const source = useMemo((): SearchSource => ({
    id: "paddock", label: "Paddock", scope: "On this computer",
    search: async (q, signal) => {
      const d = await import("@helios/paddock").then((m) => m.readAll()).catch(() => null);
      if (!d || signal.aborted) return [];
      const out: SearchHit[] = [];
      const add = (id: string, kind: string, title: string, fact: string, text: string, place: unknown) => {
        const score = matchScore(q, text);
        if (score > 0) out.push({ id: `paddock:${id}`, kind, title, fact, score, open: () => open("paddock", place) });
      };
      for (const s of d.sessions) add(s.id, "test day", s.name, `${s.car}, ${dateText(s.date)}`, `${s.name} ${s.location}`, { at: "day", id: s.id });
      for (const t of d.tires) add(t.id, "tire", t.serial, t.set_name, `${t.serial} ${t.set_name} ${t.date_code}`, { at: "tires", set: t.set_name });
      for (const p of d.parts) add(p.id, "part", p.name, p.system, `${p.name} ${p.serial}`, { at: "parts", id: p.id });
      for (const i of d.issues) add(i.id, "problem", i.title, i.fixed_on ? "Fixed" : "Open", i.title, { at: "problems", id: i.id });
      return out.sort((a, b) => b.score - a.score).slice(0, 20);
    },
  }), [open]);
  useSearchSource(source);
  return null;
}
function PlaceCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "paddock:season", title: "Season mileage", also: "paddock testing distance", module: "paddock", run: () => open("paddock", { at: "season" }) },
    { id: "paddock:tires", title: "Tires", also: "paddock tread wear", module: "paddock", run: () => open("paddock", { at: "tires" }) },
    { id: "paddock:parts", title: "Part life", also: "paddock mileage hours", module: "paddock", run: () => open("paddock", { at: "parts" }) },
    { id: "paddock:cycles", title: "Loading cycles", also: "paddock rainflow fatigue frequency spectrum psd damage load tire force drop link roll bar damper", module: "paddock", run: () => open("paddock", { at: "cycles" }) },
    { id: "paddock:problems", title: "Car problems", also: "paddock reliability fixes failures", module: "paddock", run: () => open("paddock", { at: "problems" }) },
  ], [open]);
  return null;
}
export function PaddockProvider({ children }: ProviderProps) {
  return <>{children}<Source /><PlaceCommands /></>;
}
