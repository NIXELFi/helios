# Helios

**Sun Devil Motorsports engineering suite.** Tauri (Rust + React) desktop app built by an FSAE team for the whole car-development loop: telemetry analysis, CAD vaulting, project management, 1D engine simulation, and a sandboxed plugin marketplace — in one signed, auto-updating binary.

> See [GitHub Releases](https://github.com/NIXELFi/helios/releases) for the current version and its installers, [`CHANGELOG.md`](CHANGELOG.md) for the release notes, and [`v2_changes/`](v2_changes/) for the per-issue engineering log.

What is in it:

- **Today** — the home page: the car in 3D and what needs you now.
- **Logs** — telemetry, MoTeC-style CSV log analysis: multi-session overlay, math channels, GPS basemaps, custom widget workspaces (details below).
- **Vault** — a SolidWorks-PDM-style file vault for the team's CAD (details below).
- **Projects** — Gantt-style project/task management backed by the same Supabase instance, with per-subteam roles, a "primary subteam" view filter (hide tasks your subteam only contributes to), and Slack notifications that surface the task owner and subteam lead on every change.
- **Agora** — purchasing and finance: a shared parts list with requests, approvals, orders and budgets.
- **CFD** — a 1D finite-volume engine simulator (intake/exhaust wave dynamics, calibrated against the team's real dynos) with parameter sweeps, FSAE-points optimization, and print-to-PDF engineering reports — plus a measurement-driven lap simulator: Pacejka `.tir` tire fits, CFD aero maps, and roll-stiffness data load from a team-data folder; grip is pinned by real skidpad/autocross/accel results; fuel burn comes from a solver-derived variable-throttle model (no fudge constants); and a playback "lap player" with a supersport dash, per-axle balance readout, residency histograms, and a filterable channel analyzer.
- **Paddock** — testing: distance and engine hours read from the logs, tire and part life, loading cycles, problems and fixes.
- **Setup** — every version of the car's setup sheet side by side, with roll, pitch and ride studies.
- **Sim** — the team's driving simulator: installs and updates it, and keeps the leaderboards and replays.
- **Games** — an **arcade** lobby (Breakout, Flappy Bird, Snake, 2048) with global leaderboards, scored across subteams by Grand Prix placement points, and a **casino** that plays for the subteam's own money. Every subteam holds one shared chip budget, seeded at 10,000, that any member can stake at most 5% of per bet — checked against the live balance at the moment the bet is placed, so two teammates playing at once can't spend the same chips. Blackjack is dealt from a counted shoe and rated on the expected value of your decisions rather than on whether you won (luck is reported as its own number and never touches the ladder); Plinko drops through 8/12/16-row boards at three risk levels, all returning ~99%. Money games are server-authoritative: the path, the bucket, the payout and the ledger row all land in one transaction, and the cabinet only animates the result.
- **Amethyst** — a built-in reader for an Obsidian-style Markdown vault: graph view, backlinks, full-text search, and a command palette over a local folder you pick (no backend, no sign-in).
- **Marketplace** *(beta)* — install sandboxed, signed, team-built plugins (add-ons) that run in an isolated frame; first-party plugins already published include a lap simulator, a chassis torsional-rigidity tool, an RF antenna studio, and a tire model fitter.
- **Org & Access** *(admin-only)* — data-driven team structure and role management: subteams, roles, and the capabilities that gate every module. Visible only to owners/admins.

## The Vault (PDM)

A self-hosted SolidWorks PDM Standard alternative — check-out/check-in with real file locking, built on Supabase (Postgres + RLS + content-addressed storage) so a student team can run it for free:

- **Check-out / check-in** with single-active-lock semantics enforced in the database; local working copies are read-only unless YOU hold the lock (the read-only bit is the vault-wide "clean copy" marker). Check your own files in individually, by folder, or all at once from the Checkouts screen.
- **Works with files already open in SolidWorks, add-in or not.** Checking out a file that's open switches it to editable in place, and checking it in switches it back. Without the add-in, a bundled helper (`sw-helper/`) does this over COM for a whole batch at once. It checks the result, reloads the file when a newer version was just downloaded (never over unsaved changes), matches open files by path or file identity rather than name, and tells you when you need to close and reopen something.
- **Versioning** — immutable, content-addressed (sha256) version history with comments, revisions, and per-version SolidWorks data cards (custom properties parsed natively from the CAD file at check-in).
- **Assembly references** — Contains / Where-Used panels parsed from `.sldasm`/`.sldprt` at check-in; unresolved references are surfaced.
- **Multi-vault + roles** — access is granted per vault (owner/admin/editor/viewer) or through team-wide Org & Access roles (Engineer/Lead/VP/Executive) whose capabilities bridge into the vault, all enforced by row-level security. Today any granted member can read every vault: team-wide access is intentional for a single team storing its own CAD. Per-subteam isolation is planned once a vault-to-subteam mapping exists — until then, a role grant is team-wide, not scoped to one subteam's vault.
- **Auto-vaulting & sync** — new local files become private drafts automatically; a sync daemon mirrors vault state to disk with guards that never clobber or delete unsaved local work. Downloads stream straight to disk in Rust and are checked against their sha256.
- **Bandwidth safeguards.** Every member's auto-sync downloads every vault file, so storage egress is the real cost of the Vault. Helios guards it in several ways:
  - A restarted sync joins a download that is already running instead of fetching the file again.
  - A failing file backs off from 30 s up to 30 min instead of being retried on every pass.
  - Auto-sync stops fetching a file after 3 downloads in a day on one computer.
  - It pauses with a "Continue syncing" prompt if a vault's downloads for the day pass 1.5× its full size.
  - Adding or checking in anything over 250 MB asks first.
  - ANSYS solver output is kept out of the vault entirely.
- **Archived vaults** — admins mark a previous year's car archived in Vault Settings; nobody auto-syncs it, and members download only what they need.
- **Explorer-style browsing** — back/forward with the mouse thumb buttons or Alt+←/→, and a details/history pane you can resize or hide.
- **Recycle bin** — soft-delete with restore for files and folders.
- **SolidWorks integration** — a Task Pane add-in (check in/out from inside SolidWorks via a localhost bridge with bearer-token auth), Explorer shell overlays, and a one-click in-app installer for both.
- **Insights** — vault analytics dashboard (activity, storage, lock hygiene, member stats).

The Vault's RLS/RPC security suite (integration tests against a real local Supabase stack) runs on every PR — see [`infra/pdm-supabase/`](infra/pdm-supabase/).

## Telemetry highlights

- **Multi-session overlay.** A collapsible left rail lists every loaded CSV; tick more than one to overlay them on every plot. Strip charts, GPS tracks, XY scatters, and histograms all draw a trace per visible session in distinct palette colors. Click any track / chart to scrub the cursor — emits the closest sample's time across sessions.
- **MoTeC CSV ingest.** Out of the box the loader handles plain time-series CSVs *and* MoTeC i2 exports (the metadata-block-prefixed format with quoted values and a units row). The channel registry in [`docs/channels.yaml`](docs/channels.yaml) maps human-readable MoTeC column names to canonical channel ids via aliases. The GPS widget also decodes MoTeC ADL's int32-as-uint32 micro-degree quirk so longitudes like "3175683584" round-trip back to "-111.93°" without a config change.
- **Workspace editor.** Drag tiles to move, drag the corner to resize, snap to a 24×16 grid. **+ Add tile** drops any widget type (incl. Steering Wheel) into the next free slot. Per-tile config editor changes channels, ranges, colors, and even widget type (in-place swap). Workspaces persist to localStorage.
- **Math channels.** Define computed channels by formula — `derivative(engine.rpm)`, `lowpass(imu.lat_g, 5)`, `engine.rpm * 0.1047` — with full operator precedence, ternary, comparison/logical ops, 17 scalar functions, and time-aware ops (`derivative integral shift smooth lowpass`). New channels appear in every channel picker and inspector instantly. Drag-and-drop palette of channels, operators, and functions in the editor.
- **GPS basemap.** Toggle the GPS widget between dark canvas, CARTO Dark Matter roads, Esri World Imagery satellite, or a custom tile-URL template. Track polyline + cursor dot project through the active basemap so they ride real lat/lon. Auto-detected turn/straight labels (T1, T2…, S1, S2…) overlay the track when enabled — uses `imu.lat_g` when available for noise-resistant detection, GPS curvature otherwise.
- **Playback.** ▶ / pause + 0.25–8× speed selector in the header drive the cursor at wall-clock rate, so every widget animates together. Spacebar toggles. Click anywhere on a scrubbable plot to re-anchor while playing.
- **Channel inspector.** Header `Channels` button opens a searchable, grouped table of every channel resolved in the primary session.
- **Real loading screen.** Branded splash with a real progress bar driven by per-session load events.

## Quick start

```bash
pnpm install
pnpm dev
```

The dev command runs Vite + the Tauri shell and opens a window. No log files are bundled: open or drop in your own CSV. Small ones to try are in [`fixtures/good/`](fixtures/good/).

## Installing a release build

If you don't need to develop — you just want to use Helios — see [`docs/INSTALL.md`](docs/INSTALL.md). It covers downloading the latest installer for macOS / Windows / Linux and the one-time first-run instructions for our (currently un-OS-signed) installers.

## Building from source

The Tauri shell is Rust + React, so you need:

| | Tool | Notes |
| - | - | - |
| 1 | **Node 20+ and pnpm 9** | `npm install -g pnpm@9` if needed |
| 2 | **Rust stable** | Install via [rustup](https://rustup.rs). |
| 3 | **A C/C++ toolchain Rust can link against** | On Windows, the smoothest path is **Visual Studio 2022 Build Tools** with the *Desktop development with C++* workload. If admin install isn't an option, the GNU toolchain via [Scoop](https://scoop.sh) works too — see [`.cargo/config.toml`](.cargo/config.toml) and the build-workarounds note in commit history. |
| 4 | **WebView2** | Pre-installed on Windows 11; the Tauri runtime uses it. |

Then:

```bash
pnpm install
pnpm dev          # development build with HMR
pnpm build        # release build via tauri build
```

The C# pieces (SolidWorks add-in `HeliosVault.dll`, Explorer shell extension, read-only helper `HeliosSwReadonly.exe`) are **not** built by `tauri build` or CI. They're prebuilt on a Windows dev machine and committed under `apps/desktop/src-tauri/resources/`. If you change their source, rebuild and commit the binaries before tagging a release. `scripts/check-bundled-resources.mjs` only checks that they exist, not that they're fresh. Rebuild with `pnpm -C apps/desktop build:addin`, `build:shell` or `build:swhelper`. That needs the .NET SDK (`scoop install dotnet-sdk` works without admin) and a SolidWorks install for its API assemblies.

## Repo layout

```text
apps/desktop/        Tauri shell + React frontend (the app)
  src/next/            the new look, which everyone gets by default
  src/modules/         the classic look, and the data and logic both looks use:
                       vault (PDM), pm (projects), purchasing (Agora), cfd (engine
                       sim + lap sim), sim (driving simulator), games, marketplace
                       (plugins), amethyst (notes reader), org (admin)
  src-tauri/           Rust shell: bridge server, add-in injector, plugin host, commands
crates/              Rust crates
  helios-core/         channel store core types
  helios-csv/          CSV loader (incl. MoTeC preprocessor)
  helios-arrow/        Arrow IPC helpers
  helios-logscan/      reads test-day logs for Paddock
  engine-sim/ cfd-core/  1D finite-volume engine simulator
  helios-bench/        deterministic physics-agent simulation CLI over engine-sim + cfd-core
  helios-mcp/          MCP server (stdio JSON-RPC) exposing the physics-agent tools
  pdm-core/ pdm-client/  Vault domain types + Supabase client
  pdm-sw-parser/       native SolidWorks file parser (refs + custom properties)
  sw-mesh/             display meshes out of SolidWorks files
  plugin-host/         marketplace bundle verify (sha256 + Ed25519) + safe unpack
packages/            TypeScript packages
  lib/                 cursor emitter, time helpers, math-expression engine
  store/               JS-side channel store + slice
  widgets/             chart and gauge widgets (strip chart, GPS, gauges, steering wheel)
  ui/ auth/ pm-ui/     primitives, Supabase auth, project-management UI
  plugin-sdk/          plugin manifest, host/plugin protocol, capability contracts
  lapsim-core/ lap-sim-plugin/  lap-simulator core + its packaged marketplace plugin
  tire-core/ tire-plugin/       tire model fitting + its plugin, Tire Lab
  paddock/ setup/      logic of the Paddock and Setup modules
infra/pdm-supabase/  Vault backend: 190+ SQL migrations + RLS/RPC test suite
solidworks-addin/    SolidWorks Task Pane add-in (C#)
shell-ext/ sw-helper/  Explorer overlay shell extension + read-only helper
docs/                architecture, channel registry, design specs, wiki
fixtures/            CSV test fixtures (good / malformed / multi-rate / motec)
v2_changes/          per-issue write-ups for everything landed since v1
```

## Tests

```bash
pnpm test          # TypeScript suites across every workspace package
cargo test         # all Rust tests in crates/ + the Tauri shell
pnpm typecheck     # tsc --noEmit across every workspace package

# Vault backend (RLS/RPC) integration suite — needs Docker:
cd infra/pdm-supabase
supabase start     # throwaway local stack; applies all migrations
pnpm test          # skips politely if no stack/creds; CI runs it for real
```

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — top-down tour of the four layers (widgets → session → channel store → CSV loader)
- [`docs/channels.yaml`](docs/channels.yaml) — canonical channel registry with display names, units, ranges, and CSV-header aliases
- [`v2_changes/README.md`](v2_changes/README.md) — chronological index of every v2 issue + fix, with links into the source

## Adding a new channel

1. Add an entry to [`docs/channels.yaml`](docs/channels.yaml) with `id`, `display_name`, `units`, `group`, `color`, `data_type`, `sample_rate_hz`, plus any CSV-header aliases.
2. The next CSV load picks it up automatically. No code change required.

## Adding a new widget

1. Create `packages/widgets/src/<your-widget>/{index,render,config-editor}.tsx`.
2. Implement the `Widget<Config>` contract.
3. Re-export from `packages/widgets/src/index.ts`.
4. Add it to `BUILTIN_WIDGETS` in `packages/widgets/src/registry.ts` and to the palette in [`AddTileModal.tsx`](apps/desktop/src/components/AddTileModal.tsx).
5. Add at least one render test in `packages/widgets/tests/`.

## Contributing & security

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for build prerequisites and PR expectations, and [`SECURITY.md`](SECURITY.md) for how to report a vulnerability privately.

## License

MIT — see [`LICENSE`](LICENSE).
