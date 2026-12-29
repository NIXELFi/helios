// Bundled plugins — sandboxed add-ons that SHIP WITH Helios. Their bundle lives in
// public/plugins/<id>/ and is served locally, so they're always available with no
// backend round-trip and no verified-install step. Unlike a first-party "Built-in"
// app (firstParty.tsx — native code, full access), a bundled plugin still runs in
// the SAME locked-down sandbox as a marketplace plugin; it just doesn't need
// downloading. Lap Sim is the first: an independently-versioned vehicle-dynamics
// tool that ships in every build.

export interface BundledPlugin {
  id: string;
  name: string;
  subteam: string;
  /** The plugin's OWN version (independent of the Helios app version). */
  version: string;
  description: string;
  /** Short remark shown next to "Comes with Helios" while it runs. */
  note?: string;
  /** Local, app-served base URL — manifest.json + the entry live under here. */
  baseUrl: string;
}

export const BUNDLED_PLUGINS: BundledPlugin[] = [
  {
    id: "vehicle-dynamics.lap-sim",
    name: "Lap Sim",
    subteam: "Vehicle Dynamics",
    version: "0.1.0",
    description:
      "Point-mass lap-time simulation over the 2026 FSAE event tracks — limit-state solver, sector splits, A/B compare and CSV export. Ships with Helios and runs fully sandboxed; takes a default engine sweep you can later feed from CFD.",
    note: "Placeholder engine curve",
    baseUrl: "/plugins/lap-sim",
  },
  {
    id: "vehicle-dynamics.tire-lab",
    name: "Tire Lab",
    subteam: "Vehicle Dynamics",
    version: "0.2.0",
    description:
      "Pacejka Magic Formula tire projects (MF5.2, MF6.1, MF6.2): import TTC, CSV and .tir data, clip, bin and combine runs, fit coefficients step by step, compare models in plots and export .tir files and reports. Ships with Helios and runs fully sandboxed.",
    baseUrl: "/plugins/tire-lab",
  },
];
