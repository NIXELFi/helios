//! Work the bridge hands to the UI, and what is known of the UI meanwhile.
//!
//! The UI (the web view) can be missing (nobody signed in, the page reloading or
//! crashed, Helios still starting), and it can be there and busy for a long time (a
//! large upload). A fixed wait cannot tell these apart: it made an op with nobody to
//! run it hang, and gave up on one that then went through. So the UI says when its
//! handler is there, and answers a ping from here with what it is working on. Pings
//! come from this side because a hidden page's timers can be held back to once a minute.
//!
//! No app handle in here: a test binary that links it does not start on Windows.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use axum::http::StatusCode;
use serde_json::Value;
use tokio::sync::{oneshot, Notify};

use super::{now_ms, random_id};

/// How long the op handler may be missing before an op fails: a page that reloads.
pub(crate) const READY_GRACE: Duration = Duration::from_secs(4);
/// No word of an op for this long: whoever waits is told it is not known. The work,
/// if there is any, is still waited for, and what follows it still happens.
pub(crate) const SILENCE: Duration = Duration::from_secs(60);
/// Nothing is waited for longer than this: the claim on the file has to end once.
pub(crate) const FOREVER: Duration = Duration::from_secs(4 * 3600);

/// Why an op has no result.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct OpErr {
    pub status: StatusCode,
    /// `unknown`: it may or may not have happened. Anything else: it did not.
    pub code: &'static str,
    pub message: String,
}

impl OpErr {
    pub(crate) fn not_ready() -> Self {
        OpErr {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "ui_not_ready",
            message: "Helios is not ready for this: its window is still loading, or nobody is signed in. Nothing was done.".into(),
        }
    }

    pub(crate) fn unknown(message: &str) -> Self {
        OpErr { status: StatusCode::BAD_GATEWAY, code: "unknown", message: message.into() }
    }
}

struct Pending {
    tx: oneshot::Sender<Result<Value, OpErr>>,
    /// When the UI last named it (wall clock: a sleep counts as silence, and the
    /// first ping after it ends that).
    heard: u64,
}

#[derive(Default)]
pub(crate) struct Ops {
    pending: Mutex<HashMap<String, Pending>>,
    ready: AtomicBool,
    beat: AtomicU64,
}

pub(crate) type Reply = oneshot::Receiver<Result<Value, OpErr>>;

impl Ops {
    fn pending(&self) -> std::sync::MutexGuard<'_, HashMap<String, Pending>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn register(&self) -> (String, Reply) {
        let id = random_id();
        let (tx, rx) = oneshot::channel();
        self.pending().insert(id.clone(), Pending { tx, heard: now_ms() });
        (id, rx)
    }

    pub(crate) fn resolve(&self, id: &str, value: Value) {
        if let Some(p) = self.pending().remove(id) {
            let _ = p.tx.send(Ok(value));
        }
    }

    pub(crate) fn forget(&self, id: &str) {
        self.pending().remove(id);
    }

    pub(crate) fn waiting(&self) -> bool {
        !self.pending().is_empty()
    }

    /// The UI is alive, and these are its ops.
    pub(crate) fn heard(&self, ids: &[String]) {
        let now = now_ms();
        self.beat.store(now, Ordering::Relaxed);
        let mut all = self.pending();
        for id in ids {
            if let Some(p) = all.get_mut(id) {
                p.heard = now;
            }
        }
    }

    /// Millis since the UI answered. None: it never has.
    pub(crate) fn beat_age(&self) -> Option<u64> {
        match self.beat.load(Ordering::Relaxed) {
            0 => None,
            at => Some(now_ms().saturating_sub(at)),
        }
    }

    /// The op handler came or went. Ops under way go on: it may go because the sign-in
    /// did, and what it runs still answers.
    pub(crate) fn set_ready(&self, ready: bool) {
        self.ready.store(ready, Ordering::SeqCst);
    }

    pub(crate) fn ready(&self) -> bool {
        self.ready.load(Ordering::SeqCst)
    }

    /// Another page is loading: the one that ran the ops is gone, and so is all it
    /// knew. What it sent may have arrived.
    pub(crate) fn page_gone(&self) {
        self.set_ready(false);
        for (_, p) in self.pending().drain() {
            let _ = p.tx.send(Err(OpErr::unknown("Helios's window was loaded again while this ran. It may or may not have gone through.")));
        }
    }

    pub(crate) async fn until_ready(&self, grace: Duration) -> Result<(), OpErr> {
        let step = Duration::from_millis(50);
        let mut waited = Duration::ZERO;
        while !self.ready() {
            if waited >= grace {
                return Err(OpErr::not_ready());
            }
            tokio::time::sleep(step).await;
            waited += step;
        }
        Ok(())
    }

    /// Wait for an op, however long it takes, as long as the UI has it. `quiet` is told
    /// when there has been no word for `silence`.
    pub(crate) async fn reply(&self, id: &str, mut rx: Reply, silence: Duration, forever: Duration, quiet: Option<&Notify>) -> Result<Value, OpErr> {
        let step = silence.min(Duration::from_secs(1));
        let begun = std::time::Instant::now();
        // Counted in steps that were really waited, not by the clock: after a sleep
        // everything would be silent at once, before the UI had a chance to say a word.
        let mut silent = Duration::ZERO;
        let mut last = None;
        loop {
            match tokio::time::timeout(step, &mut rx).await {
                Ok(Ok(r)) => return r,
                Ok(Err(_)) => return Err(OpErr::unknown("Helios dropped the request. It may or may not have gone through.")),
                Err(_) => {}
            }
            let heard = self.pending().get(id).map(|p| p.heard);
            silent = if heard == last { silent + step } else { Duration::ZERO };
            last = heard;
            if silent >= silence {
                if let Some(q) = quiet {
                    q.notify_one();
                }
            }
            if begun.elapsed() >= forever {
                self.forget(id);
                return Err(OpErr::unknown("Helios never answered. It may or may not have gone through."));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn run<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
    }

    #[test]
    fn an_op_with_nobody_to_run_it_fails_at_once_and_says_nothing_was_done() {
        run(async {
            let ops = Ops::default();
            let e = ops.until_ready(Duration::from_millis(100)).await.unwrap_err();
            assert_eq!((e.status, e.code), (StatusCode::SERVICE_UNAVAILABLE, "ui_not_ready"));
            // It came back within the grace: a page that reloads.
            let ops = Arc::new(Ops::default());
            let o = ops.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(120)).await;
                o.set_ready(true);
            });
            assert!(ops.until_ready(Duration::from_secs(5)).await.is_ok());
            ops.set_ready(false);
            assert!(ops.until_ready(Duration::from_millis(60)).await.is_err());
        });
    }

    #[test]
    fn a_reply_is_waited_for_as_long_as_the_ui_has_the_op() {
        run(async {
            let ops = Arc::new(Ops::default());
            let (id, rx) = ops.register();
            let quiet = Notify::new();
            let (o, i) = (ops.clone(), id.clone());
            tokio::spawn(async move {
                // Far longer than the silence that is allowed, but named all along.
                for _ in 0..20 {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    o.heard(&[i.clone()]);
                }
                o.resolve(&i, json!({ "ok": true }));
            });
            let r = ops.reply(&id, rx, Duration::from_millis(400), Duration::from_secs(60), Some(&quiet)).await;
            assert_eq!(r.unwrap()["ok"], true);
            assert!(tokio::time::timeout(Duration::from_millis(5), quiet.notified()).await.is_err(), "never said to be quiet");
        });
    }

    #[test]
    fn silence_is_told_and_a_late_reply_still_comes() {
        run(async {
            let ops = Arc::new(Ops::default());
            let (id, rx) = ops.register();
            let quiet = Arc::new(Notify::new());
            let (o, i, q) = (ops.clone(), id.clone(), quiet.clone());
            tokio::spawn(async move {
                // Whoever waited has been told; the work is not over.
                q.notified().await;
                o.resolve(&i, json!({ "ok": true, "late": true }));
            });
            let r = ops.reply(&id, rx, Duration::from_millis(100), Duration::from_secs(60), Some(&quiet)).await;
            assert_eq!(r.unwrap()["late"], true);
            assert!(!ops.waiting());
        });
    }

    #[test]
    fn a_page_that_is_loaded_again_leaves_its_ops_unknown_not_failed() {
        run(async {
            let ops = Ops::default();
            ops.set_ready(true);
            let (id, rx) = ops.register();
            ops.page_gone();
            let e = ops.reply(&id, rx, Duration::from_secs(9), Duration::from_secs(9), None).await.unwrap_err();
            assert_eq!(e.code, "unknown");
            assert!(!ops.ready());
        });
    }

    #[test]
    fn an_op_is_not_waited_for_without_end() {
        run(async {
            let ops = Ops::default();
            let (id, rx) = ops.register();
            let e = ops.reply(&id, rx, Duration::from_millis(20), Duration::from_millis(60), None).await.unwrap_err();
            assert_eq!(e.code, "unknown");
            assert!(!ops.waiting(), "nothing is kept of it");
        });
    }

    #[test]
    fn how_long_the_ui_has_been_silent() {
        let ops = Ops::default();
        assert_eq!(ops.beat_age(), None);
        ops.heard(&[]);
        assert!(ops.beat_age().unwrap() < 5_000);
    }
}
