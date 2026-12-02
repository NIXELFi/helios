//! Open a file in SOLIDWORKS without its shell launcher, which answers everything
//! that goes wrong with "An error was encountered while trying to open your file".
//! A running SOLIDWORKS is asked through the bundled helper and says why not; with
//! none running, the newest one here is started with the file.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwOpened {
    /// opened | active | starting | wait | busy | same-name | error | none | unreachable | slow | failed
    pub status: String,
    /// same-name: the path that is open. error: SOLIDWORKS's number (swFileLoadError_e).
    pub detail: Option<String>,
}

impl SwOpened {
    fn new(status: &str) -> Self {
        Self { status: status.into(), detail: None }
    }
}

/// The helper's one line: `<status>` or `<status>\t<detail>`.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse(text: &str) -> Option<SwOpened> {
    let line = text.lines().next()?.trim();
    let (status, detail) = match line.split_once('\t') {
        Some((s, d)) => (s, Some(d.to_string())),
        None => (line, None),
    };
    matches!(status, "opened" | "active" | "same-name" | "error" | "none")
        .then(|| SwOpened { status: status.into(), detail })
}

/// Only what SOLIDWORKS opens, and only what is there: this never runs a file.
fn openable(path: &str) -> Result<String, String> {
    let p = std::path::Path::new(path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "sldprt" | "sldasm" | "slddrw") {
        return Err("not a SolidWorks file".into());
    }
    if !p.is_absolute() || !p.is_file() {
        return Err("it is not on this computer".into());
    }
    Ok(path.replace('/', "\\"))
}

#[tauri::command]
pub async fn sw_open(app: AppHandle, path: String) -> Result<SwOpened, String> {
    let path = openable(&path)?;
    tauri::async_runtime::spawn_blocking(move || open(&app, &path))
        .await
        .map_err(|e| format!("sw_open: {e}"))
}

#[cfg(not(windows))]
fn open(_app: &AppHandle, _path: &str) -> SwOpened {
    SwOpened::new("none")
}

#[cfg(windows)]
fn open(app: &AppHandle, path: &str) -> SwOpened {
    use crate::addin_injector::sw_detect;
    use std::time::Duration;

    // One at a time, and a SOLIDWORKS just started is not started again: two presses
    // before its process shows would start two, both holding the file.
    static STARTED: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
    // One is being opened: a large assembly, or a question SOLIDWORKS asks. Saying so
    // now is better than a press that does nothing for minutes.
    let mut started = match STARTED.try_lock() {
        Ok(s) => s,
        Err(std::sync::TryLockError::Poisoned(e)) => e.into_inner(),
        Err(std::sync::TryLockError::WouldBlock) => return SwOpened::new("busy"),
    };
    let running = sw_detect::sldworks_running();
    if running != Some(false) {
        match ask_running(app, path, Duration::from_secs(300)) {
            Some(r) if r.status != "none" => return r,
            // Still coming up.
            _ if started.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) => return SwOpened::new("wait"),
            // It runs and cannot be reached (elevated, or not answering): a second one
            // started beside it would hold the files twice.
            _ if running == Some(true) => return SwOpened::new("unreachable"),
            _ => {}
        }
    }
    if started.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
        return SwOpened::new("wait");
    }
    let Some(exe) = sw_detect::newest_sldworks() else { return SwOpened::new("none") };
    match start(&exe, path) {
        Ok(_) => {
            *started = Some(std::time::Instant::now());
            SwOpened::new("starting")
        }
        Err(e) => {
            eprintln!("sw_open: could not start SOLIDWORKS: {e}");
            SwOpened::new("failed")
        }
    }
}

/// As if it was started from the Start menu: in its own folder, with nothing of ours to
/// hold (inherited pipes and consoles live as long as the last one who has them).
#[cfg(windows)]
fn start(exe: &std::path::Path, path: &str) -> std::io::Result<()> {
    use std::process::Stdio;
    let mut c = std::process::Command::new(exe);
    c.arg(path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(dir) = exe.parent() {
        c.current_dir(dir);
    }
    c.spawn().map(drop)
}

#[cfg(windows)]
fn ask_running(app: &AppHandle, path: &str, timeout: std::time::Duration) -> Option<SwOpened> {
    use super::set_readonly::{resolve_sw_helper, run_helper_args};
    use std::sync::atomic::{AtomicU32, Ordering};
    static SEQ: AtomicU32 = AtomicU32::new(0);

    let exe = resolve_sw_helper(app)?;
    let out = std::env::temp_dir().join(format!("helios-swopen-{}-{}.txt", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
    let args = ["--open".to_string(), path.to_string(), out.to_string_lossy().into_owned()];
    let finished = run_helper_args(&exe, &args, timeout);
    let said = std::fs::read_to_string(&out).ok().and_then(|t| parse(&t));
    let _ = std::fs::remove_file(&out);
    match (said, finished) {
        (Some(s), _) => Some(s),
        // A large assembly, or a question SOLIDWORKS asks: it goes on without us.
        (None, false) => Some(SwOpened::new("slow")),
        (None, true) => Some(SwOpened::new("failed")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_helpers_answer() {
        assert_eq!(parse("opened\n"), Some(SwOpened::new("opened")));
        assert_eq!(parse("error\t8192"), Some(SwOpened { status: "error".into(), detail: Some("8192".into()) }));
        assert_eq!(parse("same-name\tC:\\a b\\p.sldprt").unwrap().detail.as_deref(), Some("C:\\a b\\p.sldprt"));
        assert_eq!(parse("what"), None);
        assert_eq!(parse(""), None);
    }

    #[test]
    fn opens_nothing_but_solidworks_files_that_are_there() {
        assert!(openable("C:/Windows/System32/calc.exe").is_err());
        assert!(openable("part.SLDPRT").is_err());
        let p = std::env::temp_dir().join(format!("helios-swopen-test-{}.SLDPRT", std::process::id()));
        assert!(openable(&p.to_string_lossy()).is_err());
        std::fs::write(&p, "x").unwrap();
        assert!(openable(&p.to_string_lossy().replace('\\', "/")).is_ok());
        let _ = std::fs::remove_file(&p);
    }
}
