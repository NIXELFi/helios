//! Quitting asks the page first: if something is not saved or not finished
//! (the page's busy list, shell/busy.ts), it shows what and lets the person
//! cancel. Tray "Quit Helios" and closing the window when the close action is
//! Quit come through here; close-to-tray does not.
//!
//! The page must answer within [`ANSWER_WAIT`]. A page that is hung, gone or
//! still loading does not keep Helios open: no answer is a quit. A second Quit
//! before the page has answered is the same Quit; one while the newest
//! question is up quits at once; a page that reloads drops its question. The
//! updater's restart never comes here (it exits inside the install, or through
//! `helios_relaunch`).
//!
//! The decisions are [`QuitState`], pure and tested; the rest carries them out.

use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

/// How long the page has to say whether anything is unsaved.
const ANSWER_WAIT: Duration = Duration::from_secs(3);

/// What to do after an event.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Act {
    /// Leave now.
    Quit,
    /// Send question `seq` to the page and start its timer.
    Ask(u64),
    /// Bring the window up: the page shows its question.
    Show,
    Nothing,
}

/// Questions asked and answered, the one on screen, and whether Helios is leaving.
#[derive(Debug, Default)]
pub struct QuitState {
    asked: u64,
    answered: u64,
    /// The question the page shows now. Only the newest one counts.
    showing: Option<u64>,
    leaving: bool,
}

impl QuitState {
    /// Quit was pressed (tray, or close when the close action is Quit).
    pub fn press(&mut self) -> Act {
        if self.leaving || self.showing == Some(self.asked) {
            // Leaving already, or the second Quit while the question is up.
            self.leaving = true;
            return Act::Quit;
        }
        if self.asked > self.answered {
            // The page has the question and has not said a word yet. Another one
            // would put up a second dialog; its timer still quits a page that is hung.
            return Act::Nothing;
        }
        self.showing = None;
        self.asked += 1;
        Act::Ask(self.asked)
    }
    /// The page answered question `seq`: it shows a question (`ask`), or nothing is unsaved.
    pub fn answer(&mut self, seq: u64, ask: bool) -> Act {
        self.answered = self.answered.max(seq);
        if self.leaving || seq != self.asked {
            return Act::Nothing;
        }
        if ask {
            self.showing = Some(seq);
            Act::Show
        } else {
            self.leaving = true;
            Act::Quit
        }
    }
    /// The person answered question `seq`: quit anyway (`go`) or stay.
    pub fn settle(&mut self, seq: u64, go: bool) -> Act {
        if self.showing != Some(seq) {
            return Act::Nothing;
        }
        self.showing = None;
        if go && !self.leaving {
            self.leaving = true;
            return Act::Quit;
        }
        Act::Nothing
    }
    /// The wait for question `seq` ran out.
    pub fn timed_out(&mut self, seq: u64) -> Act {
        if self.leaving || self.answered >= seq {
            return Act::Nothing;
        }
        self.leaving = true;
        Act::Quit
    }
    /// The page (re)loaded: whatever it showed is gone with it.
    pub fn page_loaded(&mut self) {
        self.showing = None;
    }
    /// Something else is quitting (the asking could not even start).
    pub fn leave(&mut self) {
        self.leaving = true;
    }
    pub fn leaving(&self) -> bool {
        self.leaving
    }
}

static STATE: Mutex<QuitState> = Mutex::new(QuitState { asked: 0, answered: 0, showing: None, leaving: false });

fn with<T>(f: impl FnOnce(&mut QuitState) -> T) -> T {
    f(&mut STATE.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Whether Helios is on its way out (a close must not be held then).
pub fn leaving() -> bool {
    with(|s| s.leaving())
}

/// The page started loading: a question it showed is gone.
pub fn page_loaded() {
    with(|s| s.page_loaded());
}

fn act(app: &AppHandle, a: Act) {
    match a {
        Act::Quit => go(app),
        Act::Show => crate::show_main(app),
        Act::Nothing => {}
        Act::Ask(seq) => {
            let sent = app.get_webview_window("main").map(|w| w.emit("helios://quit-ask", seq).is_ok()).unwrap_or(false);
            if !sent {
                with(|s| s.leave());
                return go(app);
            }
            let app = app.clone();
            let _ = std::thread::Builder::new().name("helios-quit-ask".into()).spawn(move || {
                std::thread::sleep(ANSWER_WAIT);
                // No answer: the page is hung or not there. Helios still quits.
                if with(|s| s.timed_out(seq)) == Act::Quit {
                    crate::window_place::save_from_elsewhere(&app);
                    crate::bridge::leave_when_idle(&app, |app| app.exit(0));
                }
            });
        }
    }
}

/// Quit, unless the page has something unsaved and the person cancels.
pub fn ask(app: &AppHandle) {
    let a = with(|s| s.press());
    act(app, a);
}

/// Leave, from the main thread: the window's place is kept, writes under way may finish (bridge).
fn go(app: &AppHandle) {
    crate::window_place::save(app);
    crate::bridge::leave_when_idle(app, |app| app.exit(0));
}

/// The page's answer to question `seq`: `ask` when it shows what is unsaved
/// (the window is brought up for it), else Helios quits now.
#[tauri::command]
pub fn quit_answer(app: AppHandle, seq: u64, ask: bool) {
    let a = with(|s| s.answer(seq, ask));
    act(&app, a);
}

/// The person answered the page's question `seq`: quit anyway, or stay.
#[tauri::command]
pub fn quit_settle(app: AppHandle, seq: u64, go: bool) {
    let a = with(|s| s.settle(seq, go));
    act(&app, a);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_unsaved_quits_on_the_answer() {
        let mut s = QuitState::default();
        assert_eq!(s.press(), Act::Ask(1));
        assert_eq!(s.answer(1, false), Act::Quit);
        assert!(s.leaving());
        // The timer that runs out later does nothing more.
        assert_eq!(s.timed_out(1), Act::Nothing);
    }

    #[test]
    fn no_answer_quits_when_the_wait_runs_out() {
        let mut s = QuitState::default();
        assert_eq!(s.press(), Act::Ask(1));
        assert_eq!(s.timed_out(1), Act::Quit);
    }

    #[test]
    fn unsaved_shows_then_cancel_stays_and_quit_anyway_quits() {
        let mut s = QuitState::default();
        s.press();
        assert_eq!(s.answer(1, true), Act::Show);
        assert_eq!(s.timed_out(1), Act::Nothing);
        assert_eq!(s.settle(1, false), Act::Nothing);
        assert!(!s.leaving());
        assert_eq!(s.press(), Act::Ask(2));
        s.answer(2, true);
        assert_eq!(s.settle(2, true), Act::Quit);
    }

    #[test]
    fn a_second_quit_while_the_question_is_up_quits() {
        let mut s = QuitState::default();
        s.press();
        s.answer(1, true);
        assert_eq!(s.press(), Act::Quit);
    }

    #[test]
    fn two_quick_quits_are_one_question() {
        let mut s = QuitState::default();
        assert_eq!(s.press(), Act::Ask(1));
        assert_eq!(s.press(), Act::Nothing);
        assert_eq!(s.answer(1, true), Act::Show);
        assert_eq!(s.settle(1, false), Act::Nothing);
        // After Cancel it asks again, and a page that does not answer is still quit.
        assert_eq!(s.press(), Act::Ask(2));
        assert_eq!(s.press(), Act::Nothing);
        assert_eq!(s.timed_out(2), Act::Quit);
    }

    #[test]
    fn a_reloaded_page_drops_its_question_so_a_later_quit_asks_again() {
        let mut s = QuitState::default();
        s.press();
        s.answer(1, true);
        s.page_loaded();
        assert_eq!(s.press(), Act::Ask(2));
        // A settle from the old page is not this question.
        assert_eq!(s.settle(1, true), Act::Nothing);
        assert!(!s.leaving());
    }

    #[test]
    fn an_old_answer_does_not_count_for_a_newer_question() {
        let mut s = QuitState::default();
        s.press();
        s.answer(1, true);
        s.settle(1, false);
        assert_eq!(s.press(), Act::Ask(2));
        assert_eq!(s.answer(1, false), Act::Nothing);
        assert!(!s.leaving());
        assert_eq!(s.timed_out(2), Act::Quit);
    }
}
