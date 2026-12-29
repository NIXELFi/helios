# Working on Helios

Desktop app for a Formula SAE team: Tauri (Rust) with a React/TypeScript front end, a
Supabase backend, and a few C# pieces that talk to SolidWorks. Windows is the main
platform; macOS and Linux are released too. People depend on it for their CAD files, so
never risk a user's local files or the live database.

**This repository is public.** No personal data, secrets, real tire test data (such as the
TTC's) or team logs in code, tests, docs or commits. Make test data up.

## Where things are

| Path | What |
| --- | --- |
| `apps/desktop/src/next/` | The new look, which everyone gets by default. One folder per module; shared parts in `kit/`, the window in `shell/` |
| `apps/desktop/src/modules/` | The classic look, one folder per module |
| `apps/desktop/src/App.tsx` | The classic Logs module |
| `apps/desktop/src/Shell.tsx` | Picks the look: `shell/ClassicFrame.tsx` or `next/` |
| `apps/desktop/src-tauri/` | The Rust side of the app: commands, the bridge to SolidWorks, bundled files in `resources/` |
| `packages/` | Shared TypeScript: `lib`, `store`, `widgets`, `auth`, `pm-ui`, `paddock`, `setup`, `lapsim-core`, `tire-core`, the plugin SDK and plugins |
| `crates/` | Rust libraries: log reading, the engine simulator, the Vault, the plugin host |
| `infra/pdm-supabase/` | Migrations, edge functions and database tests, for every module and not only the Vault |
| `solidworks-addin/`, `shell-ext/`, `sw-helper/` | C#: the SolidWorks add-in, the Explorer extension, the read-only helper |
| `docs/wiki/` | The manual. The app shows these files as help, so write them for users |
| `docs/superpowers/` | Old plans and designs. History, not instructions |

The two looks are not separate apps: `next/` imports much of its data and logic from
`modules/`. A change there reaches both, so check both, and do not delete a module file
because the classic screen no longer needs it.

## Commands

From the root. Needs Node 20 or later, pnpm 9 and stable Rust; see `CONTRIBUTING.md`.

```bash
pnpm install --frozen-lockfile
pnpm typecheck                                                  # every package
pnpm lint                                                       # React hook rules; CI fails on errors, not warnings
pnpm --filter @helios/desktop exec vitest run src/next/vault    # part of the app's tests
pnpm --filter @helios/lib test                                  # one package
cargo test -p pdm-core --locked                                 # one crate
cargo test --workspace --locked                                 # all Rust, as CI does
node --test scripts/__tests__/*.test.mjs                        # release scripts, the lint, the add-on bundles
```

Run what you touched; CI runs everything. The app's full test run can crash its workers on
some Windows PCs. Run it in parts, or in one process:

```bash
pnpm --filter @helios/desktop exec vitest run --shard=1/4       # then 2/4, 3/4, 4/4
pnpm --filter @helios/desktop exec vitest run --pool=forks --poolOptions.forks.singleFork
```

The database tests need Docker: `infra/pdm-supabase/README.md`. Without it,
`pnpm --filter @helios/pdm-supabase test` runs only the checks that read the SQL, and
`pnpm --filter @helios/pdm-supabase test:schema` runs the whole schema in PGlite.

## Rules

- **Changelog.** Every change a user can notice gets a bullet under `## [Unreleased]` in
  `CHANGELOG.md`, in plain words. It becomes the release notes. Other changes get none.
- **Migrations.** Never edit one that was applied; add a new file with a later timestamp in
  `infra/pdm-supabase/supabase/migrations/`.
- **The live database.** Never run `supabase db push` on it: its history has drifted, and
  old migrations would run again. Each migration is applied on its own, and only with the
  maintainer's approval: `infra/pdm-supabase/README.md`, "Production deploy".
- **Dates in tests.** Use fixed dates and pass or fake the clock. A test that reads today's
  date passes now and fails next month.
- **Local files.** In the Vault, a read-only file is a clean copy. Never delete or overwrite
  a writable one: it may be somebody's unsaved work.
- **Physics.** `crates/engine-sim/python_ref/` is the reference for the parity tests. Do not
  change it.
- **Windows.** Code behind `#[cfg(windows)]` is not compiled on Linux. Say so if you could
  not test it on Windows.

## Built files that are committed

CI does not build these. After changing the source, rebuild and commit the result in the
same change.

For Tire Lab and Lap Sim the build also writes `packages/<package>/bundle.json`, a hash of
everything the bundle was made from. Commit it with the bundle, and never edit it by hand: a
script test (`scripts/__tests__/plugin-bundles.test.mjs`) fails in CI when it does not match
the source. For the others an old file ships without a warning.

| Built file | Source | Rebuild |
| --- | --- | --- |
| `apps/desktop/public/plugins/tire-lab/dist/` | `packages/tire-plugin`, `tire-core` | `pnpm --filter @helios/tire-plugin build` |
| `apps/desktop/public/plugins/lap-sim/dist/` | `packages/lap-sim-plugin`, `lapsim-core` | `pnpm --filter @helios/lap-sim-plugin build` |
| `apps/desktop/public/plugins/coast/dist/` | not in this repository | |
| `HeliosVault.dll` | `solidworks-addin/` | `pnpm -C apps/desktop build:addin` |
| `HeliosShell.dll`, `SharpShell.dll` | `shell-ext/` | `pnpm -C apps/desktop build:shell` |
| `HeliosSwReadonly.exe` | `sw-helper/` | `pnpm -C apps/desktop build:swhelper` |

The C# files go to `apps/desktop/src-tauri/resources/` and need the .NET SDK. The add-in and
the helper also need SolidWorks installed, and it must be closed.

## Releasing

Only when the maintainer asks. A tag builds installers and every user is offered the update.

1. `node scripts/bump-version.mjs <version>`: sets the version everywhere and turns
   `[Unreleased]` into that version's notes.
2. Merge that to `main` and wait until CI has passed on that commit.
3. Tag that commit `v<version>` and push the tag. `.github/workflows/release.yml` builds,
   checks and publishes. A tag with a `-`, such as `v6.0.0-rc.1`, stays a draft.
4. Never upload a release file by hand.
