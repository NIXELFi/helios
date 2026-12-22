// Windows-only: SOLIDWORKS add-in injection + registry (winreg). Gated so
// helios-desktop still compiles for the macOS/Linux release builds.
#[cfg(windows)]
mod addin_injector;
mod bridge;
mod cfd;
mod commands;
mod plugins;
// The driver-in-loop simulator: launching it, and reading the runs it files.
mod sim;
// Remembered window size, position and maximised (tauri-plugin-window-state).
mod window_place;
// Quit asks the page about unsaved work first (tray Quit, close-as-quit).
mod quit;

use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

/// Files the system asked Helios to open. They wait here until a page that
/// listens takes them (`get_pending_open_files`); the event is only a nudge.
/// Sent with the event, one that came before the page listened was lost.
#[derive(Default)]
pub struct PendingOpenFiles(Mutex<Vec<String>>);

impl PendingOpenFiles {
    fn add(&self, paths: Vec<String>) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).extend(paths);
    }
    /// All of them, once.
    fn take(&self) -> Vec<String> {
        // Recover from a poisoned mutex instead of crashing the IPC command:
        // any panic in a holder is non-fatal, the queue is just a Vec<String>.
        std::mem::take(&mut *self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

/// Settings → General → "When I close the window". `true` (default) hides the
/// window to the tray so the SOLIDWORKS bridge stays live; `false` lets the
/// close go through, which exits the app. The frontend pushes the stored
/// preference at boot and on every change (`set_close_to_tray`).
pub struct CloseBehavior(pub std::sync::atomic::AtomicBool);

#[tauri::command]
fn set_close_to_tray(state: tauri::State<'_, CloseBehavior>, enabled: bool) {
    state.0.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

/// Whether the window has had its start-up show (see `boot_show`). Every
/// later show is the user's (tray, second launch), never ours again.
static BOOT_SHOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Launched by autostart: stay in the tray until the user opens the window.
fn launched_hidden() -> bool {
    std::env::args().any(|a| a == "--hidden")
}

/// Windows creates the main window hidden (`visible: false` in
/// tauri.windows.conf.json). index.html calls this from its first inline
/// script, once the start-up overlay is set for the first frame, so the first
/// thing on screen is that frame in the right theme instead of a dark empty
/// rectangle, and the system's open animation plays on it. Shows only once,
/// never for `--hidden` autostart, and never a window that is already up
/// (macOS, which is created visible). `setup` shows the window anyway after a
/// few seconds if this is never called.
#[tauri::command]
fn boot_show(window: tauri::WebviewWindow, light: bool, next: bool) {
    use std::sync::atomic::Ordering;
    if window.label() != "main" || BOOT_SHOWN.swap(true, Ordering::SeqCst) || launched_hidden() {
        return;
    }
    // The page's own background, so nothing else shows for the frame or two
    // before WebView2 composites.
    paint_background(&window, light, next);
    // A failed query counts as hidden: showing twice is harmless, never
    // showing is not.
    if window.is_visible().unwrap_or(false) {
        return;
    }
    window_place::show(&window);
    let _ = window.set_focus();
}

/// The window's own background (seen at the resize edges, while the tray
/// re-shows it, before WebView2 composites) in the page's colour. Windows
/// only: macOS keeps its configured background.
fn paint_background(window: &tauri::WebviewWindow, light: bool, next: bool) {
    if !cfg!(windows) {
        return;
    }
    let (r, g, b) = match (light, next) {
        (true, _) => (0xff, 0xff, 0xff),
        (false, true) => (0x1f, 0x1d, 0x1c),
        (false, false) => (0x0e, 0x0e, 0x10),
    };
    let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
}

/// The theme or the look changed: follow it (see paint_background).
#[tauri::command]
fn set_window_background(window: tauri::WebviewWindow, light: bool, next: bool) {
    if window.label() == "main" {
        paint_background(&window, light, next);
    }
}

/// Show + focus the main window (from the tray).
pub(crate) fn show_main(app: &tauri::AppHandle) {
    BOOT_SHOWN.store(true, std::sync::atomic::Ordering::SeqCst);
    if let Some(w) = app.get_webview_window("main") {
        window_place::show(&w);
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Marker file recording that the first-run autostart default has been applied.
/// Its presence means the user has an explicit launch-on-login preference (either
/// the default we set on first launch, or a later Settings toggle), so `.setup`
/// must NOT re-enable autostart and clobber a user who turned it off.
///
/// Resolved through Tauri's path API so it lands in the app's own local-data
/// directory on every platform. It used to read %LOCALAPPDATA% directly and fall
/// back to `temp_dir()` — but that env var is Windows-only, so macOS/Linux wrote
/// the marker into a temp dir that the OS purges (macOS after ~3 days, Linux on
/// reboot). Once it vanished, `.setup` saw "no preference" and silently
/// re-enabled launch-on-login for a user who had turned it off.
fn autostart_marker(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("autostart.applied"))
}

/// Pre-fix marker location (%LOCALAPPDATA%\Helios\autostart.applied). Still
/// honoured on read so existing Windows users who disabled launch-on-login
/// don't get it re-enabled once by the move to the new path.
fn legacy_autostart_marker() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|local| {
        std::path::PathBuf::from(local)
            .join("Helios")
            .join("autostart.applied")
    })
}

/// True when the user already has an explicit launch-on-login preference.
fn autostart_preference_recorded(app: &tauri::AppHandle) -> bool {
    autostart_marker(app).is_some_and(|p| p.exists())
        || legacy_autostart_marker().is_some_and(|p| p.exists())
}

/// Record that the user now has an explicit autostart preference, so the
/// first-run default in `.setup` won't override it on the next launch.
fn mark_autostart_preference_set(app: &tauri::AppHandle) {
    let Some(path) = autostart_marker(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&path, b"1");
}

/// Enable/disable launch-on-login (Settings toggle).
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let a = app.autolaunch();
    if enabled { a.enable() } else { a.disable() }.map_err(|e| e.to_string())?;
    // The user made an explicit choice — stop the first-run default from
    // re-enabling autostart on the next launch.
    mark_autostart_preference_set(&app);
    Ok(())
}

/// Current launch-on-login state (for the Settings toggle).
#[tauri::command]
fn get_autostart(app: tauri::AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

/// Force-install / repair the SOLIDWORKS add-in registration. Prompts once for
/// elevation to write the machine-wide (HKLM) discovery entry; the per-user
/// CLSID stays no-admin. Backs the Settings "Install / repair add-in" action.
#[tauri::command]
fn provision_sw_addin(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        addin_injector::provision_now(&app)
    }
    // The add-in is a Windows-only SOLIDWORKS integration; on other platforms
    // the command exists (so the frontend can call it) but is a no-op error.
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("The SOLIDWORKS add-in is only available on Windows.".into())
    }
}

#[tauri::command]
fn get_pending_open_files(state: tauri::State<'_, PendingOpenFiles>) -> Vec<String> {
    state.take()
}

fn extract_helios_paths<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter()
        .filter(|s| {
            let p = std::path::Path::new(s);
            p.extension().map(|e| e.to_ascii_lowercase()) == Some("helios".into())
        })
        .collect()
}

pub fn run() {
    let pending = PendingOpenFiles::default();
    pending.add(extract_helios_paths(std::env::args().skip(1)));

    // Shared state for the SOLIDWORKS add-in bridge. Started in `.setup` once the
    // app is up; the frontend feeds it the session + vault snapshot over IPC.
    let bridge_state = Arc::new(bridge::BridgeState::new());

    tauri::Builder::default()
        // MUST be the first plugin registered (Tauri's own requirement). A second
        // launch runs every plugin registered before this one to completion before
        // the callback below bails the process — including autostart's enable
        // side-effect. Registered last, a stray double-launch could re-apply
        // launch-on-login behind the user's back.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let helios_paths: Vec<String> = extract_helios_paths(argv.into_iter().skip(1));
            if !helios_paths.is_empty() {
                // Kept first, whether or not the page is there yet to take them.
                if let Some(state) = app.try_state::<PendingOpenFiles>() {
                    state.add(helios_paths);
                }
                if let Some(window) = app.get_webview_window("main") {
                    // show() first: the window may be HIDDEN (closed-to-tray /
                    // --hidden autostart), and focus/unminimize on a hidden
                    // window is a no-op — the relaunch would appear to do
                    // nothing.
                    let _ = window.emit("helios://open-files", ());
                    BOOT_SHOWN.store(true, std::sync::atomic::Ordering::SeqCst);
                    window_place::show(&window);
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            } else {
                // No .helios paths in argv — the user launched Helios (Start
                // menu / Explorer) while it was already running in the tray.
                // Bring the window back: show + unminimize + focus, same as
                // the tray's "Open" action (show_main).
                show_main(app);
            }
        }))
        // Saves the main window's size/position/maximised; restoring it is
        // window_place::restore in setup (it must not show the hidden window).
        .plugin(window_place::plugin())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .manage(pending)
        .manage(CloseBehavior(std::sync::atomic::AtomicBool::new(true)))
        .manage(cfd::CfdState::default())
        .manage(bridge_state.clone())
        // Active installed-plugin versions, read by the `plugin://` asset protocol
        // (populated by the install command in a later phase).
        .manage(plugins::ActiveVersions::default())
        // `plugin://<id>/<path>` serves installed bundles from the local cache with
        // the strict plugin CSP attached as a response header. Registering it is
        // inert until a plugin is installed (the A dev example still uses srcDoc).
        .register_uri_scheme_protocol("plugin", plugins::protocol::handle)
        .setup(move |app| {
            // First, before anything can show the window: put it back where
            // it was left (or fit the first launch on this screen).
            if let Some(w) = app.get_webview_window("main") {
                window_place::restore(&w);
            }
            // Best-effort: a bridge failure (e.g. port bind) must never stop the
            // app from launching. The add-in degrades to "Helios not reachable".
            // Only Windows has anything that talks to it; on Linux the token file
            // would land in /tmp, readable by every local user.
            if cfg!(any(windows, debug_assertions)) {
                if let Err(e) = bridge::start(app.handle().clone(), bridge_state.clone()) {
                    eprintln!("helios-vault-bridge failed to start: {e}");
                }
            }

            // Rebuild the active-plugin-version map from the on-disk install cache
            // (it doesn't survive a restart); without it an installed plugin would
            // 404 from the plugin:// protocol until reinstalled.
            plugins::cache::restore_active_versions(app.handle());
            plugins::cache::sweep_publish_staging(app.handle());

            // Provision / refresh the SOLIDWORKS add-in (per-user, no admin).
            // Best-effort; never block launch. Windows-only (SOLIDWORKS + registry).
            //
            // On its OWN thread. This setup hook runs on the main thread, and the
            // webview's very first document request (tauri.localhost/index.html)
            // is answered by that same thread — so every millisecond spent here
            // is a millisecond the window sits on the boot spinner. Measured
            // 2026-09-02: index.html took ~700 ms to be served, matching the
            // injector's PE-version read + DLL staging + registry walk (with the
            // endpoint AV scanning the staged DLL on top). Nothing in the app
            // waits on the injector's result, so it runs alongside boot instead.
            #[cfg(windows)]
            {
                let ah = app.handle().clone();
                let _ = std::thread::Builder::new()
                    .name("helios-addin-injector".into())
                    .spawn(move || {
                        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            addin_injector::run(&ah);
                        }));
                    });
            }

            // System tray — keeps Helios resident so the bridge stays live even
            // when the window is closed-to-tray.
            {
                use tauri::menu::{MenuBuilder, MenuItemBuilder};
                use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
                let open = MenuItemBuilder::with_id("open", "Open Helios").build(app)?;
                let quit = MenuItemBuilder::with_id("quit", "Quit Helios").build(app)?;
                let menu = MenuBuilder::new(app).items(&[&open, &quit]).build()?;
                let mut tray = TrayIconBuilder::with_id("helios")
                    .tooltip("Helios — Ground Station")
                    .menu(&menu)
                    .on_menu_event(|app, e| match e.id().as_ref() {
                        "open" => show_main(app),
                        "quit" => quit::ask(app),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, .. } = event {
                            show_main(tray.app_handle());
                        }
                    });
                if let Some(icon) = app.default_window_icon() {
                    tray = tray.icon(icon.clone());
                }
                let _ = tray.build(app)?;
            }

            // Auto-start on login: enabled by default ONLY on first run. Once a
            // preference has been recorded (the first-run default, or a later
            // Settings toggle), respect it — re-enabling here every launch would
            // silently undo a user who turned launch-on-login off in Settings.
            {
                use tauri_plugin_autostart::ManagerExt;
                // Never from a debug build: the login item is shared by name
                // ("Helios"), so a `pnpm dev` run would repoint the installed
                // app's launch-on-login at target/debug.
                if !cfg!(debug_assertions) && !autostart_preference_recorded(app.handle()) {
                    let _ = app.autolaunch().enable();
                    mark_autostart_preference_set(app.handle());
                }
            }
            if launched_hidden() {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            // Windows only (the window starts hidden there): the page
            // normally shows it itself (boot_show). If its script never ran
            // (a broken bundle, a blocked inline script), show it anyway
            // rather than leave Helios invisible.
            #[cfg(windows)]
            if !launched_hidden() {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = std::thread::Builder::new()
                        .name("helios-boot-show".into())
                        .spawn(move || {
                            std::thread::sleep(std::time::Duration::from_secs(4));
                            if !BOOT_SHOWN.swap(true, std::sync::atomic::Ordering::SeqCst)
                                && !w.is_visible().unwrap_or(false)
                            {
                                window_place::show(&w);
                                let _ = w.set_focus();
                            }
                        });
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Close → hide to tray (real quit only from the tray menu), so the
            // localhost bridge keeps serving the SOLIDWORKS add-in.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let to_tray = window
                    .state::<CloseBehavior>()
                    .0
                    .load(std::sync::atomic::Ordering::Relaxed);
                if to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else if !quit::leaving() {
                    // Close means quit: the page is asked about unsaved work
                    // first (quit.rs), and that quits when it may.
                    api.prevent_close();
                    quit::ask(window.app_handle());
                }
                // else: leaving already, let the close proceed.
            }
        })
        .on_page_load(|window, payload| {
            let app = window.app_handle();
            // Whatever the page before was doing for the add-in, nobody does now.
            if window.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                app.state::<Arc<bridge::BridgeState>>().page_gone();
                // A quit question the old page showed went with it.
                quit::page_loaded();
            }
        })
        .invoke_handler(tauri::generate_handler![
            set_close_to_tray,
            boot_show,
            window_place::keep_window_place,
            quit::quit_answer,
            quit::quit_settle,
            set_window_background,
            commands::load_csv::load_csv,
            commands::paddock::paddock_scan_folder,
            commands::restart::helios_relaunch,
            commands::scan_folder::file_sha256,
            commands::idle::system_idle_secs,
            commands::sw_open::sw_open,
            commands::sw_version::sw_saved_in,
            commands::sw_version::sw_years_here,
            commands::sw_version::sw_markers_stale,
            commands::set_readonly::set_path_readonly,
            commands::set_readonly::sw_flip_readonly,
            commands::set_readonly::sw_flip_readonly_batch,
            commands::parse_refs::parse_sw_refs,
            commands::parse_refs::parse_sw_ref_counts,
            commands::parse_refs::parse_sw_properties,
            commands::part_preview::part_preview,
            commands::part_preview::cached_part_preview,
            commands::part_preview::keep_part_preview,
            commands::part_mesh::part_mesh,
            commands::part_mesh::cached_part_mesh,
            commands::reveal::reveal_in_explorer,
            commands::open_url::open_external_url,
            commands::scan_folder::scan_vault_folder,
            commands::download::download_object_to_temp,
            bridge::bridge_set_session,
            bridge::bridge_clear_session,
            bridge::bridge_set_snapshot,
            bridge::bridge_set_ui,
            bridge::bridge_respond,
            bridge::bridge_ui_ready,
            bridge::bridge_ui_beat,
            bridge::bridge_fresh,
            bridge::bridge_addin_active,
            bridge::bridge_sw_docs,
            bridge::bridge_sw_year,
            commands::drag_out::vault_drag_out,
            set_autostart,
            get_autostart,
            provision_sw_addin,
            get_pending_open_files,
            cfd::commands::cfd_load_config,
            cfd::commands::cfd_save_config,
            cfd::commands::cfd_default_save_dir,
            cfd::commands::cfd_list_examples,
            cfd::commands::cfd_start_job,
            cfd::commands::cfd_cancel_job,
            cfd::commands::cfd_list_jobs,
            cfd::commands::cfd_load_capture,
            cfd::commands::cfd_load_waves,
            cfd::commands::cfd_get_parameter_schema,
            cfd::commands::cfd_data_usage_bytes,
            cfd::commands::cfd_clear_data,
            plugins::commands::install_plugin_bundle,
            plugins::commands::pack_plugin_bundle,
            plugins::commands::inspect_plugin_bundle,
            plugins::commands::discard_staged_bundle,
            plugins::commands::remove_plugin_bundle,
            sim::launch::sim_status,
            sim::launch::sim_locate_exe,
            sim::launch::sim_set_exe_path,
            sim::launch::sim_launch,
            sim::runs::sim_runs_dir,
            sim::runs::sim_list_runs,
            sim::runs::sim_read_run,
            sim::runs::sim_run_telemetry_path,
            sim::runs::sim_delete_run,
            sim::runs::sim_read_telemetry,
            sim::runs::sim_import_run,
            sim::install::sim_available_build,
            sim::install::sim_feed_platforms,
            sim::install::sim_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Helios")
        .run(|_app, _event| {
            // Every way out that this process takes itself (the tray, a relaunch, an update
            // elsewhere than on Windows): the add-in then knows at once.
            if let tauri::RunEvent::Exit = _event {
                _app.state::<Arc<bridge::BridgeState>>().retire();
                // After the window-state plugin's own save at exit (plugins hear it first).
                window_place::keep_maximized(_app);
            }
            // macOS counterpart of the Windows single-instance relaunch: a
            // Dock-icon click while the window is hidden-to-tray fires Reopen
            // (no second process), and without this the click does nothing.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_main(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_to_open_waits_until_it_is_taken_and_is_given_once() {
        let q = PendingOpenFiles::default();
        q.add(extract_helios_paths(["Helios.exe", "C:/a.helios", "C:/b.csv"].map(String::from)));
        q.add(extract_helios_paths(["C:/c.HELIOS".to_string()]));
        assert_eq!(q.take(), ["C:/a.helios", "C:/c.HELIOS"]);
        assert!(q.take().is_empty());
    }
}
