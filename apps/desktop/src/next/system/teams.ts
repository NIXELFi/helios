/**
 * Subteam names to their code, for places that only know the name (sign-up and
 * the game boards are read by name). Names the list does not know get no glyph:
 * a guess would put another team's mark on them.
 */
const KNOWN: Record<string, string> = {
  "aero design": "AED", aerodynamics: "AED", aero: "AED",
  "aero manufacturing": "AEM", composites: "AEM",
  battery: "BAT", accumulator: "BAT",
  brakes: "BRK", brake: "BRK",
  chassis: "CHA", frame: "CHA",
  "data acquisition": "DAQ", daq: "DAQ",
  "driver interface": "DRI", ergonomics: "DRI",
  drivetrain: "DRV",
  engine: "ENG", powertrain: "ENG",
  "high voltage": "HV",
  "low voltage": "LV", electrical: "LV",
  operations: "OPS", business: "OPS",
  "performance analysis": "PER",
  suspension: "SUS",
};
const learned = new Map<string, string>();
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Names and codes the app has read from the team itself win over the list. */
export function learnTeams(rows: readonly { name: string; code?: string | null }[]): void {
  for (const r of rows) if (r.code) learned.set(norm(r.name), r.code);
}
export const teamCode = (name: string | null | undefined): string | null => (name ? (learned.get(norm(name)) ?? KNOWN[norm(name)] ?? null) : null);
