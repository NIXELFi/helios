//! The main window comes back where the user left it: size, position and
//! maximised, saved by tauri-plugin-window-state (`.window-state.json` in the
//! app's config folder).
//!
//! The plugin's own restore is skipped for "main" (see `plugin()`), and done
//! here instead, because on Windows the window starts hidden for the start-up
//! splash (boot_show) and `maximize()` shows a hidden window there: restoring
//! maximised at creation would flash it up before the page's first frame and
//! would also pop the window for a `--hidden` autostart. So size and position
//! are restored at once (invisible), and maximised waits for the first show.
//!
//! After the restore the window is fitted to the screens attached now: a
//! saved spot on a monitor that is gone, or a size bigger than this screen
//! (and the configured 1600x1000 on a 1366x768 laptop at first launch), is
//! brought back onto the screen and centred.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};
use tauri_plugin_window_state::{StateFlags, WindowExt};

/// What is saved. Not VISIBLE (the tray decides that), not DECORATIONS
/// (fixed per platform), not FULLSCREEN (never used).
fn saved_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

/// The plugin, saving `saved_flags`, never restoring "main" by itself.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_window_state::Builder::default()
        .with_state_flags(saved_flags())
        .skip_initial_state("main")
        .build()
}

/// Set when the saved window was maximised: the first show maximises it.
static WANT_MAXIMIZED: AtomicBool = AtomicBool::new(false);

/// Restore size and position (not shown), fit it on screen, and remember
/// whether to maximise at the first show. Called from `setup`.
pub fn restore<R: Runtime>(window: &WebviewWindow<R>) {
    let maximized = saved_maximized(window.app_handle());
    let _ = window.restore_state(StateFlags::SIZE | StateFlags::POSITION);
    fit_on_screen(window);
    if maximized {
        // Already on screen (macOS creates it visible): maximise now.
        if window.is_visible().unwrap_or(false) {
            let _ = window.maximize();
        } else {
            WANT_MAXIMIZED.store(true, Ordering::SeqCst);
        }
    }
}

/// Show the window, maximised the first time if it was left maximised.
pub fn show<R: Runtime>(window: &WebviewWindow<R>) {
    if WANT_MAXIMIZED.swap(false, Ordering::SeqCst) {
        let _ = window.maximize();
    }
    let _ = window.show();
}

/// Write the current size/position now (the updater's restart and a hard
/// exit never reach the plugin's own save at exit).
///
/// Main thread only (see `save_from_elsewhere`): the plugin holds its lock while
/// it asks the main thread about the window, and its handler for a move or a
/// resize waits for that lock on the main thread. From another thread the two
/// can wait for each other for good.
pub fn save<R: Runtime>(app: &tauri::AppHandle<R>) {
    use tauri_plugin_window_state::AppHandleExt;
    let _ = app.save_window_state(saved_flags());
    keep_maximized(app);
}

/// `save` for any other thread. Waits a moment for it: a window that is stuck
/// does not keep Helios from quitting.
pub fn save_from_elsewhere<R: Runtime>(app: &tauri::AppHandle<R>) {
    let (done, wait) = std::sync::mpsc::channel();
    let handle = app.clone();
    let asked = app.run_on_main_thread(move || {
        save(&handle);
        let _ = done.send(());
    });
    if asked.is_ok() {
        let _ = wait.recv_timeout(std::time::Duration::from_millis(1000));
    }
}

/// The page keeps the window's place before an update installs (use-updater.ts).
/// Not `async`: a plain command runs on the main thread, which `save` needs.
#[tauri::command]
pub fn keep_window_place(app: tauri::AppHandle) {
    save(&app);
}

/// Never shown since it was restored maximised (a `--hidden` autostart quit from
/// the tray): the window reads as not maximised, and a save would forget it.
/// Put the flag back in the file. Called after our save and at exit, after the
/// plugin's own save there.
pub fn keep_maximized<R: Runtime>(app: &tauri::AppHandle<R>) {
    if !WANT_MAXIMIZED.load(Ordering::SeqCst) {
        return;
    }
    let Ok(dir) = app.path().app_config_dir() else { return };
    let path = dir.join(tauri_plugin_window_state::DEFAULT_FILENAME);
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    if let Some(fixed) = with_maximized(&text) {
        let _ = std::fs::write(&path, fixed);
    }
}

/// The saved states with "main" marked maximised, or None when there is nothing to change.
pub fn with_maximized(text: &str) -> Option<String> {
    let mut v: serde_json::Value = serde_json::from_str(text).ok()?;
    let main = v.get_mut("main")?.as_object_mut()?;
    if main.get("maximized").and_then(|m| m.as_bool()) == Some(true) {
        return None;
    }
    main.insert("maximized".into(), serde_json::Value::Bool(true));
    serde_json::to_string(&v).ok()
}

fn saved_maximized<R: Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let Ok(dir) = app.path().app_config_dir() else {
        return false;
    };
    let Ok(text) = std::fs::read_to_string(dir.join(tauri_plugin_window_state::DEFAULT_FILENAME))
    else {
        return false;
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v.get("main")?.get("maximized")?.as_bool())
        .unwrap_or(false)
}

fn fit_on_screen<R: Runtime>(window: &WebviewWindow<R>) {
    let (Ok(pos), Ok(outer), Ok(inner)) =
        (window.outer_position(), window.outer_size(), window.inner_size())
    else {
        return;
    };
    let Ok(monitors) = window.available_monitors() else {
        return;
    };
    let primary = window.primary_monitor().ok().flatten();
    let areas: Vec<Rect> = monitors
        .iter()
        .map(|m| {
            let a = m.work_area();
            Rect { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height }
        })
        .collect();
    let primary_idx = primary
        .and_then(|p| monitors.iter().position(|m| m.position() == p.position()))
        .unwrap_or(0);
    let now = Rect { x: pos.x, y: pos.y, w: outer.width, h: outer.height };
    // The biggest scale here: a window hidden until now may not know its screen yet.
    let scale = monitors.iter().map(|m| m.scale_factor()).fold(1.0, f64::max);
    let Some(to) = fit(now, &areas, primary_idx, (BORDER * scale).ceil() as u32) else {
        return;
    };
    if (to.w, to.h) != (now.w, now.h) {
        // set_size is the inner size; keep the frame the window already has.
        let dw = outer.width.saturating_sub(inner.width);
        let dh = outer.height.saturating_sub(inner.height);
        let _ = window.set_size(PhysicalSize::new(to.w.saturating_sub(dw), to.h.saturating_sub(dh)));
    }
    let _ = window.set_position(PhysicalPosition::new(to.x, to.y));
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

impl Rect {
    fn right(&self) -> i64 {
        self.x as i64 + self.w as i64
    }
    fn bottom(&self) -> i64 {
        self.y as i64 + self.h as i64
    }
    fn overlap(&self, o: &Rect) -> (i64, i64) {
        let w = (self.right().min(o.right()) - (self.x as i64).max(o.x as i64)).max(0);
        let h = (self.bottom().min(o.bottom()) - (self.y as i64).max(o.y as i64)).max(0);
        (w, h)
    }
}

/// How much of the window's top strip (where it is grabbed to move it) must
/// be on a screen for the window to count as reachable.
const GRAB_W: i64 = 160;
const GRAB_H: u32 = 32;

/// What a window may stick out of the work area on each side, at 100 percent.
/// Windows draws an invisible border around it to resize it by, so one snapped
/// to half the screen is a little bigger than that half.
const BORDER: f64 = 16.0;

/// Where the window (outer rect) should go so it is on a screen and no bigger
/// than it, or None to leave it. `areas` are the monitors' work areas, `border`
/// is what it may stick out on each side.
pub fn fit(win: Rect, areas: &[Rect], primary_idx: usize, border: u32) -> Option<Rect> {
    if areas.is_empty() || win.w == 0 || win.h == 0 {
        return None;
    }
    let strip = Rect { h: win.h.min(GRAB_H), ..win };
    let reachable = areas.iter().any(|a| {
        let (w, h) = strip.overlap(a);
        w >= GRAB_W.min(win.w as i64) && h > 0
    });
    // The screen it is mostly on, or the main screen when it is on none.
    let target = if reachable {
        *areas
            .iter()
            .max_by_key(|a| {
                let (w, h) = win.overlap(a);
                w * h
            })
            .unwrap()
    } else {
        areas[primary_idx.min(areas.len() - 1)]
    };
    if reachable && win.w <= target.w + 2 * border && win.h <= target.h + 2 * border {
        return None;
    }
    let w = win.w.min(target.w);
    let h = win.h.min(target.h);
    Some(Rect {
        x: target.x + (target.w - w) as i32 / 2,
        y: target.y + (target.h - h) as i32 / 2,
        w,
        h,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP: Rect = Rect { x: 0, y: 0, w: 1366, h: 728 };
    const RIGHT: Rect = Rect { x: 1366, y: 0, w: 2560, h: 1400 };

    #[test]
    fn leaves_a_window_that_fits() {
        assert_eq!(fit(Rect { x: 100, y: 50, w: 1000, h: 600 }, &[LAPTOP], 0, 0), None);
    }

    #[test]
    fn first_launch_on_a_small_screen_fits_and_centres() {
        let got = fit(Rect { x: -117, y: -136, w: 1600, h: 1000 }, &[LAPTOP], 0, 0).unwrap();
        assert_eq!(got, Rect { x: 0, y: 0, w: 1366, h: 728 });
    }

    #[test]
    fn a_monitor_that_is_gone_comes_back_to_the_main_screen() {
        let got = fit(Rect { x: 2000, y: 100, w: 1200, h: 700 }, &[LAPTOP], 0, 0).unwrap();
        assert_eq!(got, Rect { x: 83, y: 14, w: 1200, h: 700 });
    }

    #[test]
    fn stays_on_the_second_monitor_when_it_is_there() {
        assert_eq!(fit(Rect { x: 2000, y: 100, w: 1200, h: 700 }, &[LAPTOP, RIGHT], 0, 0), None);
    }

    #[test]
    fn title_bar_above_the_screen_counts_as_lost() {
        // Only the bottom of the window shows: it cannot be grabbed.
        let got = fit(Rect { x: 100, y: -600, w: 1000, h: 700 }, &[LAPTOP], 0, 0).unwrap();
        assert_eq!((got.x, got.y), (183, 14));
    }

    #[test]
    fn too_big_for_its_screen_is_shrunk_on_that_screen() {
        let got = fit(Rect { x: 1400, y: 0, w: 3000, h: 1600 }, &[LAPTOP, RIGHT], 0, 0).unwrap();
        assert_eq!(got, RIGHT);
    }

    #[test]
    fn a_window_snapped_to_half_the_screen_stays() {
        // What Windows gives a snapped window: 7 px (11 at 150 percent) of border left, right and below.
        for (area, half, edge, border) in [
            (Rect { x: 0, y: 0, w: 1920, h: 1040 }, 960, 7, 16),
            (Rect { x: 0, y: 0, w: 2880, h: 1728 }, 1440, 11, 24),
        ] {
            for x in [0, half] {
                let win = Rect { x: x - edge, y: 0, w: (half + 2 * edge) as u32, h: area.h + edge as u32 };
                assert!(fit(win, &[area], 0, 0).is_some(), "without the border it was moved to the centre");
                assert_eq!(fit(win, &[area], 0, border), None);
            }
        }
        // As far out as that and more is still too big, and off the screen is still lost.
        assert!(fit(Rect { x: 0, y: 0, w: 1960, h: 1040 }, &[Rect { x: 0, y: 0, w: 1920, h: 1040 }], 0, 16).is_some());
        assert!(fit(Rect { x: -967, y: 0, w: 974, h: 1047 }, &[Rect { x: 0, y: 0, w: 1920, h: 1040 }], 0, 16).is_some());
    }

    #[test]
    fn a_pending_maximise_is_written_back() {
        let out = with_maximized(r#"{"main":{"width":900,"maximized":false}}"#).unwrap();
        assert!(out.contains(r#""maximized":true"#) && out.contains(r#""width":900"#));
        assert_eq!(with_maximized(r#"{"main":{"maximized":true}}"#), None);
        assert_eq!(with_maximized("not json"), None);
        assert_eq!(with_maximized(r#"{"other":{}}"#), None);
    }

    #[test]
    fn no_monitors_means_no_change() {
        assert_eq!(fit(Rect { x: 0, y: 0, w: 10, h: 10 }, &[], 0, 0), None);
    }
}
