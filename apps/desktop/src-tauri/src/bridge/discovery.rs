//! `bridge.json`: where the add-in finds the Helios that runs.
//!
//! One file for every Helios of this person (the released one, a preview, a dev
//! build): the last one started has it. It is written whole or not at all, says which
//! process it belongs to, goes when that process does, and is taken over by another
//! Helios that still runs. The add-in looks at the process first: a refused connect
//! takes 2 s on Windows, and the port may be somebody else's by then, who must not be
//! sent the token.

use std::path::Path;
#[cfg(test)]
use std::path::PathBuf;

use serde_json::Value;

const NAME: &str = "bridge.json";

/// What this process writes.
#[derive(Clone, Debug)]
pub(crate) struct Mine {
    pub port: u16,
    pub token: String,
    pub pid: u32,
    /// When the process began (a Windows file time), so that another one with the
    /// same number is not taken for it.
    pub started: Option<u64>,
}

impl Mine {
    pub(crate) fn new(port: u16, token: &str) -> Self {
        let pid = std::process::id();
        Mine { port, token: token.to_string(), pid, started: started_at(pid) }
    }

    fn body(&self) -> Value {
        serde_json::json!({
            "port": self.port,
            "token": self.token,
            "api": "helios-vault-bridge/1",
            "pid": self.pid,
            // Text: a number of this size is not exact everywhere.
            "started": self.started.map(|s| s.to_string()),
        })
    }
}

/// Whole or not at all: the add-in reads it on every request.
pub(crate) fn write(dir: &Path, mine: &Mine) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("bridge: mkdir {}: {e}", dir.display()))?;
    let path = dir.join(NAME);
    let temp = dir.join(format!("{NAME}.{}.tmp", mine.pid));
    let bytes = serde_json::to_vec_pretty(&mine.body()).unwrap_or_default();
    std::fs::write(&temp, bytes).map_err(|e| format!("bridge: write {}: {e}", temp.display()))?;
    let mut last = String::new();
    // The add-in or a scanner may have it open this moment.
    for _ in 0..10 {
        match std::fs::rename(&temp, &path) {
            Ok(()) => return Ok(()),
            Err(e) => last = e.to_string(),
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let _ = std::fs::remove_file(&temp);
    Err(format!("bridge: write {}: {last}", path.display()))
}

#[derive(Debug, PartialEq)]
pub(crate) enum Owner {
    Us,
    /// Another Helios that runs.
    Other,
    /// Nobody: not there, not readable as what it should be, or its process is gone.
    Nobody,
}

/// Whose the file is. `runs(pid, started)`; `answers(port)` for a file of an older
/// Helios, which does not say its process.
fn owner(body: Option<&Value>, mine: &Mine, runs: impl Fn(u32, Option<u64>) -> bool, answers: impl Fn(u16) -> bool) -> Owner {
    let Some(b) = body else { return Owner::Nobody };
    if b.get("token").and_then(Value::as_str) == Some(&mine.token) {
        return Owner::Us;
    }
    let alive = match (b.get("pid").and_then(Value::as_u64), b.get("port").and_then(Value::as_u64)) {
        (Some(pid), _) => {
            let started = b.get("started").and_then(Value::as_str).and_then(|s| s.parse().ok());
            u32::try_from(pid).is_ok_and(|p| runs(p, started))
        }
        (None, Some(port)) => u16::try_from(port).is_ok_and(answers),
        _ => false,
    };
    if alive { Owner::Other } else { Owner::Nobody }
}

fn read(dir: &Path) -> std::io::Result<Option<Value>> {
    match std::fs::read(dir.join(NAME)) {
        Ok(b) => Ok(serde_json::from_slice(&b).ok()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Written again when nobody has it: the Helios that did is gone.
pub(crate) fn keep(dir: &Path, mine: &Mine) -> bool {
    // Not readable this moment: not known, so it is left alone.
    let Ok(body) = read(dir) else { return false };
    if owner(body.as_ref(), mine, runs, answers) != Owner::Nobody {
        return false;
    }
    write(dir, mine).is_ok()
}

/// On the way out, when it is ours.
pub(crate) fn remove(dir: &Path, mine: &Mine) {
    if let Ok(body) = read(dir) {
        if owner(body.as_ref(), mine, |_, _| true, |_| true) == Owner::Us {
            let _ = std::fs::remove_file(dir.join(NAME));
        }
    }
}

#[cfg(test)]
fn path(dir: &Path) -> PathBuf {
    dir.join(NAME)
}

fn answers(port: u16) -> bool {
    std::net::TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), std::time::Duration::from_secs(3)).is_ok()
}

fn runs(pid: u32, started: Option<u64>) -> bool {
    match (started_at(pid), started) {
        (Some(now), Some(then)) => now == then,
        (now, None) => now.is_some(),
        (None, Some(_)) => false,
    }
}

/// When a running process began. None: there is none, or it cannot be asked.
#[cfg(windows)]
pub(crate) fn started_at(pid: u32) -> Option<u64> {
    use std::ffi::c_void;
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn CloseHandle(h: *mut c_void) -> i32;
        fn GetProcessTimes(h: *mut c_void, created: *mut FileTime, exited: *mut FileTime, kernel: *mut FileTime, user: *mut FileTime) -> i32;
        fn GetExitCodeProcess(h: *mut c_void, code: *mut u32) -> i32;
    }
    const QUERY_LIMITED: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    // SAFETY: plain calls; every pointer is to a local that outlives its call, and the
    // handle is closed once.
    unsafe {
        let h = OpenProcess(QUERY_LIMITED, 0, pid);
        if h.is_null() {
            return None;
        }
        let (mut c, mut e, mut k, mut u, mut code) = (FileTime::default(), FileTime::default(), FileTime::default(), FileTime::default(), 0u32);
        // A handle somebody else holds keeps a process that ended findable.
        let ok = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) != 0 && GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE;
        CloseHandle(h);
        ok.then_some((u64::from(c.high) << 32) | u64::from(c.low))
    }
}

/// Only Windows has an add-in to tell.
#[cfg(not(windows))]
pub(crate) fn started_at(_pid: u32) -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mine() -> Mine {
        Mine { port: 5, token: "t-mine".into(), pid: 10, started: Some(100) }
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("helios-discovery-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn whose_the_file_is() {
        let runs = |pid: u32, started: Option<u64>| pid == 20 && started == Some(7);
        let answers = |port: u16| port == 9;
        let who = |v: Value| owner(Some(&v), &mine(), runs, answers);
        assert_eq!(who(json!({ "token": "t-mine", "pid": 10 })), Owner::Us);
        assert_eq!(who(json!({ "token": "x", "pid": 20, "started": "7", "port": 1 })), Owner::Other);
        // Another process has its number now.
        assert_eq!(who(json!({ "token": "x", "pid": 20, "started": "8", "port": 9 })), Owner::Nobody);
        assert_eq!(who(json!({ "token": "x", "pid": 21, "started": "7", "port": 9 })), Owner::Nobody);
        // An older Helios says no process.
        assert_eq!(who(json!({ "token": "x", "port": 9 })), Owner::Other);
        assert_eq!(who(json!({ "token": "x", "port": 8 })), Owner::Nobody);
        assert_eq!(who(json!({})), Owner::Nobody);
        assert_eq!(owner(None, &mine(), runs, answers), Owner::Nobody);
    }

    #[test]
    fn two_helios_the_last_started_has_it_and_the_other_takes_it_back() {
        let d = dir("two");
        let me = Mine::new(1111, "t-first");
        write(&d, &me).unwrap();
        // The other one, which ends without a word: its process is not there.
        let other = Mine { port: 2222, token: "t-second".into(), pid: u32::MAX - 7, started: Some(1) };
        write(&d, &other).unwrap();
        assert!(keep(&d, &me), "taken back");
        assert!(!keep(&d, &me), "and then left alone");
        let body: Value = serde_json::from_slice(&std::fs::read(path(&d)).unwrap()).unwrap();
        assert_eq!((body["port"].as_u64(), body["token"].as_str(), body["pid"].as_u64()), (Some(1111), Some("t-first"), Some(u64::from(std::process::id()))));
        assert_eq!(body["api"], "helios-vault-bridge/1", "as an older add-in reads it");
        // It ends well: ours goes, somebody else's stays.
        remove(&d, &other);
        assert!(path(&d).exists());
        remove(&d, &me);
        assert!(!path(&d).exists());
        assert!(keep(&d, &me), "nobody has one");
        // Half a file is nobody's. There is never a temporary one left.
        std::fs::write(path(&d), b"{\"port\": 12").unwrap();
        assert!(keep(&d, &me));
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[test]
    fn this_process_runs_and_one_that_ended_does_not() {
        let me = std::process::id();
        let at = started_at(me);
        assert!(at.is_some());
        assert!(runs(me, at));
        assert!(!runs(me, Some(1)), "another process of the same number");
        use std::os::windows::process::CommandExt;
        const NO_WINDOW: u32 = 0x0800_0000;
        let mut child = std::process::Command::new("cmd").args(["/C", "exit 0"]).creation_flags(NO_WINDOW).spawn().unwrap();
        let pid = child.id();
        let _ = child.wait();
        // The handle is still held here, and it is gone all the same.
        assert!(!runs(pid, None));
        drop(child);
    }
}
