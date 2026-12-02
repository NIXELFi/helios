//! Custom relaunch command. Tauri's built-in `relaunch` plugin spawns the
//! new process and `exit(0)`s synchronously, which races with macOS
//! LaunchServices and frequently leaves the new app launched-but-not-focused
//! after an auto-update. The user sees the old window vanish and the new one
//! never appears — the textbook "auto-update did nothing" bug.
//!
//! This command does the same job with three corrections:
//!  1. Strips com.apple.quarantine xattrs from the bundle so macOS doesn't
//!     run the new app under App Translocation (which silently fails for
//!     some bundles after an in-place replace).
//!  2. Uses `open -na <Bundle.app>` — `-n` for new instance, `-a` to
//!     resolve as an Application (gives proper focus + LaunchServices
//!     registration), unlike the plain `open -n` Tauri uses.
//!  3. Sleeps briefly between spawn and exit so LaunchServices has time
//!     to register the launch before the parent process disappears.
//!
//! Linux also waits for this process to go (single instance, see below) and
//! starts the AppImage itself. Windows falls through to the standard self-spawn
//! path; its updater exits inside the install call and never gets here.
//!
//! SECURITY TODO (ultrareview-2026-05-11, finding M19): this command is
//! registered via `invoke_handler!` and is therefore invocable from any
//! renderer context — including injected content if an XSS ever reaches
//! the WebView. A renderer can call `helios_relaunch` to terminate the
//! process at will.
//!
//! NOTE on why no capability-gate exists here: Tauri 2's capability /
//! permission ACL system gates *plugin*-defined commands only. App-defined
//! `#[tauri::command]` functions registered via `tauri::generate_handler!`
//! are not subject to capability filtering by default — they would need an
//! app-side permission manifest under `src-tauri/permissions/*.toml` plus
//! corresponding wiring in `tauri.conf.json` (`app.security.capabilities`).
//! That refactor is tracked separately; the new `capabilities/updates.json`
//! file added alongside this change is a first step (it isolates the
//! updater plugin's IPC surface so it can be revoked or rescoped without
//! touching the always-on capability).
//!
//! Narrowing `helios_relaunch` itself needs one of:
//!   1. Add `apps/desktop/src-tauri/permissions/allow-relaunch.toml`
//!      defining `allow-helios-relaunch`, declare it under
//!      `tauri.conf.json` -> `app.security.capabilities`, and grant it
//!      ONLY from the `updates` capability (so it shares the updater's
//!      gate and can be revoked together). Requires editing tauri.conf.json.
//!   2. OR replace this with a direct invocation from the Rust-side
//!      updater hook so no IPC surface exists at all.
//! Until then we accept the gap because (a) the renderer is bundled, not
//! remote, so XSS surface is low, and (b) breaking the post-update relaunch
//! UX would be worse than the current exposure. Revisit when the updater
//! flow is refactored.

#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::process::Command;
use std::thread;
use std::time::Duration;

use tauri::AppHandle;

#[tauri::command]
pub fn helios_relaunch(app: AppHandle) {
    // After what the add-in asked for and is still being done, for a bounded while.
    crate::bridge::leave_when_idle(&app, |app| {
        if let Err(e) = perform_relaunch(app) {
            eprintln!("[helios] relaunch failed: {e}");
        }
        // Whether or not the new instance fired, exit. The user will at worst
        // need to launch from /Applications manually — same as today.
        app.exit(0);
    });
}

#[cfg(target_os = "macos")]
fn perform_relaunch(_app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let bundle = bundle_path()?;
    // The new instance must start AFTER this process is gone: Helios runs the
    // single-instance plugin, so a copy launched while the old one is still
    // alive just pokes the old window (which then exits) and never shows —
    // the "update did nothing" symptom on macOS. Hand the launch to a
    // detached shell that waits for us to exit, clears any quarantine xattr
    // the download left on the bundle, then opens it fresh.
    run_after_exit(
        "sleep 1.5; xattr -cr \"$0\" 2>/dev/null; open -na \"$0\"",
        &bundle,
    )?;
    Ok(())
}

/// Same race as on macOS. `current_binary` is the AppImage file when there is
/// one: current_exe points inside the old mount, so it would be the old version.
#[cfg(target_os = "linux")]
fn perform_relaunch(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::Manager;
    run_after_exit(LINUX_SCRIPT, &tauri::process::current_binary(&app.env())?)?;
    Ok(())
}

#[cfg(any(target_os = "linux", all(test, target_os = "macos")))]
const LINUX_SCRIPT: &str = "sleep 1.5; exec \"$0\"";

/// Hand `script` (`$0` is `target`) to a detached shell that outlives us.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn run_after_exit(script: &str, target: &std::path::Path) -> std::io::Result<()> {
    Command::new("/bin/sh")
        .arg("-c")
        .arg(script)
        .arg(target)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()?;
    // Give the shell a moment to start before we exit.
    thread::sleep(Duration::from_millis(150));
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn perform_relaunch(_app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    Command::new(exe).spawn()?;
    thread::sleep(Duration::from_millis(200));
    Ok(())
}

#[cfg(target_os = "macos")]
fn bundle_path() -> Result<PathBuf, Box<dyn std::error::Error>> {
    // `current_exe()` on macOS = .../Helios.app/Contents/MacOS/helios-desktop
    // Walk up three levels to reach the .app bundle directory.
    let exe = std::env::current_exe()?;
    let bundle = exe
        .parent() // MacOS
        .and_then(|p| p.parent()) // Contents
        .and_then(|p| p.parent()) // Helios.app
        .ok_or("could not derive bundle path from current_exe")?;
    Ok(bundle.to_path_buf())
}

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn the_linux_relaunch_starts_the_target_only_after_the_wait() {
        let dir = std::env::temp_dir().join(format!("helios relaunch {}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("scratch dir");
        let app = dir.join("Helios 6.AppImage");
        std::fs::write(&app, "#!/bin/sh\ntouch \"$0.started\"\n").expect("write app");
        std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        let started = dir.join("Helios 6.AppImage.started");

        let before = std::time::Instant::now();
        run_after_exit(LINUX_SCRIPT, &app).expect("spawn");
        while !started.exists() && before.elapsed() < Duration::from_secs(20) {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(started.exists());
        // helios_relaunch exits right after the spawn; the target must start well
        // after that. Measured, not sampled, so a busy machine cannot fail it.
        assert!(before.elapsed() >= Duration::from_millis(1500), "{:?}", before.elapsed());
        std::fs::remove_dir_all(&dir).ok();
    }
}
