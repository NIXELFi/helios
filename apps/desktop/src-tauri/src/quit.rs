//! Quitting asks the page first: if something is not saved or not finished
//! (the page's busy list, shell/busy.ts), it shows what and lets the person
//! cancel. Tray "Quit Helios" and closing the window when the close action is
//! Quit come through here; close-to-tray does not.
//!
//! The page must answer within [`ANSWER_WAIT`]. A page that is hung, gone or
//! still loading does not keep Helios open: no answer is a quit. A second Quit
//! while the question is up quits at once. The updater's restart never comes
//! here (it exits inside the install, or through `helios_relaunch`).

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

/// How long the page has to say whether anything is unsaved.
const ANSWER_WAIT: Duration = Duration::from_secs(3);

/// The question last sent; the newest the page answered.
static ASKED: AtomicU64 = AtomicU64::new(0);
static ANSWERED: AtomicU64 = AtomicU64::new(0);
/// The page is showing its question now.
static SHOWING: AtomicBool = AtomicBool::new(false);
/// Leaving for good: nothing asks again, a close is let through.
static LEAVING: AtomicBool = AtomicBool::new(false);

/// Whether Helios is on its way out (a close must not be held then).
pub fn leaving() -> bool {
    LEAVING.load(Ordering::SeqCst)
}

/// Quit, unless the page has something unsaved and the person cancels.
pub fn ask(app: &AppHandle) {
    if LEAVING.load(Ordering::SeqCst) || SHOWING.swap(false, Ordering::SeqCst) {
        return quit(app);
    }
    let seq = ASKED.fetch_add(1, Ordering::SeqCst) + 1;
    let Some(window) = app.get_webview_window("main") else {
        return quit(app);
    };
    if window.emit("helios://quit-ask", seq).is_err() {
        return quit(app);
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("helios-quit-ask".into()).spawn(move || {
        let until = Instant::now() + ANSWER_WAIT;
        while Instant::now() < until {
            if ANSWERED.load(Ordering::SeqCst) >= seq {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        // No answer: the page is hung or not there. Helios still quits.
        quit(&app);
    });
}

/// Leave: the window's place is kept, writes under way may finish (bridge).
pub fn quit(app: &AppHandle) {
    LEAVING.store(true, Ordering::SeqCst);
    crate::window_place::save(app);
    crate::bridge::leave_when_idle(app, |app| app.exit(0));
}

/// The page's answer to question `seq`: `ask` when it shows what is unsaved
/// (the window is brought up for it), else Helios quits now.
#[tauri::command]
pub fn quit_answer(app: AppHandle, seq: u64, ask: bool) {
    ANSWERED.fetch_max(seq, Ordering::SeqCst);
    if LEAVING.load(Ordering::SeqCst) {
        return;
    }
    if ask {
        SHOWING.store(true, Ordering::SeqCst);
        crate::show_main(&app);
    } else {
        quit(&app);
    }
}

/// The person answered the page's question: quit anyway, or stay.
#[tauri::command]
pub fn quit_settle(app: AppHandle, go: bool) {
    SHOWING.store(false, Ordering::SeqCst);
    if go {
        quit(&app);
    }
}
